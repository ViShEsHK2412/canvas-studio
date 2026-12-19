// Version history (roadmap Phase 7, planning 13 §3): restoring a version adds a new revision, never
// destroys one, and is revision-checked like any edit.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startServer } from './server.ts'
import { StoreError } from './store/types.ts'

let srv: Awaited<ReturnType<typeof startServer>>
let dir: string
const port = 5600 + Math.floor(Math.random() * 300)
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
const id = 'object-001'
const file = (p: string) => readFileSync(join(dir, 'objects', id, p), 'utf8')
const edit = (files: Record<string, string | null>, by: 'user' | 'agent') =>
  srv.store.updateObject(id, { baseRevision: srv.store.manifest(id).revision, files }, by)

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-versions-'))
  srv = await startServer({ workspaceDir: dir, port, thumbnails: false })
  srv.store.createObjects(
    {
      round: { name: 'Cards' },
      objects: [
        { name: 'A', files: { 'index.html': '<h1>A</h1>', 'styles.css': 'h1{color:red}' } },
      ],
    },
    'agent',
  )
  edit({ 'styles.css': 'h1{color:blue}', 'script.js': 'console.log(1)' }, 'agent') // version 2
  edit({ 'styles.css': 'h1{color:green}', 'script.js': null }, 'agent') // version 3
})
afterAll(async () => {
  await srv.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('versions', () => {
  it('lists versions newest first with the current one marked', async () => {
    const r = await api(`/api/objects/${id}/versions`)
    expect(r.versions.map((v: { n: number }) => v.n)).toEqual([3, 2, 1])
    expect(r.versions[0]).toMatchObject({ current: true, by: 'agent', revision: 3 })
    expect(r.versions[1].current).toBe(false)
  })

  it('reads an old version without touching the object', async () => {
    const r = await api(`/api/objects/${id}/versions/2`)
    expect(r.files).toEqual({
      'index.html': '<h1>A</h1>',
      'script.js': 'console.log(1)',
      'styles.css': 'h1{color:blue}',
    })
    expect(file('styles.css')).toBe('h1{color:green}')
  })

  it('restores as a new revision: files written, extra files removed, history grows', async () => {
    const r = await api(`/api/objects/${id}/versions/1/restore`, 'POST', { baseRevision: 3 })
    expect(r).toMatchObject({ status: 200, revision: 4, version: 4 })
    expect(file('styles.css')).toBe('h1{color:red}')
    const list = (await api(`/api/objects/${id}/versions`)).versions
    expect(list[0]).toMatchObject({
      n: 4,
      current: true,
      by: 'user',
      msg: 'Restored from version 1',
    })
    expect(list).toHaveLength(4)
    // Undo = restore the version before it.
    const back = await api(`/api/objects/${id}/versions/3/restore`, 'POST', { baseRevision: 4 })
    expect(back.revision).toBe(5)
    expect(file('styles.css')).toBe('h1{color:green}')
  })

  it('restores files that were deleted since, and never merges with the next quick edit', () => {
    srv.store.restoreVersion(id, 2, srv.store.manifest(id).revision, 'user')
    expect(file('script.js')).toBe('console.log(1)')
    const n = srv.store.history.latest(id)
    edit({ 'styles.css': 'h1{color:pink}' }, 'user')
    expect(srv.store.history.latest(id)).toBe(n + 1) // a quick user edit is its own version
    expect(srv.store.history.list(id).at(-2)?.msg).toBe('Restored from version 2')
  })

  it('refuses a stale base revision instead of overwriting a newer edit', async () => {
    const r = await api(`/api/objects/${id}/versions/1/restore`, 'POST', { baseRevision: 1 })
    expect(r.status).toBe(409)
    expect(file('styles.css')).toBe('h1{color:pink}')
  })

  it('restoring the version that is already on disk changes nothing', () => {
    const m = srv.store.manifest(id)
    const latest = srv.store.history.latest(id)
    expect(srv.store.restoreVersion(id, latest, m.revision, 'user').changed).toEqual([])
    expect(srv.store.manifest(id).revision).toBe(m.revision)
  })

  it('a missing version or a missing blob is an error, not a crash', async () => {
    expect((await api(`/api/objects/${id}/versions/99`)).status).toBe(404)
    const v = srv.store.history.list(id)[0] as { files: Record<string, string> }
    const blob = join(dir, '.canvas', 'history', 'blobs', v.files['index.html'] as string)
    const kept = readFileSync(blob)
    rmSync(blob)
    expect(() => srv.store.history.read(id, 1)).toThrow(StoreError)
    writeFileSync(blob, kept)
  })
})
