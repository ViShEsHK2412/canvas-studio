// Planning 17 A7: setting a repo up leaves git clean, a second run changes nothing, --share puts only
// designs, layout and comments in git, and --undo takes everything away (to the trash).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '@canvas/projects'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Cli } from '../connect/agents.ts'
import { AGENTS } from '../connect/agents.ts'
import { apply, plan } from '../connect/connect.ts'
import { applySetup, objectCount, setupPlan, undoSetup } from './setup.ts'

let base: string
let repo: string
let home: string
let canvasHome: string
const cli: Cli = { command: 'C:/Canvas/canvas.exe', args: [] }
const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' })

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'canvas-setup-'))
  repo = join(base, 'my-shop')
  home = join(base, 'home')
  canvasHome = join(home, '.canvas-studio')
  mkdirSync(join(repo, 'src'), { recursive: true })
  mkdirSync(join(home, '.codex'), { recursive: true })
  git('init', '-q')
  writeFileSync(join(repo, 'src', 'app.ts'), 'export {}\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'start')
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

/** A design and the store's own files, the way the canvas server leaves them. */
function fill() {
  const dir = join(repo, '.canvas')
  mkdirSync(join(dir, 'objects', 'object-1'), { recursive: true })
  writeFileSync(join(dir, 'objects', 'object-1', 'index.html'), '<p>hi</p>')
  writeFileSync(join(dir, 'workspace.json'), '{}')
  mkdirSync(join(dir, '.canvas', 'history'), { recursive: true })
  writeFileSync(join(dir, '.canvas', 'history', 'h1.json'), '{}')
  writeFileSync(join(dir, '.canvas', 'comments.json'), '[]')
  writeFileSync(join(dir, '.canvas', 'events.jsonl'), '')
}

describe('canvas open / init', () => {
  it('sets a repo up once, from any folder in it, and git stays clean', () => {
    const first = setupPlan(join(repo, 'src'), home, cli)
    expect(first).toMatchObject({ name: 'my-shop', fresh: true, git: true, shared: false })
    expect(first.agents).toEqual([{ id: 'codex', name: 'Codex', connected: false }])
    applySetup(first.root, canvasHome)
    fill()
    expect(git('status', '--porcelain')).toBe('')
    expect(new Registry(canvasHome).byRoot(first.root)?.name).toBe('my-shop')
    expect(setupPlan(repo, home, cli).fresh).toBe(false)
    expect(JSON.parse(readFileSync(join(repo, '.canvas', 'init.json'), 'utf8')).schema).toBe(1)
  })

  it('shows an agent as connected once canvas connect has run', () => {
    apply(
      plan(
        AGENTS.filter((a) => a.found(home)),
        home,
        cli,
      ),
      canvasHome,
    )
    expect(setupPlan(repo, home, cli).agents).toEqual([
      { id: 'codex', name: 'Codex', connected: true },
    ])
  })

  it('--share puts designs, layout and comments in git, and nothing else', () => {
    const root = setupPlan(repo, home, cli).root
    applySetup(root, canvasHome, { share: true })
    fill()
    const shown = git('status', '--porcelain', '--untracked-files=all')
      .trim()
      .split('\n')
      .map((l) => l.slice(3))
      .sort()
    expect(shown).toEqual([
      '.canvas/.canvas/comments.json',
      '.canvas/.gitignore',
      '.canvas/canvas.json',
      '.canvas/objects/object-1/index.html',
      '.canvas/workspace.json',
    ])
    expect(setupPlan(repo, home, cli).shared).toBe(true)
  })

  it('--undo moves .canvas to the trash and forgets the project', () => {
    const root = setupPlan(repo, home, cli).root
    applySetup(root, canvasHome)
    fill()
    expect(objectCount(root)).toBe(1)
    const { trashed, objects } = undoSetup(root, canvasHome)
    expect(objects).toBe(1)
    expect(existsSync(join(repo, '.canvas'))).toBe(false)
    expect(readFileSync(join(trashed as string, 'objects', 'object-1', 'index.html'), 'utf8')).toBe(
      '<p>hi</p>',
    )
    expect(new Registry(canvasHome).byRoot(root)).toBeUndefined()
    expect(git('status', '--porcelain')).toBe('')
    expect(setupPlan(repo, home, cli).fresh).toBe(true)
  })
})
