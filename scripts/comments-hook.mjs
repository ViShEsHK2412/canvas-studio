#!/usr/bin/env node
// Claude Code hook for canvas comments (roadmap Phase 5). Pattern from Twombly's hooks/hook.mjs (MIT):
//   wait  — Stop hook with asyncRewake: long-polls the canvas server; when the user sends a batch it
//           prints the batch to stderr and exits 2, which wakes the idle Claude Code session.
//   check — UserPromptSubmit hook: when the user types "go" (or anything) and a batch is waiting,
//           prints it to stdout so Claude sees it with the prompt.
// Exits 0 quietly when the canvas server is not running.
const mode = process.argv[2] ?? 'wait'
const base = process.env.CANVAS_URL ?? `http://127.0.0.1:${process.env.CANVAS_PORT ?? 4317}`
const WAIT_MS = 3_500_000 // under the hook's 3600 s timeout

// Drain stdin (the hook's JSON) so Claude Code never blocks writing it.
process.stdin.resume()
process.stdin.on('error', () => {})

const get = async (path, ms) => {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(`${base}${path}`, { signal: ctl.signal })
    return r.ok ? await r.json() : null
  } finally {
    clearTimeout(t)
  }
}

try {
  if (mode === 'check') {
    const body = await get('/api/hook/check', 3000).catch(() => null)
    if (body?.text) process.stdout.write(`${body.text}\n`)
    process.exit(0)
  }
  const until = Date.now() + WAIT_MS
  while (Date.now() < until) {
    const left = until - Date.now()
    const ms = Math.min(left, 600_000)
    const body = await get(`/api/hook/wait?timeout=${ms}`, ms + 5000).catch(() => undefined)
    if (body?.text) {
      process.stderr.write(`${body.text}\n`)
      process.exit(2)
    }
    // undefined = server unreachable; replaced = a newer Stop hook (or shutdown) took over; {} = poll window ended.
    if (!body || body.replaced) process.exit(0)
  }
} catch {}
process.exit(0)
