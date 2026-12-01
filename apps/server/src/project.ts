import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { type CanvasFile, FORMAT_VERSION, stableStringify } from '@canvas/schema'

export interface ProjectPaths {
  root: string
  name: string
  dir: string
  canvasFile: string
  framesDir: string
  rejectedDir: string
  journal: string
  checkpoint: string
  lock: string
}

export function projectPaths(root: string): ProjectPaths {
  const abs = resolve(root)
  const dir = join(abs, '.canvas')
  return {
    root: abs,
    name: basename(abs),
    dir,
    canvasFile: join(dir, 'canvas.json'),
    framesDir: join(dir, 'frames'),
    rejectedDir: join(dir, 'rejected'),
    journal: join(dir, 'journal.jsonl'),
    checkpoint: join(dir, 'checkpoint.json'),
    lock: join(dir, 'server.json'),
  }
}

const GITIGNORE = [
  'journal.jsonl',
  'checkpoint.json',
  'server.json',
  'rejected/',
  'history/',
  'cache/',
  '',
].join('\n')

export class ProjectError extends Error {
  override name = 'ProjectError'
}

/** Create the `.canvas/` folders. Safe to run before the lock: it never touches project content. */
export function ensureDirs(paths: ProjectPaths): void {
  mkdirSync(paths.framesDir, { recursive: true })
}

/**
 * Create `canvas.json` with one empty page for a brand-new project. Call only while holding the lock.
 * Refuses when frame files exist without a canvas.json: that is a damaged project, not a new one,
 * and creating a fresh page would orphan every frame.
 */
export function ensureProject(paths: ProjectPaths, newId: () => string): { created: boolean } {
  ensureDirs(paths)
  const ignore = join(paths.dir, '.gitignore')
  if (!existsSync(ignore)) writeFileSync(ignore, GITIGNORE)
  if (existsSync(paths.canvasFile)) return { created: false }
  if (readdirSync(paths.framesDir).some((f) => f.endsWith('.json'))) {
    throw new ProjectError(
      `${paths.canvasFile} is missing but frames exist in ${paths.framesDir}. Restore canvas.json (for example from git) and start again.`,
    )
  }
  const file: CanvasFile = {
    formatVersion: FORMAT_VERSION,
    pages: [{ id: newId(), type: 'page', name: 'Page 1', parentId: null, children: [] }],
  }
  writeFileSync(paths.canvasFile, stableStringify(file), { flag: 'wx' })
  return { created: true }
}
