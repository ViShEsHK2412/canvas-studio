import { expect, test } from 'vitest'
import { createPace } from './pace.ts'

test('pages stay at full speed while the renderer keeps up', () => {
  const p = createPace()
  for (const fps of [144, 60, 45, 30, 60, 30, 60]) p.reading(fps, 12)
  expect(p.slow).toBe(false)
})

test('two slow readings in a row slow the other pages', () => {
  const p = createPace()
  p.reading(20, 12)
  expect(p.slow).toBe(false)
  p.reading(20, 12)
  expect(p.slow).toBe(true)
})

test('a page on its own is never a reason to slow anything', () => {
  const p = createPace()
  for (let i = 0; i < 5; i++) p.reading(5, 1)
  expect(p.slow).toBe(false)
})

test('it stays slowed until clearly fewer pages are live, then needs two new readings', () => {
  const p = createPace()
  p.reading(20, 12)
  p.reading(20, 12)
  p.live(14)
  p.live(9)
  expect(p.slow).toBe(true)
  p.live(8)
  expect(p.slow).toBe(false)
  p.reading(20, 8)
  expect(p.slow).toBe(false)
  p.reading(20, 8)
  expect(p.slow).toBe(true)
  p.live(1)
  expect(p.slow).toBe(false)
})
