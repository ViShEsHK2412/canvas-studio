import { describe, expect, it } from 'vitest'
import {
  type CanvasGuide,
  dragGroup,
  guideScreen,
  guidesIn,
  hitGuide,
  newGuideId,
  nudge,
  sameGuides,
} from './guides.ts'

const cam = { x: 100, y: 50, zoom: 2 }
const v = (id: string, pos: number, pinned = false): CanvasGuide => ({
  id,
  axis: 'x',
  pos,
  ...(pinned ? { pinned } : {}),
})
const h = (id: string, pos: number): CanvasGuide => ({ id, axis: 'y', pos })

describe('guides', () => {
  it('places a guide on screen through the camera', () => {
    expect(guideScreen(v('a', 10), cam)).toBe(120)
    expect(guideScreen(h('b', 10), cam)).toBe(70)
  })

  it('hits the nearest guide within 5 screen px, by its own axis only', () => {
    const list = [v('a', 10), v('b', 12), h('c', 0)]
    expect(hitGuide(list, cam, { x: 123, y: 999 })?.id).toBe('b')
    expect(hitGuide(list, cam, { x: 117, y: 999 })?.id).toBe('a')
    expect(hitGuide(list, cam, { x: 400, y: 52 })?.id).toBe('c')
    expect(hitGuide(list, cam, { x: 400, y: 400 })).toBeNull()
  })

  it('selects the guides a box crosses, edges included', () => {
    const list = [v('a', 10), v('b', 50), h('c', 10)]
    expect(guidesIn(list, cam, { x: 120, y: 0, width: 10, height: 10 })).toEqual(['a'])
    expect(guidesIn(list, cam, { x: 0, y: 60, width: 10, height: 10 })).toEqual(['c'])
  })

  it('nudges only selected, unpinned guides across the arrow', () => {
    const list = [v('a', 10), v('b', 20, true), h('c', 30)]
    const out = nudge(list, new Set(['a', 'b', 'c']), 'x', 10)
    expect(out.map((g) => g.pos)).toEqual([20, 20, 30])
  })

  it('drags a group after the grabbed guide, each on its own axis', () => {
    // `a` was grabbed and snapped from 10 to 15.5: `e` on its axis follows exactly, `b` across it by
    // the pointer on whole units, pinned `c` and unselected `d` stay.
    const list = [v('a', 15.5), h('b', 20), v('c', 30, true), v('d', 40), v('e', 50)]
    const from = new Map([
      ['a', 10],
      ['b', 20],
      ['c', 30],
      ['e', 50],
    ])
    const out = dragGroup(list, new Set(['a', 'b', 'c', 'e']), 'a', from, { x: 5.4, y: -2.6 })
    expect(out.map((g) => g.pos)).toEqual([15.5, 17, 30, 40, 55.5])
  })

  it('makes ids that are not taken', () => {
    const id = newGuideId(['gx'])
    expect(id).toMatch(/^g[a-z0-9]+$/)
    expect(id).not.toBe('gx')
  })

  it('compares lists including pins', () => {
    expect(sameGuides([v('a', 1)], [v('a', 1)])).toBe(true)
    expect(sameGuides([v('a', 1)], [v('a', 1, true)])).toBe(false)
    expect(sameGuides([v('a', 1)], [{ ...v('a', 1), locked: true }])).toBe(false)
  })
})
