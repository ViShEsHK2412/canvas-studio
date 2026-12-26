// Comment delivery (planning 23): Send goes into the session's inbox, once, and falls back to the Stop
// hook. A real pipe stands in for Claude Code's and the CLI's inbox code for the bridge inside the
// session; the message format it pins is not documented (research 29).
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { postToInbox, watchInbox } from '../../cli/src/inbox.ts'
import { Comments } from './comments.ts'
import { checkInbox, Delivery } from './delivery.ts'
import { startServer } from './server.ts'

const hook = resolve(import.meta.dirname, '../../../scripts/comments-hook.mjs')
const open: Server[] = []
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-delivery-'))
})
afterEach(async () => {
  for (const s of open.splice(0)) await new Promise((ok) => s.close(ok))
  rmSync(dir, { recursive: true, force: true })
})

/** Claude Code's side of an inbox: every line it was sent. */
async function inbox(onMessage?: (content: string) => void) {
  const name = `cc-msg-${randomBytes(16).toString('hex')}`
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\LOCAL\\${name}` : join(dir, name)
  const lines: string[] = []
  const srv = createServer((c) => {
    let data = ''
    c.on('error', () => {})
    c.on('data', (d) => {
      data += d
      for (let i = data.indexOf('\n'); i >= 0; i = data.indexOf('\n')) {
        const line = data.slice(0, i)
        data = data.slice(i + 1)
        lines.push(line)
        const content = JSON.parse(line).message?.content
        if (content) onMessage?.(content)
      }
    })
  })
  open.push(srv)
  await new Promise<void>((ok) => srv.listen(path, ok))
  const messages = () => lines.filter((l) => l.includes('"user"')).map((l) => JSON.parse(l))
  return { path, token: 'secret-token', lines, messages }
}

const setup = (times = {}) => {
  const comments = new Comments(dir)
  const delivery = new Delivery(comments, (b) => `batch ${b.join(', ')}`, times)
  const send = (text = 'bigger') => {
    const c = comments.add({ kind: 'object', object: 'object-001' }, text)
    return { c, batch: comments.send().batch }
  }
  /** A Stop hook waiting, as the server runs it. */
  const waiter = (session: string) => {
    const got: string[] = []
    let replaced = false
    const leave = delivery.wait(
      session,
      () => {
        const text = delivery.free(session) && delivery.take(session, 'delivered')
        if (!text) return false
        got.push(text)
        leave()
        return true
      },
      (newer) => {
        replaced = newer
        leave()
      },
    )
    return { got, replaced: () => replaced }
  }
  /** The canvas bridge inside that session, always listening. */
  const bridge = (box: { path: string; token: string }) =>
    delivery.inbox(
      box.path,
      (text) => {
        void postToInbox(box.path, box.token, text)
        return true
      },
      () => {},
    )
  return { comments, delivery, send, waiter, bridge }
}
const until = (fn: () => void) => vi.waitFor(fn, { timeout: 5000, interval: 10 })

describe('delivery', () => {
  it("writes Claude Code's auth line, then one user message", async () => {
    const { comments, delivery, send, bridge } = setup()
    const box = await inbox()
    delivery.session('a', 'here', box.path)
    bridge(box)
    const { batch } = send()
    await until(() => expect(box.lines).toHaveLength(2))
    expect(box.lines).toEqual([
      '{"type":"auth","token":"secret-token"}',
      `{"type":"user","message":{"role":"user","content":"batch ${batch}"}}`,
    ])
    expect(comments.delivery(batch)).toBe('delivered')
    delivery.session('a', 'prompt', null, [batch])
    expect(comments.delivery(batch)).toBe('seen')
    delivery.close()
    expect(readFileSync(join(dir, 'comments.json'), 'utf8')).not.toContain('secret-token')
  })

  it('goes one way when the inbox, a waiting hook and a typed prompt could all take it', async () => {
    const { delivery, send, waiter, bridge } = setup()
    const box = await inbox()
    delivery.session('a', 'here', box.path)
    bridge(box)
    const w = waiter('a')
    send()
    await until(() => expect(box.messages()).toHaveLength(1))
    expect(delivery.take('a', 'seen')).toBeNull()
    expect(w.got).toEqual([])
    delivery.close()
  })

  it('falls back to the hook when no bridge listens, then says nobody took it', async () => {
    const { comments, delivery, send, waiter } = setup()
    const box = await inbox()
    delivery.session('a', 'here', box.path)
    const w = waiter('a')
    const first = send()
    await until(() => expect(w.got).toEqual([`batch ${first.batch}`]))
    const second = send()
    await until(() => expect(comments.delivery(second.batch)).toBe('missed'))
    // The next thing the user types there still brings it.
    expect(delivery.take('a', 'seen')).toBe(`batch ${second.batch}`)
    delivery.close()
  })

  it('a batch the inbox swallowed goes to the hook of the same session, not to another one', async () => {
    const { comments, delivery, send, waiter, bridge } = setup({ receipt: 50 })
    const a = await inbox()
    const b = await inbox()
    delivery.session('b', 'here', b.path)
    delivery.session('a', 'here', a.path)
    bridge(a)
    bridge(b)
    delivery.used('a', true)
    const w = waiter('a')
    const first = send()
    await until(() => expect(w.got).toEqual([`batch ${first.batch}`]))
    const second = send()
    await until(() => expect(comments.delivery(second.batch)).toBe('missed'))
    expect(b.messages()).toEqual([])
    delivery.close()
  })

  it('waits for a busy session to finish its turn', async () => {
    const { comments, delivery, send, waiter, bridge } = setup()
    const box = await inbox()
    delivery.session('a', 'prompt', box.path)
    bridge(box)
    const w = waiter('a')
    const { batch } = send()
    await until(() => expect(comments.delivery(batch)).toBe('queued'))
    // Another session must not take what is held for this one.
    delivery.session('b', 'stop', null)
    expect(delivery.take('b', 'delivered')).toBeNull()
    expect(box.messages()).toEqual([])
    expect(w.got).toEqual([])
    delivery.session('a', 'stop', null)
    await until(() => expect(box.messages()).toHaveLength(1))
    delivery.close()
  })

  it('a held batch moves on when its session ends, or has been quiet too long', async () => {
    const ended = setup()
    const b = await inbox()
    ended.delivery.session('b', 'here', b.path)
    ended.bridge(b)
    ended.delivery.session('a', 'prompt', null)
    ended.delivery.used('a', false)
    const { batch } = ended.send()
    await until(() => expect(ended.comments.delivery(batch)).toBe('queued'))
    ended.delivery.session('a', 'end', null)
    await until(() => expect(b.messages()).toHaveLength(1))
    ended.delivery.close()

    const quiet = setup({ quiet: 0 })
    const a = await inbox()
    quiet.delivery.session('a', 'prompt', a.path)
    quiet.bridge(a)
    await new Promise((ok) => setTimeout(ok, 5))
    quiet.send()
    await until(() => expect(a.messages()).toHaveLength(1))
    quiet.delivery.close()
  })

  it('prefers the session that uses the canvas over the latest one', async () => {
    const { delivery, send, bridge } = setup()
    const a = await inbox()
    const b = await inbox()
    delivery.session('a', 'here', a.path)
    delivery.used('a', true)
    delivery.session('b', 'here', b.path)
    bridge(a)
    bridge(b)
    send()
    await until(() => expect(a.messages()).toHaveLength(1))
    expect(b.messages()).toEqual([])
    delivery.close()
  })

  it('lists the open sessions by folder, and sends to the one the user picked', async () => {
    const { comments, delivery, send, bridge } = setup()
    const a = await inbox()
    const b = await inbox()
    delivery.session('a', 'here', a.path, [], join('C:', 'work', 'canvas-studio'))
    delivery.used('a', true)
    delivery.session('b', 'here', b.path, [], '/home/me/canvas-studio-round-091-worktree')
    delivery.session('b', 'prompt', null)
    expect(delivery.list()).toEqual([
      { id: 'a', name: 'canvas-studio', busy: false, startedAt: expect.any(Number) },
      {
        id: 'b',
        name: 'canvas-studio-round-091-worktree',
        busy: true,
        startedAt: expect.any(Number),
      },
    ])
    bridge(a)
    bridge(b)
    // As the send route does: pinned before delivery starts.
    const { batch } = send()
    delivery.pin(batch, 'b')
    await until(() => expect(comments.delivery(batch)).toBe('queued'))
    expect(delivery.take('a', 'seen')).toBeNull()
    delivery.session('b', 'stop', null)
    await until(() => expect(b.messages()).toHaveLength(1))
    expect(a.messages()).toEqual([])
    delivery.close()
  })

  it('a batch sent to a session that ends is not handed to another one', async () => {
    const { comments, delivery, send, waiter } = setup()
    delivery.session('a', 'here', null)
    delivery.session('b', 'here', null)
    const w = waiter('a')
    const { batch } = send()
    delivery.pin(batch, 'b')
    await until(() => expect(comments.delivery(batch)).toBe('missed'))
    expect(w.got).toEqual([])
    expect(delivery.take('a', 'seen')).toBeNull()
    delivery.close()
  })

  it('a copied batch goes nowhere on its own; pasting it marks it seen', async () => {
    const { comments, delivery, send, bridge } = setup()
    const box = await inbox()
    const { batch } = send()
    expect(delivery.copied(batch)).toBe(`batch ${batch}`)
    delivery.session('a', 'here', box.path)
    bridge(box)
    await new Promise((ok) => setTimeout(ok, 50))
    expect(box.messages()).toEqual([])
    expect(comments.delivery(batch)).toBe('delivered')
    delivery.session('a', 'prompt', null, [batch])
    expect(comments.delivery(batch)).toBe('seen')
    delivery.close()
  })

  it('a bridge no hook has named yet stands for its session until the hook speaks', async () => {
    const { delivery } = setup()
    const box = await inbox()
    const leave = delivery.inbox(
      box.path,
      () => true,
      () => {},
      '/home/me/canvas-studio',
    )
    expect(delivery.list()).toEqual([
      expect.objectContaining({ id: `bridge:${box.path}`, name: 'canvas-studio' }),
    ])
    delivery.session('s1', 'prompt', box.path)
    expect(delivery.list()).toEqual([
      expect.objectContaining({ id: 's1', name: 'canvas-studio', busy: true }),
    ])
    expect(delivery.bridged('s1')).toBe(true)
    leave()
    expect(delivery.bridged('s1')).toBe(false)
    delivery.close()
  })

  it('a newer Stop hook replaces the same session’s older one only', () => {
    const { delivery, waiter } = setup()
    const a = waiter('a')
    const b = waiter('b')
    waiter('a')
    expect([a.replaced(), b.replaced()]).toEqual([true, false])
    delivery.close()
  })

  it('leaves a batch alone once Claude has it through the comments tool', async () => {
    const { comments, delivery, send, bridge } = setup()
    const box = await inbox()
    delivery.session('a', 'here', box.path)
    bridge(box)
    const { c } = send()
    comments.start([c.id])
    await new Promise((ok) => setTimeout(ok, 60))
    expect(box.messages()).toEqual([])
    expect(comments.get(c.id).delivery).toBeUndefined()
    delivery.close()
  })

  it('reads the hand-overs of a file from before delivery states', async () => {
    const before = new Comments(dir)
    before.add({ kind: 'object', object: 'object-001' }, 'x')
    const { batch } = before.send()
    const file = join(dir, 'comments.json')
    const old = JSON.parse(readFileSync(file, 'utf8'))
    delete old.comments[0].delivery
    const { writeFileSync } = await import('node:fs')
    writeFileSync(file, JSON.stringify({ ...old, delivered: [batch] }))
    expect(new Comments(dir).delivery(batch)).toBe('delivered')
    writeFileSync(file, JSON.stringify({ ...old, delivered: [] }))
    expect(new Comments(dir).undelivered()).toEqual([batch])
  })

  it('a second bridge on the same inbox takes over; the first one stops', async () => {
    const { delivery, send } = setup()
    const box = await inbox()
    delivery.session('a', 'here', box.path)
    const got: string[] = []
    let first = ''
    delivery.inbox(
      box.path,
      () => true,
      (replaced) => (first = replaced ? 'replaced' : 'closed'),
    )
    delivery.inbox(
      box.path,
      (t) => got.push(t) > 0,
      () => {},
    )
    expect(first).toBe('replaced')
    const { batch } = send()
    await until(() => expect(got).toEqual([`batch ${batch}`]))
    delivery.close()
  })

  it('only a Claude Code inbox names a session', async () => {
    const box = await inbox()
    expect(checkInbox(box.path)).toBe(box.path)
    expect(checkInbox(undefined)).toBeNull()
    expect(checkInbox('\\\\.\\pipe\\docker_engine')).toBeNull()
    expect(checkInbox('\\\\evil\\pipe\\LOCAL\\cc-msg-0123456789abcdef')).toBeNull()
    expect(checkInbox(join(dir, 'nothing'))).toBeNull()
  })
})

describe('the hooks and the server together', () => {
  const port = 5100 + Math.floor(Math.random() * 300)
  const run = (mode: string, input: object, box?: { path: string; token: string }) =>
    new Promise<{ code: number | null; out: string; err: string }>((ok) => {
      const p = spawn(process.execPath, [hook, mode], {
        env: {
          ...process.env,
          CANVAS_URL: '',
          CANVAS_PORT: String(port),
          CLAUDE_CODE_MESSAGING_SOCKET: box?.path ?? '',
          CLAUDE_CODE_MESSAGING_TOKEN: box?.token ?? '',
        },
      })
      let out = ''
      let err = ''
      p.stdout.on('data', (d) => (out += d))
      p.stderr.on('data', (d) => (err += d))
      p.stdin.end(JSON.stringify(input))
      p.on('close', (code) => ok({ code, out, err }))
    })
  const start = async () => {
    const srv = await startServer({ workspaceDir: dir, port, thumbnails: false })
    if (!srv.store.view().objects.length)
      srv.store.createObjects(
        { round: { name: 'R' }, objects: [{ name: 'A', files: { 'index.html': '<p>A</p>' } }] },
        'agent',
      )
    const send = () => {
      srv.comments.add({ kind: 'object', object: 'object-001' }, 'Tighter padding')
      return srv.comments.send().batch
    }
    return { srv, send }
  }
  /** The canvas bridge inside the session, asking the server for its batches. */
  const bridge = (box: { path: string; token: string }) =>
    watchInbox({ url: new URL(`http://127.0.0.1:${port}/api/hook/inbox`), ...box })

  it('SessionStart gives the inbox; the prompt it starts marks the batch seen', async () => {
    const { srv, send } = await start()
    try {
      let prompt = ''
      const box = await inbox((c) => {
        prompt = c
      })
      expect((await run('here', { session_id: 's1' }, box)).code).toBe(0)
      const unwatch = bridge(box)
      const batch = send()
      await until(() => expect(prompt).toContain(`Canvas comment batch ${batch}:`))
      const r = await run('check', { session_id: 's1', prompt }, box)
      // Claude has the text as its prompt already; it isn't added a second time.
      expect(r.out).toBe('')
      expect(srv.comments.delivery(batch)).toBe('seen')
      unwatch()
    } finally {
      await srv.stop()
    }
  }, 20_000)

  it('Esc ends the turn: a held batch goes in without a Stop hook', async () => {
    const { srv, send } = await start()
    try {
      const box = await inbox()
      await run('check', { session_id: 's1', prompt: 'hello' }, box)
      const unwatch = bridge(box)
      const batch = send()
      await until(() => expect(srv.comments.delivery(batch)).toBe('queued'))
      await run('stopped', { session_id: 's1' }, box)
      await until(() => expect(box.messages()).toHaveLength(1))
      unwatch()
    } finally {
      await srv.stop()
    }
  }, 20_000)

  it('the Stop hook steps aside while the bridge listens; after a restart the bridge brings it', async () => {
    const first = await start()
    const box = await inbox()
    const waiting = run('wait', { session_id: 's1' }, box)
    const unwatch = bridge(box)
    // The bridge took over, so the hook ends instead of holding a second wait.
    expect((await waiting).code).toBe(0)
    await first.srv.stop()
    const { srv, send } = await start()
    try {
      // Sent before the session is known again: the bridge comes back by itself and posts it.
      const batch = send()
      await until(() => expect(box.messages()).toHaveLength(1))
      expect(box.messages()[0].message.content).toContain(`batch ${batch}:`)
    } finally {
      unwatch()
      await srv.stop()
    }
  }, 30_000)

  it('with no bridge, the Stop hook waits and wakes the session', async () => {
    const { srv, send } = await start()
    const box = await inbox()
    try {
      const polled = new Promise<void>((ok) =>
        srv.server.on('request', (r) => r.url?.startsWith('/api/hook/wait') && ok()),
      )
      const waiting = run('wait', { session_id: 's1' }, box)
      await polled
      const batch = send()
      const r = await waiting
      expect([r.code, r.err.includes(`batch ${batch}:`)]).toEqual([2, true])
    } finally {
      await srv.stop()
    }
  }, 30_000)

  it('the session route takes no website and no bad input', async () => {
    const { srv } = await start()
    try {
      const post = (body: unknown, headers = {}) =>
        fetch(`http://127.0.0.1:${port}/api/hook/session`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify(body),
        }).then((r) => r.status)
      expect(await post({ session_id: 's', event: 'here' })).toBe(200)
      expect(await post({ session_id: 's', event: 'here' }, { origin: 'https://x.test' })).toBe(403)
      expect(await post({ session_id: 's', event: 'boom' })).toBe(400)
      expect(await post({ event: 'here' })).toBe(400)
    } finally {
      await srv.stop()
    }
  })
})
