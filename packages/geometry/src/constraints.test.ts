import { describe, expect, it } from 'vitest'
import { applyConstraints } from './constraints.ts'

const child = { x: 20, y: 30, width: 40, height: 10 }
const oldParent = { width: 100, height: 100 }
const newParent = { width: 200, height: 50 }

describe('applyConstraints (Figma rules)', () => {
  it('left / top: nothing moves', () => {
    expect(applyConstraints(child, { h: 'left', v: 'top' }, oldParent, newParent)).toEqual(child)
  })

  it('right / bottom: keeps the gap to the far edge', () => {
    // Right gap 40 stays 40; bottom gap 60 stays 60 (so y goes negative when the parent shrinks).
    expect(applyConstraints(child, { h: 'right', v: 'bottom' }, oldParent, newParent)).toEqual({
      x: 120,
      y: -20,
      width: 40,
      height: 10,
    })
  })

  it('leftRight / topBottom: keeps both gaps, size absorbs the change, never below 0', () => {
    expect(
      applyConstraints(child, { h: 'leftRight', v: 'topBottom' }, oldParent, newParent),
    ).toEqual({ x: 20, y: 30, width: 140, height: 0 })
  })

  it('center: keeps the offset from the parent centre', () => {
    const r = applyConstraints(child, { h: 'center', v: 'center' }, oldParent, newParent)
    expect(r).toEqual({ x: 70, y: 5, width: 40, height: 10 })
    // Centre offsets: before 40-50 = -10, after 90-100 = -10.
    expect(r.x + r.width / 2 - newParent.width / 2).toBe(child.x + child.width / 2 - 50)
  })

  it('scale: position and size stay proportional', () => {
    expect(applyConstraints(child, { h: 'scale', v: 'scale' }, oldParent, newParent)).toEqual({
      x: 40,
      y: 15,
      width: 80,
      height: 5,
    })
  })

  it('a zero-size old parent cannot scale; same size is a no-op for every rule', () => {
    expect(
      applyConstraints(child, { h: 'scale', v: 'scale' }, { width: 0, height: 0 }, newParent),
    ).toEqual(child)
    for (const h of ['left', 'right', 'leftRight', 'center', 'scale'] as const) {
      for (const v of ['top', 'bottom', 'topBottom', 'center', 'scale'] as const) {
        expect(applyConstraints(child, { h, v }, oldParent, oldParent)).toEqual(child)
      }
    }
  })

  it('axes are independent', () => {
    expect(applyConstraints(child, { h: 'right', v: 'top' }, oldParent, newParent)).toEqual({
      ...child,
      x: 120,
    })
  })
})
