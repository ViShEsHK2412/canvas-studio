import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRegistry } from '@canvas/commands'
import { FORMAT_VERSION, type ServerMessage, stableStringify, WS_SUBPROTOCOL } from '@canvas/schema'
import pino from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { newId } from './app.ts'
import { AssetStore } from './assets.ts'
import { canvasFileOps, frameFileOps } from './external.ts'
import { acquireLock, isProcessAlive, LockHeldError, readLock } from './lock.ts'
import { LoadError, loadProject, Persistence } from './persist.ts'
import { ensureProject, projectPaths } from './project.ts'
import { isAllowedOrigin, isLocalHost, tokenFromProtocols, tokensMatch } from './security.ts'
import { type RunningServer, startServer } from './server.ts'

const quiet = pino({ level: 'silent' })
const dirs: string[] = []
const servers: RunningServer[] = []

function tempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'canvas-test-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** Simulates a crash: the process state is gone, files on disk remain as they are. */
function openProject(dir: string, flushDelayMs = 1_000_000) {
  const paths = projectPaths(dir)
  ensureProject(paths, newId)
  const loaded = loadProject(paths)
  const persistence = new Persistence(paths, loaded.engine, { flushDelayMs })
  const registry = createRegistry()
  let n = 0
  const run = (command: string, input: unknown) =>
    registry.execute(command, input, {
      engine: loaded.engine,
      author: 'user',
      newId: () => `n${Date.now().toString(36)}${n++}`,
    })
  return { paths, persistence, run, ...loaded }
}

describe('security helpers', () => {
  it('accepts only this machine as Host and Origin', () => {
    for (const ok of ['localhost:4317', '127.0.0.1', '[::1]:80', 'LOCALHOST:1'])
      expect(isLocalHost(ok)).toBe(true)
    for (const bad of [
      'evil.com',
      'localhost.evil.com',
      '127.0.0.1.nip.io:4317',
      '',
      undefined,
      'localhost:abc:1',
    ]) {
      expect(isLocalHost(bad)).toBe(false)
    }
    expect(isAllowedOrigin(undefined)).toBe(true)
    expect(isAllowedOrigin('http://localhost:5173')).toBe(true)
    expect(isAllowedOrigin('http://[::1]:5173')).toBe(true)
    for (const bad of [
      'http://evil.com',
      'null',
      'file://',
      'chrome-extension://abc',
      'http://localhost.evil.com',
    ]) {
      expect(isAllowedOrigin(bad)).toBe(false)
    }
    expect(tokensMatch('abc', 'abc')).toBe(true)
    expect(tokensMatch('abc', 'abd')).toBe(false)
    expect(tokensMatch('abc', 'ab')).toBe(false)
    expect(tokensMatch('abc', null)).toBe(false)
    expect(tokenFromProtocols('canvas.v1, auth.xyz')).toBe('xyz')
  })
})

describe('lock', () => {
  it('blocks a second live owner and reclaims stale or corrupt locks', () => {
    const dir = tempProject()
    const path = join(dir, 'server.json')
    const info = { pid: process.pid, port: 1, token: 'a'.repeat(64), startedAt: 'now', version: 1 }
    const lock = acquireLock(path, info)
    // A different live process (the parent shell) holding the lock blocks us.
    const other = { ...info, token: 'b'.repeat(64) }
    writeFileSync(path, JSON.stringify({ ...other, pid: process.ppid }))
    expect(() => acquireLock(path, info)).toThrow(LockHeldError)
    // Another server inside this same process is also blocked.
    writeFileSync(path, JSON.stringify(other))
    expect(() => acquireLock(path, info)).toThrow(LockHeldError)
    // A dead pid is reclaimed.
    const dead = spawnSync(process.execPath, ['-e', '0']).pid as number
    expect(isProcessAlive(dead)).toBe(false)
    writeFileSync(path, JSON.stringify({ ...info, pid: dead }))
    acquireLock(path, info).release()
    // Garbage is reclaimed.
    writeFileSync(path, '{not json')
    const again = acquireLock(path, info)
    expect(readLock(path)?.pid).toBe(process.pid)
    again.release()
    lock.release()
    expect(readLock(path)).toBeNull()
  })
})

