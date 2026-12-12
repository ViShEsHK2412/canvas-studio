// Lifted from Design Studio (MIT, commit c414168), src/platform/modules/canvas/liveViews.test.ts.
// Converted from node:test to vitest (import line only).

import assert from 'node:assert/strict'
import { test } from 'vitest'
import {
  createMountGate,
  DESKTOP_BUDGET,
  fits,
  inFocus,
  MAX_LIVE,
  MOBILE_BUDGET,
  pickEvictions,
} from './liveViews.ts'

test('canvas admission spreads mounting without changing retained previews', () => {
  const admit = createMountGate()
  assert.equal(admit(0), true)
  assert.equal(admit(100), false)
  assert.equal(admit(150), true)
})
test('offscreen previews survive until budget pressure, while removal disposes immediately', () => {
  const lastSeen = new Map(Array.from({ length: MAX_LIVE }, (_, i) => [String(i), 0]))
  const onCanvas = new Set(lastSeen.keys())
  assert.deepEqual(pickEvictions({ lastSeen, visible: new Set(), onCanvas, now: 10000 }), [])
  onCanvas.delete('0')
  assert.deepEqual(pickEvictions({ lastSeen, visible: new Set(), onCanvas, now: 1 }), ['0'])
})
test('budget eviction protects visible and recently seen embeds; eligible oldest leaves first', () => {
  const lastSeen = new Map(Array.from({ length: MAX_LIVE + 2 }, (_, i) => [String(i), i]))
  const onCanvas = new Set(lastSeen.keys())
  assert.deepEqual(pickEvictions({ lastSeen, visible: new Set(['0']), onCanvas, now: 1000 }), [])
  assert.deepEqual(pickEvictions({ lastSeen, visible: new Set(['0']), onCanvas, now: 10000 }), [
    '1',
    '2',
  ])
})
test('a visible preview waiting past the budget makes room by unmounting an offscreen one', () => {
  const lastSeen = new Map([
    ['a', 0],
    ['b', 0],
    ['c', 0],
  ])
  const onCanvas = new Set(['a', 'b', 'c', 'd'])
  assert.deepEqual(
    pickEvictions({
      lastSeen,
      visible: new Set(['a', 'd']),
      onCanvas,
      now: 10000,
      budget: { count: 3, area: Infinity, tap: false },
    }),
    ['b'],
  )
  assert.deepEqual(
    pickEvictions({
      lastSeen,
      visible: new Set(['a', 'b', 'c', 'd']),
      onCanvas,
      now: 10000,
      budget: { count: 3, area: Infinity, tap: false },
    }),
    [],
  )
})
test('a small device counts page area: one tall page can fill the budget', () => {
  const budget = { count: 6, area: 1000, tap: false }
  assert.equal(fits(new Map(), 5000, budget), true)
  assert.equal(fits(new Map([['a', 600]]), 300, budget), true)
  assert.equal(fits(new Map([['a', 600]]), 500, budget), false)
  const lastSeen = new Map([
    ['a', 0],
    ['b', 1],
  ])
  const areas = new Map([
    ['a', 600],
    ['b', 300],
    ['c', 500],
  ])
  const onCanvas = new Set(['a', 'b', 'c'])
  assert.deepEqual(
    pickEvictions({ lastSeen, visible: new Set(['b', 'c']), onCanvas, now: 10000, budget, areas }),
    ['a'],
  )
})

test('a phone loads only the view tapped; a desktop loads anything on screen', () => {
  assert.equal(inFocus(false, MOBILE_BUDGET), false)
  assert.equal(inFocus(true, MOBILE_BUDGET), true)
  assert.equal(inFocus(false, DESKTOP_BUDGET), true)
})
