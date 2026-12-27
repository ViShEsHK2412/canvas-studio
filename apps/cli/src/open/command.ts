// `canvas open [dir]` and `canvas init [dir] [--share] [--undo] [--from <old canvas>]` (planning 17 A7, A10).
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { cliCommand } from '../connect/connect.ts'
import { appCommand, hubPlace, hubState, hubToken } from '../hub.ts'
import {
  applySetup,
  moveProblem,
  moveWorkspace,
  objectCount,
  type SetupPlan,
  setupPlan,
  undoSetup,
  workspaceObjects,
} from './setup.ts'

const say = (s = '') => process.stdout.write(`${s}\n`)

/** Yes from the person, or --yes. Without a terminal and without --yes, nothing changes. */
async function confirm(args: string[], question: string, yesByDefault = true): Promise<boolean> {
  if (args.includes('--yes')) return true
  if (!process.stdin.isTTY) {
    say('\nRun again with --yes to apply.')
    return false
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = (await rl.question(`\n${question} ${yesByDefault ? '(Y/n)' : '(y/N)'} `))
    .trim()
    .toLowerCase()
  rl.close()
  return answer ? answer === 'y' || answer === 'yes' : yesByDefault
}

function showPlan(p: SetupPlan, share: boolean) {
  say(`Project: ${p.name}  (${p.root})${p.git ? '' : '  · not a git repo'}`)
  say('\nWill create:')
  say(
    share
      ? '  .canvas/   designs, comments, history (designs, layout and comments go in git; the rest stays here)'
      : '  .canvas/   designs, comments, history (git ignores it)',
  )
  say('Agents:')
  if (!p.agents.length) say('  none found on this machine (canvas connect <agent> adds one)')
  const on = p.agents.filter((a) => a.connected).map((a) => a.name)
  if (on.length) say(`  ${on.join(', ')} connected (nothing to add here)`)
  for (const a of p.agents.filter((x) => !x.connected))
    say(`  ${a.name} not connected yet (canvas connect ${a.id})`)
}

/** Opens the project's window: a running app brings it forward, otherwise the app starts. */
function launch(root: string) {
  const { exe, args } = appCommand()
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  spawn(exe, [...args.filter((a) => a !== '--hub'), '--project', root], {
    detached: true,
    stdio: 'ignore',
    // Not hidden: Windows applies a hide flag to the app's first window, which would open invisible.
    windowsHide: false,
    env,
  }).unref()
}

/** Whether the app is serving this project right now; null when that can't be told. */
async function running(root: string): Promise<boolean | null> {
  const h = hubPlace()
  if ((await hubState(h)) !== 'up') return false
  try {
    const r = await fetch(`http://127.0.0.1:${h.port}/api/resolve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hubToken(h)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ dir: root, start: false }),
      signal: AbortSignal.timeout(3000),
    })
    const body = (await r.json()) as { project?: { running?: boolean } }
    return !!body.project?.running
  } catch {
    return null
  }
}

/** The folder (first plain argument, never the value after --from) and the --from folder. */
export function setupArgs(args: string[]) {
  const fromAt = args.indexOf('--from')
  const from = fromAt >= 0 ? args[fromAt + 1] : undefined
  const dir = resolve(
    args.find((a, i) => !a.startsWith('--') && !(fromAt >= 0 && i === fromAt + 1)) ?? '.',
  )
  return { dir, from, fromAt }
}

export async function setupCommand(command: 'open' | 'init', args: string[]): Promise<number> {
  const home = homedir()
  const canvasHome = process.env.CANVAS_HOME ?? join(home, '.canvas-studio')
  const { dir, from, fromAt } = setupArgs(args)
  const share = args.includes('--share')
  const p = setupPlan(dir, home, cliCommand())

  if (command === 'init' && fromAt >= 0) {
    if (!from) {
      say('Usage: canvas init [dir] --from <old canvas folder>')
      return 1
    }
    const source = resolve(from)
    const problem = moveProblem(source, p.root)
    if (problem) {
      say(problem)
      return 1
    }
    const n = workspaceObjects(source)
    say(`Project: ${p.name}  (${p.root})`)
    say(
      `\nWill move ${source} (${n} design${n === 1 ? '' : 's'}, with rounds, comments and history)`,
    )
    say(`into ${join(p.root, '.canvas')}, and set the repo up.`)
    if (!(await confirm(args, 'Move it?'))) return 0
    try {
      moveWorkspace(source, p.root, canvasHome)
      say(`\nMoved. Open it with: canvas open ${p.root}`)
      return 0
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      say(
        code === 'EBUSY' || code === 'EPERM'
          ? `\nA file in ${source} is in use. Close the app that has it open, then run this again. Nothing was moved.`
          : `\nNothing was moved: ${(e as Error).message}`,
      )
      return 1
    }
  }

  if (command === 'init' && args.includes('--undo')) {
    if (p.fresh) {
      say(`${p.root} has no canvas: nothing to undo.`)
      return 0
    }
    if ((await running(p.root)) === true) {
      say(`${p.name} is open in Canvas Studio. Close its window first, then run this again.`)
      return 1
    }
    const n = objectCount(p.root)
    say(`Project: ${p.name}  (${p.root})`)
    say(
      `\nWill remove .canvas/ with ${n} design${n === 1 ? '' : 's'} and its comments and history,`,
    )
    say(
      "and forget the project in Canvas Studio. The folder goes to Canvas Studio's trash, so it can be",
    )
    say('brought back by moving it into the repo again.')
    if (!(await confirm(args, 'Remove it?', false))) return 0
    try {
      const { trashed } = undoSetup(p.root, canvasHome)
      say(`\nRemoved. The designs are in ${trashed}; delete that folder to remove them for good.`)
      return 0
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      say(
        code === 'EBUSY' || code === 'EPERM'
          ? `\nA file in .canvas is in use (is ${p.name} open in Canvas Studio?). Nothing was removed.`
          : `\nNothing was removed: ${(e as Error).message}`,
      )
      return 1
    }
  }

  if (p.fresh || (share && !p.shared)) {
    showPlan(p, share)
    if (!(await confirm(args, 'Apply these changes?'))) return 0
    applySetup(p.root, canvasHome, { share })
    say(`\nSet up ${p.name}.${share ? ' Commit .canvas to share the designs.' : ''}`)
  } else if (command === 'init') say(`${p.name} is already set up.`)

  if (command === 'open') {
    launch(p.root)
    say(`Opened ${p.name}.`)
  }
  return 0
}
