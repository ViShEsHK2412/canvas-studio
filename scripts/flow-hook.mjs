#!/usr/bin/env node
// Claude Code hooks for skill flows (planning 14). The canvas server keeps the per-turn record; this
// script only relays. Modes:
//   prompt  — UserPromptSubmit: a new turn, nothing reported yet; hands Claude the prompt steps.
//   session — SessionStart (after compaction or /clear): hands Claude the prompt steps again.
//   skill  — PostToolUse on Skill: tells the server which skill really ran.
//   pre    — PreToolUse on the canvas build tools: denies the build until the "while building"
//            steps are checked and reported.
//   stop   — Stop: blocks stopping while an "after building" step of a turn that built is unreported.
// Exits 0 quietly when the canvas server is off or there is no flow, so it never gets in the way.
const mode = process.argv[2]
const base = process.env.CANVAS_URL ?? `http://127.0.0.1:${process.env.CANVAS_PORT ?? 4317}`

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

const call = async (path, init) => {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 3000)
  try {
    const r = await fetch(`${base}${path}`, { ...init, signal: ctl.signal })
    return r.ok ? await r.json() : null
  } finally {
    clearTimeout(t)
  }
}
const post = (path, body) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

try {
  const input = JSON.parse((await readStdin()) || '{}')
  // The flow's prompt steps ride along as added context: every turn, and again after compaction.
  const give = (hookEventName, prompts) =>
    prompts &&
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: prompts } }),
    )
  if (mode === 'prompt') give('UserPromptSubmit', (await post('/api/flow/turn', {}))?.prompts)
  else if (mode === 'session') give('SessionStart', (await call('/api/flow/prompts'))?.prompts)
  else if (mode === 'skill') {
    const t = input.tool_input ?? {}
    const skill = t.skill ?? t.command ?? t.name
    if (typeof skill === 'string') await post('/api/flow/invoked', { skill })
  } else if (mode === 'pre') {
    const r = await call('/api/flow/hold?phase=build')
    if (r?.reason)
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: r.reason,
          },
        }),
      )
  } else if (mode === 'stop') {
    const r = await call('/api/flow/hold?phase=after')
    if (r?.reason) process.stdout.write(JSON.stringify({ decision: 'block', reason: r.reason }))
  }
} catch {
  // Server off, no flow, odd input: never block Claude because of the hook itself.
}
process.exit(0)
