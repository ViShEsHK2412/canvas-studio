// Plan 17 C1: a running dev server is reused; a stopped one starts only when the app asks, only for
// a trusted repo; its address comes from what it prints.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '@canvas/projects'
import { objectHost } from '@canvas/runtime'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { DevServer } from './dev-server.ts'
import { startServer } from './server.ts'

let dir: string
const dirs: string[] = []
const servers: DevServer[] = []
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-dev-'))
  dirs.push(dir)
})
afterAll(async () => {
  for (const s of servers) await s.stop()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
const make = (o: Partial<ConstructorParameters<typeof DevServer>[0]> = {}) => {
  const s = new DevServer({ root: dir, trusted: () => true, readyMs: 20_000, ...o })
  servers.push(s)
  return s
}
const listen = (): Promise<{ server: Server; port: number }> =>
  new Promise((ok) => {
    const server = createServer((_q, r) => r.end('hi')).listen(0, '127.0.0.1', () =>
      ok({ server, port: (server.address() as { port: number }).port }),
    )
  })
/** A dev script that listens on a free port and prints where, like Vite does. */
const appRepo = () => {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } }))
  writeFileSync(
    join(dir, 'server.js'),
    `require('http').createServer((q, r) => r.end('app')).listen(0, '127.0.0.1', function () {
  console.log('\\x1b[32m  ➜  Local:   http://localhost:' + this.address().port + '/\\x1b[0m')
})`,
  )
}

it('a server already running on its port is reused, never started again', async () => {
  const { server, port } = await listen()
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { dev: `vite --port ${port}` } }),
    )
    const dev = make()
    expect(await dev.status()).toEqual({
      state: 'running',
      kind: 'Vite',
      command: 'npm run dev',
      url: `http://127.0.0.1:${port}`,
      reused: true,
    })
    expect((await dev.start()).reused).toBe(true)
    expect((await dev.stop()).state).toBe('running')
  } finally {
    server.close()
  }
})

it('a stopped one starts when asked, at the address it prints, and stops again', async () => {
  appRepo()
  const dev = make({ logFile: join(dir, 'dev.log') })
  expect((await dev.status()).state).toBe('stopped')
  const up = await dev.start()
  expect(up).toMatchObject({ state: 'running', kind: 'Node', command: 'npm run dev' })
  expect(up.url).toMatch(/^http:\/\/localhost:\d+$/)
  expect(up.reused).toBeUndefined()
  expect(up.log?.some((l) => l.includes('Local:') && !l.includes('\x1b'))).toBe(true)
  expect(await (await fetch(up.url as string)).text()).toBe('app')
  expect((await dev.stop()).state).toBe('stopped')
  await expect(fetch(up.url as string)).rejects.toThrow()
}, 30_000)

it('an untrusted repo is never started', async () => {
  appRepo()
  const dev = make({ trusted: () => false })
  const r = await dev.start()
  expect(r.state).toBe('stopped')
  expect(r.error).toContain('Trust this repo first')
})

it('one that exits says so, with its output', async () => {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ scripts: { dev: 'node -e "console.error(\'boom\'); process.exit(3)"' } }),
  )
  const r = await make().start()
  expect(r.state).toBe('failed')
  expect(r.error).toContain('exit')
  expect(r.log?.join('\n')).toContain('boom')
}, 30_000)

it('in a project server: agents see its state; only the app can start it', async () => {
  const root = join(dir, 'shop')
  mkdirSync(root)
  dir = root
  appRepo()
  const home = join(dirs.at(-1) as string, 'home')
  const oldHome = process.env.CANVAS_HOME
  process.env.CANVAS_HOME = home
  const registry = new Registry(home)
  const id = registry.ensure(root).id
  registry.update(id, { trusted: true, asked: true })
  const port = 7800 + Math.floor(Math.random() * 150)
  const srv = await startServer({
    workspaceDir: join(root, '.canvas'),
    port,
    thumbnails: false,
    project: { id, name: 'shop', root },
  })
  const client = new Client({ name: 'test', version: '1.0.0' })
  const api = `http://127.0.0.1:${port}/api/project/dev-server`
  const post = (headers: Record<string, string> = {}) =>
    fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ action: 'start' }),
    })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
    const ws = async () => {
      const r = await client.callTool({ name: 'get_workspace', arguments: {} })
      return JSON.parse((r.content as { text: string }[])[0]?.text ?? '{}').project.dev_server
    }
    expect(await ws()).toMatchObject({ state: 'stopped', command: 'npm run dev' })
    expect((await ws()).start).toContain('Only the user can start it')

    // An agent (or any process without the app's key) can't start it.
    expect((await post()).status).toBe(403)
    expect((await ws()).state).toBe('stopped')

    const up = (await (await post({ cookie: srv.appCookie() })).json()) as {
      state: string
      url: string
    }
    expect(up.state).toBe('running')
    expect(await ws()).toMatchObject({ state: 'running', url: up.url })
  } finally {
    await client.close()
    await srv.stop()
    if (oldHome === undefined) delete process.env.CANVAS_HOME
    else process.env.CANVAS_HOME = oldHome
  }
}, 40_000)

