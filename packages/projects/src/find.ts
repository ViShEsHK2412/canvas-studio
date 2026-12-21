// Which project a folder belongs to (planning 17 A1). An agent can run anywhere inside a repo: a
// subfolder, a Claude Code worktree under .claude/worktrees, a monorepo package. All of them must reach
// the one canvas of that repo, and a folder outside any repo is a project of its own.
import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

/** A project's canvas lives here, inside the project's top folder. */
export const CANVAS_DIR = '.canvas'
/** Marks a set-up project. A `.canvas` folder without it is something else (old workspaces have one). */
export const CANVAS_FILE = 'canvas.json'

/**
 * One spelling per folder, so the same repo never gets two canvases: absolute, real (symlinks and
 * junctions followed), no trailing separator, and on Windows a lowercase drive letter.
 */
export function normalizePath(p: string): string {
  let out = resolve(p)
  try {
    out = realpathSync.native(out)
  } catch {
    // A folder that doesn't exist yet keeps its resolved spelling.
  }
  if (out.length > 1 && out.endsWith(sep) && !/^[a-zA-Z]:\\$/.test(out)) out = out.slice(0, -1)
  if (/^[A-Z]:/.test(out)) out = out[0]?.toLowerCase() + out.slice(1)
  // Windows reaches a WSL distro as \\wsl$\ and as \\wsl.localhost\: one folder, two spellings.
  out = out.replace(/^\\\\wsl(?:\$|\.localhost)\\/i, '\\\\wsl.localhost\\')
  return out
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** A Claude Code worktree (<repo>/.claude/worktrees/<name>/...) belongs to <repo>. */
function outsideWorktree(p: string): string {
  const parts = p.split(sep)
  for (let i = parts.length - 3; i >= 1; i--) {
    if (parts[i] === '.claude' && parts[i + 1] === 'worktrees') return parts.slice(0, i).join(sep)
  }
  return p
}

function* upward(start: string) {
  let dir = start
  for (;;) {
    yield dir
    const parent = dirname(dir)
    if (parent === dir) return
    dir = parent
  }
}

/** The nearest folder at or above `start` that has a set-up canvas, or null. */
export function findCanvas(start: string): string | null {
  const from = outsideWorktree(normalizePath(start))
  for (const dir of upward(from)) {
    if (existsSync(join(dir, CANVAS_DIR, CANVAS_FILE))) return dir
  }
  return null
}

/**
 * The folder a canvas should be made in for `start`: an existing canvas above it, else the top of
 * its git repo (a `.git` folder, or the `.git` file of a plain git worktree), else `start` itself.
 */
export function projectRoot(start: string): string {
  const from = outsideWorktree(normalizePath(start))
  const existing = findCanvas(from)
  if (existing) return existing
  for (const dir of upward(from)) {
    if (existsSync(join(dir, '.git'))) return dir
  }
  return isDir(from) ? from : dirname(from)
}
