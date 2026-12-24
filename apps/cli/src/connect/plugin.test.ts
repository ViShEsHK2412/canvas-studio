// Planning 17 D1: the Claude Code plugin gives the same result as canvas connect claude, and the two
// never run at once.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AGENTS, type Cli, isCanvasHook } from './agents.ts'
import { apply, connectPlugin, plan } from './connect.ts'
import { type Claude, PLUGIN, PLUGIN_TOOLS, pluginFiles, pluginOn } from './plugin.ts'
import { agentRows } from './view.ts'

let home: string
let canvasHome: string
const cli: Cli = { command: 'C:/Program Files/Canvas Studio/canvas.exe', args: [] }
const claudeAgent = AGENTS.filter((a) => a.id === 'claude')
const read = (file: string) => JSON.parse(readFileSync(join(home, file), 'utf8'))
const write = (file: string, v: unknown) => {
  mkdirSync(join(home, file, '..'), { recursive: true })
  writeFileSync(join(home, file), JSON.stringify(v))
}
const patch = (file: string, change: (v: Record<string, any>) => void) => {
  const v = existsSync(join(home, file)) ? read(file) : {}
  change(v)
  write(file, v)
}

/** Claude Code's plugin commands, as far as the files they leave behind. */
let calls: string[]
let fail: string | null
const claude: Claude = (args) => {
  const cmd = args.join(' ')
  calls.push(cmd)
  if (fail && cmd.startsWith(fail)) return { ok: false, out: 'no network' }
  const set = (on: boolean | undefined) =>
    patch('.claude/settings.json', (s) => {
      s.enabledPlugins ??= {}
      if (on === undefined) delete s.enabledPlugins[PLUGIN]
      else s.enabledPlugins[PLUGIN] = on
    })
  if (cmd.startsWith('plugin marketplace add'))
    patch('.claude/plugins/known_marketplaces.json', (k) => (k['canvas-studio'] = {}))
  if (cmd.startsWith('plugin install')) {
    patch('.claude/plugins/installed_plugins.json', (i) => (i.plugins = { [PLUGIN]: [{}] }))
    set(true)
  }
  if (cmd.startsWith('plugin enable')) set(true)
  if (cmd.startsWith('plugin uninstall')) {
    patch('.claude/plugins/installed_plugins.json', (i) => (i.plugins = {}))
    set(undefined)
  }
  return { ok: true, out: '' }
}

beforeEach(() => {
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
  home = mkdtempSync(join(tmpdir(), 'canvas-plugin-'))
  canvasHome = join(home, '.canvas-studio')
  mkdirSync(join(home, '.claude'))
  calls = []
  fail = null
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

it('has the same server and hooks as canvas connect claude, for the plugin tool names', () => {
  apply(plan(claudeAgent, home, cli), canvasHome)
  const files = pluginFiles(cli)
  const server = JSON.parse(files['canvas/.mcp.json'] as string).mcpServers.canvas
  const connected = read('.claude.json').mcpServers.canvas
  expect([server.command, server.args]).toEqual([connected.command, connected.args])

  const hooks = JSON.parse(files['canvas/hooks/hooks.json'] as string).hooks
  const theirs = JSON.stringify(read('.claude/settings.json').hooks).replaceAll(
    '^mcp__canvas__',
    PLUGIN_TOOLS,
  )
  expect(hooks).toEqual(JSON.parse(theirs))
  expect(hooks.PreToolUse[0].matcher).toBe('^mcp__plugin_canvas_canvas__')

  // A new canvas command is a new version, so claude plugin update picks it up.
  const version = (c: Cli) =>
    JSON.parse(pluginFiles(c)['canvas/.claude-plugin/plugin.json'] as string).version
  expect(version(cli)).toBe(version({ ...cli }))
  expect(version({ command: 'D:/canvas.exe', args: [] })).not.toBe(version(cli))
})

it("installing it takes out connect's entries, and connect then leaves Claude Code alone", () => {
  apply(plan(claudeAgent, home, cli), canvasHome)
  expect(agentRows(home, cli).find((r) => r.id === 'claude')?.detail).toMatch(/MCP server/)

  expect(connectPlugin(home, canvasHome, cli, claude).ok).toBe(true)
  expect(calls).toEqual([
    `plugin marketplace add ${join(canvasHome, 'claude-plugin')} --scope user`,
    `plugin install ${PLUGIN} --scope user`,
  ])
  expect(pluginOn(home)).toBe(true)
  expect(existsSync(join(home, '.claude.json'))).toBe(false)
  const hooks = JSON.stringify(read('.claude/settings.json').hooks ?? {})
  expect(hooks).not.toMatch(/hook claude/)
  expect(existsSync(join(canvasHome, 'claude-plugin', 'canvas', 'hooks', 'hooks.json'))).toBe(true)

  expect(agentRows(home, cli).find((r) => r.id === 'claude')).toMatchObject({
    state: 'connected',
    detail: `Plugin ${PLUGIN}`,
  })

  // Again: updates in place.
  calls = []
  expect(connectPlugin(home, canvasHome, cli, claude).ok).toBe(true)
  expect(calls).toEqual([
    'plugin marketplace update canvas-studio',
    `plugin update ${PLUGIN} --scope user`,
  ])
})

it('a failed install changes nothing else', () => {
  apply(plan(claudeAgent, home, cli), canvasHome)
  const before = readFileSync(join(home, '.claude', 'settings.json'), 'utf8')
  fail = 'plugin install'
  const r = connectPlugin(home, canvasHome, cli, claude)
  expect(r).toMatchObject({ ok: false, failed: `claude plugin install ${PLUGIN} --scope user` })
  expect(readFileSync(join(home, '.claude', 'settings.json'), 'utf8')).toBe(before)
  expect(
    read('.claude/settings.json')
      .hooks.Stop.flatMap((g: any) => g.hooks)
      .some(isCanvasHook),
  ).toBe(true)
})

it('turns a disabled plugin back on', () => {
  claude(['plugin', 'marketplace', 'add', 'x'])
  claude(['plugin', 'install', PLUGIN])
  patch('.claude/settings.json', (s) => (s.enabledPlugins[PLUGIN] = false))
  calls = []
  expect(connectPlugin(home, canvasHome, cli, claude).ok).toBe(true)
  expect(calls.at(-1)).toBe(`plugin enable ${PLUGIN} --scope user`)
  expect(pluginOn(home)).toBe(true)
})
