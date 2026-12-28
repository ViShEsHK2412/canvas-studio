// `canvas doctor` and `canvas status` (planning 17 A8): every part of the setup checked and said in
// plain words, with what to do when something is wrong.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canvasDir, projectRoot, Registry, readCanvasFile } from '@canvas/projects'
import { AGENTS, type Cli, isCanvasHook } from '../connect/agents.ts'
import { plan } from '../connect/connect.ts'
import { readJson } from '../connect/edit.ts'
import { PLUGIN, pluginOn } from '../connect/plugin.ts'

export type Level = 'ok' | 'info' | 'warn' | 'fail'
export interface Check {
  area: 'App' | 'Agents' | 'Project'
  level: Level
  text: string
  fix?: string
}

/** What doctor found out from the running system; the checks themselves are pure. */
export interface Facts {
  hub: 'up' | 'down' | 'other'
  hubPort: number
  /** The project's canvas as the hub sees it (only when the hub is up). */
  running?: { running: boolean; window: boolean; port?: number } | null
  /** Who holds the project's port when the hub doesn't run it. */
  port?: 'free' | 'taken'
  /** Where `canvas` is on PATH, or null. */
  onPath: string | null
  /** A checkout missing what `npm run setup` makes: Electron's binary, the built canvas page. */
  missing?: ('electron' | 'build')[]
}

export interface Where {
  home: string
  canvasHome: string
  cwd: string
  cli: Cli
}

/** The checkout a source CLI runs from: main.ts sits in <checkout>/apps/cli/src. */
const checkout = (cli: Cli) => join(cli.args[0] ?? '', '../../../..').replaceAll('\\', '/')

const short = (file: string, home: string) =>
  file.toLowerCase().startsWith(home.toLowerCase())
    ? `~${file.slice(home.length).replaceAll('\\', '/')}`
    : file

/** The hook entries of a Claude-style settings file, or [] when there are none or it doesn't parse. */
function hooksIn(file: string): unknown[] {
  try {
    const hooks = readJson(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).hooks
    if (!hooks || typeof hooks !== 'object') return []
    return Object.values(hooks as Record<string, unknown>)
      .flat()
      .flatMap((g) => ((g as { hooks?: unknown })?.hooks as unknown[]) ?? [])
  } catch {
    return []
  }
}

