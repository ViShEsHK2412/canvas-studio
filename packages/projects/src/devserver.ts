// How a repo's app is started (planning 17 C1), read from its files only: Django and Rails by their
// entry scripts, JS apps by their package.json script and lockfile, and a plain index.html as a
// static site. Nothing here runs anything.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface DevServerPlan {
  /** What the repo is, for people: "Vite", "Next.js", "Django", "static site". */
  kind: string
  /** argv to run in the repo root; null for a static site, which the canvas serves itself. */
  command: string[] | null
  /** The command as a person would type it. */
  display: string | null
  /** The port it usually listens on; null when only its output will tell. */
  port: number | null
}

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

export function packageManager(root: string): string {
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(root, 'yarn.lock'))) return 'yarn'
  if (existsSync(join(root, 'bun.lockb')) || existsSync(join(root, 'bun.lock'))) return 'bun'
  return 'npm'
}

/** JS frameworks by what their dev script runs: name, usual port. */
const FRAMEWORKS: [RegExp, string, number | null][] = [
  [/\bnext\b/, 'Next.js', 3000],
  [/\bastro\b/, 'Astro', 4321],
  [/\bnuxi?\b/, 'Nuxt', 3000],
  [/\breact-scripts\b/, 'Create React App', 3000],
  [/\bng\s+serve\b/, 'Angular', 4200],
  [/\bgatsby\b/, 'Gatsby', 8000],
  [/\bremix\s+vite:dev\b/, 'Remix', 5173],
  [/\bremix\b/, 'Remix', 3000],
  [/\bwebpack(?:-dev-server|\s+serve)\b/, 'webpack', 8080],
  [/\bvite\b/, 'Vite', 5173],
]

function python(root: string): string {
  for (const venv of ['.venv', 'venv', 'env']) {
    const win = join(root, venv, 'Scripts', 'python.exe')
    const nix = join(root, venv, 'bin', 'python')
    if (process.platform === 'win32' && existsSync(win)) return win
    if (process.platform !== 'win32' && existsSync(nix)) return nix
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

/** The port a script or the Vite config names, if any. */
function portIn(root: string, script: string): number | null {
  const flag = /(?:--port|\s-p)[\s=]+(\d{2,5})\b/.exec(script)?.[1]
  if (flag) return Number(flag)
  let configs: string[] = []
  try {
    configs = readdirSync(root).filter((n) => /^vite\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(n))
  } catch {}
  for (const c of configs) {
    const m = /\bserver\s*:\s*\{[^}]*?\bport\s*:\s*(\d{2,5})/.exec(read(join(root, c)))
    if (m?.[1]) return Number(m[1])
  }
  return null
}

export function detectDevServer(root: string): DevServerPlan | null {
  if (existsSync(join(root, 'manage.py'))) {
    return {
      kind: 'Django',
      command: [python(root), 'manage.py', 'runserver', '127.0.0.1:8000'],
      display: 'python manage.py runserver',
      port: 8000,
    }
  }
  if (existsSync(join(root, 'bin', 'rails'))) {
    const command =
      process.platform === 'win32'
        ? ['ruby', 'bin/rails', 'server', '-p', '3000']
        : ['bin/rails', 'server', '-p', '3000']
    return { kind: 'Rails', command, display: 'bin/rails server', port: 3000 }
  }
  let pkg: { scripts?: Record<string, unknown>; dependencies?: object; devDependencies?: object } =
    {}
  try {
    pkg = JSON.parse(read(join(root, 'package.json')) || '{}')
  } catch {}
  const scripts = pkg.scripts ?? {}
  const name = ['dev', 'start', 'serve'].find((s) => typeof scripts[s] === 'string')
  const script = name ? (scripts[name] as string) : ''
  // A desktop app's script opens a window, not a page the canvas can show.
  if (name && !/\belectron\b/.test(script)) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, unknown>
    let [, kind, port] = FRAMEWORKS.find(([re]) => re.test(script)) ?? [null, 'Node', null]
    if (kind === 'Vite' && deps['@sveltejs/kit']) kind = 'SvelteKit'
    const pm = packageManager(root)
    return {
      kind,
      command: [pm, 'run', name],
      display: `${pm} run ${name}`,
      port: portIn(root, script) ?? port,
    }
  }
  if (existsSync(join(root, 'index.html')))
    return { kind: 'static site', command: null, display: null, port: null }
  return null
}
