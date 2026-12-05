import { describe, expect, it } from 'vitest'
import {
  rulerEdgeLabel,
  rulerLabel,
  rulerStep,
  rulerTicks,
  separatedBadgeCenters,
} from './index.ts'

describe('rulers (open-pencil rulers.ts)', () => {
  it('steps along a 1-2-5 series about 100 screen px apart', () => {
    expect(rulerStep(1)).toBe(100)
    expect(rulerStep(2)).toBe(50)
    expect(rulerStep(0.5)).toBe(200)
    expect(rulerStep(0.25)).toBe(500)
    expect(rulerStep(0.1)).toBe(1000)
    expect(rulerStep(4)).toBe(50) // raw 25 → 5 × 10
    expect(rulerStep(8)).toBe(20) // raw 12.5 → 2 × 10
    expect(rulerStep(16)).toBe(10) // raw 6.25 → 10 × 1
    expect(rulerStep(64)).toBe(2) // raw 1.5625 → 2 × 1
    expect(rulerStep(0.02)).toBe(5000)
  })

  it('ticks every step / 5 from the origin, every fifth a major', () => {
    const ticks = rulerTicks(1, -30, 260, 0)
    expect(ticks[0]).toEqual({ value: -100, major: true })
    expect(ticks.filter((t) => t.major).map((t) => t.value)).toEqual([-100, 0, 100, 200])
    expect(ticks[1]).toEqual({ value: -80, major: false })
    // Counted from a frame's corner: the frame at x = 37 reads 0 at its left edge.
    const framed = rulerTicks(1, 37, 240, 37)
    expect(framed.find((t) => t.major)?.value).toBe(0)
  })

  it('labels majors as whole numbers and edges to three decimals', () => {
    expect(rulerLabel(99.6)).toBe('100')
    expect(rulerLabel(-0.2)).toBe('0')
    expect(rulerEdgeLabel(8000.3754)).toBe('8000.375')
    expect(rulerEdgeLabel(-0)).toBe('0')
  })

  it('parts edge badges that would overlap, evenly, with a 2px gap', () => {
    expect(separatedBadgeCenters([100, 300], [30, 30])).toEqual([100, 300])
    // 30 wide each, edges 20 apart: they need 32 between centres, so each moves 6 out.
    expect(separatedBadgeCenters([100, 120], [30, 30])).toEqual([94, 126])
  })
})
