// Planning 17 A10: `canvas init --from` moves today's canvas folder into a repo's own `.canvas`,
// and it opens there as it was: the same designs, rounds and comments.
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry, readCanvasFile } from '@canvas/projects'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Store } from '../../../server/src/store/store.ts'
import { moveProblem, moveWorkspace } from './setup.ts'

let base: string
let repo: string
let old: string
let canvasHome: string
const by = { kind: 'claude' } as never

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'canvas-move-'))
  repo = join(base, 'repo')
  old = join(repo, 'workspace')
  canvasHome = join(base, 'canvas-home')
  mkdirSync(join(repo, '.git'), { recursive: true })
  const store = new Store(old)
  store.createObjects(
    {
      round: { name: 'Pricing card', prompt: 'make a pricing card' },
      objects: [
        { name: 'Quiet', files: { 'index.html': '<h1>Quiet</h1>' } },
        { name: 'Loud', files: { 'index.html': '<h1>Loud</h1>' } },
      ],
    },
    by,
  )
  store.close()
  writeFileSync(
    join(old, '.canvas', 'comments.json'),
    '{"comments":[{"id":"c1","text":"tighter"}]}',
  )
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

it('moves the canvas in whole and it opens with the same rounds, designs and comments', () => {
  const first = new Store(old)
  const before = first.view()
  first.close()
  const { objects } = moveWorkspace(old, repo, canvasHome)
  expect(objects).toBe(2)
  expect(existsSync(old)).toBe(false)
  const moved = join(repo, '.canvas')
  const after = new Store(moved)
  expect(after.view().rounds).toEqual(before.rounds)
  expect(
    after
      .view()
      .objects.map((o) => o.name)
      .sort(),
  ).toEqual(['Loud', 'Quiet'])
  after.close()
  expect(readFileSync(join(moved, '.canvas', 'comments.json'), 'utf8')).toContain('tighter')
  expect(readCanvasFile(repo)?.id).toBe(new Registry(canvasHome).byRoot(repo)?.id)
  expect(readFileSync(join(moved, '.gitignore'), 'utf8')).toMatch(/^\*$/m)
})

it('goes over a .canvas the app made empty, but never over designs', () => {
  mkdirSync(join(repo, '.canvas', 'objects'), { recursive: true })
  expect(moveProblem(old, repo)).toBeNull()
  moveWorkspace(old, repo, canvasHome)
  const again = join(base, 'again')
  const other = new Store(again)
  other.createObjects(
    { round: { name: 'x' }, objects: [{ name: 'y', files: { 'index.html': 'y' } }] },
    by,
  )
  other.close()
  expect(moveProblem(again, repo)).toMatch(/already has designs/)
  expect(() => moveWorkspace(again, repo, canvasHome)).toThrow(/Nothing was moved/)
  expect(existsSync(join(again, 'objects'))).toBe(true)
})

it('refuses a folder that is not a canvas', () => {
  mkdirSync(join(base, 'notes'))
  expect(moveProblem(join(base, 'notes'), repo)).toMatch(/not a canvas folder/)
  expect(moveProblem(join(base, 'missing'), repo)).toMatch(/does not exist/)
})

it.runIf(process.platform === 'win32')('moves nothing while a file in it is open', () => {
  const held = openSync(join(old, 'workspace.json'), 'r')
  try {
    expect(() => moveWorkspace(old, repo, canvasHome)).toThrow()
  } finally {
    closeSync(held)
  }
  expect(existsSync(join(old, 'workspace.json'))).toBe(true)
  expect(existsSync(join(repo, '.canvas'))).toBe(false)
})
