import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import {
  distanceToSegment,
  dragPosition,
  guideOps,
  guideOwners,
  guideSnapLines,
  hitTestGuides,
  newGuideId,
} from './guides.ts'

const nodes: Record<string, CanvasNode> = {
  p: {
    id: 'p',
    type: 'page',
    name: 'Page',
    parentId: null,
    children: ['f', 'h'],
    guides: [{ id: 'g1', axis: 'x', offset: 50 }],
  },
  f: {
    id: 'f',
    type: 'frame',
    name: 'F',
    parentId: 'p',
    children: [],
    x: 100,
    y: 200,
    width: { mode: 'fixed', value: 300 },
    height: { mode: 'fixed', value: 100 },
    guides: [
      { id: 'g2', axis: 'y', offset: 40 },
      { id: 'g3', axis: 'x', offset: 500 },
    ],
  },
  h: {
    id: 'h',
    type: 'frame',
    name: 'H',
    parentId: 'p',
    children: [],
    hidden: true,
    guides: [{ id: 'g4', axis: 'x', offset: 1 }],
  },
}
const get = (id: string) => nodes[id]
const owners = guideOwners(get, 'p')
const camera = { x: 0, y: 0, zoom: 1 }
const size = { width: 1000, height: 800 }

describe('guides (open-pencil guides/hit-test.ts, Penpot guides.cljs)', () => {
  it('lists the page and visible top-level frames with guides', () => {
    expect(owners.map((o) => o.id)).toEqual(['p', 'f'])
    expect(owners[1]?.rect).toEqual({ x: 100, y: 200, width: 300, height: 100 })
  })

  it('hits within 5 screen px; a frame guide only along its frame', () => {
    expect(hitTestGuides(owners, camera, size, { x: 53, y: 700 })?.guideId).toBe('g1')
    expect(hitTestGuides(owners, camera, size, { x: 56, y: 700 })).toBeNull()
    // g2 is world y = 240, from x 100 to 400.
    expect(hitTestGuides(owners, camera, size, { x: 250, y: 238 })?.guideId).toBe('g2')
    expect(hitTestGuides(owners, camera, size, { x: 450, y: 240 })).toBeNull()
    // g3 lies outside its 300-wide frame: hidden, never hit.
    expect(hitTestGuides(owners, camera, size, { x: 600, y: 250 })).toBeNull()
    // Zoom 2: 5px is 2.5 world px.
    const zoomed = { x: 0, y: 0, zoom: 2 }
    expect(hitTestGuides(owners, zoomed, size, { x: 104, y: 10 })?.guideId).toBe('g1')
  })

  it('measures distance to a segment, clamped to its ends', () => {
    expect(distanceToSegment({ x: 5, y: 3 }, { x1: 0, y1: 0, x2: 10, y2: 0 })).toBe(3)
    expect(distanceToSegment({ x: 14, y: 3 }, { x1: 0, y1: 0, x2: 10, y2: 0 })).toBe(5)
  })

  it('drags from the start by the world delta, on whole pixels', () => {
    expect(dragPosition(50, 12.4)).toBe(62)
    expect(dragPosition(50, 12.4, false)).toBe(62.4)
  })

  it('builds one transaction per gesture: add, move, remove, transfer', () => {
    const add = guideOps(owners, null, 'y', { ownerId: 'p', offset: 10 }, 'gnew')
    expect(add.label).toBe('Add guide')
    expect(add.ops).toEqual([
      {
        op: 'update',
        id: 'p',
        set: {
          guides: [
            { id: 'g1', axis: 'x', offset: 50 },
            { id: 'gnew', axis: 'y', offset: 10 },
          ],
        },
      },
    ])
    const move = guideOps(
      owners,
      { ownerId: 'p', guideId: 'g1' },
      'x',
      { ownerId: 'p', offset: 70 },
      '',
    )
    expect(move.label).toBe('Move guide')
    expect(move.ops[0]).toEqual({
      op: 'update',
      id: 'p',
      set: { guides: [{ id: 'g1', axis: 'x', offset: 70 }] },
    })
    const remove = guideOps(owners, { ownerId: 'f', guideId: 'g2' }, 'y', null, '')
    expect(remove.label).toBe('Remove guide')
    expect(remove.ops[0]).toEqual({
      op: 'update',
      id: 'f',
      set: { guides: [{ id: 'g3', axis: 'x', offset: 500 }] },
    })
    const transfer = guideOps(
      owners,
      { ownerId: 'p', guideId: 'g1' },
      'x',
      { ownerId: 'f', offset: 20 },
      '',
    )
    expect(transfer.label).toBe('Move guide to frame')
    expect(transfer.ops).toHaveLength(2)
    expect(transfer.ops[1]).toMatchObject({ id: 'f' })
  })

  it('snaps page guides for everyone, frame guides only inside their frame', () => {
    expect(guideSnapLines(owners, 'p', 'p')).toEqual([{ axis: 'x', pos: 50, from: -1e6, to: 1e6 }])
    expect(guideSnapLines(owners, 'p', 'f')).toEqual([
      { axis: 'x', pos: 50, from: -1e6, to: 1e6 },
      { axis: 'y', pos: 240, from: 100, to: 400 },
    ])
  })

  it('makes fresh ids that fit the schema', () => {
    const id = newGuideId(['g1'])
    expect(id).toMatch(/^[a-z0-9]{1,16}$/)
  })
})
