// A project's `.canvas` folder (planning 17 A1). It ignores itself in git, so setting a project up
// leaves `git status` clean, and `canvas.json` marks it as a set-up project.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CANVAS_DIR, CANVAS_FILE } from './find.ts'
import { writeAtomic } from './registry.ts'

export const CANVAS_SCHEMA = 1

export interface CanvasFile {
  schema: number
  id: string
  name: string
  created: string
}

export const canvasDir = (root: string) => join(root, CANVAS_DIR)

export function readCanvasFile(root: string): CanvasFile | null {
  try {
    const data = JSON.parse(readFileSync(join(canvasDir(root), CANVAS_FILE), 'utf8')) as CanvasFile
    return typeof data.id === 'string' ? data : null
  } catch {
    return null
  }
}

/** What making the folder would write, for the list shown before anything happens. */
export function canvasDirPlan(root: string): string[] {
  const dir = canvasDir(root)
  const out: string[] = []
  if (!existsSync(join(dir, '.gitignore'))) out.push(join(dir, '.gitignore'))
  if (!existsSync(join(dir, CANVAS_FILE))) out.push(join(dir, CANVAS_FILE))
  return out
}

/** Makes `.canvas` with its `.gitignore` and `canvas.json`. Running it again changes nothing. */
export function makeCanvasDir(
  root: string,
  project: { id: string; name: string },
  now = new Date(),
): CanvasFile {
  const dir = canvasDir(root)
  mkdirSync(dir, { recursive: true })
  const ignore = join(dir, '.gitignore')
  // "*" ignores the folder's whole contents, this file included, like a Python venv does.
  if (!existsSync(ignore))
    writeFileSync(ignore, '# Made by Canvas Studio. This folder stays out of git.\n*\n')
  const existing = readCanvasFile(root)
  if (existing) return existing
  const file: CanvasFile = {
    schema: CANVAS_SCHEMA,
    id: project.id,
    name: project.name,
    created: now.toISOString(),
  }
  writeAtomic(join(dir, CANVAS_FILE), `${JSON.stringify(file, null, 2)}\n`)
  return file
}
