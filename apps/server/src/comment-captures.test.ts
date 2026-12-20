// Comment pictures (docs/planning/12-comment-captures.md) without a browser: live pictures the app
// uploads are kept and labelled; missing ones are re-rendered by a stub shooter; Send waits for them;
// the comments tool returns them in order; capture { comment } returns before and after.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ShotRequest } from './frames/thumbs.ts'
import { captureLabel } from './mcp.ts'
import { startServer } from './server.ts'

let srv: Awaited<ReturnType<typeof startServer>>
let dir: string
let client: Client
const port = 5200 + Math.floor(Math.random() * 300)
const base = `http://127.0.0.1:${port}`

/** Smallest bytes that pass the JPEG check (FF D8 FF …). */
const jpeg = (tag: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, tag])
const shots: ShotRequest[] = []
let shootMs = 0

// biome-ignore lint/suspicious/noExplicitAny: JSON bodies
const api = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: srv.appCookie() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: r.status, ...((await r.json()) as object) }
}

const element = {
  kind: 'element',
  object: 'object-001',
  path: 'body > button.buy',
  label: 'button.buy',
  rect: { x: 40, y: 30, width: 80, height: 32 },
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-captures-'))
  srv = await startServer({
    workspaceDir: dir,
    port,
    shooter: {
      async shoot(req) {
        shots.push(req)
        await new Promise((r) => setTimeout(r, shootMs))
        return { data: jpeg(9), errors: [] }
      },
      async idle() {},
    },
  })
  srv.store.createObjects(
    {
      round: { name: 'Cards' },
      objects: [
        { name: 'A', files: { 'index.html': '<button class="buy">Buy</button>' } },
        { name: 'B', files: { 'index.html': '<p>B</p>' } },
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

beforeEach(async () => {
  // Let the snapshot jobs from createObjects finish, then start each test clean.
  await new Promise((r) => setTimeout(r, 50))
  shootMs = 0
  for (const c of srv.comments.list()) {
    if (c.status === 'draft') srv.comments.remove(c.id)
    else srv.comments.resolve(c.id, 'x')
  }
  shots.length = 0
})

const settle = () => new Promise((r) => setTimeout(r, 200))

describe('comment captures', () => {
  it('keeps live pictures in reading order and does not re-render them', async () => {
    const c = await api('/api/comments', 'POST', {
      target: element,
      text: 'Square corners',
      images: [
        { role: 'context', data: jpeg(2).toString('base64'), width: 500, height: 400 },
        { role: 'crop', data: jpeg(1).toString('base64'), width: 128, height: 80 },
      ],
      missing: [],
      detail: false,
    })
    await settle()
    const got = srv.comments.get(c.id).captures ?? []
    expect(got.map((x) => [x.role, x.live, x.width])).toEqual([
      ['crop', true, 128],
      ['context', true, 500],
    ])
    const r = await fetch(`${base}/api/comments/${c.id}/capture?i=1`)
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([...jpeg(2)])
  })

  it('re-renders what the app could not take, labelled not live, and drops bad uploads', async () => {
    const c = await api('/api/comments', 'POST', {
      target: element,
      text: 'Bigger',
      images: [
        { role: 'crop', data: Buffer.from('not a jpeg').toString('base64'), width: 1, height: 1 },
        { role: 'banner', data: jpeg(1).toString('base64'), width: 1, height: 1 },
      ],
      missing: ['crop', 'context'],
    })
    await settle()
    const got = srv.comments.get(c.id).captures ?? []
    expect(got.map((x) => [x.role, x.live])).toEqual([
      ['crop', false],
      ['context', false],
    ])
    // The crop is the element plus 24px; the context is the whole object.
    expect(shots.some((x) => x.clip.x === 16 && x.clip.y === 6 && x.clip.width === 128)).toBe(true)
  })

  it('seen in the full-screen view: pictured again at that width, found by its path', async () => {
    const c = await api('/api/comments', 'POST', {
      target: { ...element, width: 390.4 },
      text: 'Too tight on a phone',
      missing: ['crop', 'context'],
    })
    await settle()
    expect(srv.comments.get(c.id).target).toMatchObject({ width: 390 })
    expect(shots.map((x) => [x.width, !!x.clipFromScript])).toEqual([
      [390, true],
      [390, false],
    ])
    const labels = srv.comments.get(c.id)
    expect((labels.captures ?? []).map((x) => captureLabel(labels, x))).toEqual([
      expect.stringContaining('at 390 px wide'),
      expect.stringContaining('at 390 px wide'),
    ])
  })

  it('a tiny element gets a sharper re-rendered detail next to its live crop', async () => {
    const c = await api('/api/comments', 'POST', {
      target: element,
      text: 'Tiny',
      images: [
        { role: 'crop', data: jpeg(1).toString('base64'), width: 40, height: 20 },
        { role: 'context', data: jpeg(2).toString('base64'), width: 200, height: 160 },
      ],
      missing: [],
      detail: true,
    })
    await settle()
    expect((srv.comments.get(c.id).captures ?? []).map((x) => x.role)).toEqual([
      'crop',
      'context',
      'detail',
    ])
  })

  it('a group without live pictures gets one re-rendered crop per object', async () => {
    const c = await api('/api/comments', 'POST', {
      target: { kind: 'objects', objects: ['object-001', 'object-002'] },
      text: 'Dark versions',
    })
    await settle()
    const got = srv.comments.get(c.id).captures ?? []
    expect(got.map((x) => [x.role, x.object])).toEqual([
      ['crop', 'object-001'],
      ['crop', 'object-002'],
    ])
  })

  it('Send waits for a picture still rendering', async () => {
    shootMs = 600
    const c = await api('/api/comments', 'POST', {
      target: { kind: 'object', object: 'object-002' },
      text: 'Padding',
    })
    expect(srv.comments.get(c.id).captures ?? []).toHaveLength(0)
    await api('/api/comments/send', 'POST')
    expect(srv.comments.get(c.id).captures ?? []).toHaveLength(1)
  })

  it('comments labels every picture; capture { comment } gives before and after', async () => {
    const c = await api('/api/comments', 'POST', {
      target: element,
      text: 'Round it',
      images: [
        { role: 'crop', data: jpeg(1).toString('base64'), width: 128, height: 80 },
        { role: 'context', data: jpeg(2).toString('base64'), width: 500, height: 400 },
      ],
      missing: [],
    })
    await api('/api/comments/send', 'POST')
    const r = await client.callTool({ name: 'comments', arguments: {} })
    const content = r.content as { type: string; text?: string }[]
    const meta = content.find((x) => x.text?.startsWith(`${c.id} pictures`))?.text ?? ''
    expect(meta).toContain('the element alone with a margin, as the user saw it')
    expect(meta).toContain(`chip ${c.n} mark the element`)
    expect(content.filter((x) => x.type === 'image')).toHaveLength(2)

    shots.length = 0
    const cmp = await client.callTool({ name: 'capture', arguments: { comment: c.id } })
    const parts = cmp.content as { type: string; text?: string }[]
    expect(parts.map((x) => x.type)).toEqual(['text', 'image', 'text', 'image'])
    expect(parts[0]?.text).toMatch(/^before/)
    expect(parts[2]?.text).toMatch(/^after/)
    expect(shots.some((x) => x.clip.x === 16 && x.clip.y === 6 && x.clip.width === 128)).toBe(true)
  })

  it('attached screenshots come first, stay while drafting, and are capped', async () => {
    const c = await api('/api/comments', 'POST', {
      target: element,
      text: 'Goes white while dragging',
      images: [
        { role: 'crop', data: jpeg(1).toString('base64'), width: 128, height: 80 },
        { role: 'context', data: jpeg(2).toString('base64'), width: 500, height: 400 },
        { role: 'attached', data: jpeg(7).toString('base64'), width: 1600, height: 900 },
      ],
      missing: [],
    })
    await settle()
    let caps = srv.comments.get(c.id).captures ?? []
    expect(caps.map((x) => x.role)).toEqual(['attached', 'crop', 'context'])

    // Added and taken off while the comment is a draft; fetched by file.
    const a = await api(`/api/comments/${c.id}/attach`, 'POST', {
      data: jpeg(8).toString('base64'),
      width: 400,
      height: 300,
    })
    expect(a.status).toBe(200)
    caps = srv.comments.get(c.id).captures ?? []
    const added = caps.filter((x) => x.role === 'attached')
    expect(added).toHaveLength(2)
    const pic = await fetch(`${base}/api/comments/${c.id}/capture?file=${added[1]?.file}`)
    expect([...new Uint8Array(await pic.arrayBuffer())]).toEqual([...jpeg(8)])
    const bad = await api(`/api/comments/${c.id}/attach`, 'POST', { data: 'aGVsbG8=' })
    expect(bad.status).toBe(400)
    await api(`/api/comments/${c.id}/attach?file=${added[0]?.file}`, 'DELETE')
    expect(srv.comments.get(c.id).captures?.filter((x) => x.role === 'attached')).toHaveLength(1)
    for (let i = 0; i < 3; i++)
      await api(`/api/comments/${c.id}/attach`, 'POST', { data: jpeg(i).toString('base64') })
    const over = await api(`/api/comments/${c.id}/attach`, 'POST', {
      data: jpeg(5).toString('base64'),
    })
    expect(over.status).toBe(400)

    // Claude reads the user's screenshots first; before/after still compares the canvas's own picture.
    await api('/api/comments/send', 'POST')
    const r = await client.callTool({ name: 'comments', arguments: {} })
    const meta =
      (r.content as { text?: string }[]).find((x) => x.text?.startsWith(`${c.id} pictures`))
        ?.text ?? ''
    expect(meta.indexOf('screenshot the user attached')).toBeLessThan(meta.indexOf('margin'))
    const cmp = await client.callTool({ name: 'capture', arguments: { comment: c.id } })
    expect((cmp.content as { text?: string }[])[0]?.text).toContain('the element alone')
    const sent = await api(`/api/comments/${c.id}/attach`, 'POST', {
      data: jpeg(6).toString('base64'),
    })
    expect(sent.status).toBe(409)
  })
})
