// `canvas connect` / `canvas disconnect` (planning 17 A6). Connect adds canvas to each agent's
// user-level files after showing what it will change; every file it writes is backed up first and
// recorded in ~/.canvas-studio/setup.json. Disconnect puts a file back byte for byte when nobody changed
// it since, and otherwise takes out only canvas's entries.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { AGENTS, type Agent, type Cli, Conflict, type FileChange } from './agents.ts'
import { Unreadable } from './edit.ts'
import {
  type Claude,
  installPlugin,
  PLUGIN,
  pluginDir,
  pluginInstalled,
  pluginOn,
  uninstallPlugin,
  writePlugin,
} from './plugin.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const readBytes = (file: string) => (existsSync(file) ? readFileSync(file) : null)

/** Written whole or not at all: a crash never leaves an agent with half a config. */
function writeAtomic(file: string, data: Buffer | string) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.canvas-${process.pid}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, file)
}

interface Written {
  agent: string
  /** The file as it was before canvas first touched it; null when there was no file. */
  backup: string | null
  /** The hash of what canvas last wrote. */
  after: string
}
interface Setup {
  schema: 1
  files: Record<string, Written>
}

const setupFile = (canvasHome: string) => join(canvasHome, 'setup.json')
function readSetup(canvasHome: string): Setup {
  try {
    const s = JSON.parse(readFileSync(setupFile(canvasHome), 'utf8')) as Setup
    if (s?.schema === 1 && s.files) return s
  } catch {}
  return { schema: 1, files: {} }
}
const writeSetup = (canvasHome: string, s: Setup) =>
  writeAtomic(setupFile(canvasHome), `${JSON.stringify(s, null, 2)}\n`)

/** The command agents run: the installed canvas.exe, or in this checkout Node with the CLI's source. */
export function cliCommand(env: NodeJS.ProcessEnv = process.env): Cli {
  const slash = (p: string) => p.replaceAll('\\', '/')
  if (env.CANVAS_CLI) return { command: slash(env.CANVAS_CLI), args: [] }
  const main = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'main.ts')
  // Under Electron (the app's server, run as Node) execPath is the app itself: agents would open a
  // window. From this checkout use the repo's Node; the installed app sets CANVAS_CLI instead.
  const node = process.versions.electron
    ? resolve(
        main,
        '../../../../node_modules/node/bin',
        process.platform === 'win32' ? 'node.exe' : 'node',
      )
    : process.execPath
  return { command: slash(node), args: [slash(main)] }
}

export interface Planned {
  agent: Agent
  change: FileChange
  state: 'add' | 'same' | 'refused'
  reason?: string
  /** Refused only because someone else's canvas entry is there: Replace can write over it. */
  replaceable?: boolean
  next?: string
}

/** What connect would write. With `replace`, a canvas entry someone else made is written over. */
export function plan(agents: Agent[], home: string, cli: Cli, replace = false): Planned[] {
  return agents.flatMap((agent) =>
    agent.changes(home, cli).map((change): Planned => {
      const before = readBytes(change.file)?.toString('utf8') ?? null
      try {
        const next = change.add(before)
        return { agent, change, state: next === before ? 'same' : 'add', next }
      } catch (e) {
        if (e instanceof Conflict && change.replace) {
          if (replace) {
            const next = change.replace(before)
            return { agent, change, state: next === before ? 'same' : 'add', next }
          }
          return { agent, change, state: 'refused', reason: e.message, replaceable: true }
        }
        if (e instanceof Unreadable || e instanceof Conflict)
          return { agent, change, state: 'refused', reason: e.message }
        throw e
      }
    }),
  )
}

