import { boxQuad } from '@canvas/geometry'
import type { CanvasNode, Op } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { FrameRegistry } from '../../canvas/measure.ts'
import type { Services } from '../../state/app.ts'
import {
  alignDeltas,
  alignOps,
  boxOf,
  distributeDeltas,
  distributeOps,
  layoutAlignment,
  planAlign,
} from './align.ts'

const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('alignDeltas', () => {
  const boxes = [r(10, 0, 20, 10), r(50, 30, 40, 20)]
  const target = r(10, 0, 80, 50)
  it('lines up left, centre and right edges', () => {
    expect(alignDeltas(boxes, target, 'left').map((d) => d.x)).toEqual([0, -40])
    expect(alignDeltas(boxes, target, 'right').map((d) => d.x)).toEqual([60, 0])
    expect(alignDeltas(boxes, target, 'hcenter').map((d) => d.x)).toEqual([30, -20])
  })
  it('lines up top, middle and bottom edges, leaving x alone', () => {
    expect(alignDeltas(boxes, target, 'top')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: -30 },
    ])
    expect(alignDeltas(boxes, target, 'bottom').map((d) => d.y)).toEqual([40, 0])
    expect(alignDeltas(boxes, target, 'vcenter').map((d) => d.y)).toEqual([20, -15])
  })
})

describe('distributeDeltas', () => {
  it('shares the space evenly, keeping the outermost layers', () => {
    // 0–10, 15–25, 90–100 → gaps of 35: 0–10, 45–55, 90–100.
    const d = distributeDeltas([r(0, 0, 10, 10), r(90, 0, 10, 10), r(15, 0, 10, 10)], 'horizontal')
    expect(d.map((v) => v.x)).toEqual([0, 0, 30])
    expect(d.every((v) => v.y === 0)).toBe(true)
  })
  it('does nothing for fewer than three layers', () => {
    expect(distributeDeltas([r(0, 0, 10, 10), r(50, 0, 10, 10)], 'vertical')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])
  })
  it('works vertically with different sizes', () => {
    // 0–10, 20–60, 100–110: free space 110 − 60 = 50 → gaps 25: 0–10, 35–75, 100–110.
    const d = distributeDeltas([r(0, 0, 5, 10), r(0, 20, 5, 40), r(0, 100, 5, 10)], 'vertical')
    expect(d.map((v) => v.y)).toEqual([0, 15, 0])
  })
})

describe('layoutAlignment', () => {
  it('maps the main axis to justify and the cross axis to align', () => {
    expect(layoutAlignment({ mode: 'row' }, 'right')).toEqual({ mode: 'row', justify: 'end' })
    expect(layoutAlignment({ mode: 'row' }, 'vcenter')).toEqual({ mode: 'row', align: 'center' })
    expect(layoutAlignment({ mode: 'column' }, 'bottom')).toEqual({
      mode: 'column',
      justify: 'end',
    })
    expect(layoutAlignment({ mode: 'column' }, 'left')).toEqual({ mode: 'column', align: 'start' })
  })
  it('leaves an Auto (space between) main axis alone, and skips no-op changes', () => {
    expect(layoutAlignment({ mode: 'row', justify: 'space-between' }, 'left')).toBeNull()
    expect(layoutAlignment({ mode: 'row', align: 'start' }, 'top')).toBeNull()
  })
})

// ---------------------------------------------------------------- flipped and turned parents

/** Services over a plain node table; no frame is live, so boxes are placed from the document. */
function fakeServices(list: CanvasNode[]): Services {
  const nodes = new Map(list.map((n) => [n.id, n]))
  const store = { get: (id: string) => nodes.get(id), doc: { frameOf: () => null } }
  return { store, frames: new FrameRegistry() } as unknown as Services
}

const fixed = (value: number) => ({ mode: 'fixed' as const, value })
const page: CanvasNode = { id: 'page', type: 'page', name: 'Page', parentId: null, children: ['F'] }
const rect = (id: string, parentId: string, x: number, y: number): CanvasNode => ({
  id,
  type: 'rect',
  name: id,
  parentId,
  children: [],
  x,
  y,
  width: fixed(20),
  height: fixed(20),
})

/** Apply update ops to the table and return each node's x / y. */
const after = (services: Services, ops: Op[], ids: string[]) => {
  const xy = new Map(ids.map((id) => [id, { ...services.store.get(id) }]))
  for (const op of ops) if (op.op === 'update') Object.assign(xy.get(op.id) ?? {}, op.set)
  return ids.map((id) => ({ x: xy.get(id)?.x, y: xy.get(id)?.y }))
}

/** World x of a layer's visual left edge, read back through the same box maths. */
const worldLeft = (services: Services, id: string, set: { x?: number; y?: number }) => {
  const node = services.store.get(id) as CanvasNode
  const moved = fakeServices([
    ...['page', 'F', 'G', 'A', 'B', 'C', 'D']
      .map((n) => services.store.get(n))
      .filter((n): n is CanvasNode => !!n && n.id !== id),
    { ...node, ...set },
  ])
  const box = boxOf(moved, id) as NonNullable<ReturnType<typeof boxOf>>
  return Math.min(...[0, 1, 2, 3].map((i) => (boxQuadOf(box)[i] as { x: number }).x))
}
const boxQuadOf = (box: NonNullable<ReturnType<typeof boxOf>>) => boxQuad(box)

