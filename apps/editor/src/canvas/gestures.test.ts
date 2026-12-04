import { ALL_LINES, DEG } from '@canvas/geometry'
import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import type { Services } from '../state/app.ts'
import { matchShortcut } from '../ui/shortcuts.ts'
import { gestureLabel, LABEL_MAX, moveOps, resizeOps, rotateOps } from './gestures.ts'
import type { NodeStart } from './interaction.ts'
import { hitHandle } from './interaction.ts'
import { Nudger } from './nudge.ts'

const start = (over: Partial<NodeStart> = {}): NodeStart => ({
  id: 'n',
  name: 'Box',
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  angle: 0,
  parentAngle: 0,
  world: { x: 110, y: 120, width: 100, height: 50 },
  box: { origin: { x: 110, y: 120 }, width: 100, height: 50, angle: 0 },
  flow: false,
  text: false,
  ...over,
})

const fakeServices = (nodes: Partial<CanvasNode>[]) =>
  ({
    store: { get: (id: string) => nodes.find((n) => n.id === id) as CanvasNode | undefined },
  }) as unknown as Services

describe('moveOps', () => {
  it('moves in parent space, rounded to whole pixels', () => {
    const { ops } = moveOps(
      [start()],
      start().world,
      { x: 5.4, y: -2.6 },
      { axisLock: false, snap: null, centersOnly: false },
    )
    expect(ops).toEqual([{ op: 'update', id: 'n', set: { x: 15, y: 17 } }])
  })
  it('Shift locks to the dominant axis', () => {
    const { ops } = moveOps(
      [start()],
      start().world,
      { x: 30, y: 4 },
      { axisLock: true, snap: null, centersOnly: false },
    )
    expect(ops[0]).toMatchObject({ set: { x: 40, y: 20 } })
  })
  it('a rotated parent turns the screen delta into its own axes', () => {
    const { ops } = moveOps(
      [start({ parentAngle: 90 * DEG })],
      start().world,
      { x: 10, y: 0 },
      { axisLock: false, snap: null, centersOnly: false },
    )
    expect(ops[0]).toMatchObject({ set: { x: 10, y: 10 } })
  })
  it('applies the snap offset, and auto-layout children never move', () => {
    const snap = () => ({ x: 2, y: 0 })
    const { ops, delta } = moveOps(
      [start(), start({ id: 'f', flow: true })],
      start().world,
      { x: 8, y: 0 },
      { axisLock: false, snap, centersOnly: false },
    )
    expect(delta.x).toBe(10)
    expect(ops).toHaveLength(1)
  })
  it('passes every line to the snapper for a plain move', () => {
    let seen: unknown = null
    moveOps(
      [start()],
      start().world,
      { x: 1, y: 1 },
      {
        axisLock: false,
        snap: (_m, lines) => {
          seen = lines
          return { x: 0, y: 0 }
        },
        centersOnly: false,
      },
    )
    expect(seen).toEqual({ x: ALL_LINES, y: ALL_LINES })
  })
})

describe('resizeOps sizing rules (FEEL.md §5)', () => {
  const opts = { aspect: false, fromCenter: false, snap: null }
  it('a dragged edge makes only that axis Fixed', () => {
    const services = fakeServices([
      { id: 'n', type: 'frame', width: { mode: 'hug' }, height: { mode: 'fill' } },
    ])
    const [op] = resizeOps(services, [start()], start().world, 'e', { x: 20, y: 99 }, opts)
    expect(op).toMatchObject({ set: { x: 10, y: 20, width: { mode: 'fixed', value: 120 } } })
    expect((op as { set: Record<string, unknown> }).set.height).toBeUndefined()
  })
  it('text: an e/w drag fixes the width and keeps auto height', () => {
    const services = fakeServices([
      { id: 'n', type: 'text', width: { mode: 'hug' }, height: { mode: 'hug' } },
    ])
    const [op] = resizeOps(
      services,
      [start({ text: true })],
      start().world,
      'w',
      { x: -10, y: 0 },
      opts,
    )
    expect(op).toMatchObject({
      set: { x: 0, width: { mode: 'fixed', value: 110 }, height: { mode: 'hug' } },
    })
  })
  it('a rotated node resizes along its own axes', () => {
    const services = fakeServices([{ id: 'n', type: 'rect' }])
    // Rotated 90° clockwise: dragging its right edge means moving the pointer down on screen.
    const [op] = resizeOps(
      services,
      [start({ angle: 90 * DEG })],
      start().world,
      'e',
      { x: 0, y: 30 },
      opts,
    )
    expect(op).toMatchObject({ set: { x: 10, y: 20, width: { mode: 'fixed', value: 130 } } })
  })
  it('several nodes scale inside their union box', () => {
    const services = fakeServices([
      { id: 'a', type: 'rect' },
      { id: 'b', type: 'rect' },
    ])
    const a = start({
      id: 'a',
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      world: { x: 0, y: 0, width: 50, height: 50 },
    })
    const b = start({
      id: 'b',
      x: 50,
      y: 0,
      width: 50,
      height: 50,
      world: { x: 50, y: 0, width: 50, height: 50 },
    })
    const ops = resizeOps(
      services,
      [a, b],
      { x: 0, y: 0, width: 100, height: 50 },
      'e',
      { x: 100, y: 0 },
      opts,
    )
    expect(ops[0]).toMatchObject({ set: { x: 0, width: { value: 100 } } })
    expect(ops[1]).toMatchObject({ set: { x: 100, width: { value: 100 } } })
  })
})

