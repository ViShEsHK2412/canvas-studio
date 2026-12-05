import { describe, expect, it } from 'vitest'
import { layoutGridLines, layoutGridSections } from './index.ts'

const frame = { width: 1000, height: 500 }
const cols = (extra: Record<string, unknown>) =>
  ({
    pattern: 'columns',
    count: 5,
    alignment: 'stretch',
    gutterSize: 20,
    offset: 0,
    ...extra,
  }) as Parameters<typeof layoutGridSections>[1]

describe('layout guide sections (open-pencil layout/guides.ts)', () => {
  it('stretches columns across the frame less margins and gutters', () => {
    const s = layoutGridSections(frame, cols({ count: 4, offset: 40, gutterSize: 20 }))
    // (1000 − 80 − 60) / 4 = 215
    expect(s.map((x) => [x.start, x.end])).toEqual([
      [40, 255],
      [275, 490],
      [510, 725],
      [745, 960],
    ])
  })

  it('places fixed columns from the left, centre or right', () => {
    const fixed = { count: 3, sectionSize: 100, gutterSize: 10 }
    expect(
      layoutGridSections(frame, cols({ ...fixed, alignment: 'start', offset: 5 }))[0]?.start,
    ).toBe(5)
    // span 320: centred at 340, plus the offset
    expect(
      layoutGridSections(frame, cols({ ...fixed, alignment: 'center', offset: 0 }))[0]?.start,
    ).toBe(340)
    expect(
      layoutGridSections(frame, cols({ ...fixed, alignment: 'end', offset: 30 }))[0]?.start,
    ).toBe(650)
  })

  it('fits as many as it can when the count is Auto', () => {
    const auto = cols({
      count: null,
      alignment: 'start',
      sectionSize: 100,
      gutterSize: 20,
      offset: 0,
    })
    // floor((1000 + 20) / 120) = 8
    expect(layoutGridSections(frame, auto)).toHaveLength(8)
    expect(layoutGridSections(frame, cols({ count: null }))).toHaveLength(0)
  })

  it('rows run along y; a grid has lines but no sections', () => {
    const rows = layoutGridSections(frame, cols({ pattern: 'rows', count: 2, gutterSize: 0 }))
    expect(rows).toEqual([
      { axis: 'y', start: 0, end: 250 },
      { axis: 'y', start: 250, end: 500 },
    ])
    const grid = { pattern: 'grid', sectionSize: 250 } as const
    expect(layoutGridSections(frame, grid)).toEqual([])
    expect(layoutGridLines(frame, grid).map((l) => `${l.axis}${l.pos}`)).toEqual([
      'x0',
      'x250',
      'x500',
      'x750',
      'x1000',
      'y0',
      'y250',
      'y500',
    ])
  })

  it('snaps to every section start and end, and caps a fine grid at 10,000 lines', () => {
    expect(layoutGridLines(frame, cols({ count: 2, gutterSize: 0 }))).toHaveLength(4)
    const huge = layoutGridLines({ width: 1e6, height: 1 }, { pattern: 'grid', sectionSize: 1 })
    expect(huge.filter((l) => l.axis === 'x')).toHaveLength(10_000)
  })
})
