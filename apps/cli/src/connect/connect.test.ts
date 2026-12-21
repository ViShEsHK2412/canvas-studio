// Planning 17 A6: canvas connect adds only its own entries, twice changes nothing, disconnect puts every
// file back byte for byte, and a broken or foreign file is left alone.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hooksLeft } from '../hook/flow.mjs'
import { AGENTS, type Cli, isCanvasHook } from './agents.ts'
import { apply, disconnect, plan } from './connect.ts'
import { readJson, setJson } from './edit.ts'

let home: string
let canvasHome: string
const cli: Cli = { command: 'C:/Program Files/Canvas Studio/canvas.exe', args: [] }
const files = () => AGENTS.flatMap((a) => a.changes(home, cli).map((c) => c.file))
const bytes = () =>
  Object.fromEntries(files().map((f) => [f, existsSync(f) ? readFileSync(f) : null]))
const connect = () => apply(plan(AGENTS, home, cli), canvasHome)

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'canvas-connect-'))
  canvasHome = join(home, '.canvas-studio')
  for (const d of ['.claude', '.codex', '.cursor', '.copilot']) mkdirSync(join(home, d))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** Files people already have, in the shapes that break naive editors. */
function existing() {
  writeFileSync(
    join(home, '.claude.json'),
    `{\n  "numStartups": 12,\n  "mcpServers": {\n    "github": { "type": "http", "url": "https://x.example/mcp" }\n  }\n}\n`,
  )
  writeFileSync(
    join(home, '.claude', 'settings.json'),
    '\uFEFF{\r\n\t"model": "opus",\r\n\t"hooks": {\r\n\t\t"Stop": [{ "hooks": [{ "type": "command", "command": "say done" }] }]\r\n\t}\r\n}\r\n',
  )
  writeFileSync(
    join(home, '.codex', 'config.toml'),
    'model = "gpt-5"\n\n[mcp_servers.fs]\ncommand = "fs-mcp"\n',
  )
  writeFileSync(
    join(home, '.cursor', 'mcp.json'),
    '{\n  // my servers\n  "mcpServers": {\n    "linear": { "url": "https://mcp.linear.app/sse" },\n  },\n}\n',
  )
}