/** Writes the planned changes, backing each file up the first time canvas changes it. */
export function apply(planned: Planned[], canvasHome: string) {
  const setup = readSetup(canvasHome)
  for (const p of planned) {
    if (p.state !== 'add' || p.next === undefined) continue
    const file = p.change.file
    if (!setup.files[file]) {
      const was = readBytes(file)
      let backup: string | null = null
      if (was) {
        backup = join(canvasHome, 'backups', `${p.agent.id}-${basename(file)}-${Date.now()}.bak`)
        writeAtomic(backup, was)
      }
      setup.files[file] = { agent: p.agent.id, backup, after: '' }
    }
    writeAtomic(file, p.next)
    ;(setup.files[file] as Written).after = sha(p.next)
    writeSetup(canvasHome, setup)
  }
}

export interface Undone {
  agent: Agent
  file: string
  result: 'restored' | 'removed' | 'nothing' | 'refused'
  reason?: string
}

export function disconnect(agents: Agent[], home: string, canvasHome: string, cli: Cli): Undone[] {
  const setup = readSetup(canvasHome)
  const out: Undone[] = []
  for (const agent of agents)
    for (const change of agent.changes(home, cli)) {
      const file = change.file
      const rec = setup.files[file]
      const now = readBytes(file)
      const done = (result: Undone['result'], reason?: string) => {
        out.push({ agent, file, result, ...(reason ? { reason } : {}) })
        if (result !== 'refused') delete setup.files[file]
      }
      if (rec && now && sha(now) === rec.after) {
        // Nobody changed it since: exactly as it was.
        if (rec.backup) writeAtomic(file, readFileSync(rec.backup))
        else unlinkSync(file)
        done('restored')
        continue
      }
      if (!now) {
        done('nothing')
        continue
      }
      try {
        const text = now.toString('utf8')
        const next = change.remove(text)
        if (next === text) done('nothing')
        else {
          writeAtomic(file, next)
          done('removed', 'changed since canvas connected, so only canvas entries were taken out')
        }
      } catch (e) {
        if (!(e instanceof Unreadable)) throw e
        done('refused', e.message)
      }
    }
  writeSetup(canvasHome, setup)
  return out
}

const short = (file: string, home: string) =>
  file.toLowerCase().startsWith(home.toLowerCase())
    ? `~${file.slice(home.length).replaceAll('\\', '/')}`
    : file

function pick(names: string[], home: string): Agent[] | string {
  if (!names.length) return AGENTS.filter((a) => a.found(home))
  const out: Agent[] = []
  for (const n of names) {
    const a = AGENTS.find((x) => x.id === n.toLowerCase())
    if (!a) return `Unknown agent "${n}". Known: ${AGENTS.map((x) => x.id).join(', ')}.`
    out.push(a)
  }
  return out
}

/** What connect added that is still in the agent's files. */
function connected(agent: Agent, home: string, cli: Cli) {
  return agent.changes(home, cli).filter((c) => {
    const now = readBytes(c.file)?.toString('utf8')
    try {
      return now !== undefined && c.remove(now) !== now
    } catch {
      return false
    }
  })
}

/** Installs the plugin, then takes out what connect added to Claude Code's files, so the two never
 * run side by side. When the install fails nothing else changes. */
export function connectPlugin(home: string, canvasHome: string, cli: Cli, claude?: Claude) {
  const agent = AGENTS.find((a) => a.id === 'claude') as Agent
  const old = connected(agent, home, cli)
  const dir = pluginDir(canvasHome)
  writePlugin(dir, cli)
  const r = installPlugin(dir, home, claude)
  if (r.ok && old.length) disconnect([agent], home, canvasHome, cli)
  return r
}

/** `canvas connect [agent...] [--yes] [--dry-run] [--replace] [--plugin]` and
 * `canvas disconnect [agent...]`. */
