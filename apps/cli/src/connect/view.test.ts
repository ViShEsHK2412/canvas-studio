// Planning 17 A9: the app's "Connect your agents" rows, and connecting from them.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Cli } from './agents.ts'
import { AGENTS } from './agents.ts'
import { disconnect } from './connect.ts'
import { agentRows, agentsSeen, connectAgents, markAgentsSeen } from './view.ts'

let home: string
let canvasHome: string
const cli: Cli = { command: 'C:/Program Files/Canvas Studio/canvas.exe', args: [] }
const state = (id: string) => agentRows(home, cli).find((r) => r.id === id)

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'canvas-view-'))
  canvasHome = join(home, '.canvas-studio')
  for (const d of ['.claude', '.codex', '.cursor']) mkdirSync(join(home, d))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('shows each agent as ready, missing, replace or blocked, with what it changes', () => {
  writeFileSync(
    join(home, '.claude.json'),
    '{"mcpServers":{"canvas":{"type":"http","url":"http://127.0.0.1:4317/mcp"}}}',
  )
  writeFileSync(join(home, '.cursor', 'mcp.json'), '{ "mcpServers": ')
  const rows = agentRows(home, cli)
  expect(rows.map((r) => [r.id, r.state])).toEqual([
    ['claude', 'replace'],
    ['codex', 'ready'],
    ['cursor', 'blocked'],
    ['copilot', 'missing'],
  ])
  expect(state('claude')?.detail).toBe(
    '~/.claude.json already has a canvas server from an older Canvas Studio',
  )
  expect(state('codex')?.detail).toMatch(
    /^MCP server and \d+ hooks · ~\/\.codex\/config\.toml, ~\/\.codex\/hooks\.json$/,
  )
  expect(state('cursor')?.detail).toMatch(
    /^~\/\.cursor\/mcp\.json .+\. Fix it, then run canvas connect cursor\.$/,
  )
  expect(state('copilot')?.detail).toBe('Not found')
})

it('connects only the agents asked for, replaces the old entry, and leaves blocked ones alone', () => {
  writeFileSync(
    join(home, '.claude.json'),
    '{"mcpServers":{"canvas":{"type":"http","url":"http://127.0.0.1:4317/mcp"}}}',
  )
  const broken = '{ "mcpServers": '
  writeFileSync(join(home, '.cursor', 'mcp.json'), broken)
  const rows = connectAgents(['claude', 'cursor'], home, canvasHome, cli)
  expect(rows.find((r) => r.id === 'claude')?.state).toBe('connected')
  expect(rows.find((r) => r.id === 'codex')?.state).toBe('ready')
  expect(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8')).toBe(broken)
  const claude = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'))
  expect(claude.mcpServers.canvas.command).toBe(cli.command)
  // Uninstall puts the old entry back exactly.
  disconnect(AGENTS, home, canvasHome, cli)
  expect(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers.canvas.url).toBe(
    'http://127.0.0.1:4317/mcp',
  )
})

it('remembers that the screen was answered', () => {
  expect(agentsSeen(canvasHome)).toBe(false)
  markAgentsSeen(canvasHome)
  expect(agentsSeen(canvasHome)).toBe(true)
  expect(existsSync(join(canvasHome, 'agents-seen'))).toBe(true)
})
