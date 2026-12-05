import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { insertionSlot, liftOps, reorderOps, type SlotChild, sameOrder } from './dropTarget.ts'
import type { NodeStart } from './interaction.ts'

const child = (id: string, x: number, y: number, w = 40, h = 20): SlotChild => ({
  id,
  rect: { x, y, width: w, height: h },
})
const content = { x: 0, y: 0, width: 200, height: 100 }

describe('insertionSlot (FEEL.md §6 midpoint rule)', () => {
  const row = [child('a', 0, 0), child('b', 50, 0), child('c', 100, 0)]
  it('picks the slot by the main-axis midpoint and centres the bar in the gap', () => {
    expect(insertionSlot(row, { x: 10, y: 10 }, 'row', 10, content).index).toBe(0)
    const mid = insertionSlot(row, { x: 30, y: 10 }, 'row', 10, content)
    expect(mid.index).toBe(1)
    expect(mid.bar[0].x).toBe(45) // between a (ends 40) and b (starts 50)
    expect(mid.bar).toEqual([
      { x: 45, y: 0 },
      { x: 45, y: 20 },
    ])
    expect(insertionSlot(row, { x: 190, y: 10 }, 'row', 10, content).index).toBe(3)
  })
  it('columns use y', () => {
    const col = [child('a', 0, 0), child('b', 0, 30)]
    expect(insertionSlot(col, { x: 5, y: 25 }, 'column', 10, content).index).toBe(1)
    expect(insertionSlot(col, { x: 5, y: 45 }, 'column', 10, content).index).toBe(2)
  })
  it('wrap: chooses the line by cross position first', () => {
    const wrapped = [child('a', 0, 0), child('b', 50, 0), child('c', 0, 30), child('d', 50, 30)]
    // Second line, before d.
    expect(insertionSlot(wrapped, { x: 60, y: 40 }, 'row', 10, content).index).toBe(3)
    // Below every line: nearest is the last line.
    expect(insertionSlot(wrapped, { x: 5, y: 95 }, 'row', 10, content).index).toBe(2)
  })
  it('an empty container drops at the start of its padding box', () => {
    const slot = insertionSlot([], { x: 50, y: 50 }, 'row', 0, {
      x: 8,
      y: 4,
      width: 100,
      height: 40,
    })
    expect(slot).toEqual({
      index: 0,
      bar: [
        { x: 8, y: 4 },
        { x: 8, y: 44 },
      ],
    })
  })
})

describe('insertionSlot, reversed (row-reverse / column-reverse)', () => {
  // Document order a, b, c laid out right to left: c at 0, b at 50, a at 100.
  const row = [child('a', 100, 0), child('b', 50, 0), child('c', 0, 0)]
  it('keeps one line and returns document-order indices', () => {
    expect(insertionSlot(row, { x: 190, y: 10 }, 'row', 10, content, true).index).toBe(0)
    const mid = insertionSlot(row, { x: 120, y: 10 }, 'row', 10, content, true)
    expect(mid.index).toBe(1) // after a (which is on the right), before b
    expect(mid.bar[0].x).toBe(95)
    expect(insertionSlot(row, { x: 5, y: 10 }, 'row', 10, content, true).index).toBe(3)
  })
  it('columns run bottom to top', () => {
    const col = [child('a', 0, 60), child('b', 0, 30)]
    expect(insertionSlot(col, { x: 5, y: 85 }, 'column', 10, content, true).index).toBe(0)
    expect(insertionSlot(col, { x: 5, y: 20 }, 'column', 10, content, true).index).toBe(2)
  })
})

describe('sameOrder', () => {
  it('tells a real reorder from dropping back in place', () => {
    expect(sameOrder(['a', 'b', 'c'], ['b'], 'c')).toBe(true)
    expect(sameOrder(['a', 'b', 'c'], ['b'], 'a')).toBe(false)
    expect(sameOrder(['a', 'b', 'c'], ['c'], null)).toBe(true)
    expect(sameOrder(['a', 'b', 'c'], ['a', 'b'], 'c')).toBe(true)
  })
})

const doc = (nodes: Partial<CanvasNode>[]) => (id: string) =>
  nodes.find((n) => n.id === id) as CanvasNode | undefined