describe('persistence', () => {
  it('recovers every committed change after a crash, from the journal alone', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const { id } = a.run('frame.create', { pageId, name: 'Hero' }) as { id: string }
    a.run('node.update', { id, set: { x: 99 } })
    // No flush: crash now.
    const b = openProject(dir)
    expect(b.replayed).toBe(2)
    expect(b.engine.doc.get(id)).toMatchObject({ name: 'Hero', x: 99 })
    b.persistence.close()
    a.persistence.close()
  })

  it('ignores a torn last journal line and keeps earlier entries', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const { id } = a.run('frame.create', { pageId }) as { id: string }
    appendFileSync(a.paths.journal, '{"rev":2,"id":"x","aut')
    const b = openProject(dir)
    expect(b.engine.doc.has(id)).toBe(true)
    expect(b.warnings.join()).toMatch(/partly written/)
    a.persistence.close()
    b.persistence.close()
  })

  it('flush writes stable per-frame files, checkpoints and empties the journal', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const { id } = a.run('frame.create', { pageId }) as { id: string }
    expect(a.persistence.flushNow()).toBe(true)
    expect(readFileSync(a.paths.journal, 'utf8')).toBe('')
    const file = readFileSync(join(a.paths.framesDir, `${id}.json`), 'utf8')
    expect(file).toBe(stableStringify(JSON.parse(file)))
    expect(a.persistence.state).toBe('clean')
    // Deleting the frame removes its file; undo brings it back.
    a.run('node.delete', { ids: [id] })
    a.persistence.flushNow()
    expect(readdirSync(a.paths.framesDir)).toEqual([])
    a.run('history.undo', {})
    a.persistence.flushNow()
    expect(readdirSync(a.paths.framesDir)).toEqual([`${id}.json`])
    a.persistence.close()
    const b = openProject(dir)
    expect(b.replayed).toBe(0)
    expect(b.engine.doc.has(id)).toBe(true)
    b.persistence.close()
  })

  it('moving a nested frame out to the page creates its own file', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const { id: outer } = a.run('frame.create', { pageId }) as { id: string }
    a.run('document.apply', {
      ops: [
        {
          op: 'create',
          node: { id: 'inner', type: 'frame', name: 'In', parentId: outer, children: [] },
          parentId: outer,
          beforeId: null,
        },
      ],
    })
    a.persistence.flushNow()
    expect(readdirSync(a.paths.framesDir)).toEqual([`${outer}.json`])
    a.run('node.move', { id: 'inner', parentId: pageId, beforeId: null })
    a.persistence.flushNow()
    expect(readdirSync(a.paths.framesDir).sort()).toEqual([`${outer}.json`, 'inner.json'].sort())
    a.persistence.close()
    const b = openProject(dir)
    expect(b.engine.doc.get(pageId)?.children).toEqual([outer, 'inner'])
    b.persistence.close()
  })

  it('refuses to load a corrupt or future-version project and changes nothing', () => {
    const dir = tempProject()
    const paths = projectPaths(dir)
    ensureProject(paths, newId)
    writeFileSync(paths.canvasFile, '{"formatVersion": 99, "pages": []}')
    expect(() => loadProject(paths)).toThrow(/update the app/)
    writeFileSync(paths.canvasFile, 'not json')
    expect(() => loadProject(paths)).toThrow(LoadError)
    expect(readFileSync(paths.canvasFile, 'utf8')).toBe('not json')
  })

  it('skips orphan frame files and drops page references to missing files', () => {
    const dir = tempProject()
    const paths = projectPaths(dir)
    ensureProject(paths, newId)
    const page = { id: 'p1', type: 'page', name: 'P', parentId: null, children: ['ghost'] }
    writeFileSync(
      paths.canvasFile,
      stableStringify({ formatVersion: FORMAT_VERSION, pages: [page] }),
    )
    const orphan = { id: 'orph', type: 'frame', name: 'O', parentId: 'p1', children: [] }
    writeFileSync(
      join(paths.framesDir, 'orph.json'),
      stableStringify({ formatVersion: FORMAT_VERSION, frameId: 'orph', nodes: [orphan] }),
    )
    const { engine, warnings } = loadProject(paths)
    expect(engine.doc.get('p1')?.children).toEqual([])
    expect(engine.doc.has('orph')).toBe(false)
    expect(warnings).toHaveLength(2)
  })

  // Break 2g H1: a frame file written before 2g (formatVersion 1, free-form run styles) used to be
  // quarantined whole because RunStyle is strict.
  function writeV1Project(paths: ReturnType<typeof projectPaths>, runs: unknown[]) {
    const page = { id: 'p1', type: 'page', name: 'P', parentId: null, children: ['fb'] }
    const frame = { id: 'fb', type: 'frame', name: 'B', parentId: 'p1', children: ['t1'] }
    const text = {
      id: 't1',
      type: 'text',
      name: 'Styled',
      parentId: 'fb',
      children: [],
      text: { characters: 'Bold then plain', runs },
    }
    writeFileSync(paths.canvasFile, JSON.stringify({ formatVersion: 1, pages: [page] }))
    writeFileSync(
      join(paths.framesDir, 'fb.json'),
      JSON.stringify({ formatVersion: 1, frameId: 'fb', nodes: [frame, text] }),
    )
  }

  it('loads a v1 frame with old-style text runs intact and saves it in the current format', async () => {
    const dir = tempProject()
    const paths = projectPaths(dir)
    ensureProject(paths, newId)
    writeV1Project(paths, [
      { start: 0, length: 4, style: { fontWeight: 700, lineHeight: 2 } },
      { start: 5, length: 4, style: { fontStyle: 'italic', color: '#ff0000' } },
    ])
    const { server } = await boot(dir)
    await server.stop()
    servers.splice(servers.indexOf(server), 1)
    expect(existsSync(paths.rejectedDir)).toBe(false)
    const saved = JSON.parse(readFileSync(join(paths.framesDir, 'fb.json'), 'utf8'))
    expect(saved.formatVersion).toBe(FORMAT_VERSION)
    expect(saved.nodes[1].text.runs).toEqual([
      { start: 0, length: 4, style: { weight: 700 } },
      { start: 5, length: 4, style: { italic: true, color: '#ff0000' } },
    ])
    expect(JSON.parse(readFileSync(paths.canvasFile, 'utf8')).formatVersion).toBe(FORMAT_VERSION)
    const reloaded = loadProject(paths)
    expect(reloaded.upgraded).toBe(false)
    expect(reloaded.engine.doc.get('p1')?.children).toEqual(['fb'])
  })

  it('drops only a run that still fails RunStyle, keeping the frame and a copy of the file', () => {
    const dir = tempProject()
    const paths = projectPaths(dir)
    ensureProject(paths, newId)
    writeV1Project(paths, [])
    const file = join(paths.framesDir, 'fb.json')
    const v2 = JSON.parse(readFileSync(file, 'utf8'))
    v2.formatVersion = FORMAT_VERSION
    v2.nodes[1].text.runs = [
      { start: 0, length: 4, style: { weight: 700 } },
      { start: 5, length: 4, style: { fontWeight: 700 } },
    ]
    writeFileSync(file, JSON.stringify(v2))
    const { engine, warnings, upgraded } = loadProject(paths)
    expect(upgraded).toBe(true)
    expect(engine.doc.get('t1')?.text?.runs).toEqual([
      { start: 0, length: 4, style: { weight: 700 } },
    ])
    expect(warnings.join()).toMatch(/fb\.json: node t1: dropped text run 1/)
    expect(readdirSync(paths.rejectedDir)).toHaveLength(1)
  })

  it('replays a pre-2g journal entry with old-style runs instead of stopping there', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const { id } = a.run('frame.create', { pageId }) as { id: string }
    a.persistence.flushNow()
    a.persistence.abandon()
    const node = {
      id: 'tx1',
      type: 'text',
      name: 'T',
      parentId: id,
      children: [],
      text: { characters: 'Hi', runs: [{ start: 0, length: 2, style: { fontWeight: 700 } }] },
    }
    const rev = a.engine.rev
    const entry = (r: number, ops: unknown[]) =>
      `${JSON.stringify({ rev: r, id: `x${r}`, author: 'agent', label: 'old', ops, time: 1 })}\n`
    appendFileSync(
      a.paths.journal,
      entry(rev + 1, [{ op: 'create', node, parentId: id, beforeId: null }]) +
        entry(rev + 2, [{ op: 'update', id: 'tx1', set: { name: 'After' } }]),
    )
    const b = loadProject(a.paths)
    expect(b.replayed).toBe(2)
    expect(b.engine.doc.get('tx1')?.text?.runs).toEqual([
      { start: 0, length: 2, style: { weight: 700 } },
    ])
    expect(b.engine.doc.get('tx1')?.name).toBe('After')
  })
})

