import type { CanvasNode, Op } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import {
  flipOp,
  nextNumberedName,
  orderOps,
  pastePropertiesOps,
  reorderChildren,
  zOrderOps,
} from './structure.ts'

/** Apply `move` ops within one parent, as packages/ops does (remove, then insert before beforeId). */
function applyMoves(children: readonly string[], ops: Op[]): string[] {
  const list = [...children]
  for (const op of ops) {
    if (op.op !== 'move') continue
    list.splice(list.indexOf(op.id), 1)
    const at = op.beforeId === null ? list.length : list.indexOf(op.beforeId)
    list.splice(at, 0, op.id)
  }
  return list
}

const node = (over: Partial<CanvasNode>): CanvasNode => ({
  id: 'n',
  type: 'rect',
  name: 'n',
  parentId: 'p',
  children: [],
  ...over,
})

describe('z-order (open-pencil reorder.ts)', () => {
  const kids = ['a', 'b', 'c', 'd', 'e']
  it('forward / backward swap with the next unselected neighbour', () => {
    expect(reorderChildren(kids, new Set(['b']), 'forward')).toEqual(['a', 'c', 'b', 'd', 'e'])
    expect(reorderChildren(kids, new Set(['b', 'c']), 'forward')).toEqual(['a', 'd', 'b', 'c', 'e'])
    expect(reorderChildren(kids, new Set(['e']), 'forward')).toEqual(kids)
    expect(reorderChildren(kids, new Set(['d']), 'backward')).toEqual(['a', 'b', 'd', 'c', 'e'])
    expect(reorderChildren(kids, new Set(['a']), 'backward')).toEqual(kids)
  })
  it('front / back keep the selected layers in their order', () => {
    expect(reorderChildren(kids, new Set(['b', 'd']), 'front')).toEqual(['a', 'c', 'e', 'b', 'd'])
    expect(reorderChildren(kids, new Set(['b', 'd']), 'back')).toEqual(['b', 'd', 'a', 'c', 'e'])
  })
  it('the move ops produce exactly the new order, moving as few layers as possible', () => {
    for (const kind of ['forward', 'front', 'backward', 'back'] as const)
      for (const sel of [['a'], ['c'], ['e'], ['b', 'd'], ['a', 'e'], ['b', 'c', 'd']]) {
        const to = reorderChildren(kids, new Set(sel), kind)
        const ops = orderOps('p', kids, to)
        expect(applyMoves(kids, ops)).toEqual(to)
        expect(ops.length).toBeLessThanOrEqual(sel.length)
      }
    expect(orderOps('p', kids, kids)).toEqual([])
  })
  it('locked layers and pages are left alone', () => {
    const nodes: Record<string, CanvasNode> = {
      p: node({ id: 'p', type: 'frame', parentId: 'page', children: ['a', 'b', 'c'] }),
      a: node({ id: 'a' }),
      b: node({ id: 'b', locked: true }),
      c: node({ id: 'c' }),
      page: node({ id: 'page', type: 'page', parentId: null, children: ['p'] }),
    }
    const get = (id: string) => nodes[id]
    expect(zOrderOps(get, ['b'], 'front')).toEqual([])
    expect(applyMoves(['a', 'b', 'c'], zOrderOps(get, ['a'], 'front'))).toEqual(['b', 'c', 'a'])
  })
})

describe('flip (Shift+H / Shift+V)', () => {
  it('toggles the flag; an unrotated layer keeps its place', () => {
    expect(flipOp(node({ x: 10, y: 20 }), { width: 100, height: 50 }, 'horizontal', false)).toEqual(
      {
        op: 'update',
        id: 'n',
        set: { flipX: true },
      },
    )
    expect(
      flipOp(node({ flipY: true }), { width: 100, height: 50 }, 'vertical', false),
    ).toMatchObject({ set: {}, unset: ['flipY'] })
  })
  it('a rotated layer turns the other way about its centre (a mirror of the whole layer)', () => {
    // 90° counter-clockwise about the top-left: the box spans x 10..60, y -80..20; centre (35, -30).
    const op = flipOp(
      node({ x: 10, y: 20, rotation: 90 }),
      { width: 100, height: 50 },
      'horizontal',
      false,
    )
    expect(op).toMatchObject({ set: { flipX: true, rotation: -90 } })
    const set = (op as { set: { x: number; y: number } }).set
    // -90° (clockwise): centre = top-left + (−25, 50) must still be (35, -30).
    expect(set.x - 25).toBeCloseTo(35)
    expect(set.y + 50).toBeCloseTo(-30)
  })
  it('top-level frames only flip (they never rotate)', () => {
    expect(
      flipOp(
        node({ type: 'frame', rotation: 30, x: 0 }),
        { width: 10, height: 10 },
        'vertical',
        true,
      ),
    ).toEqual({ op: 'update', id: 'n', set: { flipY: true } })
  })
})

describe('paste properties (open-pencil properties.ts)', () => {
  it('copies the look, never position, size or name; corners skip text', () => {
    const source = node({
      id: 's',
      x: 5,
      name: 'Source',
      fills: [{ type: 'solid', color: '#ff0000', opacity: 1, visible: true }],
      radius: [4, 4, 4, 4],
      opacity: 0.5,
    })
    const rect = node({ id: 'r', x: 99, opacity: 0.2, effects: [] })
    const text = node({ id: 't', type: 'text' })
    const ops = pastePropertiesOps(source, [rect, text])
    expect(ops[0]).toEqual({
      op: 'update',
      id: 'r',
      set: { fills: source.fills, radius: [4, 4, 4, 4], opacity: 0.5 },
      unset: ['effects'],
    })
    expect((ops[1] as { set: Record<string, unknown> }).set.radius).toBeUndefined()
  })
})

describe('numbered names (Figma "Frame 1")', () => {
  it('one more than the highest in the parent', () => {
    const nodes: Record<string, CanvasNode> = {
      p: node({ id: 'p', children: ['a', 'b'] }),
      a: node({ id: 'a', name: 'Group 2' }),
      b: node({ id: 'b', name: 'Group' }),
    }
    expect(nextNumberedName((id) => nodes[id], 'p', 'Group')).toBe('Group 3')
    expect(nextNumberedName((id) => nodes[id], 'p', 'Frame')).toBe('Frame 1')
  })
})
