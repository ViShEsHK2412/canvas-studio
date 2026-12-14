// Phase 3 acceptance through the official MCP SDK client: A3 (create), A15 (modify), A16 (others intact).
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkScripts } from './objects/check.ts'
import { startServer } from './server.ts'

type Started = Awaited<ReturnType<typeof startServer>>
let srv: Started
let dir: string
let client: Client
const port = 4400 + Math.floor(Math.random() * 400)

// biome-ignore lint/suspicious/noExplicitAny: tool results are loosely typed JSON
const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const r = await client.callTool({ name, arguments: args })
  const first = r.content[0]
  const body = first && first.type === 'text' ? JSON.parse(first.text) : null
  return { ...body, isError: !!r.isError, raw: r }
}

const hashTree = (root: string) => {
  const out: Record<string, string> = {}
  const walk = (d: string, rel: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p, `${rel}${e.name}/`)
      else out[`${rel}${e.name}`] = createHash('md5').update(readFileSync(p)).digest('hex')
    }
  }
  walk(root, '')
  return out
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-mcp-'))
  srv = await startServer({ workspaceDir: dir, port, thumbnails: false })
  client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
})

afterAll(async () => {
  await client?.close()
  await srv?.stop()
  rmSync(dir, { recursive: true, force: true })
})

const card = (label: string) => ({
  'index.html': `<!doctype html><link rel="stylesheet" href="styles.css"><div class="card">${label}</div>`,
  'styles.css': '.card { padding: 32px; color: #111; }\n',
})

describe('mcp', () => {
  it('lists the eleven tools and sends instructions', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'arrange',
        'capture',
        'check_spacing',
        'create_objects',
        'delete_objects',
        'get_comments',
        'get_object',
        'get_workspace',
        'report_skill',
        'resolve_comment',
        'update_object',
      ].sort(),
    )
    expect(client.getInstructions()).toContain('get_workspace')
  })

  it('A3: creates a named round of objects, all or nothing', async () => {
    const r = await call('create_objects', {
      round: { name: 'Pricing card variants', prompt: '5 variants of a pricing card' },
      objects: [1, 2, 3, 4, 5].map((n) => ({
        name: `Card ${n}`,
        files: card(`Plan ${n}`),
        viewport: { width: 480, height: 360 },
      })),
    })
    expect(r.isError).toBe(false)
    expect(r.objects).toHaveLength(5)
    const ws = await call('get_workspace')
    expect(ws.rounds).toHaveLength(1)
    expect(ws.rounds[0].name).toBe('Pricing card variants')
    expect(ws.rounds[0].objects).toHaveLength(5)
    expect(ws.objects[0]).toMatchObject({ width: 480, height: 360, revision: 1 })

    // A bad path in one object means none are created.
    const bad = await call('create_objects', {
      round: { name: 'Broken' },
      objects: [
        { name: 'ok', files: card('ok') },
        { name: 'bad', files: { 'index.html': 'x', '../escape.txt': 'x' } },
      ],
    })
    expect(bad.isError).toBe(true)
    expect(bad.error).toBe('invalid')
    expect((await call('get_workspace')).objects).toHaveLength(5)
  })

  it('A15 + A16: edits the selected object only, with a revision check', async () => {
    const ws = await call('get_workspace')
    const target = ws.objects[2].id
    const others = ws.objects.filter((o: { id: string }) => o.id !== target)
    const before = Object.fromEntries(
      others.map((o: { id: string }) => [o.id, hashTree(join(dir, 'objects', o.id))]),
    )
    // The app reports the selection.
    srv.session.selection = [target]
    expect((await call('get_workspace')).selection).toEqual([target])

    const o = await call('get_object', { id: target })
    expect(o.files['styles.css']).toContain('padding: 32px')
    const up = await call('update_object', {
      id: target,
      base_revision: o.revision,
      edits: [{ file: 'styles.css', old_text: 'padding: 32px', new_text: 'padding: 16px' }],
    })
    expect(up).toMatchObject({ isError: false, revision: 2, changed: ['styles.css'] })
    expect(readFileSync(join(dir, 'objects', target, 'styles.css'), 'utf8')).toContain('16px')

    const after = await call('get_workspace')
    for (const x of others) {
      expect(hashTree(join(dir, 'objects', x.id))).toEqual(before[x.id])
      expect(after.objects.find((y: { id: string }) => y.id === x.id).revision).toBe(1)
    }

    // Stale revision: refused, current files returned, nothing written.
    const stale = await call('update_object', {
      id: target,
      base_revision: 1,
      files: { 'styles.css': 'clobber' },
    })
    expect(stale.isError).toBe(true)
    expect(stale.error).toBe('conflict')
    expect(stale.detail.revision).toBe(2)
    expect(readFileSync(join(dir, 'objects', target, 'styles.css'), 'utf8')).toContain('16px')

    // Ambiguous and missing edits are refused with a hint; all-or-nothing.
    const amb = await call('update_object', {
      id: target,
      base_revision: 2,
      edits: [
        { file: 'styles.css', old_text: '16px', new_text: '8px' },
        { file: 'styles.css', old_text: 'nope', new_text: 'x' },
      ],
    })
    expect(amb.error).toBe('edit_not_found')
    expect(readFileSync(join(dir, 'objects', target, 'styles.css'), 'utf8')).toContain('16px')
  })

  it('warns about a script that does not parse', async () => {
    const ws = await call('get_workspace')
    const id = ws.objects[0].id
    const up = await call('update_object', {
      id,
      base_revision: 1,
      files: { 'script.js': 'function (' },
    })
    expect(up.isError).toBe(false)
    expect(up.warnings[0]).toContain('script.js')
  })

  it('arranges without touching files, deletes to the trash', async () => {
    const ws = await call('get_workspace')
    const id = ws.objects[1].id
    const files = hashTree(join(dir, 'objects', id))
    expect((await call('arrange', { moves: [{ id, x: 5000, y: 10 }] })).ok).toBe(true)
    const moved = (await call('get_workspace')).objects.find((o: { id: string }) => o.id === id)
    expect(moved).toMatchObject({ x: 5000, y: 10, revision: 1 })
    expect(hashTree(join(dir, 'objects', id))).toEqual(files)
    expect((await call('arrange', { reflow_round: ws.rounds[0].id })).ok).toBe(true)

    expect((await call('delete_objects', { ids: [id] })).trashed).toEqual([id])
    expect((await call('get_workspace')).objects).toHaveLength(4)
    const missing = await call('get_object', { id })
    expect(missing.error).toBe('not_found')
  })

  it('refuses a web page origin', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        origin: `http://object-001.obj.localhost:${port}`,
        'content-type': 'application/json',
      },
      body: '{}',
    })
    expect(r.status).toBe(403)
  })
})

describe('checkScripts', () => {
  it('flags classic syntax errors, ignores module syntax and non-JS', () => {
    expect(checkScripts({ 'script.js': 'let a = ;' })).toHaveLength(1)
    expect(checkScripts({ 'script.js': 'import x from "./y.js"; x()' })).toHaveLength(0)
    expect(
      checkScripts({
        'index.html':
          '<script>ok()</script><script type="application/json">{</script><script>if (</script>',
      }),
    ).toEqual([expect.stringContaining('#3')])
  })
})
