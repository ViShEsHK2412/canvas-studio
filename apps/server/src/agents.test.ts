// Planning 17 A9: the app's "Connect your agents" routes, against a made-up home folder.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startServer } from './server.ts'

let srv: Awaited<ReturnType<typeof startServer>>
let dir: string
const port = 6500 + Math.floor(Math.random() * 300)
const base = `http://127.0.0.1:${port}`
const saved = { ...process.env }
const req = async (path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', cookie: srv.appCookie(), origin: base },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  // biome-ignore lint/suspicious/noExplicitAny: JSON bodies
  return { status: r.status, body: (await r.json()) as any }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-agents-'))
  const home = join(dir, 'home')
  for (const d of ['.claude', '.codex']) mkdirSync(join(home, d), { recursive: true })
  writeFileSync(
    join(home, '.claude.json'),
    '{"mcpServers":{"canvas":{"type":"http","url":"http://127.0.0.1:4317/mcp"}}}',
  )
  Object.assign(process.env, {
    USERPROFILE: home,
    HOME: home,
    CANVAS_HOME: join(dir, 'canvas-home'),
    CANVAS_CLI: 'C:/Program Files/Canvas Studio/canvas.exe',
    CANVAS_FIRST_RUN: '1',
  })
  srv = await startServer({ workspaceDir: join(dir, 'ws'), port, thumbnails: false })
})
afterAll(async () => {
  await srv?.stop()
  process.env = saved
  rmSync(dir, { recursive: true, force: true })
})

it('lists the agents, connects the chosen ones and shows the screen only once', async () => {
  const first = await req('/api/agents')
  expect(first.body.show).toBe(true)
  expect(first.body.agents.map((a: { state: string }) => a.state)).toEqual([
    'replace',
    'ready',
    'missing',
    'missing',
  ])
  const after = await req('/api/agents/connect', { ids: ['claude'] })
  expect(after.status).toBe(200)
  expect(after.body.agents[0].state).toBe('connected')
  const claude = JSON.parse(readFileSync(join(dir, 'home', '.claude.json'), 'utf8'))
  expect(claude.mcpServers.canvas.command).toBe('C:/Program Files/Canvas Studio/canvas.exe')
  expect((await req('/api/agents')).body.show).toBe(false)
  expect((await req('/api/agents/connect', { ids: 'claude' })).status).toBe(400)
})

it('refuses a page that is not the app window', async () => {
  const r = await fetch(`${base}/api/agents/connect`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"ids":["codex"]}',
  })
  expect(r.status).toBeGreaterThanOrEqual(400)
})
