// "Use this one" (planning 17 C7): a handoff is a comment sent in its own batch, with a file the
// agent reads; once built, the route is measured against the design.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compareFacts, type Fact, handoffMarkdown } from './handoff.ts'
import { startServer } from './server.ts'

let srv: Awaited<ReturnType<typeof startServer>>
let dir: string
let client: Client
const port = 5900 + Math.floor(Math.random() * 300)
const base = `http://127.0.0.1:${port}`

// biome-ignore lint/suspicious/noExplicitAny: JSON bodies
const api = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: srv.appCookie() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: r.status, ...((await r.json()) as object) }
}
// biome-ignore lint/suspicious/noExplicitAny: tool results
const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const r = await client.callTool({ name, arguments: args })
  const first = (r.content as { type: string; text?: string }[]).find((c) => c.type === 'text')
  return {
    r,
    text: (r.content as { type: string; text?: string }[]).map((c) => c.text ?? ''),
    json: (() => {
      try {
        return JSON.parse(first?.text ?? '')
      } catch {
        return null
      }
    })(),
  }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-handoff-'))
  srv = await startServer({ workspaceDir: dir, port, thumbnails: false })
  srv.store.createObjects(
    {
      round: { name: 'Settings', brief: { must: ['button "Save"'] } },
      objects: [
        {
          name: 'F · Quiet',
          files: { 'index.html': '<h1>Settings</h1><button class="save">Save</button>' },
        },
        { name: 'Settings now', live: { route: '/settings' } },
      ],
    },
    'agent',
  )
  client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
})

