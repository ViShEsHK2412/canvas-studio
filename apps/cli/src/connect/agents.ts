// What `canvas connect` adds for each agent (planning 17 A6, research 28 §6.1): one MCP server named
// canvas and the canvas hooks, at user level, so no repo ever needs agent files.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { type JsonPath, readJson, readToml, setJson } from './edit.ts'

/** How agents start the canvas command: an absolute program and its first arguments. */
export interface Cli {
  command: string
  args: string[]
}

export class Conflict extends Error {}

export interface FileChange {
  file: string
  /** What it adds, in a few words. */
  what: string
  /** The text with canvas's entries in it (null: no file yet). Throws Unreadable or Conflict. */
  add(text: string | null): string
  /** The text without canvas's entries. Throws Unreadable. */
  remove(text: string): string
  /** Like add, but writes over a canvas entry someone else made (the user said Replace). */
  replace?(text: string | null): string
}

export interface Agent {
  id: 'claude' | 'codex' | 'cursor' | 'copilot'
  name: string
  found(home: string): boolean
  changes(home: string, cli: Cli): FileChange[]
  notes: string[]
}

type Mode = [mode: string, extra?: Record<string, unknown>]
export type Group = { event: string; matcher?: string; modes: Mode[] }

const HOOK = /\shook\s+"?(?:claude|codex|copilot|cursor)"?\s+"?[a-z]+"?$/
/** A hook entry canvas wrote: it runs `<canvas> hook <agent> <mode>`. */
export function isCanvasHook(h: unknown): boolean {
  if (!h || typeof h !== 'object') return false
  const { command, args } = h as { command?: unknown; args?: unknown }
  if (typeof command !== 'string') return false
  const text = [command, ...(Array.isArray(args) ? args.map(String) : [])].join(' ')
  return /canvas/i.test(text) && HOOK.test(text)
}

/** A server entry canvas wrote: it runs `<canvas> mcp`. */
const isCanvasServer = (v: unknown, cli: Cli) => {
  const args = (v as { args?: unknown } | null)?.args
  const command = (v as { command?: unknown } | null)?.command
  return (
    Array.isArray(args) &&
    args.at(-1) === 'mcp' &&
    (command === cli.command || /canvas/i.test(`${command} ${args.join(' ')}`))
  )
}

const BOM = '\uFEFF'
/** Runs an edit on the text without a leading BOM, and puts it back. */
const keepBom = (text: string, edit: (t: string) => string) =>
  text.startsWith(BOM) ? BOM + edit(text.slice(1)) : edit(text)

/** `mcpServers.canvas` (or another key) in a JSON file. */
function jsonServer(
  file: string,
  key: string,
  value: Record<string, unknown>,
  cli: Cli,
): FileChange {
  const path: JsonPath = [key, 'canvas']
  return {
    file,
    what: 'the canvas MCP server',
    add: (text) =>
      keepBom(text ?? '', (t) => {
        const now = (readJson(t || '{}')[key] as Record<string, unknown> | undefined)?.canvas
        if (now !== undefined && !isCanvasServer(now, cli))
          throw new Conflict(
            // The workspace app (before planning 17) served every agent from this one address.
            /127\.0\.0\.1:4317\/mcp/.test(JSON.stringify(now))
              ? 'already has a canvas server from an older Canvas Studio'
              : 'already has a server named canvas that Canvas Studio did not add',
          )
        return isDeepStrictEqual(now, value) ? t : setJson(t, path, value)
      }),
    replace: (text) =>
      keepBom(text ?? '', (t) => {
        const now = (readJson(t || '{}')[key] as Record<string, unknown> | undefined)?.canvas
        return isDeepStrictEqual(now, value) ? t : setJson(t, path, value)
      }),
    remove: (text) =>
      keepBom(text, (t) => {
        const servers = readJson(t)[key] as Record<string, unknown> | undefined
        if (!servers || !isCanvasServer(servers.canvas, cli)) return t
        const out = setJson(t, path, undefined)
        return Object.keys(servers).length === 1 ? setJson(out, [key], undefined) : out
      }),
  }
}

