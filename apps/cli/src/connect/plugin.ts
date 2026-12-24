// The Claude Code plugin (planning 17 D1): the same MCP server and hooks as `canvas connect claude`,
// as a plugin for people who prefer plugins. It is written to a local marketplace in the canvas home
// and installed with Claude Code's own `claude plugin` commands. Never both at once: installing it
// takes out what connect added, and connect leaves Claude Code alone while the plugin is on.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type Cli, claudeGroups, claudeHook } from './agents.ts'

export const MARKET = 'canvas-studio'
export const PLUGIN = `canvas@${MARKET}`
/** What Claude Code calls the plugin's canvas tools: mcp__plugin_<plugin>_<server>__<tool>. */
export const PLUGIN_TOOLS = '^mcp__plugin_canvas_canvas__'

const claudeDir = (home: string, env: NodeJS.ProcessEnv) =>
  env.CLAUDE_CONFIG_DIR || join(home, '.claude')
const readJson = (file: string): Record<string, unknown> => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

/** The plugin is installed and turned on. */
export function pluginOn(home: string, env: NodeJS.ProcessEnv = process.env) {
  const on = readJson(join(claudeDir(home, env), 'settings.json')).enabledPlugins as
    | Record<string, unknown>
    | undefined
  return on?.[PLUGIN] === true
}

/** The plugin is installed, on or off. */
export function pluginInstalled(home: string, env: NodeJS.ProcessEnv = process.env) {
  const list = readJson(join(claudeDir(home, env), 'plugins', 'installed_plugins.json')).plugins as
    | Record<string, unknown>
    | undefined
  return Boolean(list?.[PLUGIN]) || pluginOn(home, env)
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`

/** The marketplace's files, by path. The version follows the content, so a new canvas command
 * reaches Claude Code on `claude plugin update`. */
export function pluginFiles(cli: Cli): Record<string, string> {
  const hook = claudeHook(cli)
  const hooks: Record<string, unknown[]> = {}
  for (const { event, matcher, modes } of claudeGroups(PLUGIN_TOOLS)) {
    hooks[event] ??= []
    hooks[event].push({
      ...(matcher ? { matcher } : {}),
      hooks: modes.map(([mode, extra]) => ({ ...hook(mode), ...extra })),
    })
  }
  const body = {
    'canvas/.mcp.json': json({
      mcpServers: { canvas: { command: cli.command, args: [...cli.args, 'mcp'] } },
    }),
    'canvas/hooks/hooks.json': json({
      description: 'Canvas Studio: the skill flow, comment delivery and the canvas file guard.',
      hooks,
    }),
  }
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  const version = `1.0.${Number.parseInt(hash.slice(0, 7), 16)}`
  return {
    '.claude-plugin/marketplace.json': json({
      name: MARKET,
      description: 'Canvas Studio on this machine',
      owner: { name: 'Canvas Studio' },
      plugins: [{ name: 'canvas', source: './canvas', description: 'Canvas Studio' }],
    }),
    'canvas/.claude-plugin/plugin.json': json({
      name: 'canvas',
      version,
      description: 'Canvas Studio: the canvas MCP server and its hooks',
      author: { name: 'Canvas Studio' },
    }),
    ...body,
  }
}

export function writePlugin(dir: string, cli: Cli) {
  for (const [path, text] of Object.entries(pluginFiles(cli))) {
    const file = join(dir, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
}

/** Runs `claude <args>`; false when it failed or there is no claude command. */
export type Claude = (args: string[]) => { ok: boolean; out: string }
export const runClaude: Claude = (args) => {
  const r = spawnSync(
    'claude',
    args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)),
    {
      encoding: 'utf8',
      shell: true,
      timeout: 120_000,
    },
  )
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

const known = (home: string, env: NodeJS.ProcessEnv) =>
  Boolean(readJson(join(claudeDir(home, env), 'plugins', 'known_marketplaces.json'))[MARKET])

/** Adds the marketplace and installs (or updates) the plugin at user scope. Returns the commands
 * it ran, or the first that failed. */
export function installPlugin(
  dir: string,
  home: string,
  claude: Claude = runClaude,
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; ran: string[] } | { ok: false; failed: string; out: string } {
  const steps = [
    known(home, env)
      ? ['plugin', 'marketplace', 'update', MARKET]
      : ['plugin', 'marketplace', 'add', dir, '--scope', 'user'],
    pluginInstalled(home, env)
      ? ['plugin', 'update', PLUGIN, '--scope', 'user']
      : ['plugin', 'install', PLUGIN, '--scope', 'user'],
  ]
  const ran: string[] = []
  for (const s of steps) {
    const r = claude(s)
    if (!r.ok) return { ok: false, failed: `claude ${s.join(' ')}`, out: r.out }
    ran.push(`claude ${s.join(' ')}`)
  }
  if (!pluginOn(home, env)) {
    const s = ['plugin', 'enable', PLUGIN, '--scope', 'user']
    const r = claude(s)
    if (!r.ok) return { ok: false, failed: `claude ${s.join(' ')}`, out: r.out }
    ran.push(`claude ${s.join(' ')}`)
  }
  return { ok: true, ran }
}

export function uninstallPlugin(
  home: string,
  claude: Claude = runClaude,
  env: NodeJS.ProcessEnv = process.env,
): { ok: boolean; removed: boolean; out?: string } {
  let removed = false
  if (pluginInstalled(home, env)) {
    const r = claude(['plugin', 'uninstall', PLUGIN, '--scope', 'user'])
    if (!r.ok) return { ok: false, removed, out: r.out }
    removed = true
  }
  if (known(home, env)) claude(['plugin', 'marketplace', 'remove', MARKET])
  return { ok: true, removed }
}

/** The plugin folder in the canvas home. */
export const pluginDir = (canvasHome: string) => join(canvasHome, 'claude-plugin')
