// Comment delivery (planning 23): Send reaches the open Claude Code session, however long it has been
// idle. Each session has an inbox (a named pipe, or a Unix socket) that starts a turn with whatever is
// written to it; its hooks tell this server where it is. The Stop hook's long-poll is the fallback.
// One batch goes one way: it is claimed before it is handed over, and handed back when that fails.
import { lstatSync } from 'node:fs'
import { connect } from 'node:net'
import { isAbsolute } from 'node:path'
import type { Comments } from './comments.ts'

/** What a hook says happened in its session. */
export const SESSION_EVENTS = ['here', 'prompt', 'stop', 'end'] as const
export type SessionEvent = (typeof SESSION_EVENTS)[number]

interface Session {
  id: string
  /** A credential for that session: memory only, never logged, never sent anywhere else. */
  inbox: { path: string; token: string } | null
  busy: boolean
  /** When it last told us anything. */
  seenAt: number
  /** When it last used a canvas tool, 0 = never. */
  usedAt: number
}

/** The Stop hook's open request. `wake`: true when it took something. `leave`: a newer one took over. */
type Waiter = { session: string; wake: () => boolean; leave: (replaced: boolean) => void }

const TIMES = {
  /** An inbox answers at once or not at all. */
  write: 1500,
  /** No sign of the batch by then: the inbox took it and did nothing with it. */
  receipt: 15_000,
  /** A turn this long without a word from its hooks is taken as over; early only means mid-turn. */
  quiet: 10 * 60_000,
}

/** Only ever write to something that is a Claude Code inbox. */
export function checkInbox(path: unknown, token: unknown) {
  if (typeof path !== 'string' || path.length > 300) return null
  if (typeof token !== 'string' || !/^[\x21-\x7e]{1,500}$/.test(token)) return null
  if (process.platform === 'win32')
    return /^\\\\[.?]\\pipe\\(?:LOCAL\\)?cc-msg-[\w-]{8,80}$/i.test(path) ? { path, token } : null
  try {
    const st = isAbsolute(path) ? lstatSync(path) : null
    return st?.isSocket() && st.uid === process.getuid?.() ? { path, token } : null
  } catch {
    return null
  }
}

/**
 * Posts one message. The auth line is documented; the message line is not (research 26), so
 * delivery.test.ts pins it and a batch with no receipt falls back to the hook.
 */
export function post(inbox: { path: string; token: string }, content: string, ms = TIMES.write) {
  const lines = [
    { type: 'auth', token: inbox.token },
    { type: 'user', message: { role: 'user', content } },
  ]
  return new Promise<boolean>((done) => {
    const socket = connect(inbox.path)
    const end = (ok: boolean) => {
      clearTimeout(timer)
      done(ok)
      if (!ok) socket.destroy()
    }
    const timer = setTimeout(() => end(false), ms)
    socket.on('error', () => end(false))
    socket.on('close', () => end(false))
    socket.on('connect', () =>
      socket.end(`${lines.map((l) => JSON.stringify(l)).join('\n')}\n`, () => end(true)),
    )
    socket.resume()
  })
}

export class Delivery {
  private readonly sessions = new Map<string, Session>()
  private readonly waiters = new Set<Waiter>()
  /** Batches held until that session's turn ends. */
  private readonly held = new Map<string, { session: string; timer: NodeJS.Timeout }>()
  private readonly receipts = new Map<string, NodeJS.Timeout>()
  private readonly comments: Comments
  private readonly text: (batches: string[]) => string
  private readonly times: typeof TIMES
  closed = false

  constructor(
    comments: Comments,
    text: (batches: string[]) => string,
    times: Partial<typeof TIMES> = {},
  ) {
    this.comments = comments
    this.text = text
    this.times = { ...TIMES, ...times }
    // Nobody is known to be listening yet; the first hook to speak picks these up.
    for (const b of comments.undelivered()) comments.setDelivery(b, 'missed')
    comments.on('sent', (batch) => {
      // A comments call waiting for this very batch takes it first.
      setImmediate(() => void this.deliver(batch))
    })
  }

  /** A hook spoke for its session. */
  session(id: string, event: SessionEvent, inbox: Session['inbox'], batches: string[] = []) {
    if (event === 'end') return this.gone(id)
    const s = this.sessions.get(id) ?? { id, inbox: null, busy: false, seenAt: 0, usedAt: 0 }
    this.sessions.set(id, s)
    s.seenAt = Date.now()
    if (inbox) s.inbox = inbox
    if (event === 'prompt') {
      s.busy = true
      for (const b of batches) this.received(b)
    }
    if (event === 'stop') {
      s.busy = false
      this.release((h) => h.session === id)
    }
  }