export function diagnose(facts: Facts, w: Where): Check[] {
  const out: Check[] = []
  const add = (area: Check['area'], level: Level, text: string, fix?: string) =>
    out.push({ area, level, text, ...(fix ? { fix } : {}) })

  // --- the app and the command ---------------------------------------------------------------
  if (facts.hub === 'up') add('App', 'ok', 'Canvas Studio is running.')
  else if (facts.hub === 'down')
    add(
      'App',
      'ok',
      "Canvas Studio isn't running. It starts by itself when an agent needs a canvas.",
    )
  else
    add(
      'App',
      'fail',
      `Another program holds port ${facts.hubPort}, so agents can't reach any canvas. It is probably an older Canvas Studio.`,
      'Close it, then try again.',
    )
  const lacks = {
    electron: "Electron hasn't been downloaded yet, so Canvas Studio can't start.",
    build: "The canvas page isn't built yet, so every canvas would be blank.",
  }
  for (const m of facts.missing ?? [])
    add('App', 'fail', lacks[m], 'In the canvas-studio folder, run npm run setup.')
  if (!existsSync(w.cli.command))
    add(
      'App',
      'fail',
      `The canvas command ${w.cli.command} doesn't exist.`,
      'Reinstall Canvas Studio.',
    )
  if (facts.onPath) add('App', 'ok', `canvas is on PATH (${facts.onPath}).`)
  else
    add(
      'App',
      'info',
      "canvas isn't on PATH, so typing canvas in a terminal won't work. Agents don't need it.",
      // A checkout runs the CLI's source (Node plus main.ts); the installed app has its own exe.
      w.cli.args.length
        ? `Type npm --prefix "${checkout(w.cli)}" run --silent canvas '--' <command> in the folder it should act on.`
        : 'Reinstall Canvas Studio with "Add to PATH" on.',
    )

  // --- agents ----------------------------------------------------------------------------------
  const found = AGENTS.filter((a) => a.found(w.home))
  // The plugin gives Claude Code the canvas instead of connect's entries.
  const plugin = found.some((a) => a.id === 'claude') && pluginOn(w.home)
  if (plugin) {
    add('Agents', 'ok', `Claude Code: the plugin ${PLUGIN}.`)
    if (hooksIn(join(w.home, '.claude', 'settings.json')).some(isCanvasHook))
      add(
        'Agents',
        'warn',
        'Claude Code runs each canvas hook twice: the plugin has them, and so does ~/.claude/settings.json.',
        'canvas connect claude --plugin',
      )
  }
  for (const p of plan(
    found.filter((a) => !(plugin && a.id === 'claude')),
    w.home,
    w.cli,
  )) {
    const name = p.agent.name
    const where = short(p.change.file, w.home)
    const connect = `canvas connect ${p.agent.id}`
    if (p.state === 'same') add('Agents', 'ok', `${name}: ${p.change.what} in ${where}.`)
    else if (p.state === 'refused')
      add(
        'Agents',
        'fail',
        `${name}: ${where} ${p.reason}, so canvas can't be added.`,
        p.replaceable
          ? `${connect} --replace writes over it (put back on disconnect).`
          : `Fix the file, then ${connect}.`,
      )
    else if (!existsSync(p.change.file))
      add(
        'Agents',
        'fail',
        `${name}: ${p.change.what} not added yet (${where} doesn't exist).`,
        connect,
      )
    else {
      const text = readFileSync(p.change.file, 'utf8')
      let ours = false
      try {
        ours = p.change.remove(text) !== text
      } catch {}
      add(
        'Agents',
        'fail',
        ours
          ? `${name}: ${p.change.what} in ${where} are out of date or point at another copy of Canvas Studio.`
          : `${name}: ${p.change.what} missing from ${where}.`,
        connect,
      )
    }
  }
  for (const a of found)
    for (const n of a.notes.filter(
      (x) => !x.startsWith('Hooks come from') && !x.startsWith('Sessions'),
    ))
      add(
        'Agents',
        a.id === 'cursor' ? 'warn' : 'info',
        n.startsWith(a.name) ? n : `${a.name}: ${n}`,
      )
  const missing = AGENTS.filter((a) => !a.found(w.home)).map((a) => a.name)
  if (!found.length)
    add('Agents', 'warn', 'No agents found on this machine.', 'canvas connect <agent>')
  else if (missing.length) add('Agents', 'info', `Not found: ${missing.join(', ')}.`)

  // The same check running twice: Copilot CLI reads Claude Code's hooks as well as its own.
  const claudeHooks = hooksIn(join(w.home, '.claude', 'settings.json')).some(isCanvasHook)
  const copilotFile = join(w.home, '.copilot', 'settings.json')
  if (claudeHooks && hooksIn(copilotFile).some(isCanvasHook))
    add(
      'Agents',
      'warn',
      `Copilot CLI runs each canvas hook twice: it reads Claude Code's and its own in ${short(copilotFile, w.home)}.`,
      `Remove the canvas hooks from ${short(copilotFile, w.home)}.`,
    )

  // --- this folder's project --------------------------------------------------------------------
  let root: string
  try {
    root = projectRoot(w.cwd)
  } catch {
    add('Project', 'fail', `${w.cwd} can't be read.`)
    return out
  }
  const file = readCanvasFile(root)
  if (!file) {
    add('Project', 'info', `${root} has no canvas yet.`, 'canvas open')
    return out
  }
  add('Project', 'ok', `This folder belongs to ${file.name} (${root}).`)
  const entry = new Registry(w.canvasHome).byRoot(root)
  if (!entry)
    add(
      'Project',
      'warn',
      `${file.name} isn't in Canvas Studio's list, so it has no port yet.`,
      'canvas open',
    )
  else if (facts.running?.running)
    add(
      'Project',
      'ok',
      `Its canvas is running on port ${facts.running.port ?? entry.port}${facts.running.window ? ', window open' : ', no window'}.`,
    )
  else if (facts.port === 'taken')
    add(
      'Project',
      // The server then starts on a free port the system picks (apps/server/src/main.ts freePort),
      // so it still works; only data its objects saved in the browser stays with the old port.
      'warn',
      `Its port ${entry.port} is held by another program, so its canvas will start on another port. Data its objects saved in the browser won't be there.`,
      'Close that program, then canvas open.',
    )
  else
    add(
      'Project',
      'ok',
      `Its canvas isn't running. It starts on port ${entry.port} when an agent or canvas open needs it.`,
    )

  const ignore = join(canvasDir(root), '.gitignore')
  if (!existsSync(join(root, '.git'))) add('Project', 'info', 'Not a git repo.')
  else if (!existsSync(ignore))
    add('Project', 'warn', 'git would pick up .canvas: its .gitignore is missing.', 'canvas init')
  else if (readFileSync(ignore, 'utf8').includes('canvas init --share'))
    add('Project', 'ok', 'Designs, layout and comments are shared in git; the rest stays out.')
  else add('Project', 'ok', 'git ignores .canvas.')

  // This repo's own hooks, alongside the user-level ones: each check would run twice.
  const local = ['settings.json', 'settings.local.json'].flatMap((f) =>
    hooksIn(join(root, '.claude', f)),
  )
  const old = local.some(
    (h) => /(?:flow|comments)-hook\.mjs/.test(JSON.stringify(h)) || isCanvasHook(h),
  )
  if (claudeHooks && old)
    add(
      'Project',
      'warn',
      "This repo's own canvas hooks run as well as the ones canvas connect added, so each check runs twice.",
      `Remove the canvas hooks from ${join(root, '.claude', 'settings.json')}.`,
    )
  return out
}

const MARK: Record<Level, string> = { ok: '✓', info: '·', warn: '!', fail: '✗' }

export function formatDoctor(checks: Check[]): string {
  const lines: string[] = []
  for (const area of ['App', 'Agents', 'Project'] as const) {
    const here = checks.filter((c) => c.area === area)
    if (!here.length) continue
    lines.push(area)
    for (const c of here) {
      lines.push(`  ${MARK[c.level]} ${c.text}`)
      if (c.fix) lines.push(`      → ${c.fix}`)
    }
  }
  const bad = checks.filter((c) => c.level === 'fail').length
  const warn = checks.filter((c) => c.level === 'warn').length
  lines.push(
    '',
    bad
      ? `${bad} problem${bad === 1 ? '' : 's'} to fix.`
      : warn
        ? 'Works, with warnings.'
        : 'All good.',
  )
  return lines.join('\n')
}
