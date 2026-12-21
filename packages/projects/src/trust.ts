// What a repo would run once trusted, and the facts the trust question shows (planning 17 B1, B2;
// design object-308). Read from the files only: nothing here loads or runs the repo's code.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface RepoFacts {
  /** Stylesheets found where apps keep them, repo-relative with forward slashes. */
  styles: string[]
  /** "Tailwind v4" when package.json has it. */
  tailwind: string | null
  designMd: boolean
  /** A design-token file at the root, or null. */
  tokens: string | null
  /** The command that starts the repo's app, e.g. "npm run dev". */
  dev: string | null
  /** Repo files and commands that run only after trust. Empty: there is nothing to ask. */
  runs: string[]
}

const CONFIG = /^(tailwind|postcss|vite)\.config\.(js|cjs|mjs|ts|cts|mts)$/
const STYLE_DIRS = ['', 'src', 'app', 'styles', 'src/app', 'src/styles', 'css']
const TOKEN_FILE = /^(design-)?tokens\.json$|\.tokens\.json$/

function packageJson(root: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {
    return {}
  }
}

const list = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function packageManager(root: string): string {
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(root, 'yarn.lock'))) return 'yarn'
  if (existsSync(join(root, 'bun.lockb')) || existsSync(join(root, 'bun.lock'))) return 'bun'
  return 'npm'
}

export function repoFacts(root: string): RepoFacts {
  const pkg = packageJson(root)
  const deps = {
    ...(pkg.dependencies as Record<string, string> | undefined),
    ...(pkg.devDependencies as Record<string, string> | undefined),
  }
  const twVersion = deps.tailwindcss?.match(/\d+/)?.[0]
  const scripts = (pkg.scripts ?? {}) as Record<string, string>
  const dev = typeof scripts.dev === 'string' ? `${packageManager(root)} run dev` : null

  const top = list(root)
  const configs = top
    .filter((e) => e.isFile() && CONFIG.test(e.name))
    .map((e) => e.name)
    .sort()
  const runs = [...configs]
  // Tailwind v4 needs no config file: the plugins named in the CSS are code too.
  if (twVersion && !configs.some((c) => c.startsWith('tailwind.'))) runs.push('tailwindcss')
  if (dev) runs.push(dev)

  const styles: string[] = []
  for (const d of STYLE_DIRS)
    for (const e of list(join(root, d)))
      if (e.isFile() && e.name.endsWith('.css')) styles.push(d ? `${d}/${e.name}` : e.name)

  return {
    styles,
    tailwind: twVersion ? `Tailwind v${twVersion}` : null,
    designMd: existsSync(join(root, 'DESIGN.md')),
    tokens: top.find((e) => e.isFile() && TOKEN_FILE.test(e.name))?.name ?? null,
    dev,
    runs,
  }
}
