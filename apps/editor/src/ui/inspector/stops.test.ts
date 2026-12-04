import { describe, expect, it } from 'vitest'
import { withStopAdded } from './stops.ts'

const stop = (position: number, color = '#000000') => ({ position, color, opacity: 1 })

describe('withStopAdded', () => {
  it('adds a stop in the middle of the widest gap and keeps the others', () => {
    const next = withStopAdded([stop(0, '#ff0000'), stop(0.2), stop(1, '#0000ff')])
    expect(next.map((s) => s.position)).toEqual([0, 0.2, 0.6, 1])
    expect(next[2]?.color).toBe('#000000')
  })
  it('works on two stops, in any order', () => {
    expect(withStopAdded([stop(1), stop(0)]).map((s) => s.position)).toEqual([0, 0.5, 1])
  })
})