export async function connectCommand(
  command: 'connect' | 'disconnect',
  args: string[],
): Promise<number> {
  const home = homedir()
  const canvasHome = process.env.CANVAS_HOME ?? join(home, '.canvas-studio')
  const cli = cliCommand()
  const agents = pick(
    args.filter((a) => !a.startsWith('--')),
    home,
  )
  const say = (s = '') => process.stdout.write(`${s}\n`)
  if (typeof agents === 'string') {
    process.stderr.write(`${agents}\n`)
    return 1
  }
  if (!agents.length) {
    say('No agents found. Name one: canvas connect claude|codex|cursor|copilot')
    return 0
  }

  const confirm = async () => {
    if (args.includes('--yes')) return true
    if (!process.stdin.isTTY) {
      say('\nRun again with --yes to apply.')
      return false
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const answer = (await rl.question('\nApply these changes? (Y/n) ')).trim().toLowerCase()
    rl.close()
    return !answer || answer === 'y' || answer === 'yes'
  }

  if (command === 'disconnect') {
    const words = {
      restored: 'put back as it was',
      removed: 'canvas entries taken out',
      nothing: 'nothing to take out',
      refused: 'left alone',
    }
    for (const u of disconnect(agents, home, canvasHome, cli))
      say(
        `${u.agent.name.padEnd(12)} ${short(u.file, home)}: ${words[u.result]}${u.reason ? ` (${u.reason})` : ''}`,
      )
    if (agents.some((a) => a.id === 'claude') && pluginInstalled(home)) {
      const r = uninstallPlugin(home)
      say(
        `${'Claude Code'.padEnd(12)} plugin ${PLUGIN}: ${r.ok ? 'uninstalled' : `left alone (${r.out})`}`,
      )
      if (!r.ok) return 1
    }
    return 0
  }

  if (args.includes('--plugin')) {
    const claude = agents.length === 1 ? agents[0] : undefined
    if (claude?.id !== 'claude') {
      process.stderr.write('--plugin is for Claude Code: canvas connect claude --plugin\n')
      return 1
    }
    const dir = pluginDir(canvasHome)
    const old = connected(claude, home, cli)
    say('Canvas Studio: the Claude Code plugin\n')
    say(`  write the plugin to ${short(dir, home)}`)
    say(`  ${pluginInstalled(home) ? 'update' : 'install'} ${PLUGIN} with claude plugin`)
    if (old.length)
      say(
        `  take out what canvas connect added to ${old.map((c) => short(c.file, home)).join(', ')}`,
      )
    say('  Sessions already open see it after a restart.')
    if (args.includes('--dry-run') || !(await confirm())) return 0
    const r = connectPlugin(home, canvasHome, cli)
    if (!r.ok) {
      say(`\n${r.failed} failed:\n${r.out}`)
      say('Nothing else was changed. canvas connect claude connects it without the plugin.')
      return 1
    }
    say('\nDone. canvas disconnect claude uninstalls it.')
    return 0
  }

  // The plugin already gives Claude Code the canvas: adding connect's entries would run each hook twice.
  const viaPlugin = agents.filter((a) => a.id === 'claude' && pluginOn(home))
  const rest = agents.filter((a) => !viaPlugin.includes(a))

  const planned = plan(rest, home, cli, args.includes('--replace'))
  say('Canvas Studio: connect agents\n')
  for (const agent of viaPlugin)
    say(
      `${agent.name}\n  has the plugin ${PLUGIN}, so nothing is added (canvas connect claude --plugin updates it)`,
    )
  for (const agent of rest) {
    say(agent.name)
    for (const p of planned.filter((x) => x.agent === agent)) {
      const where = short(p.change.file, home)
      if (p.state === 'add') say(`  add ${p.change.what} to ${where}`)
      else if (p.state === 'same') say(`  ${p.change.what} already in ${where}`)
      else
        say(
          `  leave ${where} alone: it ${p.reason}${p.replaceable ? ' (--replace writes over it)' : ''}`,
        )
    }
    for (const n of agent.notes) say(`  ${n}`)
  }
  const todo = planned.filter((p) => p.state === 'add')
  if (!todo.length) {
    say('\nNothing to change.')
    return planned.some((p) => p.state === 'refused') ? 1 : 0
  }
  if (args.includes('--dry-run') || !(await confirm())) return 0
  apply(todo, canvasHome)
  say(
    `\nDone. Backups are in ${short(join(canvasHome, 'backups'), home)}; canvas disconnect undoes it.`,
  )
  return planned.some((p) => p.state === 'refused') ? 1 : 0
}
