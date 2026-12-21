// What a hook gets (planning 17 A5): stdin as UTF-8 bytes with any BOM taken off (Cursor on Windows
// sends one, research 28 §6.2), parsed once, and the folder the agent is working in.
import type { Readable } from 'node:stream'

export type HookInput = Record<string, unknown> & {
  session_id?: string
  cwd?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  prompt?: string
  agent_id?: string
  workspace_roots?: string[]
}

export function parseHookInput(bytes: Buffer): HookInput {
  let text = bytes.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  text = text.trim()
  if (!text) return {}
  try {
    const v = JSON.parse(text) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as HookInput) : {}
  } catch {
    return {}
  }
}

export function readHookInput(stdin: Readable = process.stdin): Promise<HookInput> {
  return new Promise((done) => {
    const parts: Buffer[] = []
    stdin.on('data', (c: Buffer | string) => parts.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
    stdin.on('end', () => done(parseHookInput(Buffer.concat(parts))))
    stdin.on('error', () => done(parseHookInput(Buffer.concat(parts))))
  })
}

/**
 * The agent's folder: Claude Code's project folder, the payload's cwd (Claude, Codex, Copilot), Cursor's
 * first workspace root, then the hook's own working directory.
 */
export function hookFolder(input: HookInput, env: NodeJS.ProcessEnv, cwd: string): string {
  const roots = Array.isArray(input.workspace_roots) ? input.workspace_roots : []
  for (const v of [env.CLAUDE_PROJECT_DIR, input.cwd, roots[0]])
    if (typeof v === 'string' && v.trim() && !v.includes('${')) return v
  return cwd
}