afterAll(async () => {
  await client?.close()
  await srv?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('handoff', () => {
  it('sends the variant in its own batch with a file, and leaves drafts alone', async () => {
    const draft = await api('/api/comments', 'POST', {
      target: { kind: 'object', object: 'object-001' },
      text: 'Tighter rows',
    })
    const h = await api('/api/handoffs', 'POST', { object: 'object-001' })
    expect(h.status).toBe('sent')
    expect(h.handoff.route).toBe('/settings')
    expect(h.delivery).toBe('sent')
    const md = readFileSync(join(srv.store.canvasDir, h.handoff.file), 'utf8')
    expect(md).toContain('# Build F · Quiet (object-001)')
    expect(md).toContain('/settings')
    expect(md).toContain('button "Save"')
    expect(md).toContain('<button class="save">Save</button>')
    const { comments } = await api('/api/comments')
    expect(comments.find((c: { id: string }) => c.id === draft.id).status).toBe('draft')
    // One open handoff per object.
    expect((await api('/api/handoffs', 'POST', { object: 'object-001' })).status).toBe(409)
    // A live screen is built already.
    expect((await api('/api/handoffs', 'POST', { object: 'object-002' })).status).toBe(400)
    const prompt = await api(`/api/handoffs/${h.id}/prompt`)
    expect(prompt.text).toContain(`resolve ${h.id}`)

    const ws = await call('get_workspace')
    expect(ws.json.handoffs).toEqual([
      expect.objectContaining({ id: h.id, object: 'object-001', route: '/settings' }),
    ])
    const got = await call('comments')
    const item = got.text
      .map((t: string) => {
        try {
          return JSON.parse(t)
        } catch {
          return null
        }
      })
      .find((x: { id?: string } | null) => x?.id === h.id)
    expect(item.handoff.file).toBe(join(srv.store.canvasDir, h.handoff.file))
    expect(existsSync(item.handoff.file)).toBe(true)

    await call('comments', { resolve: [{ id: h.id, note: 'Built in app/settings/page.tsx' }] })
    const after = (await api('/api/comments')).comments.find((c: { id: string }) => c.id === h.id)
    // Done handoffs stay listed: the canvas shows the built state.
    expect(after.status).toBe('done')
    expect(after.handoff.route).toBe('/settings')
    // Done: the object can be handed off again; the old one is put away.
    const again = await api('/api/handoffs', 'POST', { object: 'object-001' })
    expect(again.status).toBe('sent')
    const listed = (await api('/api/comments')).comments.filter(
      (c: { handoff?: unknown }) => c.handoff,
    )
    expect(listed.map((c: { id: string }) => c.id)).toEqual([again.id])
  })
})

describe('handoff file and check', () => {
  const fact = (f: Partial<Fact> & { text: string }): Fact => ({
    where: 'p',
    control: false,
    fontSize: 14,
    fontWeight: 400,
    height: 20,
    ...f,
  })

  it('names what differs by the text both pages show, a shared gap once', () => {
    const design = [
      fact({ text: 'Settings', fontSize: 14, where: 'h1' }),
      fact({ text: 'Save', control: true, height: 28, gap: 16, gapWhere: 'div.rows' }),
      fact({ text: 'Email', gap: 16, gapWhere: 'div.rows' }),
      fact({ text: 'Delete account' }),
    ]
    const built = [
      fact({ text: 'settings', fontSize: 16, where: 'h1' }),
      fact({
        text: 'Save',
        control: true,
        height: 32,
        where: 'button.save',
        gap: 20,
        gapWhere: 'div.rows',
      }),
      fact({ text: 'Email', gap: 20, gapWhere: 'div.rows' }),
    ]
    expect(compareFacts(design, built)).toEqual([
      { name: 'Settings size', design: '14', built: '16', where: 'h1' },
      { name: 'Save height', design: '28', built: '32', where: 'button.save' },
      { name: 'Gap', design: '16', built: '20', where: 'div.rows' },
      { name: '“Delete account”', design: 'shown', built: 'missing', where: 'p' },
    ])
    expect(compareFacts(design.slice(0, 1), [fact({ text: 'Settings', fontSize: 14.4 })])).toEqual(
      [],
    )
  })

  it("compares a control's padding, and not a small drift or plain text's", () => {
    const save = (padY: number, padX: number) =>
      fact({ text: 'Save', control: true, where: 'button.save', padY, padX })
    expect(compareFacts([save(8, 16)], [save(8, 24)])).toEqual([
      { name: 'Save padding', design: '8 16', built: '8 24', where: 'button.save' },
    ])
    expect(compareFacts([save(8, 16)], [save(9, 17)])).toEqual([])
    const text = fact({ text: 'Email', padY: 0, padX: 0 })
    expect(compareFacts([text], [{ ...text, padX: 12 }])).toEqual([])
  })

  it('a follow-up lists the fixes and says no route when none is known', () => {
    const md = handoffMarkdown({
      id: 'c9',
      object: { id: 'object-003', name: 'B', files: { 'index.html': 'a ``` b' } },
      round: { name: 'Plans' },
      open: [],
      components: [{ name: 'Button', path: 'src/Button.tsx' }],
      tokens: undefined,
      fixes: [{ name: 'Gap', design: '16', built: '20', where: '.rows' }],
    })
    expect(md).toContain('No route is known')
    expect(md).toContain('- Gap: 20 on the page, 16 in the design (.rows)')
    expect(md).toContain('- Button: src/Button.tsx')
    // A file holding a fence gets a longer one.
    expect(md).toContain('````html')
  })
})

it.skipIf(!process.env.SLOW_TESTS)(
  'built: the route opens next to the design and what differs is listed',
  async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const { createServer } = await import('node:http')
    const { Registry } = await import('@canvas/projects')
    const root0 = mkdtempSync(join(tmpdir(), 'canvas-built-'))
    const root = join(root0, 'shop')
    mkdirSync(root)
    const app = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'text/html' })
      r.end(
        '<!doctype html><html><body style="font:14px sans-serif"><h1 style="font-size:20px">Settings</h1><div class="rows" style="display:flex;flex-direction:column;gap:20px"><p>Email</p><button class="save" style="height:32px">Save</button></div></body></html>',
      )
    })
    const devPort = await new Promise<number>((ok) =>
      app.listen(0, '127.0.0.1', () => ok((app.address() as { port: number }).port)),
    )
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { dev: `vite --port ${devPort}` } }),
    )
    const oldHome = process.env.CANVAS_HOME
    process.env.CANVAS_HOME = join(root0, 'home')
    const registry = new Registry(join(root0, 'home'))
    const id = registry.ensure(root).id
    registry.update(id, { trusted: true, asked: true })
    const p = 8040 + Math.floor(Math.random() * 40)
    const s = await startServer({
      workspaceDir: join(root, 'canvas-ws'),
      port: p,
      thumbnails: false,
      log: () => {},
      project: { id, name: 'shop', root },
    })
    const c = new Client({ name: 'test', version: '1.0.0' })
    try {
      await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${p}/mcp`)))
      s.store.createObjects(
        {
          round: { name: 'Settings' },
          objects: [
            {
              name: 'F',
              files: {
                'index.html':
                  '<body style="font:14px sans-serif"><h1 style="font-size:16px">Settings</h1><div class="rows" style="display:flex;flex-direction:column;gap:16px"><p>Email</p><button class="save" style="height:28px">Save</button><p>Delete account</p></div></body>',
              },
            },
          ],
        },
        'agent',
      )
      const r = await fetch(`http://127.0.0.1:${p}/api/handoffs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: s.appCookie() },
        body: JSON.stringify({ object: 'object-001' }),
      })
      const h = (await r.json()) as { id: string }
      await c.callTool({
        name: 'comments',
        arguments: { resolve: [{ id: h.id, note: 'built', route: '/settings' }] },
      })
      let check: { built?: string; differences?: unknown[]; error?: string } | undefined
      for (let i = 0; i < 100 && !check; i++) {
        await new Promise((ok) => setTimeout(ok, 200))
        check = s.comments.list().find((x) => x.id === h.id)?.handoff?.check
      }
      expect(check?.error).toBeUndefined()
      const built = s.store.view().objects.find((o) => o.id === check?.built)
      expect(built?.live?.route).toBe('/settings')
      expect(check?.differences).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Settings size', design: '16', built: '20' }),
          expect.objectContaining({ name: 'Save height', design: '28', built: '32' }),
          expect.objectContaining({ name: 'Gap', design: '16', built: '20', where: 'div.rows' }),
          expect.objectContaining({ name: '“Delete account”', built: 'missing' }),
        ]),
      )
    } finally {
      await c.close()
      await s.stop()
      app.close()
      if (oldHome === undefined) delete process.env.CANVAS_HOME
      else process.env.CANVAS_HOME = oldHome
      rmSync(root0, { recursive: true, force: true })
    }
  },
  90_000,
)
