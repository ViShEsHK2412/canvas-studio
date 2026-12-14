import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from './store.ts'
import { StoreError } from './types.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-store-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const files = (n: string) => ({
  'index.html': `<h1>${n}</h1>`,
  'styles.css': 'h1{color:red}',
  'script.js': `console.log(${JSON.stringify(n)})`,
})
const codeOf = (e: unknown) => (e instanceof StoreError ? e.code : String(e))

describe('Store', () => {
  it('creates a round of objects as real files, laid out in a row', () => {
    const s = new Store(dir)
    const r = s.createObjects(
      {
        round: { name: 'Pricing cards', prompt: '3 variants' },
        objects: ['A', 'B', 'C'].map((n) => ({
          name: n,
          files: files(n),
          viewport: { width: 400, height: 300 },
        })),
      },
      'agent',
    )
    expect(r.ids).toEqual(['object-001', 'object-002', 'object-003'])
    expect(readFileSync(join(dir, 'objects/object-002/index.html'), 'utf8')).toBe('<h1>B</h1>')
    const v = s.view()
    expect(v.rounds[0]?.name).toBe('Pricing cards')
    const [a, b, c] = v.objects
    expect(a?.y).toBe(b?.y)
    expect(b?.x).toBe((a?.x ?? 0) + 400 + 160)
    expect(c?.x).toBe((b?.x ?? 0) + 400 + 160)
    expect(a?.revision).toBe(1)
  })

  it('is all-or-nothing when one object is invalid', () => {
    const s = new Store(dir)
    let code = ''
    try {
      s.createObjects(
        {
          round: { name: 'R' },
          objects: [
            { name: 'ok', files: files('ok') },
            { name: 'bad', files: { 'styles.css': 'x' } },
          ],
        },
        'agent',
      )
    } catch (e) {
      code = codeOf(e)
    }
    expect(code).toBe('invalid')
    expect(s.view().objects).toHaveLength(0)
    expect(existsSync(join(dir, 'objects/object-001'))).toBe(false)
  })

  it('refuses a stale base revision and never overwrites', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    s.updateObject(
      id,
      { baseRevision: 1, edits: [{ file: 'styles.css', oldText: 'red', newText: 'blue' }] },
      'user',
    )
    let detail: { revision: number; files: Record<string, string> } | undefined
    try {
      s.updateObject(id, { baseRevision: 1, files: { 'styles.css': 'h1{color:green}' } }, 'agent')
    } catch (e) {
      expect(codeOf(e)).toBe('conflict')
      detail = (e as StoreError).detail as typeof detail
    }
    expect(detail?.revision).toBe(2)
    expect(detail?.files['styles.css']).toBe('h1{color:blue}')
    expect(readFileSync(join(dir, `objects/${id}/styles.css`), 'utf8')).toBe('h1{color:blue}')
  })

  it('applies exact text edits only when each matches once, all or none', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      {
        round: { name: 'R' },
        objects: [{ name: 'A', files: { 'index.html': '<p>a</p><p>a</p>', 'styles.css': 'p{}' } }],
      },
      'agent',
    ).ids as [string]
    expect(() =>
      s.updateObject(
        id,
        { baseRevision: 1, edits: [{ file: 'index.html', oldText: '<p>a</p>', newText: 'x' }] },
        'agent',
      ),
    ).toThrow(/2 times/)
    expect(() =>
      s.updateObject(
        id,
        {
          baseRevision: 1,
          edits: [
            { file: 'styles.css', oldText: 'p{}', newText: 'p{color:red}' },
            { file: 'index.html', oldText: 'nope', newText: '' },
          ],
        },
        'agent',
      ),
    ).toThrow(/not found/)
    expect(readFileSync(join(dir, `objects/${id}/styles.css`), 'utf8')).toBe('p{}')
    expect(s.manifest(id).revision).toBe(1)
  })

  it('keeps ruler guides in workspace.json and refuses bad ones', () => {
    const s = new Store(dir)
    expect(s.view().guides).toEqual([])
    s.setGuides([
      { id: 'ga', axis: 'x', pos: 120 },
      { id: 'gb', axis: 'y', pos: -40.5, pinned: true, extra: 1 },
      { id: 'gc', axis: 'x', pos: 8, locked: true, pinned: false },
    ])
    expect(new Store(dir).view().guides).toEqual([
      { id: 'ga', axis: 'x', pos: 120 },
      { id: 'gb', axis: 'y', pos: -40.5, pinned: true },
      { id: 'gc', axis: 'x', pos: 8, locked: true },
    ])
    for (const bad of [
      'nope',
      [{ id: 'ga', axis: 'z', pos: 1 }],
      [{ id: 'ga', axis: 'x', pos: Number.NaN }],
      [
        { id: 'ga', axis: 'x', pos: 1 },
        { id: 'ga', axis: 'y', pos: 2 },
      ],
    ])
      expect(() => s.setGuides(bad)).toThrow(StoreError)
    s.setGuides([])
    expect(new Store(dir).view().guides).toEqual([])
  })

  it('moving never touches source files', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    const before = readFileSync(join(dir, `objects/${id}/index.html`), 'utf8')
    s.setLayout([{ id, x: 999, y: -50 }], 'user')
    expect(readFileSync(join(dir, `objects/${id}/index.html`), 'utf8')).toBe(before)
    expect(s.manifest(id).revision).toBe(1)
    expect(new Store(dir).objectView(id)).toMatchObject({ x: 999, y: -50 })
  })

  it('restores everything after a restart', () => {
    const s = new Store(dir)
    const { ids } = s.createObjects(
      {
        round: { name: 'R1' },
        objects: [
          { name: 'A', files: files('A') },
          { name: 'B', files: files('B') },
        ],
      },
      'agent',
    )
    s.setCamera({ x: 10, y: 20, zoom: 0.5 })
    s.updateObject(
      ids[0] as string,
      { baseRevision: 1, files: { 'script.js': 'let x = 1' } },
      'user',
    )
    const again = new Store(dir).view()
    expect(again.camera).toEqual({ x: 10, y: 20, zoom: 0.5 })
    expect(again.objects.map((o) => [o.id, o.revision])).toEqual([
      ['object-001', 2],
      ['object-002', 1],
    ])
  })

  it('counts edits made while the server was off as external revisions', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    writeFileSync(join(dir, `objects/${id}/styles.css`), 'h1{color:pink}')
    const m = new Store(dir).manifest(id)
    expect(m.revision).toBe(2)
    expect(m.lastEditBy).toBe('external')
  })

  it('sees live external edits once, and ignores its own writes', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    expect(s.externalChange(id)).toBeNull()
    writeFileSync(join(dir, `objects/${id}/index.html`), '<h1>edited in VS Code</h1>')
    expect(s.externalChange(id)).toEqual({ id, revision: 2 })
    expect(s.externalChange(id)).toBeNull()
  })

  it('rebuilds a broken manifest and adopts folders it has never seen', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    writeFileSync(join(dir, `objects/${id}/manifest.json`), '{ nope')
    const fresh = join(dir, 'objects/object-050')
    rmSync(fresh, { recursive: true, force: true })
    mkdirSync(fresh)
    writeFileSync(join(fresh, 'index.html'), '<p>hi</p>')
    const s2 = new Store(dir)
    expect(s2.manifest(id).name).toBe(id) // name was only in the broken manifest
    expect(s2.manifest(id).revision).toBe(1)
    expect(s2.has('object-050')).toBe(true)
    expect(s2.view().rounds.some((r) => r.name === 'Found on disk')).toBe(true)
    const next = s2.createObjects(
      { round: { name: 'R2' }, objects: [{ name: 'N', files: files('N') }] },
      'agent',
    ).ids[0]
    expect(next).toBe('object-051')
  })

  it('deletes to the trash, not permanently', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    s.deleteObjects([id], 'user')
    expect(existsSync(join(dir, `objects/${id}`))).toBe(false)
    expect(readdirSync(join(dir, '.canvas/trash')).some((f) => f.startsWith(id))).toBe(true)
    expect(s.view().rounds).toHaveLength(0) // its now-empty round goes too
    expect(s.restoreObjects([id], 'user')).toEqual({ restored: [id] })
    expect(readFileSync(join(dir, `objects/${id}/index.html`), 'utf8')).toBe('<h1>A</h1>')
    expect(s.view().rounds.map((r) => r.name)).toEqual(['R'])
    expect(s.objectView(id)).toMatchObject({ x: 0, revision: 1 })
  })

  it('coalesces quick user edits into one history version; agent edits are their own', () => {
    const s = new Store(dir)
    const [id] = s.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    for (let i = 0; i < 5; i++)
      s.updateObject(
        id,
        { baseRevision: s.manifest(id).revision, files: { 'styles.css': `h1{margin:${i}px}` } },
        'user',
      )
    s.updateObject(
      id,
      { baseRevision: s.manifest(id).revision, files: { 'styles.css': 'h1{margin:9px}' } },
      'agent',
    )
    const versions = s.history.list(id)
    expect(versions.map((v) => v.by)).toEqual(['agent', 'user', 'agent'])
    expect(s.manifest(id).revision).toBe(7)
  })

  it('opens at once and records edits made while it was off, before the next edit', () => {
    const a = new Store(dir)
    const [id] = a.createObjects(
      { round: { name: 'R' }, objects: [{ name: 'A', files: files('A') }] },
      'agent',
    ).ids as [string]
    a.close()
    writeFileSync(join(dir, 'objects', id, 'styles.css'), 'h1{color:blue}')
    const b = new Store(dir)
    // Edited at once, before the background catch-up ran: the offline edit must still be a version.
    b.updateObject(
      id,
      { baseRevision: b.manifest(id).revision, files: { 'styles.css': 'h1{color:green}' } },
      'agent',
    )
    const versions = b.history.list(id)
    expect(versions.map((v) => v.by)).toEqual(['agent', 'external', 'agent'])
    expect(b.history.read(id, 2)['styles.css']?.toString()).toBe('h1{color:blue}')
    expect(b.history.read(id, 3)['styles.css']?.toString()).toBe('h1{color:green}')
    b.close()
  })

  it('finishes the history catch-up in the background', async () => {
    const a = new Store(dir)
    const { ids } = a.createObjects(
      { round: { name: 'R' }, objects: ['A', 'B', 'C'].map((n) => ({ name: n, files: files(n) })) },
      'agent',
    )
    a.close()
    for (const id of ids) writeFileSync(join(dir, 'objects', id, 'styles.css'), 'h1{color:blue}')
    const b = new Store(dir)
    // Read from disk, not through the store (which would catch up on read). The catch-up runs in
    // the background, so wait for it rather than a fixed time a busy machine may overrun.
    const saved = (id: string) => readdirSync(join(dir, '.canvas', 'history', 'objects', id)).sort()
    for (let i = 0; i < 60 && ids.some((id) => saved(id).length < 2); i++)
      await new Promise((r) => setTimeout(r, 50))
    for (const id of ids) expect(saved(id)).toEqual(['1.json', '2.json'])
    b.close()
  })

  it('rejects unsafe paths', () => {
    const s = new Store(dir)
    for (const p of ['../x.html', '/abs.js', 'a\\b.css', 'manifest.json', 'C:/x', 'a//b']) {
      expect(() =>
        s.createObjects(
          {
            round: { name: 'R' },
            objects: [{ name: 'A', files: { 'index.html': 'x', [p]: 'y' } }],
          },
          'agent',
        ),
      ).toThrow(StoreError)
    }
  })
})
