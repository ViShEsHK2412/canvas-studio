// Phase 5 link 1 and 2 without a browser: a sent batch wakes the Stop hook, the comments tool hands it
// to Claude in order and clears it.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startServer } from './server.ts'

let srv: Awaited<ReturnType<typeof startServer>>
let dir: string
let client: Client
const port = 4800 + Math.floor(Math.random() * 300)
const base = `http://127.0.0.1:${port}`
const hook = resolve(import.meta.dirname, '../../../scripts/comments-hook.mjs')

// biome-ignore lint/suspicious/noExplicitAny: JSON bodies
const api = async (path: string, method = 'GET', body?: unknown): Promise<any> => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: srv.appCookie() },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: r.status, ...((await r.json()) as object) }
}

const runHook = (mode: string) =>
  new Promise<{ code: number | null; out: string; err: string }>((ok) => {
    const p = spawn(process.execPath, [hook, mode], {
      env: { ...process.env, CANVAS_PORT: String(port) },
    })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.stdin.end('{"hook_event_name":"Stop"}')
    p.on('close', (code) => ok({ code, out, err }))
  })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-comments-'))
  srv = await startServer({ workspaceDir: dir, port, thumbnails: false })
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

describe('comments', () => {
  it('drafts renumber, empty text removes, bad targets are refused', async () => {
    const a = await api('/api/comments', 'POST', {
      target: {
        kind: 'element',
        object: 'object-001',
        path: 'body > button.buy',
        label: 'button.buy',
        rules: [{ file: 'styles.css', line: 3, selector: '.buy' }],
      },
      text: 'Make the button square',
    })
    const b = await api('/api/comments', 'POST', {
      target: { kind: 'object', object: 'object-002' },
      text: 'tmp',
    })
    const g = await api('/api/comments', 'POST', {
      target: { kind: 'objects', objects: ['object-001', 'object-002'] },
      text: 'Dark versions of both',
    })
    expect([a.n, b.n, g.n]).toEqual([1, 2, 3])
    await api(`/api/comments/${b.id}`, 'PATCH', { text: '   ' })
    const { comments } = await api('/api/comments')
    expect(comments.map((c: { n: number }) => c.n)).toEqual([1, 2])
    expect(
      (
        await api('/api/comments', 'POST', {
          target: { kind: 'object', object: 'nope' },
          text: 'x',
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await api('/api/comments', 'POST', {
          target: { kind: 'objects', objects: ['object-001'] },
          text: 'x',
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await api('/api/comments', 'POST', {
          target: { kind: 'object', object: 'object-001' },
          text: '',
        })
      ).status,
    ).toBe(400)
  })

  it('a waiting Stop hook wakes with exit 2 when the batch is sent, once', async () => {
    const waiting = runHook('wait')
    await new Promise((r) => setTimeout(r, 400))
    const sent = await api('/api/comments/send', 'POST')
    expect(sent.count).toBe(2)
    const r = await waiting
    expect(r.code).toBe(2)
    expect(r.err).toContain('comments tool')
    expect(r.err).toContain('object-001 › button.buy')
    // Already delivered: "go" finds nothing new.
    expect((await runHook('check')).out).toBe('')
  })

  it('a newer Stop hook replaces the older one', async () => {
    const first = runHook('wait')
    await new Promise((r) => setTimeout(r, 300))
    const second = runHook('wait')
    expect((await first).code).toBe(0)
    await api('/api/comments', 'POST', {
      target: { kind: 'object', object: 'object-002' },
      text: 'Tighter padding',
    })
    await api('/api/comments/send', 'POST')
    expect((await second).code).toBe(2)
  })

  it('comments gives the batch in order; resolving through it clears it', async () => {
    const r = await client.callTool({ name: 'comments', arguments: {} })
    const texts = (r.content as { type: string; text?: string }[])
      .filter((c) => c.type === 'text')
      .map((c) => c.text as string)
    const items = texts
      .slice(1)
      .filter((t) => t.startsWith('{'))
      .map((t) => JSON.parse(t))
    expect(items.map((i) => i.text)).toEqual([
      'Make the button square',
      'Dark versions of both',
      'Tighter padding',
    ])
    expect(items[0].target.own_rule.selector).toBe('.buy')
    expect(items[1].target.do).toContain('new round')
    expect(srv.comments.pending().every((c) => c.status === 'working')).toBe(true)
    // Asked again: the same batch, marked delivered before, without pictures.
    const again = await client.callTool({ name: 'comments', arguments: {} })
    const againItems = (again.content as { type: string; text?: string }[])
      .filter((c) => c.type === 'text' && c.text?.startsWith('{'))
      .map((c) => JSON.parse(c.text as string))
    expect(againItems.every((i) => i.previously_delivered)).toBe(true)
    expect((again.content as { type: string }[]).some((c) => c.type === 'image')).toBe(false)
    const done = await client.callTool({
      name: 'comments',
      arguments: { resolve: items.map((i) => ({ id: i.id, note: 'done' })) },
    })
    const body = JSON.parse((done.content as { text: string }[])[0]?.text ?? '{}')
    expect(body.resolved).toHaveLength(3)
    expect(body.comments).toEqual([])
    expect((await api('/api/comments')).comments).toEqual([])
  })

  it('comments with wait returns as soon as the user sends, and says when nothing came', async () => {
    const textOf = (r: unknown) =>
      ((r as { content: { type: string; text?: string }[] }).content ?? [])
        .map((c) => c.text ?? '')
        .join('\n')
    const empty = await client.callTool({ name: 'comments', arguments: { wait: 1 } })
    expect(textOf(empty)).toContain('No comments arrived in 1s')
    const t0 = Date.now()
    const waiting = client.callTool({ name: 'comments', arguments: { wait: 20 } })
    await new Promise((ok) => setTimeout(ok, 300))
    const c = await api('/api/comments', 'POST', {
      target: { kind: 'object', object: 'object-001' },
      text: 'Waited for',
    })
    await api('/api/comments/send', 'POST')
    expect(textOf(await waiting)).toContain('Waited for')
    expect(Date.now() - t0).toBeLessThan(10_000)
    await client.callTool({ name: 'comments', arguments: { resolve: [{ id: c.id, note: 'ok' }] } })
  })

  it('"go" typed in the terminal hands over a batch the Stop hook missed', async () => {
    await api('/api/comments', 'POST', {
      target: { kind: 'object', object: 'object-001' },
      text: 'Bigger title',
    })
    await api('/api/comments/send', 'POST')
    const r = await runHook('check')
    expect(r.code).toBe(0)
    expect(r.out).toContain('Bigger title')
  })
  it('sent comments can be pulled back, working ones not; could-not-do stays until dismissed', () => {
    const c = srv.comments
    const [a, b] = srv.store.view().objects.map((o) => o.id) as [string, string]
    for (const x of c.list()) if (x.status !== 'working') c.remove(x.id)
    const one = c.add({ kind: 'object', object: a }, 'pull me back')
    const two = c.add({ kind: 'object', object: b }, 'Claude takes me')
    c.send()
    const three = c.add({ kind: 'object', object: a }, 'a new draft')
    expect(three.n).toBeGreaterThan(Math.max(one.n, two.n))
    c.remove(three.id)
    c.remove(one.id)
    expect(c.list().map((x) => x.id)).not.toContain(one.id)
    c.start([two.id])
    expect(() => c.remove(two.id)).toThrow(/working/)
    c.resolve(two.id, 'no such element', true)
    expect(c.list().find((x) => x.id === two.id)?.couldNotDo).toBe(true)
    c.remove(two.id)
    expect(c.list().map((x) => x.id)).not.toContain(two.id)
    expect(c.get(two.id).dismissed).toBe(true)
  })
})
