import { expect, test } from 'vitest'
import { nearestTo, presentSize } from './present.ts'

test('a web page fills the screen; a phone screen or a component keeps its size', () => {
  expect(presentSize({ width: 1440, height: 900 })).toBeNull()
  expect(presentSize({ width: 1024, height: 768 })).toBeNull()
  expect(presentSize({ width: 390, height: 844 })).toEqual({ width: 390, height: 844 })
})

test('F with nothing selected opens the design at the middle, even a big one beside a small one', () => {
  const big = { id: 'big', x: 0, y: 0, width: 4000, height: 3000 }
  const small = { id: 'small', x: 4010, y: 1400, width: 100, height: 100 }
  expect(nearestTo([small, big], { x: 3990, y: 1450 })).toBe('big')
  expect(nearestTo([big, small], { x: 4008, y: 1450 })).toBe('small')
  expect(nearestTo([], { x: 0, y: 0 })).toBeNull()
})
