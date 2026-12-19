// The HTTP API's writes belong to the app window (planning 22 L4a).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppKey } from './app-key.ts'
import { startServer } from './server.ts'

describe('AppKey', () => {
  it('a launch address works once, within a minute', () => {
    const key = new AppKey(4317)
    const token = () => new URL(key.launchPath(1000), 'http://x').searchParams.get('launch') ?? ''
    const t = token()
    expect(key.redeem(t, 2000)).toMatch(/^canvas-key-4317=.+; Path=\/; HttpOnly; SameSite=Strict$/)
    expect(key.redeem(t, 2000)).toBeNull()
    expect(key.redeem(token(), 62_000)).toBeNull()
    expect(key.redeem('made-up')).toBeNull()
  })
  it('finds its cookie among others and refuses anything else', () => {
    const key = new AppKey(4317)
    expect(key.matches(`a=1; canvas-key-4317=${key.value}; b=2`)).toBe(true)
    for (const c of [undefined, '', 'canvas-key-4317=', 'canvas-key-4317=x', `k=${key.value}`])
      expect(key.matches(c)).toBe(false)
    expect(new AppKey(4317).matches(`canvas-key-4317=${key.value}`)).toBe(false)
  })
})

describe('the API', () => {
  let srv: Awaited<ReturnType<typeof startServer>>
  let dir: string
  const port = 6600 + Math.floor(Math.random() * 300)
  const base = `http://127.0.0.1:${port}`
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'canvas-key-'))
    srv = await startServer({ workspaceDir: dir, port, thumbnails: false })
  })
  afterAll(async () => {
    await srv?.stop()
    rmSync(dir, { recursive: true, force: true })
  })
  const body = JSON.stringify({
    round: { name: 'Side door' },
    objects: [{ name: 'A', files: { 'index.html': '<h1>A</h1>' } }],
  })

  it('refuses every write without the key, even with the app origin spelled out', async () => {
    const writes = [
      ['POST', '/api/objects'],
      ['POST', '/api/objects/delete'],
      ['POST', '/api/objects/restore'],
      ['PUT', '/api/objects/object-001'],
      ['PUT', '/api/flow'],
      ['DELETE', '/api/flow/templates/x'],
      ['POST', '/api/comments/send'],
    ]
    for (const [method, path] of writes)
      for (const headers of [{}, { origin: base }]) {
        const r = await fetch(`${base}${path}`, { method: method as string, headers, body })
        expect(r.status, `${method} ${path}`).toBe(403)
      }
    expect(srv.store.view().objects).toHaveLength(0)
    expect((await fetch(`${base}/api/workspace`)).status).toBe(200)
  })

  it('the launch address signs the window in, and its writes go through', async () => {
    const r = await fetch(srv.launchUrl(), { redirect: 'manual' })
    expect(r.status).toBe(302)
    expect(r.headers.get('location')).toBe('/')
    const cookie = r.headers.get('set-cookie')?.split(';')[0] ?? ''
    const made = await fetch(`${base}/api/objects`, { method: 'POST', headers: { cookie }, body })
    expect(made.status).toBe(200)
    // An object's page is another site, so its Origin still keeps it out.
    const bad = { cookie, origin: `http://object-001.obj.localhost:${port}` }
    expect(
      (await fetch(`${base}/api/objects`, { method: 'POST', headers: bad, body })).status,
    ).toBe(403)
  })
})