  /** It called a canvas tool, so it is the one working here. A subagent can outlive its turn. */
  used(id: string, subagent: boolean) {
    const s = this.sessions.get(id)
    if (!s) return
    s.seenAt = s.usedAt = Date.now()
    if (!subagent) s.busy = true
  }

  /** The waiting batches this session may have now, as the text that wakes it, or null. */
  take(session: string, state: 'delivered' | 'seen'): string | null {
    const b = this.comments
      .undelivered()
      .filter((x) => (this.held.get(x)?.session ?? session) === session)
    if (!b.length) return null
    const text = this.text(b)
    for (const x of b) this.claim(x, state)
    return text
  }

  /** The Stop hook waits here. A newer one for the same session takes over. */
  wait(session: string, wake: Waiter['wake'], leave: Waiter['leave']): () => void {
    const w = { session, wake, leave }
    for (const x of [...this.waiters]) if (x.session === session) x.leave(true)
    this.waiters.add(w)
    return () => this.waiters.delete(w)
  }

  /** Mid-turn its waiter from the turn before is still there; it stays quiet until the turn ends. */
  free(session: string) {
    const s = this.sessions.get(session)
    return !s?.busy || Date.now() - s.seenAt > this.times.quiet
  }

  /** Shutting down. The hooks try again later, so a restarted canvas still finds an idle session. */
  close() {
    this.closed = true
    for (const w of [...this.waiters]) w.leave(false)
    for (const h of this.held.values()) clearTimeout(h.timer)
    for (const t of this.receipts.values()) clearTimeout(t)
    this.held.clear()
    this.receipts.clear()
  }

  private gone(id: string) {
    this.sessions.delete(id)
    this.release((h) => h.session === id)
  }

  private release(which: (h: { session: string }) => boolean) {
    for (const [batch, h] of [...this.held]) {
      if (!which(h)) continue
      clearTimeout(h.timer)
      this.held.delete(batch)
      void this.deliver(batch)
    }
  }

  private waiting(batch: string) {
    return this.comments.undelivered().includes(batch)
  }

  private claim(batch: string, state: 'delivered' | 'seen') {
    const h = this.held.get(batch)
    if (h) clearTimeout(h.timer)
    this.held.delete(batch)
    this.comments.setDelivery(batch, state)
  }

  /** The last one to use the canvas, else the last one active. Never two: they would race. */
  private targets(not: Set<string>, only?: string) {
    return [...this.sessions.values()]
      .filter((s) => !not.has(s.id) && (!only || s.id === only))
      .sort((a, b) => b.usedAt - a.usedAt || b.seenAt - a.seenAt)
  }

  /** `hookOnly`: that session's inbox took the batch and nothing came of it, so only its hook is left. */
  private async deliver(batch: string, hookOnly?: string) {
    const tried = new Set<string>()
    for (;;) {
      if (!this.waiting(batch)) return
      const [s] = this.targets(tried, hookOnly)
      if (!s) break
      tried.add(s.id)
      if (!this.free(s.id)) return this.hold(batch, s)
      const { inbox } = s
      if (inbox && !hookOnly) {
        this.claim(batch, 'delivered')
        if (await post(inbox, this.text([batch]), this.times.write)) return this.expect(batch, s.id)
        this.comments.setDelivery(batch, 'sent')
        // Closed, unless it told us a new address meanwhile.
        if (s.inbox === inbox) s.inbox = null
      }
      if (this.wake(s.id)) return
      // No inbox and no hook waiting: nothing of that session is left to reach.
      if (!s.inbox) this.sessions.delete(s.id)
    }
    // A hook from before sessions were named.
    if (!this.wake('')) this.comments.setDelivery(batch, 'missed')
  }

  private wake(session: string) {
    return [...this.waiters].some((w) => w.session === session && w.wake())
  }

  private hold(batch: string, s: Session) {
    const timer = setTimeout(
      () => this.release((h) => h === entry),
      Math.max(1000, s.seenAt + this.times.quiet - Date.now() + 1),
    )
    timer.unref()
    const entry = { session: s.id, timer }
    this.held.set(batch, entry)
    this.comments.setDelivery(batch, 'queued')
  }

  private expect(batch: string, session: string) {
    const timer = setTimeout(() => {
      this.receipts.delete(batch)
      // Seen, being worked on, or pulled back meanwhile.
      if (this.comments.delivery(batch) !== 'delivered') return
      this.comments.setDelivery(batch, 'sent')
      void this.deliver(batch, session)
    }, this.times.receipt)
    timer.unref()
    this.receipts.set(batch, timer)
  }

  /** Claude Code ran its prompt hook on the batch: it is in front of Claude. */
  private received(batch: string) {
    clearTimeout(this.receipts.get(batch))
    this.receipts.delete(batch)
    if (this.comments.delivery(batch)) this.claim(batch, 'seen')
  }
}
