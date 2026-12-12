import type { LayoutGrid } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { gridSummary, withAlignment, withPattern } from './layoutGrids.tsx'

const paint = { color: '#ff0000', opacity: 0.1, visible: true }
const grid: LayoutGrid = { pattern: 'grid', sectionSize: 8, ...paint }
const columns = {
  pattern: 'columns',
  count: 5,
  alignment: 'stretch',
  gutterSize: 20,
  offset: 0,
  ...paint,
} as const

describe('layout guide panel (open-pencil LayoutGridSection.vue)', () => {
  it('summarises a guide as Figma does', () => {
    expect(gridSummary(grid)).toBe('Grid 8px')
    expect(gridSummary(columns)).toBe('5 columns')
    expect(gridSummary({ ...columns, pattern: 'rows', count: 1 })).toBe('1 row')
    expect(gridSummary({ ...columns, alignment: 'start', sectionSize: 40, count: 3 })).toBe(
      '3 columns (40px)',
    )
    expect(gridSummary({ ...columns, alignment: 'start', sectionSize: 40, count: null })).toBe(
      'Columns (40px)',
    )
  })

  it('switching to columns gives 5 stretched with a 20 gutter; back to grid keeps the size', () => {
    const c = withPattern(grid, 'columns')
    expect(c).toMatchObject({ count: 5, alignment: 'stretch', gutterSize: 20, offset: 0 })
    expect(withPattern(c, 'grid')).toEqual(grid)
    expect(withPattern({ ...columns }, 'rows')).toMatchObject({ pattern: 'rows', count: 5 })
    expect(withPattern({ ...columns }, 'grid')).toMatchObject({ pattern: 'grid', sectionSize: 10 })
  })

  it('stretching an Auto count sets 5; fixing a stretched guide keeps its section width', () => {
    const auto = { ...columns, alignment: 'start' as const, sectionSize: 40, count: null }
    expect(withAlignment(auto, 'stretch', { width: 1000, height: 10 }).count).toBe(5)
    // (1000 − 4 × 20) / 5 = 184
    expect(withAlignment({ ...columns }, 'center', { width: 1000, height: 10 }).sectionSize).toBe(
      184,
    )
  })
})