describe('reorderOps (keyboard path)', () => {
  const get = doc([
    { id: 'p', type: 'frame', layout: { mode: 'row' }, children: ['a', 'b', 'abs', 'c'] },
    { id: 'a', parentId: 'p' },
    { id: 'b', parentId: 'p' },
    { id: 'abs', parentId: 'p', position: 'absolute' },
    { id: 'c', parentId: 'p' },
  ])
  it('moves along the main axis, skipping absolute layers', () => {
    expect(reorderOps(get, ['b'], -1, 0)).toEqual([
      { op: 'move', id: 'b', parentId: 'p', beforeId: 'a' },
    ])
    expect(reorderOps(get, ['b'], 1, 0)).toEqual([
      { op: 'move', id: 'b', parentId: 'p', beforeId: null },
    ])
    expect(reorderOps(get, ['a'], 0, 1)).toBeNull() // across a row
    expect(reorderOps(get, ['a'], -1, 0)).toEqual([]) // already first
    expect(reorderOps(get, ['abs'], 1, 0)).toBeNull() // absolute layers nudge instead
  })
  it('in a reversed row, the arrow moves the layer on screen (the other way in order)', () => {
    const rev = doc([
      { id: 'p', type: 'frame', layout: { mode: 'row', reverse: true }, children: ['a', 'b'] },
      { id: 'a', parentId: 'p' },
      { id: 'b', parentId: 'p' },
    ])
    // b is left of a on screen; ArrowRight moves it right, i.e. before a.
    expect(reorderOps(rev, ['b'], 1, 0)).toEqual([
      { op: 'move', id: 'b', parentId: 'p', beforeId: 'a' },
    ])
  })
  it('skips hidden siblings so every press visibly moves the layer', () => {
    const withHidden = doc([
      { id: 'p', type: 'frame', layout: { mode: 'row' }, children: ['a', 'h', 'b'] },
      { id: 'a', parentId: 'p' },
      { id: 'h', parentId: 'p', hidden: true },
      { id: 'b', parentId: 'p' },
    ])
    expect(reorderOps(withHidden, ['b'], -1, 0)).toEqual([
      { op: 'move', id: 'b', parentId: 'p', beforeId: 'a' },
    ])
  })
})

describe('liftOps', () => {
  const start = (over: Partial<NodeStart>): NodeStart => ({
    id: 'n',
    name: 'n',
    x: 0,
    y: 0,
    width: 40,
    height: 20,
    angle: 0,
    parentAngle: 0,
    world: { x: 110, y: 120, width: 40, height: 20 },
    box: { origin: { x: 110, y: 120 }, width: 40, height: 20, angle: 0 },
    flow: true,
    text: false,
    ...over,
  })
  it('a flow child leaves the flow at the pointer, sized as measured', () => {
    const parent = { origin: { x: 100, y: 100 }, linear: { angle: 0, sx: 1, sy: 1 } as const }
    expect(liftOps([start({})], parent, { x: 5, y: 7 })).toEqual([
      {
        op: 'update',
        id: 'n',
        set: {
          position: 'absolute',
          x: 15,
          y: 27,
          width: { mode: 'fixed', value: 40 },
          height: { mode: 'fixed', value: 20 },
        },
      },
    ])
  })
  it('in a parent flipped horizontally, the layer moves the other way in its own x', () => {
    const parent = { origin: { x: 400, y: 100 }, linear: { angle: 0, sx: -1, sy: 1 } as const }
    const lifted = liftOps([start({ boxLinear: { angle: 0, sx: -1, sy: 1 } })], parent, {
      x: 5,
      y: 7,
    })[0]
    // Its right edge (world 155) is the mirrored parent's local left: 400 - 155 = 245.
    expect(lifted).toMatchObject({ set: { x: 245, y: 27 } })
    const moved = liftOps(
      [start({ flow: false, x: 3, y: 4, parentLinear: { angle: 0, sx: -1, sy: 1 } })],
      null,
      { x: 5, y: 7 },
    )[0]
    expect(moved).toMatchObject({ set: { x: -2, y: 11 } })
  })
  it('an absolute layer just moves', () => {
    expect(liftOps([start({ flow: false, x: 3, y: 4 })], null, { x: 5, y: 7 })).toEqual([
      { op: 'update', id: 'n', set: { x: 8, y: 11 } },
    ])
  })
})