describe('rotateOps (FEEL.md §5)', () => {
  it('keeps the centre still and stores counter-clockwise degrees; Shift snaps to 15°', () => {
    const n = start({ x: 0, y: 0, width: 100, height: 100 })
    const center = { x: 50, y: 50 }
    // Pointer swings a quarter turn clockwise around the centre.
    const { ops, degrees } = rotateOps(n, center, { x: 100, y: 50 }, { x: 50, y: 100 }, false)
    expect(degrees).toBe(-90)
    expect(ops[0]).toMatchObject({ set: { rotation: -90, x: 100, y: 0 } })
    const snapped = rotateOps(n, center, { x: 100, y: 50 }, { x: 100, y: 62 }, true)
    expect(Math.abs(snapped.degrees) % 15).toBe(0)
  })
})

describe('selection shortcuts', () => {
  const key = (code: string, over: Partial<KeyboardEvent> = {}) =>
    matchShortcut({
      code,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      repeat: false,
      target: null,
      ...over,
    })
  it('Enter, Shift+Enter, Tab, arrows and Ctrl+A', () => {
    expect(key('Enter')).toBe('enter')
    expect(key('Enter', { shiftKey: true })).toBe('exit')
    const canvas = {
      tagName: 'DIV',
      closest: () => ({}),
    }
    expect(key('Tab', { target: canvas as unknown as EventTarget })).toBe('next')
    expect(key('Tab', { shiftKey: true, target: canvas as unknown as EventTarget })).toBe(
      'previous',
    )
    // Outside the canvas, Tab is plain focus navigation.
    expect(key('Tab')).toBeNull()
    expect(key('ArrowLeft')).toEqual({ nudge: { dx: -1, dy: 0 } })
    expect(key('ArrowDown', { shiftKey: true })).toEqual({ nudge: { dx: 0, dy: 10 } })
    expect(key('KeyA', { ctrlKey: true })).toBe('selectAll')
  })
})

describe('break report (2a–2c) regressions', () => {
  it('H1: undo labels always fit the 120-character limit', () => {
    const long = 'N'.repeat(200)
    const label = gestureLabel('Resize', [long])
    expect(label.length).toBeLessThanOrEqual(LABEL_MAX)
    expect(label.startsWith('Resize N')).toBe(true)
    expect(gestureLabel('Move', ['a', 'b'])).toBe('Move 2 layers')
    // 2d/2e L7: never cut an emoji in half.
    const emoji = gestureLabel('Move', ['😀'.repeat(200)])
    expect(emoji.length).toBeLessThanOrEqual(LABEL_MAX)
    expect(emoji.endsWith('😀…')).toBe(true)
  })
  it('L5: a one-line text keeps its left/right handles; top/bottom need 40px of height', () => {
    const text = { x: 0, y: 0, width: 200, height: 24 }
    expect(hitHandle(text, { x: 200, y: 12 })).toBe('e')
    expect(hitHandle(text, { x: 0, y: 12 })).toBe('w')
    expect(hitHandle(text, { x: 100, y: 0 })).toBeNull()
  })
  it('M5: arrow keys never nudge while a pointer gesture is pressed', () => {
    const nudger = new Nudger({
      store: { get: () => ({ id: 'n', type: 'rect', name: 'n', parentId: 'f', children: [] }) },
    } as unknown as Services)
    nudger.pointerActive = true
    expect(nudger.nudge(['n'], 1, 0)).toBe(false)
  })
})
