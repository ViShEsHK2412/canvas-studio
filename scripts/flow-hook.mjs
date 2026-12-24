#!/usr/bin/env node
// Claude Code hooks for skill flows (planning 14, 22). The canvas server keeps a record per prompt;
// this script relays Claude Code's own hook input to it. Modes:
//   prompt   — UserPromptSubmit: a new turn, nothing reported yet; hands Claude the prompt steps, and
//              the matched steps when the message asks for design work.
//   session  — SessionStart (after compaction or /clear): hands Claude what is still to do.
//   subagent — SubagentStart: the same for a subagent, which starts with a record of its own.
//   pre      — PreToolUse on every canvas tool: says which turn the call belongs to. The server's own
//              gate decides whether it may build. Denies when it can't ask: no answer is not a yes.
//   stop     — Stop and SubagentStop: blocks stopping while an "after building" step of a turn that
//              built is not done.
//   guard   — PreToolUse on file and shell tools: keeps canvas files and the canvas server behind the
//             canvas tools. Decided here, so it works with the canvas closed and never blocks other work.
//             An edit to app UI code also asks the server which steps come first; closed = go on.
//   config  — ConfigChange: a settings change that turns these hooks off isn't loaded.
//   interrupted — Interrupt: the user stopped Claude, so the turn is over.
// Only `pre` blocks when the server is off: the canvas tools need it anyway.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

const mode = process.argv[2]
const port = process.env.CANVAS_PORT ?? 4317
const base = process.env.CANVAS_URL ?? `http://127.0.0.1:${port}`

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

/** The call's fingerprint, so the server knows the MCP call it belongs to: callHash in flow.ts. */
const sorted = (v) =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : v
const callHash = (tool, args) =>
  createHash('sha256')
    .update(`${tool}\n${JSON.stringify(sorted(args ?? {}))}`)
    .digest('hex')

