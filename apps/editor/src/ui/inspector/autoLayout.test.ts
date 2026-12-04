import type { CanvasNode, Op } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { FrameRegistry } from '../../canvas/measure.ts'
import type { Services } from '../../state/app.ts'
import { autoLayoutWrapOps, measuredGap } from './autoLayout.ts'

/** Services over a plain node table; no frame is live, so boxes are placed from the document. */
function fakeServices(list: CanvasNode[]): Services {
  const nodes = new Map(list.map((n) => [n.id, n]))
  const store = { get: (id: string) => nodes.get(id), doc: { frameOf: () => null } }
  return { store, frames: new FrameRegistry() } as unknown as Services
}

const fixed = (value: number) => ({ mode: 'fixed' as const, value })
const rect = (id: string, parentId: string, x: number, y: number, w = 20, h = 20): CanvasNode => ({
  id,
  type: 'rect',
  name: id,
  parentId,
  children: [],
  x,
  y,
  width: fixed(w),
  height: fixed(h),
})
const frameOf = (ops: Op[]) => {
  const create = ops.find((o) => o.op === 'create')
  return create?.op === 'create' ? create.node : null
}
const order = (ops: Op[]) => ops.flatMap((o) => (o.op === 'move' ? [o.id] : []))

describe('measuredGap', () => {
  const b = (x: number, width: number) => ({ x, y: 0, width, height: 10 })
  it('is the mean space between neighbours, whole px, never below 0', () => {
    expect(measuredGap([b(0, 10), b(30, 10), b(60, 10)], 'x')).toBe(20)
    expect(measuredGap([b(0, 10), b(20, 10), b(60, 10)], 'x')).toBe(20)
    expect(measuredGap([b(0, 10), b(15, 10)], 'x')).toBe(5)
    expect(measuredGap([b(0, 10), b(5, 10)], 'x')).toBe(0)
    expect(measuredGap([b(0, 10)], 'x')).toBe(0)
  })
})

describe('Shift+A wrap (break 2g M1, M2)', () => {
  const page: CanvasNode = {
    id: 'page',
    type: 'page',
    name: 'Page',
    parentId: null,
    children: ['F'],
  }

  it('keeps the spacing between top-level frames, so nothing moves (M2)', () => {
    const A: CanvasNode = { ...rect('A', 'page', 0, 0, 2000, 700), type: 'frame' }
    const Big: CanvasNode = { ...rect('Big', 'page', 0, 1000, 1500, 2000), type: 'frame' }
    const services = fakeServices([{ ...page, children: ['A', 'Big'] }, A, Big])
    const plan = autoLayoutWrapOps(services, [A, Big])
    if (typeof plan === 'string') throw new Error(plan)
    const frame = frameOf(plan.ops)
    expect(frame?.layout).toEqual({ mode: 'column', align: 'start', gap: 300 })
    expect(frame?.layout?.padding).toBeUndefined()
    // Hug-sized: 700 + 300 + 2000 tall, as wide as the widest.
    expect(frame?.width).toEqual(fixed(2000))
    expect(frame?.height).toEqual(fixed(3000))
    expect([frame?.x, frame?.y]).toEqual([0, 0])
  })

  it('in a flipped frame: placed over the layers, in the order the user sees (M1)', () => {
    // F at x 1000, 300 wide, mirrored. A (content 10) is visually right of B (content 40).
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
    const A = rect('A', 'F', 10, 50)
    const B = rect('B', 'F', 60, 50)
    const services = fakeServices([page, F, A, B])
    const plan = autoLayoutWrapOps(services, [A, B])
    if (typeof plan === 'string') throw new Error(plan)
    const frame = frameOf(plan.ops)
    // The wrapper's content box is where the layers were: content x 10–80, so it covers them.
    expect([frame?.x, frame?.y]).toEqual([10, 50])
    expect(frame?.layout).toEqual({ mode: 'row', align: 'start', gap: 30 })
    // Content order A then B: in the mirrored frame that is still A on the right, B on the left.
    expect(order(plan.ops)).toEqual(['A', 'B'])
  })

  it('says why when the layers are in different frames', () => {
    const services = fakeServices([page, rect('A', 'F', 0, 0), rect('B', 'page', 0, 0)])
    const nodes = ['A', 'B'].map((id) => services.store.get(id) as CanvasNode)
    expect(autoLayoutWrapOps(services, nodes)).toBe(
      'Select layers in the same frame to wrap them in auto layout.',
    )
  })
})
