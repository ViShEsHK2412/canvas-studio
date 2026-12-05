/*
 * Ruler maths (research 20 §1).
 *
 * Adapted from open-pencil (packages/core/src/canvas/rulers.ts and packages/core/src/constants.ts
 * RULER_*), MIT License, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors.
 */

/** Ruler thickness in screen px (open-pencil RULER_SIZE). */
export const RULER_SIZE = 20
/** Majors land about this far apart on screen (RULER_TARGET_PIXEL_SPACING). */
export const RULER_TARGET_SPACING = 100
/** Tick lengths as a share of the ruler (RULER_MAJOR_TICK, RULER_MINOR_TICK). */
export const RULER_MAJOR_TICK = 0.5
export const RULER_MINOR_TICK = 0.25
/** Label baseline as a share of the ruler (RULER_TEXT_BASELINE). */
export const RULER_TEXT_BASELINE = 0.65
/** Selection edge badges (RULER_BADGE_*): height, side padding, radius, labels skipped near one. */
export const RULER_BADGE_HEIGHT = 14
export const RULER_BADGE_PADDING = 3
export const RULER_BADGE_RADIUS = 2
export const RULER_BADGE_EXCLUSION = 30
/** The selection band's alpha on the rulers (RULER_HIGHLIGHT_ALPHA). */
export const RULER_HIGHLIGHT_ALPHA = 0.3
/** Gap kept between a selection's two edge badges (open-pencil EDGE_BADGE_GAP). */
export const RULER_BADGE_GAP = 2

/** World units between major ticks: a 1-2-5 series about 100 screen px apart (open-pencil `rulerStep`). */
export function rulerStep(zoom: number): number {
  const raw = RULER_TARGET_SPACING / zoom
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const normalized = raw / magnitude
  if (normalized <= 1) return magnitude
  if (normalized <= 2) return 2 * magnitude
  if (normalized <= 5) return 5 * magnitude
  return 10 * magnitude
}

/** A major tick's label (open-pencil `rulerLabel`). */
export const rulerLabel = (value: number) => String(Math.round(value) + 0)

/** A selection edge on the ruler, to three decimals, as Figma labels it (open-pencil `rulerEdgeLabel`). */
export const rulerEdgeLabel = (value: number) => String(Math.round(value * 1000) / 1000 + 0)

/**
 * The ticks a ruler draws for the world span `worldFrom`..`worldTo` on its axis (open-pencil
 * `drawHorizontalRulerTicks`): values relative to `origin`, every step / 5, every fifth a major.
 * Counted in whole minor steps, so a major never drifts (open-pencil tests `v % step` instead).
 */
export function rulerTicks(
  zoom: number,
  worldFrom: number,
  worldTo: number,
  origin: number,
): { value: number; major: boolean }[] {
  const step = rulerStep(zoom)
  const minor = step / 5
  const start = Math.floor((worldFrom - origin) / step) * step
  const end = worldTo - origin
  const out: { value: number; major: boolean }[] = []
  const count = Math.ceil((end - start) / minor)
  for (let i = 0; i <= count && i < 10_000; i++) {
    const value = start + i * minor
    out.push({ value, major: i % 5 === 0 })
  }
  return out
}

/**
 * Where a selection's two edge badges sit along a ruler, centred on their edges unless they would
 * overlap (a narrow selection): then they part evenly about the space between them
 * (open-pencil `separatedBadgeCenters`).
 */
export function separatedBadgeCenters(
  edges: readonly [number, number],
  widths: readonly [number, number],
): [number, number] {
  const [near, far] = edges
  const overlap = near + widths[0] / 2 + RULER_BADGE_GAP - (far - widths[1] / 2)
  if (overlap <= 0) return [near, far]
  return [near - overlap / 2, far + overlap / 2]
}
