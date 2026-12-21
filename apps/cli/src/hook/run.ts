// `canvas hook <agent> <mode>` (planning 17 A5): the one hook command every agent is given. It reads the
// agent's input, finds the folder, and when there is no canvas above it answers "allow" before talking
// to anything. Inside a canvas repo it runs the flow or comments mode against that repo's canvas,
// through the hub, and answers in the agent's own format.
//   agents: claude, codex and copilot (Claude Code's shapes), cursor
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectId, projectRoot, readCanvasFile } from '@canvas/projects'
import { hubPlace } from '../hub.ts'
import { COMMENT_MODES, commentsHook } from './comments.mjs'
import { FLOW_MODES, flowHook } from './flow.mjs'
import { type HookInput, hookFolder, readHookInput } from './input.ts'

export const AGENTS = ['claude', 'codex', 'copilot', 'cursor'] as const
export type Agent = (typeof AGENTS)[number]
export const MODES = [...FLOW_MODES, ...COMMENT_MODES] as string[]

/** What the hook says back, collected while a mode runs and written once at the end. */
export interface Answer {
  out: Record<string, unknown>
  stderr: string
  code: number
  deny(reason: string): void
  context(event: string, text: string): void
  block(reason: string): void
  note(text: string): void
  wake(text: string): void
}

export function answerFor(agent: Agent, mode: string): Answer {
  const a: Answer = {
    out: {},
    stderr: '',
    code: 0,
    deny() {},
    context() {},
    block() {},
    note() {},
    wake(text) {
      a.stderr = text
      a.code = 2
    },
  }
  if (agent === 'cursor') {
    // Cursor's before-hooks answer with a permission (to verify against Cursor itself, step A6).
    if (mode === 'pre' || mode === 'guard') a.out = { permission: 'allow' }
    a.deny = (reason) => {
      a.out = { permission: 'deny', user_message: reason, agent_message: reason }
    }
    return a
  }
  a.deny = (reason) => {
    a.out.hookSpecificOutput = {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    }
  }
  a.context = (event, text) => {
    const now = a.out.hookSpecificOutput as { additionalContext?: string } | undefined
    a.out.hookSpecificOutput = {
      hookEventName: event,
      additionalContext: now?.additionalContext ? `${now.additionalContext}\n\n${text}` : text,
    }
  }
  a.block = (reason) => {
    a.out.decision = 'block'
    a.out.reason = reason
  }
  a.note = (text) => {
    a.out.systemMessage = text
  }
  return a
}

/** Cursor's input in the shape the modes read (tool_name / tool_input / cwd). */
function normalize(agent: Agent, mode: string, input: HookInput): HookInput {
  if (agent !== 'cursor') return input
  const out: HookInput = { ...input }
  if (typeof input.command === 'string' && !input.tool_name)
    Object.assign(out, { tool_name: 'Bash', tool_input: { command: input.command } })
  if (typeof input.tool_input === 'string')
    try {
      out.tool_input = JSON.parse(input.tool_input) as Record<string, unknown>
    } catch {
      out.tool_input = {}
    }
  if (mode === 'pre' && typeof out.tool_name === 'string' && !out.tool_name.startsWith('mcp__'))
    out.tool_name = `mcp__canvas__${out.tool_name}`
  return out
}

/** The repo's canvas root for a folder, or null: no hub call, only a walk up the folders. */
export function canvasRootFor(dir: string): string | null {
  try {
    const root = projectRoot(dir)
    return readCanvasFile(root) ? root : null
  } catch {
    return null
  }
}

export interface HookRun {
  agent: Agent
  mode: string
  input: HookInput
  env?: NodeJS.ProcessEnv
  cwd?: string
}

export async function runHook({
  agent,
  mode,
  input: raw,
  env = process.env,
  cwd = process.cwd(),
}: HookRun): Promise<Answer> {
  const answer = answerFor(agent, mode)
  const input = normalize(agent, mode, raw)
  const root = canvasRootFor(hookFolder(input, env, cwd))
  // Not a canvas repo: nothing to check, and nothing started.
  if (!root) return answer
  const hub = hubPlace(env)
  const tokenFile = join(hub.home, 'hub-token')
  const token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : ''
  const base = `http://127.0.0.1:${hub.port}/p/${projectId(root)}`
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {}
  // A repo the hub hasn't seen yet (no agent connected there so far) is known by its id only once
  // resolved. With the hub down this fails, and the mode below finds the app closed.
  await fetch(`http://127.0.0.1:${hub.port}/api/resolve`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ dir: root, start: false }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {})
  if ((FLOW_MODES as string[]).includes(mode))
    await flowHook(mode, input, { base, headers, root, ...bind(answer) })
  else if ((COMMENT_MODES as string[]).includes(mode)) {
    // Only Claude Code wakes an idle session from a Stop hook (asyncRewake).
    if (mode === 'wait' && agent !== 'claude') return answer
    answer.code = await commentsHook(mode, input, { base, headers, env, ...bind(answer) })
  }
  return answer
}

const bind = (a: Answer) => ({
  deny: (r: string) => a.deny(r),
  context: (e: string, t: string) => a.context(e, t),
  block: (r: string) => a.block(r),
  note: (t: string) => a.note(t),
  wake: (t: string) => a.wake(t),
})

/** The command itself: read, run, answer, exit. */
export async function hookCommand(args: string[]): Promise<number> {
  const [agent, mode] = args as [Agent, string]
  if (!AGENTS.includes(agent) || !MODES.includes(mode)) {
    process.stderr.write(`Usage: canvas hook <${AGENTS.join('|')}> <${MODES.join('|')}>\n`)
    // Never in the agent's way because of a bad entry: 0, and the message for whoever reads logs.
    return 0
  }
  const answer = await runHook({ agent, mode, input: await readHookInput() })
  if (Object.keys(answer.out).length) process.stdout.write(JSON.stringify(answer.out))
  if (answer.stderr) process.stderr.write(`${answer.stderr}\n`)
  return answer.code
}
