#!/usr/bin/env node
// Claude Code hook for canvas comments (roadmap Phase 5). Pattern from Twombly's hooks/hook.mjs (MIT):
//   wait  — Stop hook with asyncRewake: long-polls the canvas server; when the user sends a batch it
//           prints the batch to stderr and exits 2, which wakes the idle Claude Code session.
//   check — UserPromptSubmit hook: when the user types "go" (or anything) and a batch is waiting,
//           prints it to stdout so Claude sees it with the prompt.
// Exits 0 quietly when the canvas server is not running.
const mode = process.argv[2] ?? 'wait'
const base = process.env.CANVAS_URL ?? `http://127.0.0.1:${process.env.CANVAS_PORT ?? 4317}`
// Under the hook's 3600 s timeout. Env overrides exist for tests only.
const WAIT_MS = Number(process.env.CANVAS_HOOK_WAIT_MS) || 3_500_000
// Node's fetch (undici) gives up after 300 s without response headers (headersTimeout), and the
// server holds the headers until a batch is sent, so each long-poll window stays under that.
const WINDOW_MS = Number(process.env.CANVAS_HOOK_WINDOW_MS) || 240_000
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000]

// Drain stdin (the hook's JSON) so Claude Code never blocks writing it.
process.stdin.resume()
process.stdin.on('error', () => {})

/** The server's JSON body; { status } for an HTTP error; throws when the request itself fails. */
const get = async (path, ms) => {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(`${base}${path}`, { signal: ctl.signal })
    return r.ok ? await r.json() : { status: r.status }
  } finally {
    clearTimeout(t)
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  if (mode === 'check') {
    const body = await get('/api/hook/check', 3000).catch(() => null)
    if (body?.text) process.stdout.write(`${body.text}\n`)
    process.exit(0)
  }
  const until = Date.now() + WAIT_MS
  let reached = false
  let failures = 0
  while (Date.now() < until) {
    const ms = Math.min(until - Date.now(), WINDOW_MS)
    let body
    try {
      body = await get(`/api/hook/wait?timeout=${ms}`, ms + 5000)
    } catch {
      // Never reached: the canvas isn't running, so there is nothing to wait for.
      if (!reached) process.exit(0)
      // Reached before: a dropped connection or a server restart. Keep waiting.
      await sleep(Math.min(BACKOFF_MS[failures++] ?? 15_000, Math.max(0, until - Date.now())))
      continue
    }
    reached = true
    if (body.text) {
      process.stderr.write(`${body.text}\n`)
      process.exit(2)
    }
    // A newer Stop hook (or shutdown) took over.
    if (body.replaced) process.exit(0)
    // A refusal (4xx) won't change on retry; a server error (5xx) might.
    if (body.status) {
      if (body.status < 500) process.exit(0)
      await sleep(Math.min(BACKOFF_MS[failures++] ?? 15_000, Math.max(0, until - Date.now())))
      continue
    }
    // {} = the window ended with no batch: poll again.
    failures = 0
  }
} catch {}
process.exit(0)
