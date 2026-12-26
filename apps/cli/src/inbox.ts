// Comment delivery from inside the session (planning 23, research 29). Claude Code gives its children
// the session's inbox and token; this bridge is one of them, so it posts to its own session's inbox, the
// case the docs describe. The canvas only learns the inbox's path and never holds the token.
import { connect } from 'node:net'

/** An inbox answers at once or not at all. */
const WRITE_MS = 1500
/** Node's fetch gives up after 300 s without response headers; the server holds them until a batch. */
const WINDOW_MS = 240_000
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000]

/**
 * Posts one message: the documented auth line, then the message line no doc describes but every known
 * sender uses (pinned in delivery.test.ts). True once the lines are written; Claude Code sends no reply.
 */
export function postToInbox(path: string, token: string, content: string, ms = WRITE_MS) {
  const lines = [
    { type: 'auth', token },
    { type: 'user', message: { role: 'user', content } },
  ]
  return new Promise<boolean>((done) => {
    const socket = connect(path)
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

export interface InboxWatch {
  /** The canvas server's /api/hook/inbox, directly or through the hub. */
  url: URL
  headers?: Record<string, string>
  path: string
  token: string
  log?: (m: string) => void
}

/**
 * Asks the canvas, again and again, for batches meant for this session, and posts each one. A batch
 * handed over is never asked for twice: when the post fails, the canvas sees no receipt and falls back
 * to the Stop hook on its own. Stops with the returned function.
 */
export function watchInbox(w: InboxWatch): () => void {
  const stop = new AbortController()
  void (async () => {
    let failures = 0
    while (!stop.signal.aborted) {
      const url = new URL(w.url)
      url.searchParams.set('path', w.path)
      url.searchParams.set('timeout', String(WINDOW_MS))
      // Its session's folder: after a canvas restart the bridge is the first to say the session is here.
      url.searchParams.set('cwd', process.cwd())
      try {
        const r = await fetch(url, {
          headers: w.headers ?? {},
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(WINDOW_MS + 5000)]),
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const body = (await r.json()) as { text?: string; replaced?: boolean }
        failures = 0
        // Another bridge of the same session asks now (a nested session shares the inbox): one is enough.
        if (body.replaced) return
        if (body.text && !(await postToInbox(w.path, w.token, body.text)))
          w.log?.('could not write to this session’s inbox')
      } catch (e) {
        if (stop.signal.aborted) return
        // The canvas restarted or is gone for now: try again, slower each time.
        if (failures === 0) w.log?.(`comment delivery paused: ${(e as Error).message}`)
        await new Promise((ok) => setTimeout(ok, BACKOFF_MS[failures++] ?? 15_000))
      }
    }
  })()
  return () => stop.abort()
}
