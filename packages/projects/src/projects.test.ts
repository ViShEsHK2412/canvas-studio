import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  canvasDirPlan,
  FIRST_PORT,
  findCanvas,
  makeCanvasDir,
  normalizePath,
  projectId,
  projectRoot,
  Registry,
  readCanvasFile,
} from './index.ts'

let tmp: string
beforeEach(() => {
  tmp = normalizePath(mkdtempSync(join(tmpdir(), 'canvas-projects-')))
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const dir = (...p: string[]) => {
  const d = join(tmp, ...p)
  mkdirSync(d, { recursive: true })
  return d
}

describe('projectRoot', () => {
  it('is the git top for a subfolder', () => {
    const repo = dir('repo')
    dir('repo', '.git')
    expect(projectRoot(dir('repo', 'src', 'deep'))).toBe(repo)
  })

  it('accepts a .git file (a plain git worktree)', () => {
    const wt = dir('wt')
    writeFileSync(join(wt, '.git'), 'gitdir: elsewhere\n')
    expect(projectRoot(dir('wt', 'a'))).toBe(wt)
  })

  it('is the folder itself outside any repo', () => {
    expect(projectRoot(dir('loose', 'site'))).toBe(join(tmp, 'loose', 'site'))
  })

  it('maps a Claude Code worktree to its main repo', () => {
    const repo = dir('repo')
    dir('repo', '.git')
    const wt = dir('repo', '.claude', 'worktrees', 'feature-x', 'src')
    writeFileSync(join(tmp, 'repo', '.claude', 'worktrees', 'feature-x', '.git'), 'gitdir: x\n')
    expect(projectRoot(wt)).toBe(repo)
  })

  it('prefers an existing canvas above the git top (monorepo set up at its top)', () => {
    const mono = dir('mono')
    makeCanvasDir(mono, { id: 'm', name: 'mono' })
    dir('mono', 'packages', 'app', '.git')
    expect(projectRoot(dir('mono', 'packages', 'app', 'src'))).toBe(mono)
  })
})

describe('findCanvas', () => {
  it('finds nothing where no canvas was set up', () => {
    dir('repo', '.git')
    expect(findCanvas(dir('repo', 'src'))).toBeNull()
  })

  it('ignores a .canvas folder that has no canvas.json (old workspaces keep state there)', () => {
    dir('ws', '.canvas', 'electron')
    expect(findCanvas(dir('ws', 'objects'))).toBeNull()
  })

  it('finds the canvas from deep inside and from a worktree', () => {
    const repo = dir('repo')
    makeCanvasDir(repo, { id: 'r', name: 'repo' })
    expect(findCanvas(dir('repo', 'a', 'b'))).toBe(repo)
    expect(findCanvas(dir('repo', '.claude', 'worktrees', 'w1'))).toBe(repo)
  })
})

describe('makeCanvasDir', () => {
  it('writes a self-ignoring folder and is a no-op the second time', () => {
    const repo = dir('repo')
    expect(canvasDirPlan(repo)).toHaveLength(2)
    const first = makeCanvasDir(repo, { id: 'abc', name: 'repo' })
    expect(readFileSync(join(repo, '.canvas', '.gitignore'), 'utf8')).toMatch(/^\*$/m)
    expect(readCanvasFile(repo)).toEqual(first)
    expect(canvasDirPlan(repo)).toEqual([])
    const before = readFileSync(join(repo, '.canvas', 'canvas.json'), 'utf8')
    makeCanvasDir(repo, { id: 'other', name: 'x' })
    expect(readFileSync(join(repo, '.canvas', 'canvas.json'), 'utf8')).toBe(before)
  })
})

describe('Registry', () => {
  it('gives each project its own port, and keeps it across reloads', () => {
    const home = dir('home')
    const a = new Registry(home).ensure(dir('a'))
    const b = new Registry(home).ensure(dir('b'))
    expect(a.port).toBe(FIRST_PORT)
    expect(b.port).toBe(FIRST_PORT + 1)
    expect(new Registry(home).ensure(join(tmp, 'a')).port).toBe(FIRST_PORT)
    expect(new Registry(home).list()).toHaveLength(2)
  })

  it('reuses a freed port only for a new project, never moves an old one', () => {
    const home = dir('home')
    const reg = new Registry(home)
    const a = reg.ensure(dir('a'))
    const b = reg.ensure(dir('b'))
    reg.remove(a.id)
    expect(reg.ensure(dir('c')).port).toBe(a.port)
    expect(reg.get(b.id)?.port).toBe(b.port)
  })

  it('treats spellings of one folder as one project', () => {
    const repo = dir('Repo')
    expect(projectId(`${repo}\\`)).toBe(projectId(repo))
    if (process.platform === 'win32') {
      expect(projectId(repo[0]?.toUpperCase() + repo.slice(1))).toBe(projectId(repo))
    }
  })

  it('starts empty when the file is broken, and new projects are untrusted', () => {
    const home = dir('home')
    writeFileSync(join(home, 'projects.json'), '{oops')
    const reg = new Registry(home)
    expect(reg.list()).toEqual([])
    const p = reg.ensure(dir('a'))
    expect(p.trusted).toBe(false)
    expect(reg.update(p.id, { trusted: true })?.trusted).toBe(true)
  })
})
