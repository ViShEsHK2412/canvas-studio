// `canvas trust [dir] [--off]` (planning 17 B2): lets the repo's code run in its canvas (Tailwind
// plugins and config, the dev server), or with --off goes back to safe mode. Trust lives in the
// registry, never in the repo, so a cloned repo can't trust itself.
import { resolve } from 'node:path'
import { projectRoot, Registry, repoFacts } from '@canvas/projects'

const say = (s = '') => process.stdout.write(`${s}\n`)

export function trustCommand(args: string[], cwd = process.cwd()): number {
  const off = args.includes('--off')
  const dir = args.find((a) => !a.startsWith('--'))
  const root = projectRoot(resolve(cwd, dir ?? '.'))
  const registry = new Registry()
  const p = registry.ensure(root)
  registry.update(p.id, { trusted: !off, asked: true })
  if (off) {
    say(`${p.name}: safe mode. Only its stylesheets, fonts and images are used.`)
    return 0
  }
  const { runs } = repoFacts(root)
  say(`${p.name}: trusted.`)
  if (runs.length) say(`Runs when needed: ${runs.join(', ')}`)
  say('Undo with: canvas trust --off')
  return 0
}