describe('canvas connect', () => {
  it('adds the canvas server and hooks for every agent from nothing', () => {
    connect()
    const claude = readJson(readFileSync(join(home, '.claude.json'), 'utf8'))
    expect(claude.mcpServers).toEqual({
      canvas: { type: 'stdio', command: cli.command, args: ['mcp'], env: {} },
    })
    const hooks = readJson(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
      .hooks as Record<string, { hooks: unknown[] }[]>
    const all = Object.values(hooks)
      .flat()
      .flatMap((g) => g.hooks)
    expect(all.length).toBe(15) // the same 15 as this repo's .claude/settings.json
    expect(all.every(isCanvasHook)).toBe(true)
    const toml = parseToml(readFileSync(join(home, '.codex', 'config.toml'), 'utf8')) as {
      mcp_servers: Record<string, unknown>
    }
    expect(toml.mcp_servers.canvas).toEqual({ command: cli.command, args: ['mcp'] })
    const codex = readJson(readFileSync(join(home, '.codex', 'hooks.json'), 'utf8'))
      .hooks as Record<string, { hooks: { command: string }[] }[]>
    expect(codex.PreToolUse?.[0]?.hooks[0]?.command).toBe(
      '"C:/Program Files/Canvas Studio/canvas.exe" hook codex pre',
    )
    expect(existsSync(join(home, '.cursor', 'mcp.json'))).toBe(true)
    expect(existsSync(join(home, '.copilot', 'mcp-config.json'))).toBe(true)
    // The flow knows its hooks are still loaded when they live at user level.
    expect(hooksLeft(join(home, 'some-repo'), home)).toBe(true)
  })

  it('a second connect changes nothing', () => {
    existing()
    connect()
    const once = bytes()
    expect(plan(AGENTS, home, cli).every((p) => p.state === 'same')).toBe(true)
    connect()
    expect(bytes()).toEqual(once)
  })

  it("keeps everything else in people's files, comments, tabs, CRLF and a BOM included", () => {
    existing()
    connect()
    const settings = readFileSync(join(home, '.claude', 'settings.json'), 'utf8')
    expect(settings.startsWith('\uFEFF{\r\n\t"model": "opus",')).toBe(true)
    expect(settings).not.toMatch(/[^\r]\n/)
    const stop = (readJson(settings.slice(1)).hooks as Record<string, unknown[]>).Stop
    expect(stop?.[0]).toEqual({ hooks: [{ type: 'command', command: 'say done' }] })
    expect(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8')).toContain('// my servers')
    expect(
      readFileSync(join(home, '.codex', 'config.toml'), 'utf8').startsWith(
        'model = "gpt-5"\n\n[mcp_servers.fs]\ncommand = "fs-mcp"\n',
      ),
    ).toBe(true)
  })

  it('disconnect puts every file back byte for byte, and removes files it made', () => {
    existing()
    const before = bytes()
    connect()
    expect(bytes()).not.toEqual(before)
    const undone = disconnect(AGENTS, home, canvasHome, cli)
    expect(undone.every((u) => u.result === 'restored')).toBe(true)
    expect(bytes()).toEqual(before)
  })

  it('after the user edits a file, disconnect takes out only canvas entries', () => {
    existing()
    connect()
    const file = join(home, '.claude.json')
    writeFileSync(file, setJson(readFileSync(file, 'utf8'), ['numStartups'], 13))
    const toml = join(home, '.codex', 'config.toml')
    writeFileSync(toml, `${readFileSync(toml, 'utf8')}\n[mcp_servers.later]\ncommand = "later"\n`)
    const undone = disconnect(AGENTS, home, canvasHome, cli)
    expect(undone.find((u) => u.file === file)?.result).toBe('removed')
    const claude = readJson(readFileSync(file, 'utf8'))
    expect(claude.numStartups).toBe(13)
    expect(claude.mcpServers).toEqual({ github: { type: 'http', url: 'https://x.example/mcp' } })
    const codex = parseToml(readFileSync(toml, 'utf8')) as { mcp_servers: Record<string, unknown> }
    expect(Object.keys(codex.mcp_servers)).toEqual(['fs', 'later'])
  })

  it("leaves a broken file, or someone else's canvas server, alone and says so", () => {
    const broken = '{ "mcpServers": { "a": 1 '
    writeFileSync(join(home, '.copilot', 'mcp-config.json'), broken)
    writeFileSync(
      join(home, '.cursor', 'mcp.json'),
      '{"mcpServers":{"canvas":{"url":"http://127.0.0.1:4317/mcp"}}}',
    )
    const planned = plan(AGENTS, home, cli)
    const copilot = planned.find((p) => p.agent.id === 'copilot')
    const cursor = planned.find((p) => p.agent.id === 'cursor')
    expect(copilot?.state).toBe('refused')
    expect(copilot?.reason).toMatch(/doesn't parse as JSON \(line 1\)/)
    expect(cursor?.state).toBe('refused')
    expect(cursor?.reason).toBe('already has a canvas server from an older Canvas Studio')
    expect(cursor?.replaceable).toBe(true)
    expect(copilot?.replaceable).toBeUndefined()
    apply(planned, canvasHome)
    expect(readFileSync(join(home, '.copilot', 'mcp-config.json'), 'utf8')).toBe(broken)
    expect(
      disconnect(AGENTS, home, canvasHome, cli).find((u) => u.agent.id === 'copilot')?.result,
    ).toBe('refused')
  })

  it('writes over the old canvas server only when told to Replace, and undoes it', () => {
    const file = join(home, '.cursor', 'mcp.json')
    const old =
      '{"mcpServers":{"canvas":{"url":"http://127.0.0.1:4317/mcp"},"fs":{"command":"fs"}}}'
    writeFileSync(file, old)
    const cursor = AGENTS.filter((a) => a.id === 'cursor')
    const planned = plan(cursor, home, cli, true)
    expect(planned[0]?.state).toBe('add')
    apply(planned, canvasHome)
    const servers = readJson(readFileSync(file, 'utf8')).mcpServers as Record<string, unknown>
    expect(servers.canvas).toMatchObject({ command: cli.command, args: [...cli.args, 'mcp'] })
    expect(servers.fs).toEqual({ command: 'fs' })
    expect(plan(cursor, home, cli)[0]?.state).toBe('same')
    disconnect(cursor, home, canvasHome, cli)
    expect(readFileSync(file, 'utf8')).toBe(old)
  })
})
