import { describe, expect, test } from 'vitest'
import { CROP_PAD, fitEdge, MAX_AREA, MAX_EDGE, MAX_GROUP_CROPS, planCaptures } from './capture.ts'

const vp = { width: 1200, height: 800 }
const obj = { x: 100, y: 100, width: 480, height: 360 }

describe('planCaptures', () => {
  test('element: a clean crop with padding and a marked context of its object', () => {
    const element = { x: 200, y: 150, width: 120, height: 40 }
    const p = planCaptures({ kind: 'element', n: 3, element, objects: [obj], viewport: vp })
    expect(p.missing).toEqual([])
    expect(p.detail).toBe(false)
    expect(p.shots.map((s) => s.role)).toEqual(['crop', 'context'])
    expect(p.shots[0]?.rect).toEqual({ x: 176, y: 126, width: 168, height: 88 })
    expect(p.shots[0]?.marks).toEqual([])
    expect(p.shots[1]?.marks).toEqual([{ rect: element, label: '3' }])
  })

  test('padding past the window edge is clipped, the shot stays live', () => {
    const element = { x: 4, y: 4, width: 100, height: 30 }
    const p = planCaptures({ kind: 'element', n: 1, element, objects: [obj], viewport: vp })
    expect(p.shots[0]?.rect).toEqual({ x: 0, y: 0, width: 104 + CROP_PAD, height: 34 + CROP_PAD })
  })

  test('a box mostly off screen is left to the server', () => {
    const element = { x: 1150, y: 300, width: 200, height: 40 }
    const big = { x: 900, y: 100, width: 800, height: 600 }
    const p = planCaptures({ kind: 'element', n: 1, element, objects: [big], viewport: vp })
    expect(p.shots).toEqual([])
    expect(p.missing).toEqual(['crop', 'context'])
  })

  test('a tiny element asks for a sharper re-rendered detail', () => {
    const element = { x: 200, y: 200, width: 30, height: 12 }
    const p = planCaptures({ kind: 'element', n: 1, element, objects: [obj], viewport: vp })
    expect(p.detail).toBe(true)
  })

  test('object: one clean context picture', () => {
    const p = planCaptures({ kind: 'object', n: 1, objects: [obj], viewport: vp })
    expect(p.shots).toHaveLength(1)
    expect(p.shots[0]?.role).toBe('context')
    expect(p.shots[0]?.marks).toEqual([])
  })

  test('group: one context over all of them, numbered, and a crop each up to the cap', () => {
    const objects = Array.from({ length: 6 }, (_, i) => ({
      x: 20 + i * 190,
      y: 100,
      width: 160,
      height: 120,
    }))
    const p = planCaptures({ kind: 'objects', n: 9, objects, viewport: vp })
    const ctx = p.shots.find((s) => s.role === 'context')
    expect(ctx?.marks.map((m) => m.label)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(ctx?.rect.x).toBe(0)
    expect(p.shots.filter((s) => s.role === 'crop')).toHaveLength(MAX_GROUP_CROPS)
  })
})

describe('fitEdge', () => {
  test('never enlarges', () => {
    expect(fitEdge(300, 200)).toEqual({ width: 300, height: 200, scale: 1 })
  })
  test('caps the long edge and the area', () => {
    const wide = fitEdge(4000, 400)
    expect(wide.width).toBe(MAX_EDGE)
    const square = fitEdge(2000, 2000)
    expect(square.width * square.height).toBeLessThanOrEqual(MAX_AREA + 2000)
    expect(square.width).toBeLessThan(MAX_EDGE)
  })
})