describe('external edits', () => {
  it('turns an edited frame file into one replace transaction, and ignores no-op saves', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const { id } = a.run('frame.create', { pageId }) as { id: string }
    a.persistence.flushNow()
    const path = join(a.paths.framesDir, `${id}.json`)
    const file = JSON.parse(readFileSync(path, 'utf8'))
    expect(frameFileOps(a.engine.doc, id, JSON.stringify(file))).toEqual([])
    file.nodes[0].name = 'Edited by agent'
    file.nodes.push({ id: 'child1', type: 'rect', name: 'R', parentId: id, children: [] })
    file.nodes[0].children = ['child1']
    const ops = frameFileOps(a.engine.doc, id, JSON.stringify(file))
    a.engine.commit({ ops, author: 'system', label: 'ext' })
    expect(a.engine.doc.get(id)?.name).toBe('Edited by agent')
    expect(a.engine.doc.get('child1')?.parentId).toBe(id)
    expect(a.engine.doc.get(pageId)?.children).toEqual([id])
    a.engine.undo('user')
    expect(a.engine.doc.has('child1')).toBe(false)
    expect(frameFileOps(a.engine.doc, id, null)).toEqual([{ op: 'delete', id }])
    a.persistence.close()
  })

  it('rejects invalid external frame files with a readable reason', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const pageId = a.engine.doc.rootIds[0] as string
    const frame = { id: 'f1', type: 'frame', name: 'F', parentId: pageId, children: ['x'] }
    const wrap = (nodes: unknown[], frameId = 'f1') =>
      JSON.stringify({ formatVersion: FORMAT_VERSION, frameId, nodes })
    expect(() => frameFileOps(a.engine.doc, 'f1', '{bad')).toThrow()
    expect(() => frameFileOps(a.engine.doc, 'f1', wrap([frame]))).toThrow(/missing/)
    expect(() => frameFileOps(a.engine.doc, 'f2', wrap([{ ...frame, children: [] }]))).toThrow(
      /must match/,
    )
    expect(() =>
      frameFileOps(a.engine.doc, 'f1', wrap([{ ...frame, children: [], parentId: 'nope' }])),
    ).toThrow(/page/)
    expect(() =>
      frameFileOps(
        a.engine.doc,
        'f1',
        wrap([
          { ...frame, children: ['x'] },
          { id: 'x', type: 'rect', name: 'x', parentId: 'f1', children: [] },
          { id: 'x', type: 'rect', name: 'x', parentId: 'f1', children: [] },
        ]),
      ),
    ).toThrow(/twice/)
    a.persistence.close()
  })

  it('applies page renames, additions, reorders and removals from canvas.json', () => {
    const dir = tempProject()
    const a = openProject(dir)
    const p1 = a.engine.doc.rootIds[0] as string
    const file = {
      formatVersion: FORMAT_VERSION,
      pages: [
        { id: 'p2', type: 'page', name: 'Second', parentId: null, children: [] },
        { id: p1, type: 'page', name: 'Renamed', parentId: null, children: [] },
      ],
    }
    a.engine.commit({
      ops: canvasFileOps(a.engine.doc, JSON.stringify(file)),
      author: 'system',
      label: 'ext',
    })
    expect(a.engine.doc.rootIds).toEqual(['p2', p1])
    expect(a.engine.doc.get(p1)?.name).toBe('Renamed')
    const removed = { ...file, pages: [file.pages[0]] }
    a.engine.commit({
      ops: canvasFileOps(a.engine.doc, JSON.stringify(removed)),
      author: 'system',
      label: 'ext',
    })
    expect(a.engine.doc.rootIds).toEqual(['p2'])
    a.persistence.close()
  })
})

