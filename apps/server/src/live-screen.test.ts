// Plan 17 C2: a live screen's origin passes requests to the repo's dev server, with the stub in its
// HTML, the dev server's redirects kept on the object's origin and its sockets passed through; while
// the dev server is down, the object's own page answers.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '@canvas/projects'
import { objectHost } from '@canvas/runtime'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { expect, it } from 'vitest'
import { checkTarget, pictureOf } from './comments.ts'
import { localLocation } from './objects/live.ts'
import { startServer } from './server.ts'
import { Store } from './store/store.ts'
import { StoreError } from './store/types.ts'

const get = (port: number, host: string, path: string) =>
  new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let body = ''
      res.setEncoding('utf8').on('data', (d: string) => {
        body += d
      })
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    r.on('error', fail)
    r.end()
  })

/** The repo's dev server: a page with its own CSP, a redirect to its own address, a socket. */
const devApp = (): Promise<{ server: Server; port: number }> =>
  new Promise((ok) => {
    const server = createServer((q, r) => {
      const port = (server.address() as { port: number }).port
      if (q.url === '/go') {
        r.writeHead(302, { location: `http://127.0.0.1:${port}/settings?tab=billing` })
        return r.end()
      }
      if (q.url?.startsWith('/settings')) {
        r.writeHead(200, {
          'content-type': 'text/html',
          'content-security-policy': "script-src 'self'",
        })
        return r.end(
          `<!doctype html><html><head><title>S</title></head><body>host=${q.headers.host}</body></html>`,
        )
      }
      r.writeHead(200, { 'content-type': 'text/javascript' })
      r.end('export {}')
    })
    server.on('upgrade', (_q, socket) => {
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
      )
      socket.on('data', (d) => socket.write(d))
      // An http server keeps sockets half open; a real HMR server ends its side.
      socket.on('end', () => socket.end())
    })
    server.listen(0, '127.0.0.1', () =>
      ok({ server, port: (server.address() as { port: number }).port }),
    )
  })

it('redirects to the dev server stay on the object origin', () => {
  expect(localLocation('http://127.0.0.1:5173/a?b=1#c', 'http://127.0.0.1:5173')).toBe('/a?b=1#c')
  expect(localLocation('/a', 'http://127.0.0.1:5173')).toBe('/a')
  expect(localLocation('https://example.com/x', 'http://127.0.0.1:5173')).toBe(
    'https://example.com/x',
  )
})

it('a live screen shows the dev server route with the stub, and its own page while it is down', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'canvas-live-'))
  const root = join(dir, 'shop')
  mkdirSync(root)
  const { server: app, port: appPort } = await devApp()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { dev: `vite --port ${appPort}` } }),
  )
  const oldHome = process.env.CANVAS_HOME
  process.env.CANVAS_HOME = join(dir, 'home')
  const registry = new Registry(join(dir, 'home'))
  const id = registry.ensure(root).id
  registry.update(id, { trusted: true, asked: true })
  const port = 7950 + Math.floor(Math.random() * 40)
  const srv = await startServer({
    workspaceDir: join(root, '.canvas'),
    port,
    thumbnails: false,
    project: { id, name: 'shop', root },
  })
  const client = new Client({ name: 'test', version: '1.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
    const call = async (name: string, args: Record<string, unknown>) =>
      JSON.parse(
        ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]
          ?.text ?? '{}',
      )
    const made = await call('create_objects', {
      round: { name: 'Live' },
      objects: [
        { name: 'Settings', live: { route: '/settings' }, viewport: { width: 800, height: 600 } },
      ],
    })
    const oid = made.objects[0].id as string
    expect(made.objects[0].url).toMatch(/\/settings$/)
    const ws = await call('get_workspace', {})
    expect(ws.objects.find((o: { id: string }) => o.id === oid).live).toBe('/settings')

    const host = `${objectHost(oid)}:${port}`
    const page = await get(port, host, '/settings')
    expect(page.status).toBe(200)
    expect(page.body).toContain('window.__canvasConfig')
    expect(page.body).toContain(`host=127.0.0.1:${appPort}`)
    expect(page.headers['content-security-policy']).toBeUndefined()
    expect((await get(port, host, '/go')).headers.location).toBe('/settings?tab=billing')
    expect((await get(port, host, '/main.js')).body).toBe('export {}')

    // The dev server's socket (HMR) passes through.
    const echoed = await new Promise<string>((ok, fail) => {
      const s = connect(port, '127.0.0.1', () =>
        s.write(
          `GET /hmr HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`,
        ),
      )
      let got = ''
      s.on('data', (d) => {
        got += d.toString()
        if (got.includes('\r\n\r\n') && !got.includes('ping')) s.write('ping')
        if (got.includes('ping')) {
          s.destroy()
          ok(got)
        }
      })
      s.on('error', fail)
    })
    expect(echoed).toContain('101')

    // Down: the object's own page, once the cached address is stale.
    const closed = new Promise<void>((ok) => app.close(() => ok()))
    app.closeAllConnections()
    await closed
    await new Promise((ok) => setTimeout(ok, 2200))
    await get(port, host, '/settings')
    const down = await get(port, host, '/settings')
    expect(down.body).toContain('Live screen of /settings')
  } finally {
    await client.close()
    await srv.stop()
    app.close()
    if (oldHome === undefined) delete process.env.CANVAS_HOME
    else process.env.CANVAS_HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  }
}, 40_000)

it('the store keeps a live route: checked, copied by variants, reported in the view', () => {
  const dir = mkdtempSync(join(tmpdir(), 'canvas-live-store-'))
  const s = new Store(dir)
  try {
    const { ids } = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', live: { route: '/a?x=1' } }] },
      'agent',
    )
    const a = ids[0] as string
    expect(s.objectView(a).live).toEqual({ route: '/a?x=1' })
    // No files given: its own page says what it is, for while the dev server is down.
    expect(s.readObject(a).files['index.html']).toContain('Live screen of /a?x=1')
    const { ids: copy } = s.createObjects(
      { round: { name: 'R2' }, objects: [{ name: 'B', from: a }] },
      'agent',
    )
    expect(s.objectView(copy[0] as string).live).toEqual({ route: '/a?x=1' })
    for (const route of ['a', '//evil.com/x', 'https://x.com/', '/a b'])
      expect(() =>
        s.createObjects(
          { round: { name: 'R3' }, objects: [{ name: 'C', live: { route } }] },
          'agent',
        ),
      ).toThrow(StoreError)
    // A restart reads it back.
    s.close()
    expect(new Store(dir).objectView(a).live).toEqual({ route: '/a?x=1' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('a comment on a live screen keeps its route; captures re-render that route', () => {
  const live = (id: string) => id === 'object-001'
  const has = () => true
  const t = checkTarget(
    {
      kind: 'element',
      object: 'object-001',
      path: '#save',
      label: 'button',
      route: '/billing?tab=2',
    },
    has,
    live,
  )
  expect(t).toMatchObject({ route: '/billing?tab=2' })
  expect(pictureOf(t)).toMatchObject({ route: '/billing?tab=2' })
  expect(
    pictureOf({ ...t, rect: { x: 10, y: 10, width: 20, height: 20 } } as typeof t),
  ).toMatchObject({ route: '/billing?tab=2', clip: { x: -14 } })
  // A plain object has one page; a bad route is dropped, not stored.
  expect(
    checkTarget({ kind: 'object', object: 'object-002', route: '/x' }, has, live),
  ).not.toHaveProperty('route')
  expect(
    checkTarget({ kind: 'object', object: 'object-001', route: '//evil' }, has, live),
  ).not.toHaveProperty('route')
})