/** Canvas's hook groups in a Claude-style hooks file ({hooks: {Event: [{matcher, hooks: [...]}]}}). */
function jsonHooks(
  file: string,
  groups: Group[],
  entry: (mode: string) => Record<string, unknown>,
): FileChange {
  const remove = (t: string) => {
    let out = t
    const hooks = readJson(t).hooks
    if (!hooks || typeof hooks !== 'object') return t
    for (const [event, list] of Object.entries(hooks as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue
      const ours = list.flatMap((g, i) => {
        const hs = (g as { hooks?: unknown })?.hooks
        return Array.isArray(hs) && hs.length && hs.every(isCanvasHook) ? [i] : []
      })
      for (const i of ours.reverse()) out = setJson(out, ['hooks', event, i], undefined)
      if (ours.length === list.length) out = setJson(out, ['hooks', event], undefined)
    }
    const left = readJson(out).hooks
    return left && typeof left === 'object' && !Object.keys(left).length
      ? setJson(out, ['hooks'], undefined)
      : out
  }
  const count = groups.reduce((n, g) => n + g.modes.length, 0)
  return {
    file,
    what: `${count} canvas hooks`,
    remove: (text) => keepBom(text, remove),
    add: (text) =>
      keepBom(text ?? '', (t) => {
        let out = t ? remove(t) : '{}\n'
        for (const { event, matcher, modes } of groups) {
          const group = {
            ...(matcher ? { matcher } : {}),
            hooks: modes.map(([mode, extra]) => ({ ...entry(mode), ...extra })),
          }
          if (!Array.isArray((readJson(out).hooks as Record<string, unknown> | undefined)?.[event]))
            out = setJson(out, ['hooks', event], [])
          out = setJson(out, ['hooks', event, -1], group)
        }
        // Already there, in the same places: leave the file as it was.
        return t && isDeepStrictEqual(readJson(out), readJson(t)) ? t : out
      }),
  }
}

const MARK = '# canvas: added by Canvas Studio (canvas disconnect codex takes it out)'

/** `[mcp_servers.canvas]` in Codex's config.toml, as a block of its own after a marker line. */
function tomlServer(file: string, cli: Cli): FileChange {
  const strip = (t: string) => {
    const eol = t.includes('\r\n') ? '\r\n' : '\n'
    const lines = t.split(eol)
    const at = lines.indexOf(MARK)
    if (at < 0) return t
    let end = at + 1
    while (
      end < lines.length &&
      !(lines[end]?.startsWith('[') && !lines[end]?.startsWith('[mcp_servers.canvas'))
    )
      end++
    const from = at > 0 && lines[at - 1] === '' ? at - 1 : at
    lines.splice(from, end - from)
    return lines.join(eol)
  }
  return {
    file,
    what: 'the canvas MCP server',
    remove: (text) => {
      readToml(text)
      return strip(text)
    },
    add: (text) => {
      const t = text ?? ''
      const now = (readToml(t).mcp_servers as Record<string, unknown> | undefined)?.canvas
      if (now !== undefined && !t.split(/\r?\n/).includes(MARK))
        throw new Conflict('already has [mcp_servers.canvas] that Canvas Studio did not add')
      const eol = t.includes('\r\n') ? '\r\n' : '\n'
      const block = [
        MARK,
        '[mcp_servers.canvas]',
        `command = ${JSON.stringify(cli.command)}`,
        `args = ${JSON.stringify([...cli.args, 'mcp'])}`,
        '',
      ].join(eol)
      const rest = strip(t)
      const gap = !rest ? '' : rest.endsWith(eol) ? eol : eol + eol
      const out = rest + gap + block
      readToml(out)
      return out === t ? t : out
    },
  }
}

/** Claude Code's canvas hooks. `tools` matches the canvas tools: mcp__canvas__ from connect,
 * mcp__plugin_canvas_canvas__ from the plugin. */
export const claudeGroups = (tools = '^mcp__canvas__'): Group[] => [
  { event: 'Stop', modes: [['wait', { asyncRewake: true, timeout: 3600 }]] },
  { event: 'Stop', modes: [['stop']] },
  { event: 'UserPromptSubmit', modes: [['check'], ['prompt']] },
  { event: 'PreToolUse', matcher: tools, modes: [['pre', { onFailure: 'block' }]] },
  {
    event: 'PreToolUse',
    matcher: '^(Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell)$',
    modes: [['guard']],
  },
  { event: 'SessionStart', modes: [['here']] },
  { event: 'SessionStart', matcher: 'compact|clear', modes: [['session']] },
  { event: 'SubagentStart', modes: [['subagent']] },
  { event: 'SubagentStop', modes: [['stop']] },
  {
    event: 'ConfigChange',
    matcher: 'user_settings|project_settings|local_settings',
    modes: [['config']],
  },
  { event: 'Interrupt', modes: [['stopped'], ['interrupted']] },
  { event: 'StopFailure', modes: [['stopped']] },
  { event: 'SessionEnd', modes: [['end']] },
]

// Codex: no ConfigChange or StopFailure, and no way to wake an idle session; Interrupt and SessionEnd
// hooks may run 3 s at most (research: Codex hooks).
const CODEX_GROUPS: Group[] = [
  { event: 'Stop', modes: [['stop']] },
  { event: 'UserPromptSubmit', modes: [['check'], ['prompt']] },
  { event: 'PreToolUse', matcher: '^mcp__canvas__', modes: [['pre']] },
  { event: 'PreToolUse', matcher: '^(Bash|apply_patch)$', modes: [['guard']] },
  { event: 'SessionStart', modes: [['here']] },
  { event: 'SessionStart', matcher: 'compact|clear', modes: [['session']] },
  { event: 'SubagentStart', modes: [['subagent']] },
  { event: 'SubagentStop', modes: [['stop']] },
  {
    event: 'Interrupt',
    modes: [
      ['stopped', { timeout: 3 }],
      ['interrupted', { timeout: 3 }],
    ],
  },
  { event: 'SessionEnd', modes: [['end', { timeout: 3 }]] },
]

/** One Claude Code hook entry: `<canvas> hook claude <mode>`. */
export const claudeHook = (cli: Cli) => (mode: string) => ({
  type: 'command',
  command: cli.command,
  args: [...cli.args, 'hook', 'claude', mode],
  timeout: 10,
})

const quote = (s: string) => (/[\s"]/.test(s) ? JSON.stringify(s) : s)

export const AGENTS: Agent[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    found: (home) => existsSync(join(home, '.claude')) || existsSync(join(home, '.claude.json')),
    changes: (home, cli) => [
      jsonServer(
        join(home, '.claude.json'),
        'mcpServers',
        { type: 'stdio', command: cli.command, args: [...cli.args, 'mcp'], env: {} },
        cli,
      ),
      jsonHooks(join(home, '.claude', 'settings.json'), claudeGroups(), claudeHook(cli)),
    ],
    notes: ['Sessions already open see the canvas after a restart.'],
  },
  {
    id: 'codex',
    name: 'Codex',
    found: (home) => existsSync(join(home, '.codex')),
    changes: (home, cli) => [
      tomlServer(join(home, '.codex', 'config.toml'), cli),
      jsonHooks(join(home, '.codex', 'hooks.json'), CODEX_GROUPS, (mode) => ({
        type: 'command',
        command: [cli.command, ...cli.args].map(quote).concat('hook', 'codex', mode).join(' '),
        timeout: 10,
      })),
    ],
    notes: ['Codex runs new hooks only after you trust them once: type /hooks in Codex.'],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    found: (home) => existsSync(join(home, '.cursor')),
    changes: (home, cli) => [
      jsonServer(
        join(home, '.cursor', 'mcp.json'),
        'mcpServers',
        {
          command: cli.command,
          args: [...cli.args, 'mcp'],
          env: { CANVAS_PROJECT_DIR: `\${workspaceFolder}` },
        },
        cli,
      ),
    ],
    notes: [
      "No hooks yet: Cursor's hook format could not be confirmed, so the skill flow isn't enforced there.",
    ],
  },
  {
    id: 'copilot',
    name: 'Copilot CLI',
    found: (home) => existsSync(join(home, '.copilot')),
    changes: (home, cli) => [
      jsonServer(
        join(home, '.copilot', 'mcp-config.json'),
        'mcpServers',
        { type: 'local', command: cli.command, args: [...cli.args, 'mcp'], tools: ['*'] },
        cli,
      ),
    ],
    notes: [
      "Hooks come from Claude Code's settings, which Copilot CLI also reads, so none are added twice.",
    ],
  },
]