// ---------- full server over HTTP + WebSocket ----------

async function boot(dir = tempProject()) {
  const server = await startServer({
    projectDir: dir,
    port: 0,
    log: quiet,
    flushDelayMs: 20,
    watch: false,
  })
  servers.push(server)
  return { server, dir, base: `http://127.0.0.1:${server.port}` }
}

function connect(port: number, token: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, [WS_SUBPROTOCOL, `auth.${token}`], {
    headers,
  })
  const inbox: ServerMessage[] = []
  const waiters: [(m: ServerMessage) => boolean, (m: ServerMessage) => void][] = []
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString()) as ServerMessage
    inbox.push(m)
    for (const [i, [match, done]] of waiters.entries()) {
      if (match(m)) {
        waiters.splice(i, 1)
        done(m)
        break
      }
    }
  })
  const next = (match: (m: ServerMessage) => boolean) =>
    new Promise<ServerMessage>((done, fail) => {
      const found = inbox.find(match)
      if (found) return done(found)
      waiters.push([match, done])
      setTimeout(() => fail(new Error('timed out waiting for message')), 3000)
    })
  return { ws, next, inbox }
}

const opened = (ws: WebSocket) =>
  new Promise<void>((done, fail) => {
    ws.once('open', () => done())
    ws.once('error', fail)
    ws.once('unexpected-response', (_req, res) => fail(new Error(`HTTP ${res.statusCode}`)))
  })

