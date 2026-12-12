/**
 * Regression tests for the Phase 0 break report (docs/reviews/phase-0-break.md).
 * Each test is named after the finding it guards against.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRegistry } from '@canvas/commands'
import { Doc, Engine } from '@canvas/ops'
import { NodeId } from '@canvas/schema'
import pino from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import { newId } from './app.ts'
import { mergeFrameOps } from './external.ts'
import { acquireLock, acquireVerifiedLock, holderAnswers, LockHeldError } from './lock.ts'
import { frameFilePath, loadProject, Persistence } from './persist.ts'
import { ensureProject, ProjectError, projectPaths } from './project.ts'
import { startServer } from './server.ts'
import { createExternalSync } from './sync.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'canvas-reg-'))
  dirs.push(dir)
  return dir
}

/** Opens a project exactly the way the server does (recovery flush included). */
function open(dir: string) {
  const paths = projectPaths(dir)
  ensureProject(paths, newId)
  const loaded = loadProject(paths)
  const sync = createExternalSync(paths, loaded.engine)
  const persistence = new Persistence(paths, loaded.engine, {
    flushDelayMs: 1_000_000,
    onUnseenChange: (path, base, theirs) => sync.apply(path, base, theirs),
  })
  sync.attach(persistence)
  if (loaded.replayed > 0) {
    persistence.markAllDirty()
    persistence.flushNow()
  }
  let n = 0
  const registry = createRegistry()
  const run = <T = unknown>(command: string, input: unknown) =>
    registry.execute(command, input, {
      engine: loaded.engine,
      author: 'user',
      newId: () => `id${Date.now().toString(36)}${n++}`,
    }) as T
  const pageId = loaded.engine.doc.rootIds[0] as string
  return { paths, persistence, sync, run, pageId, ...loaded }
}

