import { describe, expect, it } from 'vitest'
import { ALL_LINES, measureBetween, NO_LINES, type SnapTarget, snapRect } from './snap.ts'
import {
  boxAround,
  boxCenter,
  boxQuad,
  DEG,
  quadBounds,
  resizeBox,
  rotate,
  snapAngle,
  toLocal,
} from './transform.ts'

const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('resizeBox (FEEL.md §5)', () => {
  const start = r(10, 20, 100, 50)
  it('keeps the opposite side fixed and flips past it', () => {
    expect(resizeBox(start, 'se', 20, 10)).toMatchObject(r(10, 20, 120, 60))
    expect(resizeBox(start, 'nw', 20, 10)).toMatchObject(r(30, 30, 80, 40))
    expect(resizeBox(start, 'e', -130, 99)).toMatchObject({ ...r(-20, 20, 30, 50), flipX: true })
    expect(resizeBox(start, 'n', 0, 70)).toMatchObject({ ...r(10, 70, 100, 20), flipY: true })
  })
  it('Shift keeps the ratio; an edge grows the other axis around the centre', () => {
    expect(resizeBox(start, 'se', 100, 0, { aspect: true })).toMatchObject(r(10, 20, 200, 100))
    expect(resizeBox(start, 'e', 100, 0, { aspect: true })).toMatchObject(r(10, -5, 200, 100))
  })
  it('Alt resizes from the centre', () => {
    expect(resizeBox(start, 'e', 10, 0, { fromCenter: true })).toMatchObject(r(0, 20, 120, 50))
    expect(resizeBox(start, 'se', 10, 10, { fromCenter: true, aspect: true })).toMatchObject(
      r(-10, 10, 140, 70),
    )
  })
  it('never goes below 1px', () => {
    expect(resizeBox(start, 'e', -100, 0)).toMatchObject({ width: 1 })
  })
})

describe('rotated boxes', () => {
  it('quads, centres and local points agree', () => {
    const box = { origin: { x: 0, y: 0 }, width: 100, height: 50, angle: 90 * DEG }
    const [tl, tr, br, bl] = boxQuad(box)
    close(tr.x, 0)
    close(tr.y, 100)
    close(br.x, -50)
    close(bl.x, -50)
    close(tl.x, 0)
    const c = boxCenter(box)
    close(c.x, -25)
    close(c.y, 50)
    const local = toLocal(box, c)
    close(local.x, 50)
    close(local.y, 25)
    const again = boxAround(c, 100, 50, 90 * DEG)
    close(again.origin.x, 0)
    close(again.origin.y, 0)
    close(quadBounds(boxQuad(box)).width, 50)
    close(rotate({ x: 1, y: 0 }, 90 * DEG).y, 1)
  })
  it('Shift snaps to 15°', () => {
    close(snapAngle(22 * DEG), 15 * DEG)
    close(snapAngle(23 * DEG), 30 * DEG)
  })
})

describe('snapRect (FEEL.md §4)', () => {
  const sibling: SnapTarget = { rect: r(0, 0, 100, 100), tier: 2 }
  it('snaps the nearest edge inside the threshold and reports the guide', () => {
    const res = snapRect(r(104, 200, 50, 50), [sibling], 6)
    expect(res.dx).toBe(-4)
    expect(res.dy).toBe(0)
    expect(res.guides).toHaveLength(1)
    expect(res.guides[0]).toMatchObject({ axis: 'x', pos: 100, from: 0, to: 250 })
  })
  it('stays put outside the threshold and leaves immediately (no stickiness)', () => {
    expect(snapRect(r(107, 200, 50, 50), [sibling], 6).dx).toBe(0)
  })
  it('a better tier wins a tie; padding box first', () => {
    const padding: SnapTarget = { rect: r(103, -500, 1000, 1000), tier: 1 }
    const res = snapRect(r(101, 200, 50, 50), [sibling, padding], 6)
    // sibling edge at 100 (−1) beats padding edge at 103 (+2): distance first.
    expect(res.dx).toBe(-1)
    const tie = snapRect(r(101.5, 200, 50, 50), [sibling, padding], 6)
    expect(tie.dx).toBe(1.5)
  })
  it('centres between two neighbours with equal gaps', () => {
    const a: SnapTarget = { rect: r(0, 0, 100, 50), tier: 2 }
    const b: SnapTarget = { rect: r(300, 0, 100, 50), tier: 2 }
    const res = snapRect(r(173, 0, 50, 50), [a, b], 6, { x: ALL_LINES, y: NO_LINES })
    // x lines alone would not hit; gap centring: (100 + 300 - 50) / 2 = 175
    expect(res.dx).toBe(2)
  })
  it('only the dragged edge snaps during a resize', () => {
    const res = snapRect(r(0, 200, 98, 50), [sibling], 6, {
      x: { start: false, mid: false, end: true },
      y: NO_LINES,
    })
    expect(res.dx).toBe(2)
  })
})

describe('measureBetween', () => {
  it('measures to the edges of a container and across a gap', () => {
    expect(measureBetween(r(10, 10, 10, 10), r(0, 0, 100, 100))).toHaveLength(4)
    expect(measureBetween(r(0, 0, 10, 10), r(30, 0, 10, 10))).toEqual([
      { axis: 'x', a: 10, b: 30, c: 5 },
    ])
  })
})
