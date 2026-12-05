import { describe, expect, it } from 'vitest'
import { cullTargets, type SnapTarget, snapRect } from './snap.ts'

const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const line = (axis: 'x' | 'y', pos: number, from = -1e6, to = 1e6): SnapTarget => ({
  line: { axis, pos, from, to },
  tier: 0,
})

describe('explicit snap lines (research 20 §2.2)', () => {
  it('snaps an edge or the centre to a guide line on its axis only', () => {
    const res = snapRect(r(103, 0, 50, 50), [line('x', 100)], 6)
    expect(res.dx).toBe(-3)
    expect(res.dy).toBe(0)
    expect(snapRect(r(72, 0, 50, 50), [line('x', 100)], 6).dx).toBe(3) // centre 97 → 100
    expect(snapRect(r(0, 103, 50, 50), [line('x', 100)], 6).dy).toBe(0)
  })

  it('wins a tie against a layer edge (tier 0) and marks only the moving box', () => {
    const sibling: SnapTarget = { rect: r(200, 500, 10, 10), tier: 2 }
    const res = snapRect(r(197, 0, 50, 50), [sibling, line('x', 200)], 6)
    expect(res.dx).toBe(3)
    const guide = res.guides.find((g) => g.axis === 'x' && g.pos === 200)
    // The sibling's edge is tied too, so the extent reaches it; the guide line itself adds nothing.
    expect(guide?.to).toBe(510)
    const alone = snapRect(r(197, 0, 50, 50), [line('x', 200)], 6).guides[0]
    expect([alone?.from, alone?.to]).toEqual([0, 50])
  })

  it('a closer layer edge still beats a farther guide', () => {
    const sibling: SnapTarget = { rect: r(202, 500, 10, 10), tier: 2 }
    expect(snapRect(r(201, 0, 50, 50), [sibling, line('x', 196)], 6).dx).toBe(1)
  })

  it('culls lines outside the area and never counts them against the cap', () => {
    const area = r(0, 0, 100, 100)
    const kept = cullTargets(
      [line('x', 50), line('x', 500), line('y', 50, 200, 300), { rect: r(10, 10, 5, 5), tier: 2 }],
      area,
      1,
    )
    expect(kept).toHaveLength(2)
  })
})
