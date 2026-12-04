import { Doc, Engine } from '@canvas/ops'
import { describe, expect, it } from 'vitest'
import { type CommandContext, CommandError, createRegistry } from './index.ts'

function setup() {
  const engine = new Engine(
    Doc.fromNodes([{ id: 'p1', type: 'page', name: 'Page 1', parentId: null, children: [] }]),
  )
  let n = 0
  const ctx: CommandContext = { engine, author: 'user', newId: () => `id${++n}` }
  return { engine, ctx, registry: createRegistry() }
}

describe('command registry', () => {
  it('validates untrusted input before running', () => {
    const { ctx, registry } = setup()
    expect(() => registry.execute('nope.nope', {}, ctx)).toThrow(CommandError)
    for (const bad of [
      { pageId: 'p1', width: -5 },
      { pageId: 'p1', x: 'ten' },
      { pageId: 'p1', extra: 1 },
      null,
      'str',
    ]) {
      expect(() => registry.execute('frame.create', bad, ctx)).toThrow(/invalid input|unknown/)
    }
  })

  it('creates, edits, deletes and undoes through commands', () => {
    const { engine, ctx, registry } = setup()
    const { id } = registry.execute('frame.create', { pageId: 'p1' }, ctx) as { id: string }
    expect(engine.doc.get(id)).toMatchObject({
      type: 'frame',
      name: 'Frame 1',
      width: { mode: 'fixed', value: 1440 },
    })
    registry.execute('node.update', { id, set: { x: 40 } }, ctx)
    registry.execute('node.delete', { ids: [id] }, ctx)
    expect(engine.doc.has(id)).toBe(false)
    registry.execute('history.undo', {}, ctx)
    expect(engine.doc.get(id)?.x).toBe(40)
  })

  it('deleting a node and its descendant together is one valid step', () => {
    const { engine, ctx, registry } = setup()
    const { id: outer } = registry.execute('frame.create', { pageId: 'p1' }, ctx) as { id: string }
    registry.execute(
      'document.apply',
      {
        ops: [
          {
            op: 'create',
            node: { id: 'inner', type: 'frame', name: 'In', parentId: outer, children: [] },
            parentId: outer,
            beforeId: null,
          },
        ],
      },
      ctx,
    )
    registry.execute('node.delete', { ids: ['inner', outer, outer] }, ctx)
    expect(engine.doc.has(outer)).toBe(false)
    registry.execute('history.undo', {}, ctx)
    expect(engine.doc.get(outer)?.children).toEqual(['inner'])
  })

  it('frame.create on a missing page fails without changing anything', () => {
    const { engine, ctx, registry } = setup()
    expect(() => registry.execute('frame.create', { pageId: 'ghost' }, ctx)).toThrow(/not found/)
    expect(engine.rev).toBe(0)
  })

  it('lists and filters commands', () => {
    const { registry } = setup()
    expect(registry.list().length).toBeGreaterThan(5)
    expect(registry.list('undo').map((c) => c.id)).toContain('history.undo')
  })
})

describe('frame.duplicate', () => {
  it('copies the whole subtree with new ids, next to the original, as one undo step', () => {
    const { engine, ctx, registry } = setup()
    const { id } = registry.execute('frame.create', { pageId: 'p1', width: 200 }, ctx) as {
      id: string
    }
    registry.execute(
      'document.apply',
      {
        ops: [
          {
            op: 'create',
            node: { id: 'kid', type: 'rect', name: 'Kid', parentId: id, children: [] },
            parentId: id,
            beforeId: null,
          },
        ],
      },
      ctx,
    )
    const { id: copy } = registry.execute('frame.duplicate', { id }, ctx) as { id: string }
    const copied = engine.doc.get(copy)
    expect(copied).toMatchObject({ name: 'Frame 1 copy', x: 240 })
    expect(engine.doc.get('p1')?.children).toEqual([id, copy])
    const kidCopy = engine.doc.get(copied?.children[0] as string)
    expect(kidCopy).toMatchObject({ name: 'Kid', parentId: copy })
    expect(kidCopy?.id).not.toBe('kid')
    registry.execute('history.undo', {}, ctx)
    expect(engine.doc.has(copy)).toBe(false)
    expect(() => registry.execute('frame.duplicate', { id: 'kid' }, ctx)).toThrow(/not found/)
  })
})

describe('frame.duplicate placement and names (break L5)', () => {
  it('never lands on another frame and keeps a distinct name within 200 chars', () => {
    const { engine, ctx, registry } = setup()
    const long = 'N'.repeat(200)
    const { id } = registry.execute(
      'frame.create',
      { pageId: 'p1', name: long, width: 100, height: 100 },
      ctx,
    ) as { id: string }
    registry.execute('frame.create', { pageId: 'p1', x: 140, width: 100, height: 100 }, ctx)
    const { id: copy } = registry.execute('frame.duplicate', { id }, ctx) as { id: string }
    const node = engine.doc.get(copy)
    expect(node?.x).toBe(280)
    expect(node?.name).not.toBe(long)
    expect(node?.name.length).toBeLessThanOrEqual(200)
    expect(node?.name.endsWith(' copy')).toBe(true)
  })
})
