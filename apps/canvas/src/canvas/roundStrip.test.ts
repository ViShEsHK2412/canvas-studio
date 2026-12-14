import { describe, expect, it } from 'vitest'
import { bandAt, bandRects, currentRound, type RoundSpan, stripRange } from './roundStrip.ts'

const span = (top: number, bottom: number, name = `r${top}`): RoundSpan => ({
  id: name,
  name,
  count: 1,
  left: 0,
  top,
  bottom,
})
const spans = [span(0, 600), span(1080, 1680), span(2160, 2760)]

describe('round strip', () => {
  it('covers every round and the view', () => {
    expect(stripRange(spans, { top: -500, bottom: 300 })).toEqual({ top: -500, bottom: 2760 })
  })

  it('lays bands on whole pixels, at least 2px tall', () => {
    const rects = bandRects([...spans, span(2760, 2761)], { top: 0, bottom: 2761 }, 333)
    for (const r of rects) {
      expect(Number.isInteger(r.top)).toBe(true)
      expect(r.height).toBeGreaterThanOrEqual(2)
    }
  })

  it('picks the band under the pointer, else the nearest', () => {
    const rects = [
      { top: 0, height: 10 },
      { top: 20, height: 10 },
    ]
    expect(bandAt(rects, 5)).toBe(0)
    expect(bandAt(rects, 16)).toBe(1)
    expect(bandAt(rects, 99)).toBe(1)
    expect(bandAt([], 5)).toBe(-1)
  })

  it('reads the round that sits at the top of the view', () => {
    // A round sent to the top lands ~120px under the view's top edge.
    expect(currentRound(spans, { top: 1080 - 120, bottom: 1080 - 120 + 900 }, false)).toBe(1)
    expect(currentRound(spans, { top: 2000, bottom: 2900 }, true)).toBe(2)
    expect(currentRound([], { top: 0, bottom: 1 }, false)).toBe(-1)
  })
})
