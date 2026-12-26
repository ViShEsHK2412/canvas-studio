// Phase 3 acceptance through the official MCP SDK client: A3 (create), A15 (modify), A16 (others intact).
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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

/** One object through update_objects, its result merged up like the old single-object answer. */
// biome-ignore lint/suspicious/noExplicitAny: tool results are loosely typed JSON
const update = async (u: Record<string, unknown>): Promise<any> => {
  const r = await call('update_objects', { updates: [u] })
  return r.results ? { ...r, ...r.results[0] } : r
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
  it('lists the tools, most used first, with compact complete descriptions', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual([
      'get_workspace',
      'get_object',
      'update_objects',
      'set_style',
      'create_objects',
      'capture',
      'find',
      'inspect',
      'arrange',
      'delete_objects',
      'comments',
      'guide',
      'report_skill',
    ])
    for (const t of tools) {
      const d = t.description ?? ''
      expect(d.length, t.name).toBeGreaterThan(60)
      expect(d.length, t.name).toBeLessThanOrEqual(500)
      // Every parameter carries its own description in the schema.
      const props = (t.inputSchema.properties ?? {}) as Record<string, { description?: string }>
      for (const [k, v] of Object.entries(props))
        expect(v.description, `${t.name}.${k}`).toBeTruthy()
    }
    expect(client.getInstructions()).toContain('get_workspace')
  })

  it('descriptions name only real tools, parameters and values', async () => {
    const { tools } = await client.listTools()
    const known = new Set(tools.map((t) => t.name))
    const collect = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const n = node as Record<string, unknown>
      for (const k of Object.keys((n.properties as object) ?? {})) known.add(k)
      for (const v of (n.enum as unknown[]) ?? []) known.add(String(v))
      for (const child of Object.values(n)) collect(child)
    }
    for (const t of tools) collect(t.inputSchema)
    for (const t of tools) {
      const text = `${t.description} ${JSON.stringify(t.inputSchema)}`
      for (const word of text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])
        expect(known.has(word), `${t.name} mentions ${word}`).toBe(true)
    }
  })

  it('every failure says what to do next', async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['get_object', { id: 'object-999' }, 'not_found'],
      [
        'create_objects',
        { round: { id: 'round-999' }, objects: [{ name: 'x', files: { 'index.html': '' } }] },
        'not_found',
      ],
      [
        'create_objects',
        { round: { name: 'r' }, objects: [{ name: 'x', files: { 'a.css': '' } }] },
        'invalid',
      ],
      ['arrange', {}, 'invalid'],
      ['capture', {}, 'invalid'],
    ]
    for (const [tool, args, code] of cases) {
      const r = await call(tool, args)
      expect(r.isError, tool).toBe(true)
      expect(r.error, tool).toBe(code)
      expect(typeof r.fix, tool).toBe('string')
      expect(r.fix.length, tool).toBeGreaterThan(10)
    }
    // A bad id in a resolve list fails that item alone, with its own fix.
    const c = await call('comments', { resolve: [{ id: 'comment-999', note: 'x' }] })
    expect(c.resolved[0]).toMatchObject({
      id: 'comment-999',
      error: expect.stringContaining('No comment'),
    })
    expect(c.resolved[0].fix).toContain('comments')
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
    const ws = await call('get_workspace', { layout: true })
    expect(ws.rounds).toHaveLength(1)
    expect(ws.rounds[0].name).toBe('Pricing card variants')
    expect(ws.rounds[0].count).toBe(5)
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
    const up = await update({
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
    const stale = await update({
      id: target,
      base_revision: 1,
      files: { 'styles.css': 'clobber' },
    })
    expect(stale.isError).toBe(true)
    expect(stale.error).toBe('conflict')
    expect(stale.detail.revision).toBe(2)
    expect(stale.fix).toContain('base_revision')
    expect(readFileSync(join(dir, 'objects', target, 'styles.css'), 'utf8')).toContain('16px')

    // Ambiguous and missing edits are refused with a hint; all-or-nothing.
    const amb = await update({
      id: target,
      base_revision: 2,
      edits: [
        { file: 'styles.css', old_text: '16px', new_text: '8px' },
        { file: 'styles.css', old_text: 'nope', new_text: 'x' },
      ],
    })
    expect(amb.error).toBe('edit_not_found')
    expect(amb.fix).toContain('get_object')
    expect(readFileSync(join(dir, 'objects', target, 'styles.css'), 'utf8')).toContain('16px')
  })

  it('warns about a script that does not parse', async () => {
    const ws = await call('get_workspace')
    const id = ws.objects[0].id
    const up = await update({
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
    const moved = (await call('get_workspace', { layout: true })).objects.find(
      (o: { id: string }) => o.id === id,
    )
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

  it('logs every tool call with its size, time and error code', () => {
    const lines = readFileSync(join(dir, '.canvas', 'mcp-calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
    const recs = lines.map((l) => JSON.parse(l))
    expect(recs.length).toBeGreaterThan(8)
    for (const r of recs) {
      expect(typeof r.tool).toBe('string')
      expect(r.ms).toBeGreaterThanOrEqual(0)
      expect(r.out).toBeGreaterThan(0)
    }
    const created = recs.find((r) => r.tool === 'create_objects' && !r.err)
    expect(created.in).toBeGreaterThan(500)
    expect(recs.some((r) => r.tool === 'get_object' && r.err === 'not_found')).toBe(true)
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

describe('step 3: writes that move less text', () => {
  let src: string
  const disk = (id: string, f: string) => readFileSync(join(dir, 'objects', id, f), 'utf8')

  beforeAll(async () => {
    const r = await call('create_objects', {
      round: { name: 'Step 3 source' },
      objects: [{ name: 'Source', files: card('Src'), viewport: { width: 480, height: 360 } }],
    })
    src = r.objects[0].id
    mkdirSync(join(dir, 'objects', src, 'assets'), { recursive: true })
    writeFileSync(
      join(dir, 'objects', src, 'assets', 'dot.png'),
      Buffer.from([137, 80, 78, 71, 1, 2, 3]),
    )
  })

  it('makes variants from an object with edits; files and assets are copied on the server', async () => {
    const r = await call('create_objects', {
      round: { name: 'Variants' },
      objects: [
        {
          name: 'Tight',
          from: src,
          edits: [{ file: 'styles.css', old_text: '32px', new_text: '8px' }],
        },
        { name: 'Swap', from: src, files: { 'index.html': '<p>new</p>', 'styles.css': null } },
      ],
    })
    expect(r.isError).toBe(false)
    const [a, b] = r.objects.map((o: { id: string }) => o.id)
    expect(disk(a, 'styles.css')).toContain('padding: 8px')
    expect(disk(a, 'index.html')).toBe(disk(src, 'index.html'))
    expect(readFileSync(join(dir, 'objects', a, 'assets', 'dot.png'))).toEqual(
      readFileSync(join(dir, 'objects', src, 'assets', 'dot.png')),
    )
    expect(disk(b, 'index.html')).toBe('<p>new</p>')
    expect(existsSync(join(dir, 'objects', b, 'styles.css'))).toBe(false)
    expect((await call('get_object', { id: a })).viewport).toEqual({ width: 480, height: 360 })
    expect(disk(src, 'styles.css')).toContain('padding: 32px')
  })

  it('refuses a bad edit on a copy, names the item, and creates nothing', async () => {
    const before = (await call('get_workspace')).objects.length
    const r = await call('create_objects', {
      round: { name: 'Bad' },
      objects: [
        { name: 'ok', from: src },
        {
          name: 'bad',
          from: src,
          edits: [{ file: 'styles.css', old_text: 'nope', new_text: 'x' }],
        },
      ],
    })
    expect(r).toMatchObject({ isError: true, error: 'edit_not_found' })
    expect(r.message).toMatch(/^objects\[1\]/)
    expect(r.fix).toContain('get_object')
    const ws = await call('get_workspace')
    expect(ws.objects.length).toBe(before)
    expect(ws.rounds.some((x: { name: string }) => x.name === 'Bad')).toBe(false)
  })

  it('updates several objects at once, all or nothing', async () => {
    const r = await call('create_objects', {
      round: { name: 'Batch' },
      objects: [1, 2].map((n) => ({ name: `B${n}`, from: src })),
    })
    const [a, b] = r.objects.map((o: { id: string }) => o.id)
    const edit = [{ file: 'styles.css', old_text: '#111', new_text: '#222' }]
    // One stale revision: nothing is written to either.
    const bad = await call('update_objects', {
      updates: [
        { id: a, base_revision: 1, edits: edit },
        { id: b, base_revision: 7, edits: edit },
      ],
    })
    expect(bad).toMatchObject({ isError: true, error: 'conflict' })
    expect(bad.message).toContain(b)
    expect(disk(a, 'styles.css')).toContain('#111')
    const twice = await call('update_objects', {
      updates: [
        { id: a, base_revision: 1, edits: edit },
        { id: a, base_revision: 1, name: 'x' },
      ],
    })
    expect(twice).toMatchObject({ isError: true, error: 'invalid' })
    const ok = await call('update_objects', {
      updates: [
        { id: a, base_revision: 1, edits: edit },
        { id: b, base_revision: 1, edits: edit, name: 'B2 dark' },
      ],
    })
    expect(ok.results).toEqual([
      { id: a, revision: 2, changed: ['styles.css'] },
      { id: b, revision: 2, changed: ['styles.css'] },
    ])
    expect(disk(b, 'styles.css')).toContain('#222')
    expect((await call('get_object', { id: b })).name).toBe('B2 dark')
  })

  it('set_style changes a rule by selector, adds one, and checks a given revision', async () => {
    const rev = (await call('get_object', { id: src })).revision
    const r = await call('set_style', { id: src, selector: '.card', set: { padding: '24px' } })
    expect(r).toMatchObject({ isError: false, revision: rev + 1, rule: 'styles.css:1' })
    expect(disk(src, 'styles.css')).toBe('.card { padding: 24px; color: #111; }\n')
    const add = await call('set_style', {
      id: src,
      selector: '.card:hover',
      media: '(hover: hover)',
      set: { color: '#000' },
      base_revision: rev + 1,
    })
    expect(add).toMatchObject({ revision: rev + 2, created: true })
    expect(disk(src, 'styles.css')).toMatch(
      /@media \(hover: hover\) \{\s*\.card:hover \{\s*color: #000;?\s*\}/,
    )
    const stale = await call('set_style', {
      id: src,
      selector: '.card',
      set: { color: 'red' },
      base_revision: 1,
    })
    expect(stale.error).toBe('conflict')
    const same = await call('set_style', { id: src, selector: '.card', set: { padding: '24px' } })
    expect(same).toMatchObject({ revision: rev + 2, changed: [] })
    const none = await call('create_objects', {
      round: { name: 'No css' },
      objects: [{ name: 'plain', files: { 'index.html': '<p>x</p>' } }],
    })
    const miss = await call('set_style', {
      id: none.objects[0].id,
      selector: 'p',
      set: { color: 'red' },
    })
    expect(miss).toMatchObject({ isError: true, error: 'invalid' })
    expect(miss.fix).toContain('styles.css')
  })
})

describe('step 4: find your way without reading everything', () => {
  it('get_workspace lists rounds only on a big canvas and narrows by round, query, scope and since', async () => {
    const start = new Date().toISOString()
    for (let r = 0; r < 7; r++)
      await call('create_objects', {
        round: { name: r === 3 ? 'Pricing ideas' : `Filler ${r}` },
        objects: Array.from({ length: 10 }, (_, i) => ({
          name: `Tile ${r}-${i}`,
          files: { 'index.html': `<p>${r}-${i}</p>` },
        })),
      })
    const all = await call('get_workspace')
    expect(all.rounds.length).toBeGreaterThanOrEqual(7)
    expect(all.rounds[0]).toHaveProperty('count')
    expect(all.not_listed).toBeGreaterThan(60)
    expect(all.narrow).toContain('round')
    expect(all.objects.every((o: Record<string, unknown>) => !('x' in o))).toBe(true)

    const q = await call('get_workspace', { query: 'pricing ideas' })
    const pricing = q.rounds.find((r: { name: string }) => r.name === 'Pricing ideas')
    expect(pricing.count).toBe(10)
    expect(q.objects).toHaveLength(10)
    expect(q.not_listed).toBeUndefined()

    const one = await call('get_workspace', { round: pricing.id, layout: true })
    expect(one.rounds).toHaveLength(1)
    expect(one.objects[0]).toHaveProperty('x')

    const target = one.objects[0].id
    srv.session.selection = [target]
    expect(
      (await call('get_workspace', { scope: 'selection' })).objects.map(
        (o: { id: string }) => o.id,
      ),
    ).toEqual([target])
    srv.session.selection = []

    const later = new Date().toISOString()
    await update({ id: target, base_revision: 1, files: { 'index.html': '<p>changed</p>' } })
    const since = await call('get_workspace', { since: later })
    expect(since.objects.map((o: { id: string }) => o.id)).toEqual([target])
    expect((await call('get_workspace', { since: start })).objects.length).toBeGreaterThan(60)

    expect((await call('get_workspace', { since: 'yesterday' })).error).toBe('invalid')
    expect((await call('get_workspace', { round: 'round-999' })).error).toBe('not_found')
  }, 20_000) // 70 objects, each written to disk for real

  it('get_object outline lists files and CSS rules without contents', async () => {
    const r = await call('create_objects', {
      round: { name: 'Outline' },
      objects: [
        {
          name: 'Card',
          files: {
            'index.html': '<link rel="stylesheet" href="styles.css"><div class="card"></div>',
            'styles.css':
              '.card {\n  padding: 8px;\n}\n\n@media (max-width: 600px) {\n  .card .t { color: red; }\n}\n',
          },
        },
      ],
    })
    const o = await call('get_object', { id: r.objects[0].id, outline: true })
    expect(o.files).toEqual([
      { path: 'index.html', bytes: 65, lines: 1 },
      { path: 'styles.css', bytes: 84, lines: 8 },
    ])
    expect(o.css['styles.css']).toEqual([
      ['.card', 1],
      ['@media (max-width: 600px) .card .t', 6],
    ])
    expect(JSON.stringify(o)).not.toContain('padding')
  })

  it('find counts matches per object and lists hits as file:line', async () => {
    await call('create_objects', {
      round: { name: 'Find' },
      objects: [1, 2].map((n) => ({
        name: `Btn ${n}`,
        files: {
          'index.html':
            '<link rel="stylesheet" href="styles.css"><button class="btn--primary">Go</button>',
          'styles.css': `.btn--primary {\n  background: #2F5BEA;\n}\n.x { color: #2f5bea; }`,
        },
      })),
    })
    const r = await call('find', { query: '#2f5bea', in: 'css' })
    expect(r.objects).toBe(2)
    expect(r.hits).toBe(4)
    expect(r.first[0]).toMatchObject({ at: 'styles.css:2', line: 'background: #2F5BEA;' })
    const few = await call('find', { query: 'btn--primary', max: 1 })
    expect(few.first).toHaveLength(1)
    expect(few.more).toBe(3)
  })

  it('get_object reads line ranges', async () => {
    const r = await call('create_objects', {
      round: { name: 'Ranges' },
      objects: [{ name: 'Lines', files: { 'index.html': 'a\nb\nc\nd' } }],
    })
    const o = await call('get_object', { id: r.objects[0].id, files: ['index.html:2-3'] })
    expect(o.files).toEqual({ 'index.html:2-3': 'b\nc' })
  })
})

describe('step 6: what the user is looking at and just did', () => {
  const app = (path: string, body: unknown, method = 'POST') =>
    fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: srv.appCookie() },
      body: JSON.stringify(body),
    }).then((r) => r.json())

  it('describes the selection in full, reports user actions once, and marks overloaded CSS', async () => {
    await call('get_workspace') // move the activity cursor past earlier tests
    const made = await call('create_objects', {
      round: { name: 'Step six' },
      objects: [
        {
          name: 'Six',
          viewport: { width: 300, height: 200 },
          files: {
            'index.html':
              '<!doctype html><link rel="stylesheet" href="styles.css"><p class="t">x</p>',
            'styles.css':
              '.t { color: red; padding: 4px }\n.box .t { color: blue; padding-top: 8px }\n',
          },
        },
      ],
    })
    const id = made.objects[0].id
    const o = await call('get_object', { id })
    // The user edits in the app, selects the object and picks the paragraph.
    await app(
      `objects/${id}`,
      {
        baseRevision: o.revision,
        files: { 'styles.css': `${o.files['styles.css']}` + '/* x */\n' },
      },
      'PUT',
    )
    await app('session', { selection: [id], visible: [id] })
    await app('picked', {
      object: id,
      name: 'p.t',
      path: 'p.t',
      rules: [
        { file: 'styles.css', line: 1, selector: '.t' },
        { file: 'styles.css', line: 2, selector: '.box .t' },
      ],
    })

    const w = await call('get_workspace')
    expect(w.user_did).toEqual([
      `edited ${id} (Six): styles.css`,
      `selected ${id} (Six)`,
      `picked p.t in ${id} (Six)`,
    ])
    expect(w.selected[0]).toMatchObject({
      id,
      name: 'Six',
      viewport: '300×200',
      last_edit_by: 'user',
    })
    expect(w.selected[0].files).toContainEqual(expect.stringMatching(/^styles\.css \d+b$/))
    expect(w.picked.rules[0].decls).toEqual(['color: red [overloaded]', 'padding: 4px'])
    expect(w.picked.rules[1].decls).toEqual(['color: blue', 'padding-top: 8px'])
    // Reported once: the next look has nothing new.
    expect((await call('get_workspace')).user_did).toBeUndefined()
    // The agent's own edits are never reported as the user's.
    await call('set_style', { id, selector: '.t', set: { margin: '0' } })
    expect((await call('get_workspace')).user_did).toBeUndefined()
    await app('session', { selection: [], visible: [] })
  })

  it('says which design is open in full screen and at what width (planning 24b 4d)', async () => {
    const made = await call('create_objects', {
      round: { name: 'Full' },
      objects: [
        { name: 'A', files: { 'index.html': '<p>a</p>' } },
        { name: 'B', files: { 'index.html': '<p>b</p>' } },
      ],
    })
    const [a, b] = made.objects.map((o: { id: string }) => o.id)
    // On the canvas: no field, so normal calls don't grow.
    await app('session', { selection: [a], visible: [a, b] })
    let w = await call('get_workspace')
    expect(w.full_screen).toBeUndefined()
    expect(w.visible).toEqual([a, b])
    // In full screen at a phone width: that design is all that's in view.
    await app('session', {
      selection: [b],
      visible: [a, b],
      full: { id: b, width: 390.4, height: 844 },
    })
    w = await call('get_workspace')
    expect(w.full_screen).toMatchObject({ id: b, width: 390, height: 844 })
    expect(w.full_screen.note).toMatch(/media query/)
    expect(w.visible).toEqual([b])
    // Garbage is ignored, not trusted.
    await app('session', { selection: [], visible: [a], full: { id: b, width: -1, height: 10 } })
    w = await call('get_workspace')
    expect(w.full_screen).toBeUndefined()
    expect(w.visible).toEqual([a])
    await app('session', { selection: [], visible: [] })
  })
})

describe("step 8: guidance on demand and the user's taste", () => {
  const app = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: srv.appCookie() },
      body: JSON.stringify(body),
    }).then((r) => r.json())

  it('keeps the instructions short and serves each topic', async () => {
    const { INSTRUCTIONS } = await import('./mcp.ts')
    expect(INSTRUCTIONS.length).toBeLessThan(1500)
    for (const topic of ['design', 'build', 'edit', 'comments', 'flow', 'review']) {
      const r = await client.callTool({ name: 'guide', arguments: { topic } })
      const t = (r.content as { text: string }[])[0]?.text ?? ''
      expect(t.length, topic).toBeGreaterThan(200)
    }
    const review = await client.callTool({ name: 'guide', arguments: { topic: 'review' } })
    // Read before every new design, so it stays short.
    const design = await client.callTool({ name: 'guide', arguments: { topic: 'design' } })
    expect((design.content as { text: string }[])[0]?.text.length).toBeLessThan(2000)
    expect((review.content as { text: string }[])[0]?.text).toContain('separate agent')
  })

  it("keeps a round's brief and says what it could not check", async () => {
    const made = await call('create_objects', {
      round: { name: 'Briefed', brief: { must: ['button "Upgrade"', '  ', 'feels calm'] } },
      objects: [{ name: 'A', files: { 'index.html': '<button>Upgrade</button>' } }],
    })
    // This server has no renderer: it says so rather than passing the item.
    expect(made.brief).toEqual({
      missing: [],
      unchecked: [made.objects[0].id],
      for_review: ['feels calm'],
    })
    const ws = await call('get_workspace', { round: made.round })
    expect(ws.rounds[0].brief).toEqual({ must: ['button "Upgrade"', 'feels calm'] })
  })

  it('learns which variants the user kept when they delete the others', async () => {
    const made = await call('create_objects', {
      round: { name: 'Taste round', prompt: 'three hero headers' },
      objects: ['Bold', 'Quiet', 'Playful'].map((name) => ({
        name,
        files: { 'index.html': `<!doctype html><h1>${name}</h1>` },
      })),
    })
    const [bold, quiet, playful] = made.objects.map((o: { id: string }) => o.id)
    await app('objects/delete', { ids: [bold, playful] })
    const r = await client.callTool({ name: 'guide', arguments: { topic: 'taste' } })
    const t = (r.content as { text: string }[])[0]?.text ?? ''
    expect(t).toContain(
      '"Taste round" (asked: three hero headers): kept Quiet; deleted Bold, Playful',
    )
    // The agent deleting objects is not the user's choice.
    await call('delete_objects', { ids: [quiet] })
    const again = await client.callTool({ name: 'guide', arguments: { topic: 'taste' } })
    expect(
      ((again.content as { text: string }[])[0]?.text.match(/Taste round/g) ?? []).length,
    ).toBe(1)
  })
})

describe('step 9: fewer tools, undo, retry hints, a stable tool list', () => {
  it('lists the same tools byte for byte on every connection, each with its hints', async () => {
    const other = new Client({ name: 'test2', version: '1.0.0' })
    await other.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
    const a = JSON.stringify((await client.listTools()).tools)
    const b = JSON.stringify((await other.listTools()).tools)
    await other.close()
    expect(b).toBe(a)
    for (const t of (await client.listTools()).tools) {
      const h = t.annotations ?? {}
      expect(h.readOnlyHint === true || h.destructiveHint !== undefined, t.name).toBe(true)
    }
  })

  it('undoes an edit by restoring an earlier version', async () => {
    const made = await call('create_objects', {
      round: { name: 'Undo' },
      objects: [{ name: 'U', files: card('first') }],
    })
    const id = made.objects[0].id
    const o = await call('get_object', { id })
    await update({
      id,
      base_revision: o.revision,
      edits: [{ file: 'index.html', old_text: 'first', new_text: 'second' }],
    })
    const h = await call('get_object', { id, history: true })
    expect(h.versions.length).toBeGreaterThanOrEqual(2)
    const firstVersion = h.versions.at(-1).n
    const mixed = await call('update_objects', {
      updates: [{ id, base_revision: h.revision, restore_version: firstVersion, name: 'x' }],
    })
    expect(mixed.error).toBe('invalid')
    expect(mixed.retry).toBe('no: change the call first')
    const r = await update({ id, base_revision: h.revision, restore_version: firstVersion })
    expect(r.revision).toBeGreaterThan(h.revision)
    expect((await call('get_object', { id, files: ['index.html'] })).files['index.html']).toContain(
      'first',
    )
    // A stale revision says to re-read before retrying.
    const stale = await update({
      id,
      base_revision: 1,
      edits: [{ file: 'index.html', old_text: 'first', new_text: 'third' }],
    })
    expect(stale.retry).toBe('after re-reading the object')
  })
})

describe('planning 20: design lint on every write', () => {
  it('knows the screens of the round a link can lead to', async () => {
    const page = (body: string) => ({ 'index.html': `<!doctype html>${body}` })
    const r = await call('create_objects', {
      round: { name: 'Flow' },
      objects: [
        { name: 'Sign in', files: page('<form data-go="Dashboard"><button>Go</button></form>') },
        { name: 'Dashboard', files: page('<button data-go="Settings">Settings</button>') },
      ],
    })
    const links = (o: { lint?: { first: { rule: string; text: string }[] } }) =>
      (o.lint?.first ?? []).filter((f) => f.rule === 'broken-link').map((f) => f.text)
    expect(r.objects.map(links)).toEqual([[], ['data-go="Settings"']])
  })

  it('reports lint on create, then only what each edit added or fixed', async () => {
    const made = await call('create_objects', {
      round: { name: 'Lint' },
      objects: [
        {
          name: 'L',
          files: {
            'index.html':
              '<!doctype html><link rel="stylesheet" href="styles.css"><div class="c">x</div>',
            'styles.css':
              // Two roles share the colour, so which one is the agent's choice: not autofixed.
              ':root { --color-line: #111; --color-ink: #111; --space-4: 16px; }\n.c { color: #111; padding: 16px; }\n',
          },
        },
      ],
    })
    const o = made.objects[0]
    expect(o.lint.count).toBe(1)
    expect(o.lint.first[0].fix).toContain('var(--color-ink)')
    const fixed = await update({
      id: o.id,
      base_revision: 1,
      edits: [
        {
          file: 'styles.css',
          old_text: 'color: #111;',
          new_text: 'color: var(--color-ink); margin: 13px;',
        },
      ],
    })
    expect(fixed.lint.fixed).toBe(1)
    expect(fixed.lint.new.map((f: { rule: string }) => f.rule)).toEqual(['no-off-scale'])
    expect(fixed.lint.remaining).toBe(1)
    const styled = await call('set_style', {
      id: o.id,
      selector: '.c',
      set: { transition: 'all 200ms' },
    })
    expect(styled.lint.new.map((f: { rule: string }) => f.rule).sort()).toEqual([
      'reduced-motion',
      'transition-all',
    ])
    // A variant repeats none of its source's findings, only what its edits added.
    const variants = await call('create_objects', {
      round: { name: 'Lint variants' },
      objects: [
        { name: 'Same', from: o.id },
        {
          name: 'Worse',
          from: o.id,
          edits: [
            {
              file: 'styles.css',
              old_text: 'padding: 16px;',
              new_text: 'padding: 16px; color: #abcdef;',
            },
          ],
        },
      ],
    })
    expect(variants.objects[0].lint).toBeUndefined()
    expect(variants.objects[1].lint.new.map((f: { rule: string }) => f.rule)).toEqual([
      'no-raw-colors',
    ])
    // An edit that changes nothing lint sees says nothing about lint.
    const quiet = await update({
      id: o.id,
      base_revision: styled.revision,
      edits: [{ file: 'index.html', old_text: '>x<', new_text: '>y<' }],
    })
    expect(quiet.lint).toBeUndefined()
  })

  it('fixes mechanical findings itself, as a version of their own, but never in an undo', async () => {
    const made = await call('create_objects', {
      round: { name: 'Autofix' },
      objects: [
        {
          name: 'A',
          files: {
            'index.html':
              '<!doctype html><link rel="stylesheet" href="styles.css"><p class="c">x</p>',
            'styles.css': ':root { --ink: #222; }\n.c { color: #222; }\n',
          },
        },
      ],
    })
    const o = made.objects[0]
    expect(o).toMatchObject({
      revision: 2,
      autofixed: [{ at: 'styles.css:2', from: 'color: #222', to: 'var(--ink)' }],
    })
    expect(o.lint).toBeUndefined()
    const css = async () => (await call('get_object', { id: o.id })).files['styles.css']
    expect(await css()).toContain('.c { color: var(--ink); }')
    // The revision in the answer is the one to send next.
    const back = await update({ id: o.id, base_revision: o.revision, restore_version: 1 })
    expect(back.autofixed).toBeUndefined()
    expect(await css()).toContain('.c { color: #222; }')
  })
})
