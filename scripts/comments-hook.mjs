#!/usr/bin/env node
// Claude Code hook for canvas comments (planning 23). Every mode first tells the canvas server which
// session this is and where its inbox is, so Send can write a batch straight into it:
//   here    — SessionStart: just that.
//   stopped — Interrupt and StopFailure: the turn is over, though no Stop hook runs.
//   end     — SessionEnd: the session is gone.
//   check   — UserPromptSubmit: names the batches the prompt carries (proof one arrived), and when
//             one is still waiting prints it to stdout, so Claude sees it with the prompt.
//   wait    — Stop hook with asyncRewake (pattern from Twombly's hooks/hook.mjs, MIT): long-polls the
//             server; a batch it gets is printed to stderr with exit 2, which wakes the idle session.
//             The way in when the inbox fails, and how a restarted server learns of an idle session.
// Exits 0 quietly when the canvas server is not running.
const mode = process.argv[2] ?? 'wait'
const base = process.env.CANVAS_URL || `http://127.0.0.1:${process.env.CANVAS_PORT || 4317}`
// Under the hook's 3600 s timeout. Env overrides exist for tests only.
const WAIT_MS = Number(process.env.CANVAS_HOOK_WAIT_MS) || 3_500_000
// Node's fetch (undici) gives up after 300 s without response headers (headersTimeout), and the
// server holds the headers until a batch is sent, so each long-poll window stays under that.
const WINDOW_MS = Number(process.env.CANVAS_HOOK_WINDOW_MS) || 240_000
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000]

const readStdin = () =>
  new Promise((done) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (d) => {
      data += d
    })
    process.stdin.on('end', () => done(data))
    process.stdin.on('error', () => done(data))
  })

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

const input = await readStdin().then((s) => {
  try {
    return JSON.parse(s) ?? {}
  } catch {
    return {}
  }
})
const session = String(input.session_id ?? '')
const who = session ? `session=${encodeURIComponent(session)}` : ''

/** The inbox's token is a credential for this session: it only goes to this machine. */
const LOCAL = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/.test(base)

/** Tells the server about this session. Never in the way: an older canvas just refuses it. */
const tell = async (event, batches) => {
  if (!session) return
  await fetch(`${base}/api/hook/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      session_id: session,
      event,
      batches,
      ...(LOCAL && {
        inbox: process.env.CLAUDE_CODE_MESSAGING_SOCKET,
        token: process.env.CLAUDE_CODE_MESSAGING_TOKEN,
      }),
    }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {})
}

/** The batches a prompt brings: the server's wake text starts with them. */
const batchesIn = (prompt) =>
  [...String(prompt ?? '').matchAll(/Canvas comment batch (b\d+(?:, b\d+)*):/g)].flatMap((m) =>
    m[1].split(', '),
  )

const EVENTS = { here: 'here', stopped: 'stop', end: 'end' }

try {
  if (EVENTS[mode]) {
    await tell(EVENTS[mode])
    process.exit(0)
  }
  if (mode === 'check') {
    await tell('prompt', batchesIn(input.prompt))
    const body = await get(`/api/hook/check?${who}`, 3000).catch(() => null)
    if (body?.text) process.stdout.write(`${body.text}\n`)
    process.exit(0)
  }
  await tell('stop')
  const until = Date.now() + WAIT_MS
  let reached = false
  let failures = 0
  while (Date.now() < until) {
    const ms = Math.min(until - Date.now(), WINDOW_MS)
    let body
    try {
      // Again each time: a canvas that restarted knows nobody.
      if (reached) await tell('here')
      body = await get(`/api/hook/wait?timeout=${ms}&${who}`, ms + 5000)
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
