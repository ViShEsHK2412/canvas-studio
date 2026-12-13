// Outside edits (roadmap Phase 7): how editors, git and Explorer change object files, as the watcher
// sees it. Each test ends with the store matching the disk and the history ending with that state.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from './store/store.ts'
import { watchObjects } from './watcher.ts'

let dir: string
let store: Store
let watcher: ReturnType<typeof watchObjects>
const errors: unknown[] = []

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-watch-'))
  store = new Store(dir)
  store.createObjects(
    {
      round: { name: 'Cards' },
      objects: Array.from({ length: 20 }, (_, i) => ({
        name: `Card ${i}`,
        files: { 'index.html': `<h1>${i}</h1>`, 'styles.css': 'h1{color:red}' },
      })),
    },
    'agent',
  )
  errors.length = 0
  watcher = watchObjects(store, (e) => errors.push(e))
  await new Promise((r) => setTimeout(r, 300)) // chokidar ready
})
afterEach(async () => {
  await watcher.close()
  rmSync(dir, { recursive: true, force: true })
})

const file = (id: string, path: string) => join(store.objectsDir, id, path)
async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 50))
  }
}
/** The store agrees with the disk and its history ends with what is on disk. */
function whole(id: string) {
  const m = store.manifest(id)
  const now = store.readObject(id)
  const saved = store.history.read(id, store.history.latest(id))
  return (
    m.contentHash === store.computeHash(id) &&
    Object.keys(saved).sort().join() === [...Object.keys(now.files), ...now.assets].sort().join()
  )
}
const css = (id: string) => store.readObject(id).files['styles.css']

describe('outside edits', () => {
  it('VS Code: writes in place', async () => {
    writeFileSync(file('object-001', 'styles.css'), 'h1{color:blue}')
    await until(
      () => css('object-001') === 'h1{color:blue}' && store.manifest('object-001').revision === 2,
    )
    expect(whole('object-001')).toBe(true)
  })

  it('Vim: 4913 probe, swap file, original renamed to a backup', async () => {
    const id = 'object-002'
    writeFileSync(file(id, '4913'), '')
    rmSync(file(id, '4913'))
    writeFileSync(file(id, '.styles.css.swp'), 'swap')
    renameSync(file(id, 'styles.css'), file(id, 'styles.css~'))
    writeFileSync(file(id, 'styles.css'), 'h1{color:green}')
    rmSync(file(id, 'styles.css~'))
    await until(() => css(id) === 'h1{color:green}')
    await new Promise((r) => setTimeout(r, 400))
    expect(Object.keys(store.readObject(id).files).sort()).toEqual(['index.html', 'styles.css'])
    expect(store.readObject(id).assets).toEqual([])
    expect(whole(id)).toBe(true)
  })

  it('JetBrains safe write: ___jb_tmp___ and ___jb_old___ never become files', async () => {
    const id = 'object-003'
    writeFileSync(file(id, 'styles.css___jb_tmp___'), 'h1{color:teal}')
    renameSync(file(id, 'styles.css'), file(id, 'styles.css___jb_old___'))
    renameSync(file(id, 'styles.css___jb_tmp___'), file(id, 'styles.css'))
    rmSync(file(id, 'styles.css___jb_old___'))
    await until(() => css(id) === 'h1{color:teal}')
    await new Promise((r) => setTimeout(r, 400))
    expect(store.readObject(id).assets).toEqual([])
    expect(whole(id)).toBe(true)
  })

  it('git checkout: 200 files across 20 objects at once', async () => {
    for (let k = 0; k < 10; k++)
      for (let i = 1; i <= 20; i++) {
        const id = `object-${String(i).padStart(3, '0')}`
        writeFileSync(file(id, 'styles.css'), `h1{color:red}/*${k}*/`)
        if (k === 9) writeFileSync(file(id, 'index.html'), `<h2>${i}</h2>`)
      }
    const ids = store.view().objects.map((o) => o.id)
    await until(() => ids.every((id) => css(id) === 'h1{color:red}/*9*/'), 10_000)
    await new Promise((r) => setTimeout(r, 500))
    expect(ids.filter((id) => !whole(id))).toEqual([])
    expect(errors).toEqual([])
  })

  it('a file deleted underneath goes from the object and its history', async () => {
    const id = 'object-004'
    rmSync(file(id, 'styles.css'))
    await until(
      () => !('styles.css' in store.readObject(id).files) && store.manifest(id).revision === 2,
    )
    expect(whole(id)).toBe(true)
  })

  it('a folder removed and brought back (branch switch) keeps its place and round', async () => {
    const id = 'object-005'
    const before = store.objectView(id)
    const kept = join(dir, 'kept')
    renameSync(join(store.objectsDir, id), kept)
    await new Promise((r) => setTimeout(r, 200))
    renameSync(kept, join(store.objectsDir, id))
    await new Promise((r) => setTimeout(r, 1500))
    expect(store.has(id)).toBe(true)
    const after = store.objectView(id)
    expect([after.x, after.y, after.round]).toEqual([before.x, before.y, before.round])
    expect(store.view().rounds.some((r) => r.name === 'Found on disk')).toBe(false)
  })

  it('a folder gone for good is dropped after the quiet window, and comes back in place later', async () => {
    const id = 'object-006'
    const before = store.objectView(id)
    const kept = join(dir, 'kept')
    renameSync(join(store.objectsDir, id), kept)
    await until(() => !store.has(id))
    renameSync(kept, join(store.objectsDir, id))
    await until(() => store.has(id))
    const after = store.objectView(id)
    expect([after.x, after.y, after.round]).toEqual([before.x, before.y, before.round])
  })

  it('a new folder copied in lands in "Found on disk"', async () => {
    mkdirSync(join(store.objectsDir, 'copied'))
    writeFileSync(join(store.objectsDir, 'copied', 'index.html'), '<p>hi</p>')
    await until(() => store.has('copied'))
    expect(store.view().rounds.find((r) => r.id === store.objectView('copied').round)?.name).toBe(
      'Found on disk',
    )
    expect(existsSync(join(store.objectsDir, 'copied', 'manifest.json'))).toBe(true)
    expect(
      JSON.parse(readFileSync(join(store.objectsDir, 'copied', 'manifest.json'), 'utf8')).id,
    ).toBe('copied')
  })
})