// Plan 17 C8b: a worktree's server never takes the main checkout's for its own, and starts on a free
// port; a worktree round's live screens load from it.
/** A Vite-like dev script: listens on --port (5173 without it) and prints where. */
const viteLike = (root: string, body: string) => {
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'node vite.js' } }))
  writeFileSync(
    join(root, 'vite.js'),
    `const i = process.argv.indexOf('--port')
require('http').createServer((q, r) => r.end(${JSON.stringify(body)})).listen(i > 0 ? Number(process.argv[i + 1]) : 5173, '127.0.0.1', function () {
  console.log('  Local:   http://localhost:' + this.address().port + '/')
})`,
  )
}

it('a worktree server: one already on the usual port is not it; it starts on a free port', async () => {
  const { server, port } = await listen()
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { dev: `vite --port ${port}` } }),
    )
    expect((await make({ own: true }).status()).state).toBe('stopped')
  } finally {
    server.close()
  }
  const root = join(dir, 'wt')
  mkdirSync(root)
  viteLike(root, 'worktree')
  const wt = make({ root, own: true })
  const up = await wt.start()
  expect(up.state).toBe('running')
  expect(new URL(up.url as string).port).not.toBe('5173')
  expect(await (await fetch(up.url as string)).text()).toBe('worktree')
  expect((await wt.stop()).state).toBe('stopped')
}, 30_000)

it('a worktree round: its live screens come from that worktree, started only by the app', async () => {
  const root = join(dir, 'shop')
  const tree = join(root, '.claude', 'worktrees', 'quiet-form')
  mkdirSync(tree, { recursive: true })
  const main = createServer((_q, r) => r.end('<!doctype html><html><body>main</body></html>'))
  await new Promise<void>((ok) => main.listen(0, '127.0.0.1', () => ok()))
  const mainPort = (main.address() as { port: number }).port
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ scripts: { dev: `vite --port ${mainPort}` } }),
  )
  viteLike(tree, '<!doctype html><html><body>worktree</body></html>')
  const home = join(dir, 'home')
  const oldHome = process.env.CANVAS_HOME
  process.env.CANVAS_HOME = home
  const registry = new Registry(home)
  const id = registry.ensure(root).id
  registry.update(id, { trusted: true, asked: true })
  const port = 7800 + Math.floor(Math.random() * 150)
  const srv = await startServer({
    workspaceDir: join(root, '.canvas'),
    port,
    thumbnails: false,
    project: { id, name: 'shop', root },
  })
  const mcp = async (folder: string) => {
    const c = new Client({ name: 'test', version: '1.0.0' })
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { 'x-canvas-folder': folder } },
      }),
    )
    return c
  }
  const [inTree, inMain] = await Promise.all([mcp(tree), mcp(root)])
  const call = async (c: Client, name: string, args: Record<string, unknown>) =>
    JSON.parse(
      ((await c.callTool({ name, arguments: args })).content as { text: string }[])[0]?.text ??
        '{}',
    )
  const live = async (c: Client, name: string) =>
    (
      await call(c, 'create_objects', {
        round: { name },
        objects: [{ name, live: { route: '/' } }],
      })
    ).objects[0].id as string
  const api = `http://127.0.0.1:${port}/api/project/dev-server`
  const page = (oid: string) =>
    new Promise<string>((ok, fail) => {
      const r = request(
        { host: '127.0.0.1', port, path: '/', headers: { host: `${objectHost(oid)}:${port}` } },
        (res) => {
          let body = ''
          res.setEncoding('utf8').on('data', (d: string) => {
            body += d
          })
          res.on('end', () => ok(body))
        },
      )
      r.on('error', fail)
      r.end()
    })
  try {
    const a = await live(inTree, 'Worktree')
    const b = await live(inMain, 'Main')
    const w = '.claude/worktrees/quiet-form'
    const ws = await call(inTree, 'get_workspace', {})
    expect(ws.project.dev_server).toMatchObject({ state: 'running', reused: true })
    expect(ws.project.dev_server.worktrees[w]).toMatchObject({ state: 'stopped' })
    expect(ws.project.dev_server.worktrees[w].start).toContain('Only the user')
    expect(((await (await fetch(api)).json()) as { worktrees: object }).worktrees).toHaveProperty(w)

    const start = (headers: Record<string, string>) =>
      fetch(api, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ action: 'start', worktree: w }),
      })
    expect((await start({})).status).toBe(403)
    const up = (await (await start({ cookie: srv.appCookie() })).json()) as {
      state: string
      url: string
    }
    expect(up.state).toBe('running')
    expect(new URL(up.url).port).not.toBe(String(mainPort))
    await new Promise((ok) => setTimeout(ok, 2100)) // the proxy looks the address up every 2 s
    expect(await page(a)).toContain('worktree')
    expect(await page(b)).toContain('main')
  } finally {
    await inTree.close()
    await inMain.close()
    await srv.stop()
    main.close()
    if (oldHome === undefined) delete process.env.CANVAS_HOME
    else process.env.CANVAS_HOME = oldHome
  }
}, 60_000)
