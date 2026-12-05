/*
 * Layout guide geometry (research 20 §3): the sections and lines a frame's layout guide draws and
 * snaps to. Adapted from open-pencil (packages/scene-graph/src/layout/guides.ts
 * `layoutGuideSections`, `layoutGuideLines`), MIT License, Copyright (c) 2026 Danila Poyarkov and
 * OpenPencil contributors. Visibility is the caller's: hidden guides still snap (Figma).
 */

import type { Size } from './camera.ts'

/** The most lines one guide draws or snaps to on an axis (open-pencil MAX_LAYOUT_GUIDE_LINES). */
export const MAX_LAYOUT_GRID_LINES = 10_000

/** A layout guide as the schema stores it (structural, so geometry needs no schema import). */
export type LayoutGridShape =
  | { pattern: 'grid'; sectionSize: number }
  | {
      pattern: 'columns' | 'rows'
      /** null = Auto: as many as fit (fixed alignment only). */
      count: number | null
      alignment: 'stretch' | 'start' | 'center' | 'end'
      sectionSize?: number | undefined
      gutterSize: number
      offset: number
    }

export interface LayoutGridSection {
  axis: 'x' | 'y'
  start: number
  end: number
}

export interface LayoutGridLine {
  axis: 'x' | 'y'
  pos: number
}

type Stripes = Extract<LayoutGridShape, { pattern: 'columns' | 'rows' }>

/** How many sections: Auto fits fixed sections, counting the offset once (open-pencil `sectionCount`). */
function sectionCount(frame: number, g: Stripes): number {
  if (g.count === null) {
    const size = g.sectionSize ?? 0
    if (g.alignment === 'stretch' || size <= 0) return 0
    const offset = g.alignment === 'center' ? 0 : g.offset
    return Math.min(
      MAX_LAYOUT_GRID_LINES,
      Math.max(0, Math.floor((frame - offset + g.gutterSize) / (size + g.gutterSize))),
    )
  }
  return Math.min(MAX_LAYOUT_GRID_LINES, Math.max(0, Math.floor(g.count)))
}

/** Stretched sections share the frame less margins and gutters (open-pencil `sectionSize`). */
function sectionSize(frame: number, g: Stripes, count: number): number {
  if (g.alignment !== 'stretch') return g.sectionSize ?? 0
  return (frame - g.offset * 2 - Math.max(0, count - 1) * g.gutterSize) / count
}

/** Where the first section starts (open-pencil `start`). */
function firstStart(frame: number, g: Stripes, size: number, count: number): number {
  const span = count * size + Math.max(0, count - 1) * g.gutterSize
  if (g.alignment === 'center') return (frame - span) / 2 + g.offset
  if (g.alignment === 'end') return frame - span - g.offset
  return g.offset
}

/** Column or row sections in the frame's own coordinates; none for a uniform grid. */
export function layoutGridSections(frame: Size, g: LayoutGridShape): LayoutGridSection[] {
  if (g.pattern === 'grid') return []
  const axis = g.pattern === 'rows' ? 'y' : 'x'
  const length = axis === 'x' ? frame.width : frame.height
  const count = sectionCount(length, g)
  if (count <= 0) return []
  const size = sectionSize(length, g, count)
  if (size <= 0) return []
  const first = firstStart(length, g, size, count)
  const step = size + g.gutterSize
  return Array.from({ length: count }, (_, i) => {
    const start = first + i * step
    return { axis, start, end: start + size }
  })
}

/** Lines to draw (grid) and snap to: every section's start and end, or every `size` of a grid. */
export function layoutGridLines(frame: Size, g: LayoutGridShape): LayoutGridLine[] {
  const lines: LayoutGridLine[] = []
  if (g.pattern === 'grid') {
    const size = g.sectionSize
    if (size <= 0) return lines
    for (let i = 0, x = 0; x <= frame.width && i < MAX_LAYOUT_GRID_LINES; i++, x += size)
      lines.push({ axis: 'x', pos: x })
    for (let i = 0, y = 0; y <= frame.height && i < MAX_LAYOUT_GRID_LINES; i++, y += size)
      lines.push({ axis: 'y', pos: y })
    return lines
  }
  for (const s of layoutGridSections(frame, g))
    lines.push({ axis: s.axis, pos: s.start }, { axis: s.axis, pos: s.end })
  return lines
}
