import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import type { ClipData, Placement } from './format.ts'
import { centreInView, repeatOffset } from './placement.ts'

const root = (id: string, worldX: number, worldY: number, width = 100, height = 50) => ({
  id,
  parentId: 'page',
  x: worldX,
  y: worldY,
  worldX,
  worldY,
  width,
  height,
})

const clip = (roots: ClipData['roots']): ClipData => ({
  app: 'canvas-studio',
  v: 1,
  roots,
  nodes: [],
})
const onPage = (x: number, y: number): Placement => ({ parentId: 'page', beforeId: null, x, y })
const origin = (id: string) =>
  id === 'page' ? { x: 0, y: 0 } : id === 'card' ? { x: 1000, y: 0 } : null
const view = { x: 0, y: 0, width: 800, height: 600 }

describe('paste: visible, else centred in the view (tldraw)', () => {
  it('keeps the place when any pasted layer is in view', () => {
    const c = clip([root('a', 5000, 5000), root('b', 700, 500)])
    const placements = [onPage(5000, 5000), onPage(700, 500)]
    expect(centreInView(c, placements, origin, view)).toEqual(placements)
  })
  it('centres the group when none is in view, keeping their spacing', () => {
    const c = clip([root('a', 5000, 5000), root('b', 5200, 5100)])
    const out = centreInView(c, [onPage(5000, 5000), onPage(5200, 5100)], origin, view)
    // Group bounds 5000..5300 × 5000..5150 → centre (5150, 5075) moves to (400, 300).
    expect(out).toEqual([onPage(250, 225), onPage(450, 325)])
  })
  it('works in parent space for layers pasted into a frame', () => {
    const c = clip([root('a', 0, 0)])
    const out = centreInView(c, [{ parentId: 'card', beforeId: null, x: 0, y: 0 }], origin, view)
    // World (1000, 0) is off to the right; centred in world → local x = 350 − 1000.
    expect(out[0]).toMatchObject({ x: -650, y: 275 })
  })
  it('leaves flow layers, skipped layers and unknown parents alone', () => {
    const c = clip([root('a', 5000, 5000), root('b', 0, 0), root('c', 0, 0)])
    const flow: Placement = { parentId: 'page', beforeId: null }
    const out = centreInView(c, [flow, null, { ...onPage(0, 0), parentId: 'x' }], origin, view)
    expect(out).toEqual([flow, null, { ...onPage(0, 0), parentId: 'x' }])
  })
})

describe('duplicate: repeat the last offset (tldraw duplicateProps)', () => {
  const node = (id: string, x: number | undefined, y: number | undefined, parentId = 'f') =>
    ({ id, type: 'rect', name: id, parentId, children: [], x, y }) as CanvasNode
  const lookup = (nodes: CanvasNode[]) => (id: string) => nodes.find((n) => n.id === id)
  const memory = { sourceIds: ['a', 'b'], copyIds: ['a2', 'b2'] }

  it('steps by how far the copies were moved from their sources', () => {
    const get = lookup([node('a', 0, 0), node('b', 50, 0), node('a2', 30, 40), node('b2', 80, 40)])
    expect(repeatOffset(memory, ['b2', 'a2'], get)).toEqual({ x: 30, y: 40 })
  })
  it('does nothing for another selection, or copies not moved', () => {
    const get = lookup([node('a', 0, 0), node('b', 50, 0), node('a2', 0, 0), node('b2', 50, 0)])
    expect(repeatOffset(memory, ['a2', 'b2'], get)).toBeNull()
    expect(repeatOffset(memory, ['a2'], get)).toBeNull()
    expect(repeatOffset(null, ['a2', 'b2'], get)).toBeNull()
  })
  it('does nothing when copies moved apart, changed parent or sit in a flow', () => {
    const apart = lookup([node('a', 0, 0), node('b', 50, 0), node('a2', 10, 0), node('b2', 90, 0)])
    expect(repeatOffset(memory, ['a2', 'b2'], apart)).toBeNull()
    const moved = lookup([
      node('a', 0, 0),
      node('b', 50, 0),
      node('a2', 10, 0, 'g'),
      node('b2', 60, 0),
    ])
    expect(repeatOffset(memory, ['a2', 'b2'], moved)).toBeNull()
    const flow = lookup([node('a', undefined, undefined), node('a2', undefined, undefined)])
    expect(repeatOffset({ sourceIds: ['a'], copyIds: ['a2'] }, ['a2'], flow)).toBeNull()
  })
})
