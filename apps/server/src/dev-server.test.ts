// Plan 17 C1: a running dev server is reused; a stopped one starts only when the app asks, only for
// a trusted repo; its address comes from what it prints.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '@canvas/projects'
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
