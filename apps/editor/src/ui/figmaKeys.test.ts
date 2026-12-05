import { describe, expect, it } from 'vitest'
import { opacityFromDigits } from './figmaKeys.ts'

describe('opacity digits (Figma)', () => {
  it('one digit is tens, 0 is 100%; two quick digits are exact', () => {
    expect(opacityFromDigits(5, 0)).toBe(0.5)
    expect(opacityFromDigits(0, 1000)).toBe(1)
    expect(opacityFromDigits(5, 5000)).toBe(0.5)
    expect(opacityFromDigits(5, 5200)).toBe(0.55)
    expect(opacityFromDigits(0, 9000)).toBe(1)
    expect(opacityFromDigits(0, 9100)).toBe(0)
    // A third quick digit starts over.
    expect(opacityFromDigits(3, 9200)).toBe(0.3)
  })
})
