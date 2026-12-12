import type { Layout } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import {
  type Band,
  type Bands,
  bandAt,
  bandOp,
  dragValue,
  gapBands,
  gapProp,
  gapValue,
  snapToScale,
} from './spacing.ts'

const plain = { origin: { x: 0, y: 0 }, linear: { angle: 0, sx: 1, sy: 1 } as const }
const mirrored = { origin: { x: 0, y: 0 }, linear: { angle: 0, sx: -1, sy: 1 } as const }
const rect = { x: 0, y: 0, width: 10, height: 10 }
const pad = (side: 0 | 1 | 2 | 3, value: number): Band => ({
  key: { kind: 'padding', side },
  rect,
  value,
})
const bandsOf = (layout: Layout): Bands => ({
  id: 'f',
  frame: plain,
  layout,
  bands: [],
  children: [],
})

describe('spacing bands (Scootch Boxes / SpacingScrub)', () => {
  it('snaps to the space scale; Ctrl gives any whole px', () => {
    expect(snapToScale(13)).toBe(12)
    expect(snapToScale(15)).toBe(16)
    // Past the last step (120): whole px, so a 200 padding can be dragged (break 2g M4).
    expect(snapToScale(500)).toBe(500)
    expect(snapToScale(200.4)).toBe(200)
    expect(dragValue(pad(0, 8), plain, { x: 0, y: 5 }, false)).toBe(12)
    expect(dragValue(pad(0, 8), plain, { x: 0, y: 5.4 }, true)).toBe(13)
    expect(dragValue(pad(0, 8), plain, { x: 0, y: -50 }, true)).toBe(0)
  })
  it('never changes a value on press; off-scale values snap once they pass a step (break 2g M4)', () => {
    expect(dragValue(pad(0, 200), plain, { x: 0, y: 1 }, false)).toBe(201)
    expect(dragValue(pad(0, 200), plain, { x: 0, y: 0.2 }, false)).toBe(200)
    expect(dragValue(pad(0, 200), plain, { x: 0, y: 300 }, false)).toBe(500)
    expect(dragValue(pad(0, 200), plain, { x: 0, y: -79 }, false)).toBe(121)
    expect(dragValue(pad(0, 200), plain, { x: 0, y: -90 }, false)).toBe(120)
    expect(dragValue(pad(0, 10), plain, { x: 0, y: 0.4 }, false)).toBe(10)
    expect(dragValue(pad(0, 10), plain, { x: 0, y: 1.5 }, false)).toBe(10)
    expect(dragValue(pad(0, 10), plain, { x: 0, y: 2 }, false)).toBe(12)
    expect(dragValue(pad(0, 10), plain, { x: 0, y: -2 }, false)).toBe(8)
    expect(dragValue(pad(0, 8), plain, { x: 0, y: 0.4 }, false)).toBe(8)
  })
  it('a child wins over a band whose grab area reaches over it (break 2g M5)', () => {
    // A row with padding 0 and gap 0 at 25%: the 6 px grab is 24 world px, over the children.
    const kids = [
      { x: 0, y: 0, width: 50, height: 40 },
      { x: 50, y: 0, width: 50, height: 40 },
    ]
    const layout: Layout = { mode: 'row' }
    const gaps = gapBands(layout, kids, { left: 0, right: 100 }, 24)
    expect(gaps).toHaveLength(1)
    const top: Band = {
      key: { kind: 'padding', side: 0 },
      rect: { x: 0, y: 0, width: 100, height: 24 },
      value: 0,
    }
    const b: Bands = { ...bandsOf(layout), bands: [...gaps, top], children: kids }
    expect(bandAt(b, { x: 50, y: 20 })).toBeNull() // on the children
    expect(bandAt(b, { x: 10, y: 5 })).toBeNull()
    expect(bandAt({ ...b, children: [] }, { x: 10, y: 5 })?.key).toEqual({
      kind: 'padding',
      side: 0,
    })
  })
  it('padding grows towards the content; gaps grow right and down', () => {
    expect(dragValue(pad(1, 0), plain, { x: -10, y: 0 }, true)).toBe(10) // right side, drag left
    expect(dragValue(pad(3, 0), plain, { x: 10, y: 0 }, true)).toBe(10) // left side, drag right
    expect(dragValue(pad(2, 0), plain, { x: 0, y: -10 }, true)).toBe(10) // bottom, drag up
    const column: Band = { key: { kind: 'gap', axis: 'column' }, rect, value: 4 }
    expect(dragValue(column, plain, { x: 6, y: 0 }, true)).toBe(10)
    // In a frame flipped horizontally, its left side is on the right of the screen.
    expect(dragValue(pad(3, 0), mirrored, { x: -10, y: 0 }, true)).toBe(10)
  })
  it('Alt sets the opposite side too, Shift all four', () => {
    const b = bandsOf({ mode: 'row', padding: [1, 2, 3, 4] })
    expect(bandOp(b, pad(0, 1), 16, { alt: false, shift: false })).toEqual({
      op: 'update',
      id: 'f',
      set: { layout: { mode: 'row', padding: [16, 2, 3, 4] } },
    })
    expect(bandOp(b, pad(3, 4), 8, { alt: true, shift: false })).toMatchObject({
      set: { layout: { padding: [1, 8, 3, 8] } },
    })
    expect(bandOp(b, pad(3, 4), 0, { alt: false, shift: true })).toMatchObject({
      set: { layout: { padding: [0, 0, 0, 0] } },
    })
  })
  it('gaps map to the layout props the codec renders', () => {
    expect(gapProp({ mode: 'row' }, 'column')).toBe('gap')
    expect(gapProp({ mode: 'row' }, 'row')).toBe('rowGap')
    expect(gapProp({ mode: 'column' }, 'row')).toBe('gap')
    expect(gapProp({ mode: 'column' }, 'column')).toBe('rowGap')
    expect(gapValue({ mode: 'row', gap: 8, wrap: true }, 'row')).toBe(8)
    expect(gapValue({ mode: 'row', gap: 8 }, 'row')).toBe(0)
    const b = bandsOf({ mode: 'row', gap: 8, wrap: true })
    const row: Band = { key: { kind: 'gap', axis: 'row' }, rect, value: 8 }
    expect(bandOp(b, row, 24, { alt: false, shift: false })).toMatchObject({
      set: { layout: { gap: 8, rowGap: 24 } },
    })
    expect(bandOp(b, row, 24, { alt: false, shift: true })).toMatchObject({
      set: { layout: { gap: 24, rowGap: 24 } },
    })
  })
})
