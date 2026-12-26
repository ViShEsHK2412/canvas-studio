// Comment delivery (planning 23): Send reaches the open Claude Code session, however long it has been
// idle. Each session has an inbox (a named pipe, or a Unix socket) that starts a turn with whatever is
// written to it. Its hooks tell this server the inbox's path; the canvas bridge inside that session
// (apps/cli/src/inbox.ts) asks for batches and posts them with the token only it holds (research 29).
// The Stop hook's long-poll is the fallback. One batch goes one way: it is claimed before it is handed
// over, and handed back when no receipt comes.
import { lstatSync } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import type { Comments } from './comments.ts'

/** What a hook says happened in its session. */
export const SESSION_EVENTS = ['here', 'prompt', 'stop', 'end'] as const
export type SessionEvent = (typeof SESSION_EVENTS)[number]

interface Session {
  id: string
  /** Its inbox's path. The token stays with the session's own bridge. */
  inbox: string | null
  /** Its working folder's name, what the user knows it by. */
  name: string
  startedAt: number
  busy: boolean
  /** When it last told us anything. */
  seenAt: number
  /** When it last used a canvas tool, 0 = never. */
  usedAt: number
}

/** A bridge's open request for its session's batches. `give`: true when the text went to it. */
type Poster = { give: (text: string) => boolean; leave: (replaced: boolean) => void }

/** The Stop hook's open request. `wake`: true when it took something. `leave`: a newer one took over. */
type Waiter = { session: string; wake: () => boolean; leave: (replaced: boolean) => void }

/** The id of a session known only from its bridge, until its hook speaks. */
const BRIDGE = 'bridge:'

const TIMES = {
  /** No sign of the batch by then: the inbox took it and did nothing with it. */
  receipt: 15_000,
  /** A turn this long without a word from its hooks is taken as over; early only means mid-turn. */
  quiet: 10 * 60_000,
}

/** Only a Claude Code inbox names a session. */
export function checkInbox(path: unknown) {
  if (typeof path !== 'string' || path.length > 300) return null
  if (process.platform === 'win32')
    return /^\\\\[.?]\\pipe\\(?:LOCAL\\)?cc-msg-[\w-]{8,80}$/i.test(path) ? path : null
  try {
    const st = isAbsolute(path) ? lstatSync(path) : null
    return st?.isSocket() && st.uid === process.getuid?.() ? path : null
  } catch {
    return null
  }
}

export class Delivery {
  private readonly sessions = new Map<string, Session>()
  private readonly waiters = new Set<Waiter>()
  /** Bridges waiting, by their session's inbox path. */
  private readonly posters = new Map<string, Poster>()
  /** Batches held until that session's turn ends. */
  private readonly held = new Map<string, { session: string; timer: NodeJS.Timeout }>()
  private readonly receipts = new Map<string, NodeJS.Timeout>()
  /** Batches the user sent to one session: only that session gets them. */
  private readonly pins = new Map<string, string>()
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
  session(
    id: string,
    event: SessionEvent,
    inbox: Session['inbox'],
    batches: string[] = [],
    cwd?: unknown,
  ) {
    if (event === 'end') return this.gone(id)
    const now = Date.now()
    const s = this.sessions.get(id) ?? {
      id,
      inbox: null,
      name: '',
      startedAt: now,
      busy: false,
      seenAt: 0,
      usedAt: 0,
    }
    this.sessions.set(id, s)
    s.seenAt = now
    if (inbox) {
      s.inbox = inbox
      // The bridge spoke for it first (after a canvas restart): its hook names it now.
      const early = this.sessions.get(BRIDGE + inbox)
      if (early && early !== s) {
        this.sessions.delete(early.id)
        s.startedAt = Math.min(s.startedAt, early.startedAt)
        s.name ||= early.name
        s.usedAt ||= early.usedAt
      }
    }
    if (typeof cwd === 'string' && cwd.length < 1000) s.name = basename(cwd).slice(0, 120)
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

  /** The sessions Send can reach, the last one to use the canvas first. */
  list() {
    return this.targets(new Set())
      .filter((s) => !s.id.startsWith(BRIDGE) || this.bridged(s.id))
      .map((s) => ({
        id: s.id,
        name: s.name,
        busy: !this.free(s.id),
        startedAt: s.startedAt,
      }))
  }

  /** The user picked who gets this batch. Called as Send returns, before delivery starts. */
  pin(batch: string, session: string) {
    this.pins.set(batch, session)
  }

  /** The user copied this batch to paste it in themselves: nothing hands it over on its own. */
  copied(batch: string) {
    this.claim(batch, 'delivered')
    return this.text([batch])
  }

  /** The waiting batches this session may have now, as the text that wakes it, or null. */
  take(session: string, state: 'delivered' | 'seen'): string | null {
    const b = this.comments
      .undelivered()
      .filter((x) => (this.held.get(x)?.session ?? this.pins.get(x) ?? session) === session)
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

  /** A bridge waits here for its session's batches. A newer one for the same inbox takes over. */
  inbox(path: string, give: Poster['give'], leave: Poster['leave'], cwd?: unknown): () => void {
    const p = { give, leave }
    // A session no hook has named since the canvas started: the bridge stands for it until one does.
    if (![...this.sessions.values()].some((s) => s.inbox === path))
      this.session(BRIDGE + path, 'here', path, [], cwd)
    this.posters.get(path)?.leave(true)
    this.posters.set(path, p)
    // That session's Stop hook asks again and is told to step aside.
    for (const w of [...this.waiters])
      if (this.sessions.get(w.session)?.inbox === path) w.leave(false)
    // Batches nobody could take while it was away, once the caller holds its leave function.
    setImmediate(() => {
      for (const b of this.comments.undelivered())
        if (this.comments.delivery(b) === 'missed') void this.deliver(b)
    })
    return () => {
      if (this.posters.get(path) === p) this.posters.delete(path)
    }
  }

  /** Its canvas bridge is listening, so its Stop hook has nothing to wait for (planning 23 step 7). */
  bridged(session: string) {
    const inbox = this.sessions.get(session)?.inbox
    return !!inbox && this.posters.has(inbox)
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
    for (const p of [...this.posters.values()]) p.leave(false)
    this.posters.clear()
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
    if (state === 'seen') this.pins.delete(batch)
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
    const only = hookOnly ?? this.pins.get(batch)
    for (;;) {
      if (!this.waiting(batch)) return
      const [s] = this.targets(tried, only)
      if (!s) break
      tried.add(s.id)
      if (!this.free(s.id)) return this.hold(batch, s)
      const poster = s.inbox && !hookOnly ? this.posters.get(s.inbox) : undefined
      if (poster) {
        this.claim(batch, 'delivered')
        if (poster.give(this.text([batch]))) return this.expect(batch, s.id)
        this.comments.setDelivery(batch, 'sent')
      }
      if (this.wake(s.id)) return
      // No bridge and no hook waiting: nothing of that session is left to reach for now.
      if (!s.inbox) this.sessions.delete(s.id)
    }
    // A hook from before sessions were named; never for a batch the user sent to one session.
    if (this.pins.has(batch) || !this.wake('')) this.comments.setDelivery(batch, 'missed')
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
