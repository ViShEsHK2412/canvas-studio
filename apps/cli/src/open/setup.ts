// Setting a repo up (planning 17 A7). The first `canvas open` (or `canvas init`) shows what it will
// make and makes it only on Yes: the `.canvas` folder, which keeps itself out of git, and the
// project's entry in ~/.canvas-studio. `canvas init --undo` takes both away again; the designs go to
// Canvas Studio's trash, never straight to deletion.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { canvasDir, makeCanvasDir, projectRoot, Registry, readCanvasFile } from '@canvas/projects'
import { AGENTS, type Cli } from '../connect/agents.ts'
import { plan as connectPlan } from '../connect/connect.ts'

export const INIT_FILE = 'init.json'

/** `--share`: the designs, the canvas layout and comments go in git; history, logs and caches don't. */
const SHARED = [
  '# Made by Canvas Studio (canvas init --share). Designs, layout and comments are shared in git;',
  '# history, logs and caches stay on this machine.',
  '/*',
  '!/.gitignore',
  '!/canvas.json',
  '!/objects/',
  '!/workspace.json',
  '!/.canvas/',
  '/.canvas/*',
  '!/.canvas/comments.json',
  '!/.canvas/comments/',
  '',
].join('\n')

export interface AgentState {
  name: string
  connected: boolean
  id: string
}

export interface SetupPlan {
  root: string
  name: string
  /** No canvas here yet: setting up is needed. */
  fresh: boolean
  git: boolean
  shared: boolean
  agents: AgentState[]
}

export function setupPlan(dir: string, home: string, cli: Cli): SetupPlan {
  const root = projectRoot(dir)
  const file = readCanvasFile(root)
  const states = connectPlan(
    AGENTS.filter((a) => a.found(home)),
    home,
    cli,
  )
  return {
    root,
    name: file?.name ?? (root.split(/[\\/]/).filter(Boolean).pop() || root),
    fresh: !file,
    git: existsSync(join(root, '.git')),
    shared: isShared(root),
    agents: AGENTS.filter((a) => a.found(home)).map((a) => ({
      id: a.id,
      name: a.name,
      connected: states.filter((s) => s.agent === a).every((s) => s.state === 'same'),
    })),
  }
}

function isShared(root: string): boolean {
  try {
    return readFileSync(join(canvasDir(root), '.gitignore'), 'utf8').includes('canvas init --share')
  } catch {
    return false
  }
}

/** Makes the project: its entry (and fixed port) in the registry, `.canvas`, and a record of both. */
export function applySetup(root: string, canvasHome: string, opts: { share?: boolean } = {}) {
  const project = new Registry(canvasHome).ensure(root)
  makeCanvasDir(root, project)
  const dir = canvasDir(root)
  if (opts.share) writeFileSync(join(dir, '.gitignore'), SHARED)
  const record = join(dir, INIT_FILE)
  if (!existsSync(record))
    writeFileSync(
      record,
      `${JSON.stringify({ schema: 1, created: new Date().toISOString(), registry: project.id }, null, 2)}\n`,
    )
  return project
}

export interface Undo {
  /** Where the designs went, or null when there was no `.canvas`. */
  trashed: string | null
  objects: number
}

/** How many designs `--undo` would move away. */
export function objectCount(root: string): number {
  const objects = join(canvasDir(root), 'objects')
  try {
    return readdirSync(objects, { withFileTypes: true }).filter((d) => d.isDirectory()).length
  } catch {
    return 0
  }
}

/** Takes the setup away: `.canvas` moves to ~/.canvas-studio/trash, the registry forgets the project. */
export function undoSetup(root: string, canvasHome: string, now = new Date()): Undo {
  const dir = canvasDir(root)
  const objects = objectCount(root)
  let trashed: string | null = null
  if (existsSync(dir)) {
    const stamp = now.toISOString().replace(/[:.]/g, '-')
    const name = root.split(/[\\/]/).filter(Boolean).pop() ?? 'project'
    mkdirSync(join(canvasHome, 'trash'), { recursive: true })
    trashed = join(canvasHome, 'trash', `${name}-${stamp}`)
    try {
      renameSync(dir, trashed)
    } catch (e) {
      // Another drive than the trash: copy it over whole, then take it out of the repo.
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
      cpSync(dir, trashed, { recursive: true })
      rmSync(dir, { recursive: true })
    }
  }
  const registry = new Registry(canvasHome)
  const p = registry.byRoot(root)
  if (p) registry.remove(p.id)
  return { trashed, objects }
}
