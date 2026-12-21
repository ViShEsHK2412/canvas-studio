// Planning 17 A3: the hub finds a folder's project, starts it, and passes calls only to that project.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeCanvasDir, Registry } from '@canvas/projects'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hubToken, startHub } from './hub.mjs'

let base: string
let registry: Registry
let token: string
let hub: { port: number; close: () => Promise<void> }
const fakes: http.Server[] = []
const opened: string[] = []
const hooked: unknown[][] = []

/** A stand-in project server that echoes which project answered. */
const fake = (name: string) =>
  new Promise<number>((ok) => {
    const s = http.createServer((req, res) => {
      let body = ''
      req.on('data', (c) => {
        body += c
      })
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({ name, path: req.url, body, auth: req.headers.authorization ?? null }),
        )
      })
    })
    fakes.push(s)
    s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port))
  })

const repo = (name: string, canvas = true) => {
  const d = join(base, name)
  mkdirSync(join(d, '.git'), { recursive: true })
  mkdirSync(join(d, 'src'), { recursive: true })
  if (canvas) makeCanvasDir(d, { id: name, name })
  return d
}

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'canvas-hub-'))
  registry = new Registry(join(base, 'home'))
  token = hubToken(join(base, 'home'))
  const ports = new Map<string, number>()
  hub = await startHub({
    port: 0,
    token,
    registry,
    open: async (p: { id: string; name: string }) => {
      opened.push(p.name)
      if (!ports.has(p.id)) ports.set(p.id, await fake(p.name))
      return { port: ports.get(p.id) }
    },
    status: (id: string) => ({ running: ports.has(id), window: false }),
    hook: async (agent: string, mode: string, input: Record<string, unknown>) => {
      hooked.push([agent, mode, input])
      return mode === 'guard' ? { decision: 'block' } : {}
    },
  })
})

afterEach(async () => {
  await hub.close()
  for (const s of fakes.splice(0)) s.close()
  opened.length = 0
  hooked.length = 0
  rmSync(base, { recursive: true, force: true })
})

const call = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
  fetch(`http://127.0.0.1:${hub.port}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...init.headers },
  })

const resolve = (dir: string, start = false) =>
  call('/api/resolve', { method: 'POST', body: JSON.stringify({ dir, start }) })

describe('hub', () => {
  it('keeps its token between starts', () => {
    expect(hubToken(join(base, 'home'))).toBe(token)
    expect(token).toMatch(/^[0-9a-f]{64}$/)
  })

  it('answers health without a token, everything else needs it', async () => {
    const h = await fetch(`http://127.0.0.1:${hub.port}/api/health`)
    expect(await h.json()).toEqual({ ok: true, app: 'canvas-studio' })
    const r = await fetch(`http://127.0.0.1:${hub.port}/api/resolve`, { method: 'POST' })
    expect(r.status).toBe(401)
    const wrong = await call('/api/resolve', {
      method: 'POST',
      headers: { authorization: `Bearer ${'0'.repeat(64)}` },
    })
    expect(wrong.status).toBe(401)
  })

  it('refuses browser pages and other host names', async () => {
    const a = repo('alpha')
    const fromPage = await call('/api/resolve', {
      method: 'POST',
      body: JSON.stringify({ dir: a }),
      headers: { origin: 'https://evil.example' },
    })
    expect(fromPage.status).toBe(403)
    const rebound = await new Promise<number>((ok) => {
      http
        .request(
          {
            host: '127.0.0.1',
            port: hub.port,
            path: '/api/health',
            headers: { host: 'evil.example' },
          },
          (r) => ok(r.statusCode ?? 0),
        )
        .end()
    })
    expect(rebound).toBe(403)
  })

  it('finds the project from any folder inside it', async () => {
    const a = repo('alpha')
    const r = await resolve(join(a, 'src'))
    expect(r.status).toBe(200)
    const { project } = await r.json()
    expect(project.name).toBe('alpha')
    expect(project.port).toBe(4400)
    expect(project.running).toBe(false)
    expect(opened).toEqual([])
  })

  it('says how to make a canvas for a folder without one', async () => {
    const r = await resolve(repo('plain', false))
    expect(r.status).toBe(404)
    expect((await r.json()).hint).toContain('canvas open')
  })

  it('refuses a relative folder, which would resolve against the hub’s own folder', async () => {
    expect((await resolve('Inc\\site')).status).toBe(400)
    expect((await resolve('src', true)).status).toBe(400)
    expect(opened).toEqual([])
  })

  it('starts a project when asked', async () => {
    const r = await resolve(repo('alpha'), true)
    expect((await r.json()).project.running).toBe(true)
    expect(opened).toEqual(['alpha'])
  })

  it('passes a call to its own project only, without the token', async () => {
    const a = (await (await resolve(repo('alpha'))).json()).project
    const b = (await (await resolve(repo('beta'))).json()).project
    const ra = await call(`/p/${a.id}/mcp?x=1`, { method: 'POST', body: '{"hello":1}' })
    expect(await ra.json()).toEqual({
      name: 'alpha',
      path: '/mcp?x=1',
      body: '{"hello":1}',
      auth: null,
    })
    const rb = await call(`/p/${b.id}/mcp`, { method: 'POST', body: '{}' })
    expect((await rb.json()).name).toBe('beta')
    expect(opened).toEqual(['alpha', 'beta'])
    expect((await call('/p/0123456789/mcp')).status).toBe(404)
  })

  it("answers Claude Code's HTTP hooks for the per-call modes only, with the token", async () => {
    const body = JSON.stringify({ cwd: 'C:\\x', tool_name: 'Write' })
    const r = await call('/hooks/claude/guard', { method: 'POST', body })
    expect(await r.json()).toEqual({ decision: 'block' })
    expect(hooked).toEqual([['claude', 'guard', { cwd: 'C:\\x', tool_name: 'Write' }]])
    const anon = await fetch(`http://127.0.0.1:${hub.port}/hooks/claude/pre`, {
      method: 'POST',
      body,
    })
    expect(anon.status).toBe(401)
    expect((await call('/hooks/claude/wait', { method: 'POST', body })).status).toBe(404)
  })
})