describe('server', () => {
  it('rejects DNS-rebinding hosts, foreign origins and missing/wrong tokens', async () => {
    const { server, base } = await boot()
    expect((await fetch(`${base}/api/health`)).status).toBe(200)
    expect(
      (await fetch(`${base}/api/bootstrap`, { headers: { origin: 'http://evil.com' } })).status,
    ).toBe(403)
    expect(
      (await fetch(`${base}/api/bootstrap`, { headers: { 'sec-fetch-site': 'cross-site' } }))
        .status,
    ).toBe(403)
    const token = (
      (await (
        await fetch(`${base}/api/bootstrap`, { headers: { origin: 'http://localhost:5173' } })
      ).json()) as { token: string }
    ).token
    expect(token).toBe(server.token)
    await expect(opened(connect(server.port, 'wrong').ws)).rejects.toThrow(/401/)
    await expect(
      opened(connect(server.port, token, { origin: 'http://evil.com' }).ws),
    ).rejects.toThrow(/403/)
    await expect(opened(connect(server.port, token, { host: 'evil.com' }).ws)).rejects.toThrow(
      /403/,
    )
    const ok = connect(server.port, token)
    await opened(ok.ws)
    ok.ws.close()
  })

  it('runs commands, broadcasts patches to every client, and survives garbage input', async () => {
    const { server } = await boot()
    const a = connect(server.port, server.token)
    const b = connect(server.port, server.token)
    await Promise.all([opened(a.ws), opened(b.ws)])
    const welcome = (await a.next((m) => m.t === 'welcome')) as Extract<
      ServerMessage,
      { t: 'welcome' }
    >
    const pageId = welcome.rootIds[0]

    a.ws.send('not json')
    a.ws.send(JSON.stringify({ t: 'cmd', id: 'x' }))
    a.ws.send(
      JSON.stringify({ t: 'cmd', id: '1', command: 'frame.create', input: { pageId, width: -1 } }),
    )
    a.ws.send(JSON.stringify({ t: 'cmd', id: '2', command: 'does.not.exist', input: {} }))
    a.ws.send(JSON.stringify({ t: 'cmd', id: '3', command: 'frame.create', input: { pageId } }))
    await a.next((m) => m.t === 'notice')
    expect(await a.next((m) => m.t === 'result' && m.id === '1')).toMatchObject({
      ok: false,
      error: { code: 'invalid_input' },
    })
    expect(await a.next((m) => m.t === 'result' && m.id === '2')).toMatchObject({
      ok: false,
      error: { code: 'unknown_command' },
    })
    expect(await a.next((m) => m.t === 'result' && m.id === '3')).toMatchObject({ ok: true })
    const patch = await b.next((m) => m.t === 'patch')
    expect(patch).toMatchObject({
      rev: 1,
      author: 'user',
      label: 'New frame',
      history: { canUndo: true },
    })

    // Stale write is rejected as a conflict.
    const frameId =
      (patch as Extract<ServerMessage, { t: 'patch' }>).ops[0]?.op === 'create'
        ? ((patch as never as { ops: { node: { id: string } }[] }).ops[0]?.node.id as string)
        : ''
    a.ws.send(
      JSON.stringify({
        t: 'cmd',
        id: '4',
        command: 'node.update',
        input: { id: frameId, set: { x: 1 } },
      }),
    )
    await a.next((m) => m.t === 'result' && m.id === '4')
    b.ws.send(
      JSON.stringify({
        t: 'cmd',
        id: '5',
        command: 'node.update',
        input: { id: frameId, set: { x: 2 } },
        baseRev: 1,
      }),
    )
    expect(await b.next((m) => m.t === 'result' && m.id === '5')).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    })
    a.ws.close()
    b.ws.close()
  })

  it('closes oversized messages and refuses a second server on the same project', async () => {
    const { server, dir } = await boot()
    const c = connect(server.port, server.token)
    await opened(c.ws)
    const closed = new Promise<number>((done) => c.ws.once('close', (code) => done(code)))
    c.ws.send('x'.repeat(3 * 1024 * 1024))
    expect(await closed).toBe(1009)
    await expect(
      startServer({ projectDir: dir, port: 0, log: quiet, watch: false }),
    ).rejects.toThrow(LockHeldError)
  })

  it('a stopped server leaves a clean, reloadable project and no lock', async () => {
    const { server, dir } = await boot()
    const c = connect(server.port, server.token)
    await opened(c.ws)
    const welcome = (await c.next((m) => m.t === 'welcome')) as Extract<
      ServerMessage,
      { t: 'welcome' }
    >
    for (let i = 0; i < 50; i++) {
      c.ws.send(
        JSON.stringify({
          t: 'cmd',
          id: `c${i}`,
          command: 'frame.create',
          input: { pageId: welcome.rootIds[0] },
        }),
      )
    }
    await c.next((m) => m.t === 'result' && m.id === 'c49')
    c.ws.close()
    await server.stop()
    servers.splice(servers.indexOf(server), 1)
    expect(readLock(projectPaths(dir).lock)).toBeNull()
    expect(readFileSync(projectPaths(dir).journal, 'utf8')).toBe('')
    const reloaded = loadProject(projectPaths(dir))
    expect(reloaded.engine.doc.get(welcome.rootIds[0] as string)?.children).toHaveLength(50)
  })
})