describe('align in a flipped frame (break 2g H2)', () => {
  // F is top level at x 1000, 300 wide, mirrored: content x 10 is near its visual right.
  const F: CanvasNode = {
    id: 'F',
    type: 'frame',
    name: 'F',
    parentId: 'page',
    children: ['A', 'B'],
    x: 1000,
    y: 0,
    width: fixed(300),
    height: fixed(200),
    flipX: true,
  }
  const A = rect('A', 'F', 10, 0) // visual left 1270
  const B = rect('B', 'F', 80, 100) // visual left 1200
  const services = fakeServices([page, F, A, B])

  it('Align left moves to the visual left edge, not away from it', () => {
    const ops = alignOps(services, [A, B], 'left')
    const [a, b] = after(services, ops, ['A', 'B'])
    expect(a).toEqual({ x: 80, y: 0 })
    expect(b).toEqual({ x: 80, y: 100 })
    expect(worldLeft(services, 'A', a as { x: number })).toBeCloseTo(1200)
  })
  it('one layer aligned right lands on the frame’s visual right edge, inside it', () => {
    const [a] = after(services, alignOps(services, [A], 'right'), ['A'])
    expect(a?.x).toBe(0) // content 0 is the visual right in a mirrored frame
    expect(worldLeft(services, 'A', a as { x: number })).toBeCloseTo(1280)
    const [l] = after(services, alignOps(services, [A], 'left'), ['A'])
    expect(l?.x).toBe(280)
    expect(worldLeft(services, 'A', l as { x: number })).toBeCloseTo(1000)
  })
  it('distribute spaces them visually, in the mirrored axes', () => {
    const C = rect('C', 'F', 40, 50)
    const s3 = fakeServices([page, { ...F, children: ['A', 'B', 'C'] }, A, B, C])
    const [a, b, c] = after(s3, distributeOps(s3, [A, B, C], 'horizontal'), ['A', 'B', 'C'])
    // Content 10–30, 40–60, 80–100 → gaps 10 and 20 → evenly 15: C at 45.
    expect(a?.x).toBe(10)
    expect(b?.x).toBe(80)
    expect(c?.x).toBe(45)
  })
})

describe('align in a turned and flipped frame (break 2g H2)', () => {
  const F: CanvasNode = {
    id: 'F',
    type: 'frame',
    name: 'F',
    parentId: 'page',
    children: ['G'],
    x: 0,
    y: 0,
    width: fixed(400),
    height: fixed(400),
  }
  const groupG = (flipX: boolean): CanvasNode => ({
    id: 'G',
    type: 'frame',
    name: 'G',
    parentId: 'F',
    children: ['C', 'D'],
    x: 100,
    y: 100,
    width: fixed(100),
    height: fixed(60),
    rotation: 90,
    ...(flipX ? { flipX: true } : {}),
  })
  const C = rect('C', 'G', 10, 0)
  const D = rect('D', 'G', 40, 30)

  it('a turned frame aligns along its own axes', () => {
    const services = fakeServices([{ ...page }, F, groupG(false), C, D])
    const [c, d] = after(services, alignOps(services, [C, D], 'left'), ['C', 'D'])
    expect(c).toEqual({ x: 10, y: 0 })
    expect(d).toEqual({ x: 10, y: 30 })
    const [top] = after(services, alignOps(services, [D], 'bottom'), ['D'])
    expect(top).toEqual({ x: 40, y: 40 })
  })
  it('a turned, mirrored frame aligns to what the user sees as its left', () => {
    const services = fakeServices([page, F, groupG(true), C, D])
    // In G's box axes: C spans 70–90, D spans 40–60 (mirrored), so left is D's 40.
    const [c, d] = after(services, alignOps(services, [C, D], 'left'), ['C', 'D'])
    expect(c).toEqual({ x: 40, y: 0 })
    expect(d).toEqual({ x: 40, y: 30 })
    // One layer: inside the frame, at its visual left edge (content x = 100 − 20).
    const [one] = after(services, alignOps(services, [C], 'left'), ['C'])
    expect(one).toEqual({ x: 80, y: 0 })
  })
})

describe('align reasons name the next step (review 2g #1)', () => {
  it('auto layout children say how to align them', () => {
    const L: CanvasNode = {
      id: 'F',
      type: 'frame',
      name: 'F',
      parentId: 'page',
      children: ['A'],
      layout: { mode: 'row' },
      width: fixed(100),
      height: fixed(100),
    }
    const A = rect('A', 'F', 0, 0)
    const R = rect('R', 'page', 0, 0)
    const services = fakeServices([
      page,
      L,
      A,
      { ...L, id: 'L2', children: ['B'] },
      rect('B', 'L2', 0, 0),
      R,
    ])
    const B = services.store.get('B') as CanvasNode
    expect(planAlign(services, [A, B]).alignReason).toBe(
      'auto layout places these layers. Select layers in one auto layout frame, or turn on Ignore auto layout',
    )
  })
})