/** Sends the hook's input, with file contents only for UI code; the server's answer, or a throw. */
const ask = async (hook_event_name, input, more = {}) => {
  const { session_id, prompt_id, agent_id, transcript_path, tool_name, tool_input } = input
  const { step, status } = tool_input ?? {}
  const tool = tool_name?.replace(/^mcp__(?:plugin_canvas_)?canvas__/, '')
  const r = await fetch(`${base}/api/flow/hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      hook_event_name,
      session_id,
      prompt_id,
      agent_id,
      transcript_path,
      tool_name,
      tool_input: { step, status },
      ...(tool ? { call_hash: callHash(tool, tool_input) } : {}),
      ...(input.prompt ? { prompt: String(input.prompt).slice(0, 4000) } : {}),
      ...more,
    }),
    signal: AbortSignal.timeout(6000),
  })
  if (r.ok) return r.json()
  throw new Error(
    r.status === 404 || r.status === 403
      ? 'The running Canvas Studio is an older version than its hooks: ask the user to restart it.'
      : `Canvas Studio answered ${r.status}.`,
  )
}

const print = (o) => process.stdout.write(JSON.stringify(o))
const deny = (permissionDecisionReason) =>
  print({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason,
    },
  })
/** What the flow has to say rides along as added context: every turn, and again after compaction. */
const give = (hookEventName, additionalContext) =>
  additionalContext && print({ hookSpecificOutput: { hookEventName, additionalContext } })

// The workspace's own files: objects, and everything the server keeps in .canvas. Temp folders of the
// same name (tests) are not it, so a path has to start there or go through `workspace`.
const OURS = String.raw`(?:(?:[^\s"'\x60;|&<>]*[\\/])?workspace[\\/]+(?:\.canvas|objects|workspace\.json)|(?:\.[\\/]+)?\.canvas)(?![\w.-])`
const START = String.raw`(?:^|[\s"'\x60=(])`
const REST = String.raw`[^\s"'\x60;|&<>)]*`
const WRITES = [
  // > file, >> file
  new RegExp(String.raw`>\s*["']?${OURS}`, 'i'),
  // rm, tee, sed -i and the PowerShell ones name the file they change anywhere after them.
  new RegExp(
    String.raw`\b(?:rm|rmdir|del|touch|truncate|tee|sed\s+(?:-\w+\s+)*-i\S*|perl\s+-\w*i\w*|Remove-Item|Set-Content|Add-Content|Out-File|Clear-Content|New-Item|Rename-Item)\b[^;|&\n]*?${START}${OURS}`,
    'i',
  ),
  // cp and mv change the last path; copying out is reading.
  new RegExp(
    String.raw`\b(?:cp|mv|copy|move|xcopy|robocopy|rsync|Copy-Item|Move-Item)\b[^;|&\n]*${START}${OURS}${REST}["']?\s*(?:$|[;|&\n])`,
    'im',
  ),
]
const SCRIPT_WRITE =
  /\b(?:writeFile|appendFile|createWriteStream|copyFile|rename|unlink|rmtree|write_text|write_bytes)|\bopen\([^)]*,\s*["'](?:w|a|x|r\+)/i
const CLIENT =
  /\b(?:curl|wget|fetch|axios|requests?|urllib|http\.request|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/i
/** The parts of the server that act for an agent. Reading /api is fine, and its writes need the app's key. */
const SERVER = new RegExp(
  String.raw`(?:127\.0\.0\.1|localhost|\[::1\]):${port}/+(?:mcp|api/+(?:flow|hook))(?![\w-])`,
  'i',
)

function guard({ tool_name, tool_input: t = {} }) {
  const file = t.file_path ?? t.notebook_path
  const tools = 'Use the canvas tools (create_objects, update_objects, set_style).'
  if (typeof file === 'string')
    return new RegExp(`^${OURS}`, 'i').test(file.replace(/\s/g, '_')) ||
      /[\\/]\.canvas[\\/]/i.test(file)
      ? `Canvas files are written by the canvas server, so the skill flow, history and open canvas stay right. ${tools}`
      : null
  const cmd = t.command
  if ((tool_name !== 'Bash' && tool_name !== 'PowerShell') || typeof cmd !== 'string') return null
  if (CLIENT.test(cmd) && SERVER.test(cmd))
    return `This calls the canvas server around its tools and the skill flow. ${tools}`
  if (
    WRITES.some((w) => w.test(cmd)) ||
    (SCRIPT_WRITE.test(cmd) && new RegExp(START + OURS, 'i').test(cmd))
  )
    return `This writes canvas files around the canvas tools and the skill flow. ${tools}`
  return null
}

// --- app code (planning 22 L12) ------------------------------------------------------------------
// This script only knows which files could be UI code; the server has the flow and its paths.
const UI = /\.(?:css|tsx|jsx|html|svg)$/i
const NOT_UI = /(?:^|\/)(?:node_modules|dist|build|coverage)\/|\.(?:test|spec|stories)\.\w+$/
const MAX_FILE = 400_000
const MAX_FILES = 200
const lf = (s) => s.replaceAll('\r\n', '\n')
const read = (file) =>
  existsSync(file) && statSync(file).size <= MAX_FILE ? lf(readFileSync(file, 'utf8')) : ''

/** The edit a file tool is about to make, or null when it isn't UI code of this project. */
function codeEdit({ tool_name, tool_input: t = {}, cwd }, root) {
  if (!root || typeof t.file_path !== 'string' || !UI.test(t.file_path)) return null
  const file = resolve(cwd ?? root, t.file_path)
  const path = relative(root, file).replaceAll('\\', '/')
  if (path.startsWith('..') || isAbsolute(path) || NOT_UI.test(path)) return null
  const before = read(file)
  if (tool_name === 'Write') return { path, before, after: lf(String(t.content ?? '')) }
  let after = before
  for (const e of t.edits ?? [t]) {
    if (typeof e.old_string !== 'string' || typeof e.new_string !== 'string') continue
    const [was, now] = [lf(e.old_string), () => lf(e.new_string)]
    after = e.replace_all ? after.replaceAll(was, now) : after.replace(was, now)
  }
  return { path, before, after }
}

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    timeout: 3000,
    maxBuffer: 20_000_000,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  })
const GLOBS = ['*.css', '*.tsx', '*.jsx', '*.html', '*.svg']
const listed = (out) => out.split('\0').filter((p) => p && !NOT_UI.test(p))
/** UI files that differ from a commit, new ones included. */
const changedSince = (root, commit) =>
  [
    ...new Set([
      ...listed(git(root, 'diff', '--name-only', '--relative', '-z', commit, '--', ...GLOBS)),
      ...listed(git(root, 'ls-files', '-o', '--exclude-standard', '-z', '--', ...GLOBS)),
    ]),
  ].slice(0, MAX_FILES)

/** Where the app code stood when the turn began: the commit, and what already differed from it. */
function codeNow(root) {
  try {
    const head = git(root, 'rev-parse', 'HEAD').trim()
    const dirty = Object.fromEntries(changedSince(root, head).map((p) => [p, read(join(root, p))]))
    return { head, at: Date.now(), dirty }
  } catch {
    return null // no git, or no commit yet: scripted edits can't be told apart
  }
}
/** Files written during the turn, also by scripts and also when committed since. */
function codeSince(root, { head, at, dirty }) {
  const was = (p) => {
    if (p in dirty) return dirty[p]
    try {
      return lf(git(root, 'show', `${head}:./${p}`))
    } catch {
      return ''
    }
  }
  const moved = git(root, 'rev-parse', 'HEAD').trim() !== head
  const since = `--since=${Math.floor(at / 1000)}`
  // A pull or a branch switch brings in files nobody wrote in this turn.
  const brought = (p) =>
    moved &&
    !git(root, 'status', '--porcelain', '--', p).trim() &&
    !git(root, 'log', '--format=%H', since, `${head}..HEAD`, '--', p).trim()
  return [...new Set([...changedSince(root, head), ...Object.keys(dirty)])]
    .map((path) => ({ path, before: was(path), after: read(join(root, path)) }))
    .filter((f) => f.after && f.before !== f.after && !brought(f.path))
}

// --- the hooks themselves (planning 22 L4c) ------------------------------------------------------
/** Whether the flow's hooks are still in the project's settings. */
function hooksLeft(root) {
  let text = ''
  for (const f of ['settings.json', 'settings.local.json']) {
    const file = join(root, '.claude', f)
    if (!existsSync(file)) continue
    const s = JSON.parse(readFileSync(file, 'utf8'))
    if (s.disableAllHooks === true) return false
    text += JSON.stringify(s.hooks ?? {})
  }
  return ['prompt', 'pre', 'guard', 'stop'].every((m) =>
    new RegExp(String.raw`flow-hook\.mjs[\\\s",]+${m}\b`).test(text),
  )
}

try {
  const input = JSON.parse((await readStdin()) || '{}')
  const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd
  const starts = { prompt: 'UserPromptSubmit', session: 'SessionStart', subagent: 'SubagentStart' }
  if (starts[mode]) {
    const code = mode === 'prompt' && root ? codeNow(root) : null
    give(starts[mode], (await ask(starts[mode], input, code ? { code } : {})).context)
  } else if (mode === 'config') {
    let on = false
    try {
      on = hooksLeft(root)
    } catch {
      // Settings that can't be read load no hooks either.
    }
    if (!on) {
      print({ decision: 'block', reason: 'This would turn the skill flow hooks off.' })
      await ask('ConfigChange', input)
    }
  } else if (mode === 'interrupted') await ask('Interrupt', input)
  else if (mode === 'stop') {
    let changed
    if (!input.agent_id && root) {
      const { start } = await ask('CodeStart', input)
      try {
        if (start) changed = codeSince(root, start)
      } catch {
        // git is busy or gone: the gate on the edit tools still holds.
      }
    }
    const { reason } = await ask(
      input.agent_id ? 'SubagentStop' : 'Stop',
      input,
      changed ? { changed } : {},
    )
    if (reason) print({ decision: 'block', reason })
  } else if (mode === 'pre') {
    // An app from before the server's own gate still answers with a reason.
    const { reason } = await ask('PreToolUse', input)
    if (reason) deny(reason)
  } else if (mode === 'guard') {
    const reason = guard(input)
    const edit = reason ? null : codeEdit(input, root)
    if (reason) deny(reason)
    else if (edit) {
      const { reason: first } = await ask('PreToolUse', input, { edit })
      if (first) deny(first)
    }
  }
} catch (e) {
  if (mode === 'pre')
    deny(
      `The skill flow can't be checked, so this call was not made. ${
        e?.cause?.code === 'ECONNREFUSED'
          ? 'Canvas Studio is not running: ask the user to open it.'
          : e?.name === 'TimeoutError'
            ? 'Canvas Studio did not answer in time: try again.'
            : (e?.message ?? e)
      }`,
    )
  // The others never get in the way: the canvas may simply be closed.
}