describe('assets (2f images)', () => {
  // 1×1 transparent PNG.
  const png = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    ),
    (c) => c.charCodeAt(0),
  )
  it('stores images by content hash, refuses other bytes and missing tokens, and serves them back', async () => {
    const { server, base } = await boot()
    const post = (body: Uint8Array, token?: string) =>
      fetch(`${base}/api/assets`, {
        method: 'POST',
        body,
        headers: token ? { 'x-canvas-token': token } : {},
      })
    expect((await post(png)).status).toBe(403)
    expect(
      (await post(new TextEncoder().encode('<svg onload=alert(1)>'), server.token)).status,
    ).toBe(415)
    const res = await post(png, server.token)
    expect(res.status).toBe(200)
    const { src } = (await res.json()) as { src: string }
    expect(src).toMatch(/^[a-f0-9]{64}\.png$/)
    // Same bytes, same name.
    expect(((await (await post(png, server.token)).json()) as { src: string }).src).toBe(src)
    const got = await fetch(`${base}/assets/${src}`)
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(png)
    expect((await fetch(`${base}/assets/..%2Fcanvas.json`)).status).toBe(404)
    // An empty file is its own error, not "too large" (break 2f L1).
    expect((await post(new Uint8Array(0), server.token)).status).toBe(400)
  })

  // Break 2f M3: identical uploads at the same moment shared one temp file, and the loser's rename
  // failed with a 500. Each write now has its own temp file, and losing the race is a success.
  it('stores the same picture uploaded many times in parallel, every time', async () => {
    const big = new Uint8Array(4 * 1024 * 1024)
    big.set(png)
    const dir = mkdtempSync(join(tmpdir(), 'canvas-assets-'))
    try {
      for (let round = 0; round < 3; round++) {
        const store = new AssetStore(join(dir, `r${round}`))
        const names = await Promise.all(Array.from({ length: 30 }, () => store.put(big)))
        expect(new Set(names).size).toBe(1)
        // No temp files left behind.
        expect(readdirSync(join(dir, `r${round}`, 'assets'))).toEqual([names[0]])
      }
      const { server, base } = await boot()
      const results = await Promise.all(
        Array.from({ length: 30 }, () =>
          fetch(`${base}/api/assets`, {
            method: 'POST',
            body: big,
            headers: { 'x-canvas-token': server.token },
          }).then((r) => r.status),
        ),
      )
      expect(results.every((status) => status === 200)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
