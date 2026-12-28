// `canvas doctor` (every check) and `canvas status` (the short version), planning 17 A8.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectRoot, Registry, readCanvasFile } from '@canvas/projects'
import { cliCommand } from '../connect/connect.ts'
import { appCommand, hubPlace, hubState, resolveProject } from '../hub.ts'
import { type Check, diagnose, type Facts, formatDoctor } from './doctor.ts'

/** What a checkout still needs from `npm run setup`; the installed app ships both. */
function missing(): NonNullable<Facts['missing']> {
  if (!cliCommand().args.length) return []
  const out: NonNullable<Facts['missing']> = []
  try {
    appCommand()
  } catch {
    out.push('electron')
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
  if (!existsSync(join(repo, 'apps/canvas/dist/index.html'))) out.push('build')
  return out
}

/** Whether something accepts connections on a local port. */
const taken = (port: number) =>
  new Promise<boolean>((done) => {
    const s = connect({ host: '127.0.0.1', port })
    const end = (v: boolean) => {
      s.destroy()
      done(v)
    }
    s.once('connect', () => end(true))
    s.once('error', () => end(false))
    s.setTimeout(800, () => end(false))
  })

function onPath(): string | null {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['canvas'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  return r.status === 0 ? (r.stdout.split(/\r?\n/)[0]?.trim() ?? null) : null
}

async function gather(
  cwd: string,
): Promise<{ facts: Facts; where: Parameters<typeof diagnose>[1] }> {
  const home = homedir()
  const canvasHome = process.env.CANVAS_HOME ?? join(home, '.canvas-studio')
  const h = hubPlace()
  const facts: Facts = {
    hub: await hubState(h),
    hubPort: h.port,
    onPath: onPath(),
    missing: missing(),
  }
  try {
    const root = projectRoot(cwd)
    const entry = readCanvasFile(root) ? new Registry(canvasHome).byRoot(root) : undefined
    if (entry) {
      if (facts.hub === 'up') {
        const r = await resolveProject(h, root, false).catch(() => null)
        facts.running = r?.project
          ? { running: r.project.running, window: r.project.window, port: r.project.port }
          : null
      }
      if (!facts.running?.running) facts.port = (await taken(entry.port)) ? 'taken' : 'free'
    }
  } catch {}
  return { facts, where: { home, canvasHome, cwd, cli: cliCommand() } }
}

function statusText(checks: Check[]): string {
  const app = checks.find((c) => c.area === 'App')
  const project = checks.filter((c) => c.area === 'Project')
  const agents = checks.filter((c) => c.area === 'Agents' && /^[^:]+: /.test(c.text))
  const byAgent = new Map<string, boolean>()
  for (const c of agents) {
    const name = c.text.split(':')[0] as string
    if (c.level === 'info' || c.level === 'warn') continue
    byAgent.set(name, (byAgent.get(name) ?? true) && c.level === 'ok')
  }
  const on = [...byAgent].filter(([, v]) => v).map(([k]) => k)
  const off = [...byAgent].filter(([, v]) => !v).map(([k]) => k)
  const lines = [app?.text ?? '']
  lines.push(...project.slice(0, 2).map((c) => c.text))
  lines.push(
    `Agents: ${on.length ? `${on.join(', ')} connected` : 'none connected'}${off.length ? ` · ${off.join(', ')} not fully connected` : ''}`,
  )
  const bad = checks.filter((c) => c.level === 'fail' || c.level === 'warn').length
  if (bad) lines.push(`${bad} thing${bad === 1 ? '' : 's'} to look at: canvas doctor`)
  return lines.join('\n')
}

export async function doctorCommand(command: 'doctor' | 'status', args: string[]): Promise<number> {
  const cwd = resolve(args.find((a) => !a.startsWith('--')) ?? '.')
  const { facts, where } = await gather(cwd)
  const checks = diagnose(facts, where)
  process.stdout.write(`${command === 'doctor' ? formatDoctor(checks) : statusText(checks)}\n`)
  return checks.some((c) => c.level === 'fail') ? 1 : 0
}