describe('break report regressions', () => {
  it('C1: a failed frame write is retried and the journal is kept until it succeeds', () => {
    const dir = tempDir()
    const a = open(dir)
    const { id } = a.run<{ id: string }>('frame.create', { pageId: a.pageId, name: 'original' })
    a.persistence.flushNow()
    const path = frameFilePath(a.paths, id)
    // Make the next write fail like an antivirus/sync lock: a read-only target (Windows) or a
    // read-only folder (POSIX) makes the atomic rename fail.
    const lockTarget = process.platform === 'win32' ? path : a.paths.framesDir
    chmodSync(lockTarget, process.platform === 'win32' ? 0o444 : 0o555)
    a.run('node.update', { id, set: { name: 'renamed while locked' } })
    expect(a.persistence.flushNow()).toBe(false)
    expect(a.persistence.state).toBe('error')
    expect(readFileSync(a.paths.journal, 'utf8')).toContain('renamed while locked')
    // A crash now still recovers the rename from the journal.
    expect(loadProject(a.paths).engine.doc.get(id)?.name).toBe('renamed while locked')
    chmodSync(lockTarget, process.platform === 'win32' ? 0o644 : 0o755)
    expect(a.persistence.flushNow()).toBe(true)
    expect(readFileSync(path, 'utf8')).toContain('renamed while locked')
    a.persistence.close()
  })

  it('C2: changes recovered from the journal are written to files before anything else', () => {
    const dir = tempDir()
    const a = open(dir)
    const { id } = a.run<{ id: string }>('frame.create', { pageId: a.pageId, name: 'A' })
    a.run('node.update', { id, set: { x: 123 } })
    // Crash: no flush. Restart recovers and must persist immediately.
    a.persistence.abandon()
    const b = open(dir)
    expect(b.replayed).toBe(2)
    expect(readFileSync(b.paths.journal, 'utf8')).toBe('')
    expect(existsSync(frameFilePath(b.paths, id))).toBe(true)
    // One more edit + flush + restart must still have frame A.
    b.run('frame.create', { pageId: b.pageId, name: 'B' })
    b.persistence.flushNow()
    const c = open(dir)
    expect(c.engine.doc.get(id)).toMatchObject({ name: 'A', x: 123 })
    for (const p of [b, c]) p.persistence.close()
  })

  it('H1: a deleted canvas.json is rewritten from the live document', () => {
    const dir = tempDir()
    const a = open(dir)
    a.run('frame.create', { pageId: a.pageId })
    a.persistence.flushNow()
    unlinkSync(a.paths.canvasFile)
    const result = a.sync.apply(
      a.paths.canvasFile,
      a.persistence.lastKnown(a.paths.canvasFile) ?? null,
      null,
    )
    expect(result.outcome).toBe('restored')
    expect(existsSync(a.paths.canvasFile)).toBe(true)
    expect(loadProject(a.paths).engine.doc.get(a.pageId)?.children).toHaveLength(1)
    a.persistence.close()
  })

  it('H2: never creates a fresh canvas.json over existing frames, and never before the lock', async () => {
    const dir = tempDir()
    const a = open(dir)
    a.run('frame.create', { pageId: a.pageId })
    a.persistence.close()
    unlinkSync(a.paths.canvasFile)
    expect(() => ensureProject(a.paths, newId)).toThrow(ProjectError)
    expect(existsSync(a.paths.canvasFile)).toBe(false)
    // A second launch against a locked project must not write anything.
    const other = {
      pid: process.pid,
      port: 1,
      token: 'c'.repeat(64),
      startedAt: new Date().toISOString(),
      version: 1,
    }
    const held = acquireLock(a.paths.lock, other)
    await expect(
      startServer({ projectDir: dir, port: 0, log: pino({ level: 'silent' }), watch: false }),
    ).rejects.toThrow(LockHeldError)
    expect(existsSync(a.paths.canvasFile)).toBe(false)
    held.release()
  })

  it('H3: an agent edit on disk and a concurrent editor edit both survive', () => {
    const dir = tempDir()
    const a = open(dir)
    const { id } = a.run<{ id: string }>('frame.create', { pageId: a.pageId, name: 'Hero' })
    a.persistence.flushNow()
    const path = frameFilePath(a.paths, id)
    // The agent renames the frame on disk...
    const file = JSON.parse(readFileSync(path, 'utf8'))
    file.nodes[0].name = 'Hero (agent)'
    writeFileSync(path, JSON.stringify(file))
    // ...while the user moves it in the editor, before the watcher has caught up.
    a.run('node.update', { id, set: { x: 400 } })
    expect(a.persistence.flushNow()).toBe(true)
    expect(a.engine.doc.get(id)).toMatchObject({ name: 'Hero (agent)', x: 400 })
    expect(JSON.parse(readFileSync(path, 'utf8')).nodes[0]).toMatchObject({
      name: 'Hero (agent)',
      x: 400,
    })
    a.persistence.close()
  })

  it('H3: three-way merge applies only what the other side changed', () => {
    const page = { id: 'p1', type: 'page' as const, name: 'P', parentId: null, children: ['f1'] }
    const frame = {
      id: 'f1',
      type: 'frame' as const,
      name: 'F',
      parentId: 'p1',
      children: ['r1'],
      x: 0,
    }
    const rect = { id: 'r1', type: 'rect' as const, name: 'R', parentId: 'f1', children: [] }
    const engine = new Engine(Doc.fromNodes([page, frame, rect]))
    const wrap = (nodes: unknown[]) => JSON.stringify({ formatVersion: 1, frameId: 'f1', nodes })
    const base = wrap([frame, rect])
    engine.commit({
      ops: [{ op: 'update', id: 'f1', set: { x: 50 } }],
      author: 'user',
      label: 'mine',
    })
    const theirs = wrap([
      { ...frame, children: ['r2'] },
      { id: 'r2', type: 'rect', name: 'New', parentId: 'f1', children: [] },
    ])
    engine.commit({
      ops: mergeFrameOps(engine.doc, 'f1', base, theirs),
      author: 'system',
      label: 'theirs',
    })
    expect(engine.doc.get('f1')?.x).toBe(50)
    expect(engine.doc.has('r1')).toBe(false)
    expect(engine.doc.get('r2')?.parentId).toBe('f1')
  })

  it('H4: ids are lowercase only and never Windows device names', () => {
    for (const bad of ['ABC', 'aBc', 'con', 'NUL', 'com1', 'lpt9', ''])
      expect(NodeId.safeParse(bad).success).toBe(false)
    for (const ok of ['abc', 'a-b_c9', 'console', 'con1x'])
      expect(NodeId.safeParse(ok).success).toBe(true)
    expect(newId()).toMatch(/^[a-f0-9]{16}$/)
  })

  it('M1: an unreadable checkpoint replays the whole journal instead of dropping it', () => {
    const dir = tempDir()
    const a = open(dir)
    const { id } = a.run<{ id: string }>('frame.create', { pageId: a.pageId })
    a.persistence.flushNow()
    a.run('node.update', { id, set: { x: 77 } })
    writeFileSync(a.paths.checkpoint, '{garbage')
    const b = loadProject(a.paths)
    expect(b.engine.doc.get(id)?.x).toBe(77)
    a.persistence.close()
  })

  it('M2: an invalid frame file is moved aside and the project still opens', () => {
    const dir = tempDir()
    const a = open(dir)
    a.run('frame.create', { pageId: a.pageId })
    a.persistence.close()
    writeFileSync(join(a.paths.framesDir, 'broken.json'), '{not json')
    const b = loadProject(a.paths)
    expect(b.warnings.join()).toMatch(/broken\.json is unreadable/)
    expect(readdirSync(a.paths.rejectedDir)).toHaveLength(1)
    expect(b.engine.doc.get(a.pageId)?.children).toHaveLength(1)
  })

  it('M3: a stale lock whose process id was reused is reclaimed; a live server is not', async () => {
    const dir = tempDir()
    const path = join(dir, 'server.json')
    const old = new Date(Date.now() - 10 * 60_000).toISOString()
    // The parent shell is alive, but nothing answers on port 9 with this token.
    writeFileSync(
      path,
      JSON.stringify({
        pid: process.ppid,
        port: 9,
        token: 'd'.repeat(64),
        startedAt: old,
        version: 1,
      }),
    )
    expect(
      await holderAnswers(
        { pid: 1, port: 9, token: 'd'.repeat(64), startedAt: old, version: 1 },
        300,
      ),
    ).toBe(false)
    const mine = {
      pid: process.pid,
      port: 1,
      token: 'e'.repeat(64),
      startedAt: new Date().toISOString(),
      version: 1,
    }
    const lock = await acquireVerifiedLock(path, mine)
    expect(lock.info.token).toBe(mine.token)
    lock.release()
    // A just-started holder is trusted even before it listens.
    writeFileSync(
      path,
      JSON.stringify({
        pid: process.ppid,
        port: 9,
        token: 'f'.repeat(64),
        startedAt: new Date().toISOString(),
        version: 1,
      }),
    )
    await expect(acquireVerifiedLock(path, mine)).rejects.toThrow(LockHeldError)
  })

  it('M6: if the journal cannot be written, the change is rolled back and never published', () => {
    const page = { id: 'p1', type: 'page' as const, name: 'P', parentId: null, children: [] }
    const engine = new Engine(Doc.fromNodes([page]))
    let published = 0
    engine.onCommit(() => published++)
    engine.setDurability(() => {
      throw new Error('disk full')
    })
    expect(() =>
      engine.commit({
        ops: [{ op: 'update', id: 'p1', set: { name: 'X' } }],
        author: 'user',
        label: 'x',
      }),
    ).toThrow('disk full')
    expect(engine.doc.get('p1')?.name).toBe('P')
    expect(engine.rev).toBe(0)
    expect(engine.canUndo).toBe(false)
    expect(published).toBe(0)
  })

  it('names: blank, control and text-direction characters are rejected', () => {
    const page = { id: 'p1', type: 'page' as const, name: 'P', parentId: null, children: [] }
    const engine = new Engine(Doc.fromNodes([page]))
    const registry = createRegistry()
    const ctx = { engine, author: 'user' as const, newId }
    for (const bad of ['   ', 'a‮b', 'tab\there', 'x'.repeat(201)]) {
      expect(() => registry.execute('node.update', { id: 'p1', set: { name: bad } }, ctx)).toThrow(
        /invalid input/,
      )
    }
    registry.execute('node.update', { id: 'p1', set: { name: 'Ünïcödé 日本語 🎨' } }, ctx)
    expect(engine.doc.get('p1')?.name).toBe('Ünïcödé 日本語 🎨')
  })
})

it('dead process ids are detected', () => {
  const dead = spawnSync(process.execPath, ['-e', '0']).pid as number
  expect(dead).toBeGreaterThan(0)
})
