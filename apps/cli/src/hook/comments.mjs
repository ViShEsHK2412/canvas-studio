// Comment hooks (planning 23), moved from scripts/comments-hook.mjs into `canvas hook` (planning 17
// A5). Every mode first tells the canvas server which session this is and where its inbox is, so Send
// can write a batch straight into it:
//   here    — SessionStart: just that.
//   stopped — Interrupt and StopFailure: the turn is over, though no Stop hook runs.
//   end     — SessionEnd: the session is gone.
//   check   — UserPromptSubmit: names the batches the prompt carries (proof one arrived), and when one
//             is still waiting hands it to the agent with the prompt.
//   wait    — Stop hook with asyncRewake (pattern from Twombly's hooks/hook.mjs, MIT): long-polls the
//             server; a batch it gets is printed to stderr with exit 2, which wakes the idle session.
// Quiet when the canvas is not running.

export const COMMENT_MODES = ['here', 'stopped', 'end', 'check', 'wait']

const EVENTS = { here: 'here', stopped: 'stop', end: 'end' }
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** The batches a prompt brings: the server's wake text starts with them. */
const batchesIn = (prompt) =>
  [...String(prompt ?? '').matchAll(/Canvas comment batch (b\d+(?:, b\d+)*):/g)].flatMap((m) =>
    m[1].split(', '),
  )

/**
 * Runs one comments mode. Returns the exit code: 2 when `wait` wakes the session.
 * @param {string} mode
 * @param {Record<string, any>} input
 * @param {{
 *   base: string, headers: Record<string, string>, env: NodeJS.ProcessEnv,
 *   context: (event: string, text: string) => void, wake: (text: string) => void,
 * }} ctx
 * @returns {Promise<number>}
 */
export async function commentsHook(mode, input, ctx) {
  const { base, headers, env } = ctx
  // Under the hook's 3600 s timeout. Env overrides exist for tests only.
  const WAIT_MS = Number(env.CANVAS_HOOK_WAIT_MS) || 3_500_000
  // Node's fetch gives up after 300 s without response headers, and the server holds the headers until
  // a batch is sent, so each long-poll window stays under that.
  const WINDOW_MS = Number(env.CANVAS_HOOK_WINDOW_MS) || 240_000
  const session = String(input.session_id ?? '')
  const who = session ? `session=${encodeURIComponent(session)}` : ''
  /** The inbox's token is a credential for this session: it only goes to this machine. */
  const LOCAL = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/.test(base)

  /** The server's JSON body; { status } for an HTTP error; throws when the request itself fails. */
  const get = async (path, ms) => {
    const r = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(ms) })
    return r.ok ? await r.json() : { status: r.status }
  }
  /** Tells the server about this session. Never in the way: an older canvas just refuses it. */
  const tell = async (event, batches) => {
    if (!session) return
    await fetch(`${base}/api/hook/session`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        session_id: session,
        event,
        batches,
        ...(LOCAL && {
          inbox: env.CLAUDE_CODE_MESSAGING_SOCKET,
          token: env.CLAUDE_CODE_MESSAGING_TOKEN,
        }),
      }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {})
  }

  try {
    if (EVENTS[mode]) {
      await tell(EVENTS[mode])
      return 0
    }
    if (mode === 'check') {
      await tell('prompt', batchesIn(input.prompt))
      const body = await get(`/api/hook/check?${who}`, 3000).catch(() => null)
      if (body?.text) ctx.context('UserPromptSubmit', body.text)
      return 0
    }
    if (mode !== 'wait') return 0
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
        if (!reached) return 0
        // Reached before: a dropped connection or a server restart. Keep waiting.
        await sleep(Math.min(BACKOFF_MS[failures++] ?? 15_000, Math.max(0, until - Date.now())))
        continue
      }
      reached = true
      if (body.text) {
        ctx.wake(body.text)
        return 2
      }
      // A newer Stop hook (or shutdown) took over.
      if (body.replaced) return 0
      // A refusal (4xx) won't change on retry; a server error (5xx) might.
      if (body.status) {
        if (body.status < 500) return 0
        await sleep(Math.min(BACKOFF_MS[failures++] ?? 15_000, Math.max(0, until - Date.now())))
        continue
      }
      // {} = the window ended with no batch: poll again.
      failures = 0
    }
  } catch {}
  return 0
}
