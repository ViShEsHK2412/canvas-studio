// Planning 17 A8: doctor says what is wrong in plain words, and finds a missing Codex entry and a
// Copilot hook that runs twice.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectRoot } from '@canvas/projects'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENTS, type Cli } from '../connect/agents.ts'
import { apply, plan } from '../connect/connect.ts'
import { applySetup } from '../open/setup.ts'
import { diagnose, type Facts, formatDoctor } from './doctor.ts'

let base: string
let home: string
let repo: string
let cli: Cli
const facts = (more: Partial<Facts> = {}): Facts => ({
  hub: 'down',
  hubPort: 4317,
  onPath: null,
  ...more,
})
const run = (f: Facts = facts(), c = cli) =>
  diagnose(f, { home, canvasHome: join(home, '.canvas-studio'), cwd: join(repo, 'src'), cli: c })
const fails = (checks: ReturnType<typeof run>) =>
  checks.filter((c) => c.level === 'fail' || c.level === 'warn')

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'canvas-doctor-'))
  home = join(base, 'home')
  repo = join(base, 'shop')
  for (const d of ['.claude', '.codex', '.copilot']) mkdirSync(join(home, d), { recursive: true })
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'src'))
  // A command that exists, like the installed canvas.exe would.
  writeFileSync(join(base, 'canvas.exe'), '')
  cli = { command: join(base, 'canvas.exe').replaceAll('\\', '/'), args: [] }
  apply(
    plan(
      AGENTS.filter((a) => a.found(home)),
      home,
      cli,
    ),
    join(home, '.canvas-studio'),
  )
  applySetup(repo, join(home, '.canvas-studio'))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

describe('canvas doctor', () => {
  it('everything connected and set up: no problems', () => {
    const checks = run()
    expect(fails(checks)).toEqual([])
    expect(formatDoctor(checks)).toContain('All good.')
    expect(checks.find((c) => c.area === 'Project' && c.level === 'ok')?.text).toBe(
      `This folder belongs to shop (${projectRoot(repo)}).`,
    )
  })

  it('a fresh checkout: says Electron and the canvas page are missing, and how to get them', () => {
    const checks = fails(run(facts({ missing: ['electron', 'build'] })))
    expect(checks.map((c) => c.text)).toEqual([
      "Electron hasn't been downloaded yet, so Canvas Studio can't start.",
      "The canvas page isn't built yet, so every canvas would be blank.",
    ])
    expect(checks.every((c) => c.fix === 'In the canvas-studio folder, run npm run setup.')).toBe(
      true,
    )
  })

  it('names the port the canvas really runs on, and the npm way in from a checkout', () => {
    const up = run(facts({ hub: 'up', running: { running: true, window: false, port: 53382 } }))
    expect(up.find((c) => c.text.startsWith('Its canvas is running'))?.text).toBe(
      'Its canvas is running on port 53382, no window.',
    )
    const checkout = { command: cli.command, args: ['D:/cs/apps/cli/src/main.ts'] }
    expect(run(facts(), checkout).find((c) => c.text.includes('PATH'))?.fix).toBe(
      `Type npm --prefix "D:/cs" run --silent canvas '--' <command> in the folder it should act on.`,
    )
  })

  it('with the Claude Code plugin on: no connect entries needed, and both at once is a warning', () => {
    const settings = join(home, '.claude', 'settings.json')
    const withHooks = readFileSync(settings, 'utf8')
    const on = { ...JSON.parse(withHooks), enabledPlugins: { 'canvas@canvas-studio': true } }
    writeFileSync(settings, JSON.stringify(on))
    expect(fails(run()).map((c) => c.text)).toEqual([
      'Claude Code runs each canvas hook twice: the plugin has them, and so does ~/.claude/settings.json.',
    ])
    writeFileSync(settings, JSON.stringify({ enabledPlugins: on.enabledPlugins }))
    rmSync(join(home, '.claude.json'))
    const checks = run()
    expect(fails(checks)).toEqual([])
    expect(checks.map((c) => c.text)).toContain('Claude Code: the plugin canvas@canvas-studio.')
  })

  it('finds a missing Codex entry and says how to fix it', () => {
    const toml = join(home, '.codex', 'config.toml')
    writeFileSync(toml, '')
    const codex = fails(run()).filter((c) => c.text.startsWith('Codex'))
    expect(codex).toEqual([
      {
        area: 'Agents',
        level: 'fail',
        text: 'Codex: the canvas MCP server missing from ~/.codex/config.toml.',
        fix: 'canvas connect codex',
      },
    ])
  })

  it('finds a Copilot hook that runs twice', () => {
    const settings = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'))
    writeFileSync(
      join(home, '.copilot', 'settings.json'),
      JSON.stringify({ hooks: { Stop: settings.hooks.Stop } }),
    )
    const twice = fails(run()).find((c) => c.text.includes('twice'))
    expect(twice?.text).toBe(
      "Copilot CLI runs each canvas hook twice: it reads Claude Code's and its own in ~/.copilot/settings.json.",
    )
    expect(twice?.fix).toBe('Remove the canvas hooks from ~/.copilot/settings.json.')
  })

  it("finds this repo's own old hooks running alongside", () => {
    mkdirSync(join(repo, '.claude'))
    writeFileSync(
      join(repo, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          Stop: [
            {
              hooks: [
                { type: 'command', command: 'node', args: ['scripts/flow-hook.mjs', 'stop'] },
              ],
            },
          ],
        },
      }),
    )
    expect(fails(run()).map((c) => c.text)).toEqual([
      "This repo's own canvas hooks run as well as the ones canvas connect added, so each check runs twice.",
    ])
  })

  it('says when entries point at another copy, the port is taken, or another program holds 4317', () => {
    const other = { command: 'D:/Old/canvas.exe', args: [] }
    writeFileSync(join(base, 'x'), '')
    const moved = fails(run(facts(), { command: cli.command, args: ['--new'] }))
    expect(
      moved.some(
        (c) =>
          c.text ===
          'Claude Code: 15 canvas hooks in ~/.claude/settings.json are out of date or point at another copy of Canvas Studio.',
      ),
    ).toBe(true)
    expect(
      fails(run(facts(), other)).some(
        (c) => c.text === "The canvas command D:/Old/canvas.exe doesn't exist.",
      ),
    ).toBe(true)
    expect(fails(run(facts({ port: 'taken' }))).map((c) => c.text)).toEqual([
      "Its port 4400 is held by another program, so its canvas will start on another port. Data its objects saved in the browser won't be there.",
    ])
    expect(fails(run(facts({ hub: 'other' })))[0]?.text).toBe(
      "Another program holds port 4317, so agents can't reach any canvas. It is probably an older Canvas Studio.",
    )
  })
})
