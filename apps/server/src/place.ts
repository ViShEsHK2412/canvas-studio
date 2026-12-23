// Where an agent session works (planning 17 C8): the bridge sends its folder with every MCP request
// (x-canvas-folder), and a round it starts records the branch and, from a Claude Code worktree, which
// worktree. Only folders inside the project count; anything else is ignored, never trusted.
import { execFileSync } from 'node:child_process'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export const FOLDER_HEADER = 'x-canvas-folder'

export interface Place {
  /** The git branch checked out there; absent when it isn't a git repo or HEAD is detached. */
  branch?: string
  /** A Claude Code worktree, relative to the project: `.claude/worktrees/<name>`. */
  worktree?: string
}

/** The worktree a folder sits in, or '' for the main checkout; null when it is outside the project. */
export function worktreeOf(root: string, folder: string): string | null {
  const rel = relative(resolve(root), resolve(folder))
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  const parts = rel.split(sep)
  if (parts[0] === '.claude' && parts[1] === 'worktrees' && parts[2])
    return parts.slice(0, 3).join('/')
  return ''
}

/** `git rev-parse --abbrev-ref HEAD` there; undefined when it fails or HEAD is detached. */
export function branchAt(dir: string): string | undefined {
  try {
    const out = execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim()
    return out && out !== 'HEAD' ? out.slice(0, 200) : undefined
  } catch {
    return undefined
  }
}

/** The place for a request's folder header (URI-encoded); empty when there is none or it is outside. */
export function placeOf(root: string, header: string | null | undefined): Place {
  if (!header) return {}
  let folder: string
  try {
    folder = decodeURIComponent(header)
  } catch {
    return {}
  }
  if (!isAbsolute(folder)) return {}
  const worktree = worktreeOf(root, folder)
  if (worktree === null) return {}
  const branch = branchAt(worktree ? resolve(root, worktree) : root)
  return { ...(branch ? { branch } : {}), ...(worktree ? { worktree } : {}) }
}
