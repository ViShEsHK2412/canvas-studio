import { describe, expect, it } from 'vitest'
import { handleVisibility, hitHandle, resizeRect } from './interaction.ts'

describe('frame handles', () => {
  const r = { x: 100, y: 100, width: 200, height: 100 }
  it('corners win, edges are 8px bands, the inside is body', () => {
    expect(hitHandle(r, { x: 100, y: 100 })).toBe('nw')
    expect(hitHandle(r, { x: 306, y: 206 })).toBe('se')
    expect(hitHandle(r, { x: 200, y: 98 })).toBe('n')
    expect(hitHandle(r, { x: 303, y: 150 })).toBe('e')
    expect(hitHandle(r, { x: 200, y: 150 })).toBeNull()
    expect(hitHandle(r, { x: 200, y: 110 })).toBeNull()
  })
  it('small frames: corners only, grabbed from outside, so the body stays movable (FEEL §2)', () => {
    const small = { x: 0, y: 0, width: 20, height: 20 }
    expect(hitHandle(small, { x: 10, y: 0 })).toBeNull()
    expect(hitHandle(small, { x: 2, y: 2 })).toBeNull()
    expect(hitHandle(small, { x: -4, y: -4 })).toBe('nw')
    expect(hitHandle(small, { x: 24, y: 24 })).toBe('se')
  })
  it('below 8px on screen there are no handles at all', () => {
    const dot = { x: 0, y: 0, width: 6, height: 6 }
    expect(hitHandle(dot, { x: -2, y: -2 })).toBeNull()
    expect(handleVisibility(dot)).toBe('none')
    expect(handleVisibility({ x: 0, y: 0, width: 100, height: 20 })).toBe('corners')
    expect(handleVisibility({ x: 0, y: 0, width: 100, height: 100 })).toBe('all')
  })
})

describe('resizeRect', () => {
  const r = { x: 0, y: 0, width: 100, height: 50 }
  it('moves only the dragged sides; opposite side stays put', () => {
    expect(resizeRect(r, 'se', 10, 5)).toEqual({ x: 0, y: 0, width: 110, height: 55 })
    expect(resizeRect(r, 'nw', 10, 5)).toEqual({ x: 10, y: 5, width: 90, height: 45 })
    expect(resizeRect(r, 'e', 10, 99)).toEqual({ x: 0, y: 0, width: 110, height: 50 })
  })
  it('flips past the opposite edge and never goes below 1px', () => {
    expect(resizeRect(r, 'e', -150, 0)).toEqual({ x: -50, y: 0, width: 50, height: 50 })
    expect(resizeRect(r, 'e', -100, 0).width).toBe(1)
  })
})
