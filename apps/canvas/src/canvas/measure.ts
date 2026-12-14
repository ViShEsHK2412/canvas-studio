import type { Rect } from '@canvas/geometry'

/*
 * Distance measuring, ported from align-ui measure.ts (MIT, Copyright (c) 2026 Vishesh Kathuria):
 * gaps between boxes, insets inside a container (negative when a child spills past an edge),
 * dashed extension stubs, gutters across a locked set, distances to guides, and labels nudged off
 * each other. Pure: boxes arrive in stage px; `scale` is how many stage px one unit is (the camera
 * zoom), so lines are drawn where the pixels are and labelled in the units a stylesheet uses.
 */

export interface Segment {
  x1: number
  y1: number
  x2: number
  y2: number
  label: string
  /** Which way the end caps point. */
  axis: 'x' | 'y'
  /** The stub from a box's edge out to a measurement line: dashed, no label, no caps. */
  extension?: boolean
  /** Stepped back while another measurement is the one being asked about. */
  faded?: boolean
}

/**
 * A box to measure, stage px. `scale` is the element's own CSS scale (transform, `scale`, `zoom`
 * up its ancestors, align-ui `scaleOf`): a distance is reported in the units its stylesheet uses.
 */
export type Box = Rect & { scale?: { x: number; y: number } }

const ONE = { x: 1, y: 1 }
const near = (p: number, q: number) => Math.abs(p - q) < 0.001

/**
 * Stage px per unit along each axis: the camera zoom times the scale two boxes share, or the zoom
 * alone when they share none (align-ui `sharedScale`: different scaled subtrees share no units).
 */
function unit(a: Box, b: Box, zoom: number) {
  const p = a.scale ?? ONE
  const q = b.scale ?? ONE
  const s = near(p.x, q.x) && near(p.y, q.y) ? p : ONE
  return { x: zoom * s.x, y: zoom * s.y }
}

/** 2 decimals, trailing zeros stripped, never "-0". */
export function fmt(n: number): string {
  return String(Math.round(n * 100) / 100 + 0)
}

const right = (b: Rect) => b.x + b.width
const bottom = (b: Rect) => b.y + b.height

/** Which of two overlapping boxes is the container? The larger one. */
function outerOf(a: Box, b: Box): [Box, Box] {
  return a.width * a.height >= b.width * b.height ? [a, b] : [b, a]
}

/** The four edge distances between a box and the one around it; zeros kept, overflow negative. */
export function insetSegments(outer: Box, inner: Box, scale = 1): Segment[] {
  const u = unit(outer, inner, scale)
  const cx = inner.x + inner.width / 2
  const cy = inner.y + inner.height / 2
  return [
    {
      x1: outer.x,
      y1: cy,
      x2: inner.x,
      y2: cy,
      label: fmt((inner.x - outer.x) / u.x),
      axis: 'x',
    },
    {
      x1: right(inner),
      y1: cy,
      x2: right(outer),
      y2: cy,
      label: fmt((right(outer) - right(inner)) / u.x),
      axis: 'x',
    },
    {
      x1: cx,
      y1: outer.y,
      x2: cx,
      y2: inner.y,
      label: fmt((inner.y - outer.y) / u.y),
      axis: 'y',
    },
    {
      x1: cx,
      y1: bottom(inner),
      x2: cx,
      y2: bottom(outer),
      label: fmt((bottom(outer) - bottom(inner)) / u.y),
      axis: 'y',
    },
  ]
}

/** The stub joining a box's edge to a measurement line that runs past it; none when it crosses the box. */
function extension(
  at: number,
  spanFrom: number,
  spanTo: number,
  level: number,
  axis: 'x' | 'y',
): Segment[] {
  const from = level < spanFrom ? spanFrom : level > spanTo ? spanTo : null
  if (from === null) return []
  return [
    axis === 'x'
      ? { x1: at, y1: from, x2: at, y2: level, label: '', axis: 'y', extension: true }
      : { x1: from, y1: at, x2: level, y2: at, label: '', axis: 'x', extension: true },
  ]
}

/**
 * Shortest edge-to-edge distance between two boxes: one line per axis they don't overlap on
 * (L-shaped when diagonal), run through a row or column they share where there is one. Boxes that
 * overlap on both axes report insets instead.
 */
export function gapSegments(a: Box, b: Box, scale = 1): Segment[] {
  const u = unit(a, b, scale)
  const overlapX = a.x < right(b) && b.x < right(a)
  const overlapY = a.y < bottom(b) && b.y < bottom(a)
  if (overlapX && overlapY) {
    const [outer, inner] = outerOf(a, b)
    return insetSegments(outer, inner, scale)
  }
  const out: Segment[] = []
  if (!overlapX) {
    const [l, r] = right(a) <= b.x ? [a, b] : [b, a]
    const y = overlapY
      ? (Math.max(a.y, b.y) + Math.min(bottom(a), bottom(b))) / 2
      : (a.y + a.height / 2 + b.y + b.height / 2) / 2
    out.push({
      x1: right(l),
      y1: y,
      x2: r.x,
      y2: y,
      label: fmt((r.x - right(l)) / u.x),
      axis: 'x',
    })
    out.push(...extension(right(l), l.y, bottom(l), y, 'x'))
    out.push(...extension(r.x, r.y, bottom(r), y, 'x'))
  }
  if (!overlapY) {
    const [t, btm] = bottom(a) <= b.y ? [a, b] : [b, a]
    const x = overlapX
      ? (Math.max(a.x, b.x) + Math.min(right(a), right(b))) / 2
      : (a.x + a.width / 2 + b.x + b.width / 2) / 2
    out.push({
      x1: x,
      y1: bottom(t),
      x2: x,
      y2: btm.y,
      label: fmt((btm.y - bottom(t)) / u.y),
      axis: 'y',
    })
    out.push(...extension(bottom(t), t.x, right(t), x, 'y'))
    out.push(...extension(btm.y, btm.x, right(btm), x, 'y'))
  }
  return out
}

/** A set ordered along the axis it spreads on: a row left to right, a column top to bottom. */
export function chain<T extends Rect>(boxes: readonly T[]): T[] {
  if (boxes.length < 2) return [...boxes]
  const spread = (get: (b: T) => number) => {
    const vs = boxes.map(get)
    return Math.max(...vs) - Math.min(...vs)
  }
  const across = spread((b) => b.x + b.width / 2) >= spread((b) => b.y + b.height / 2)
  return [...boxes].sort((a, b) => (across ? a.x - b.x : a.y - b.y))
}

/** Neighbouring pairs of a locked set: five tags in a row give the four gutters between them. */
export function chainPairs<T extends Rect>(boxes: readonly T[]): [T, T][] {
  const ordered = chain(boxes)
  return ordered.slice(1).map((b, i) => [ordered[i] as T, b])
}

/** The gap from a box to the nearest guide each way; a guide through the box has none. */
export function guideSegments(
  box: Box,
  at: readonly { axis: 'x' | 'y'; pos: number }[],
  scale = 1,
): Segment[] {
  const out: Segment[] = []
  for (const axis of ['x', 'y'] as const) {
    const lo = axis === 'x' ? box.x : box.y
    const hi = axis === 'x' ? right(box) : bottom(box)
    const nearest = at
      .filter((g) => g.axis === axis)
      .map((g) => ({ pos: g.pos, gap: g.pos < lo ? lo - g.pos : g.pos > hi ? g.pos - hi : -1 }))
      .filter((g) => g.gap >= 0)
      .sort((p, q) => p.gap - q.gap)[0]
    if (!nearest) continue
    const from = nearest.pos < lo ? nearest.pos : hi
    const to = Math.max(nearest.pos, lo)
    const label = fmt(
      nearest.gap / (scale * (axis === 'x' ? (box.scale?.x ?? 1) : (box.scale?.y ?? 1))),
    )
    if (axis === 'x') {
      const y = box.y + box.height / 2
      out.push({ x1: from, y1: y, x2: to, y2: y, label, axis: 'x' })
    } else {
      const x = box.x + box.width / 2
      out.push({ x1: x, y1: from, x2: x, y2: to, label, axis: 'y' })
    }
  }
  return out
}

/** Gaps between neighbouring guides on one axis, drawn at `at`; guides on different axes cross. */
export function guideGapSegments(
  active: readonly { axis: 'x' | 'y'; pos: number }[],
  at: { x: number; y: number },
  scale = 1,
): Segment[] {
  const out: Segment[] = []
  for (const axis of ['x', 'y'] as const) {
    const line = active
      .filter((g) => g.axis === axis)
      .map((g) => g.pos)
      .sort((a, b) => a - b)
    for (let i = 1; i < line.length; i++) {
      const from = line[i - 1] as number
      const to = line[i] as number
      if (to - from < 0.01) continue
      const label = fmt((to - from) / scale)
      out.push(
        axis === 'x'
          ? { x1: from, y1: at.y, x2: to, y2: at.y, label, axis }
          : { x1: at.x, y1: from, x2: at.x, y2: to, label, axis },
      )
    }
  }
  return out
}

/** A label's box before drawing, and the axis of its line (which way it may escape). */
export interface LabelBox {
  x: number
  y: number
  w: number
  h: number
  axis: 'x' | 'y'
}

const LABEL_GAP = 3

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return (
    a.x < b.x + b.w + LABEL_GAP &&
    b.x < a.x + a.w + LABEL_GAP &&
    a.y < b.y + b.h + LABEL_GAP &&
    b.y < a.y + a.h + LABEL_GAP
  )
}

/**
 * Nudge labels off each other, each escaping across its own line (a horizontal measurement's label
 * climbs, a vertical one's steps aside) and flipping once the window's edge is in the way. Greedy
 * and in order, so the first of a pile keeps its place and the layout is stable frame to frame.
 */
export function spreadLabels(
  boxes: readonly LabelBox[],
  within: { w: number; h: number },
  edge = 12,
): LabelBox[] {
  const clampX = (x: number, w: number) => Math.min(Math.max(x, edge), within.w - w - edge)
  const clampY = (y: number, h: number) => Math.min(Math.max(y, edge), within.h - h - edge)
  const placed: LabelBox[] = []
  for (const box of boxes) {
    const b = { ...box, x: clampX(box.x, box.w), y: clampY(box.y, box.h) }
    let flipped = false
    for (let tries = 0; tries < 16; tries++) {
      const blocker = placed.find((p) => overlaps(p, b))
      if (!blocker) break
      const was = b.axis === 'x' ? b.y : b.x
      if (b.axis === 'x')
        b.y = clampY(flipped ? blocker.y + blocker.h + LABEL_GAP : blocker.y - b.h - LABEL_GAP, b.h)
      else
        b.x = clampX(flipped ? blocker.x - b.w - LABEL_GAP : blocker.x + blocker.w + LABEL_GAP, b.w)
      if ((b.axis === 'x' ? b.y : b.x) !== was) continue
      if (flipped) break
      flipped = true
    }
    placed.push(b)
  }
  return placed
}

/** Same box, give or take half a pixel (a box sent twice from the page). */
export const sameBox = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 &&
  Math.abs(a.height - b.height) < 0.5

/**
 * How near a candidate a guide has to be to snap onto it, in screen px (align-ui `SNAP`, the field
 * consensus: tldraw and Excalidraw use 8, applied as 8 / zoom in canvas units).
 */
export const SNAP = 8

/** Somewhere a guide could land and what to call it; lower `rank` wins a tie (edge, centre, guide). */
export interface SnapCandidate {
  at: number
  what: string
  rank: number
}

/**
 * Pull a guide onto a nearby candidate unless `free` (Ctrl), and say what it caught: a guide on an
 * edge and one a pixel off it look the same otherwise (align-ui `snapTo`). Strictly nearer wins.
 */
export function snapTo(
  value: number,
  candidates: readonly SnapCandidate[],
  free: boolean,
  within = SNAP,
): { at: number; what: string } {
  if (free) return { at: value, what: '' }
  let best: SnapCandidate | null = null
  let bestGap = within
  for (const c of candidates) {
    const gap = Math.abs(c.at - value)
    if (gap > bestGap) continue
    if (gap < bestGap - 0.001 || (best !== null && c.rank < best.rank)) {
      best = c
      bestGap = gap
    }
  }
  return best ? { at: best.at, what: best.what } : { at: value, what: '' }
}

/** The edges and centre of the box under the pointer, then every other guide (align-ui `snapCandidates`). */
export function snapCandidates(
  box: (Rect & { label: string }) | null,
  axis: 'x' | 'y',
  others: readonly { axis: 'x' | 'y'; at: number }[] = [],
): SnapCandidate[] {
  const out: SnapCandidate[] = []
  if (box) {
    const lo = axis === 'x' ? box.x : box.y
    const hi = lo + (axis === 'x' ? box.width : box.height)
    out.push({ at: lo, what: `${box.label} ${axis === 'x' ? 'left' : 'top'}`, rank: 0 })
    out.push({ at: hi, what: `${box.label} ${axis === 'x' ? 'right' : 'bottom'}`, rank: 0 })
    out.push({ at: (lo + hi) / 2, what: `${box.label} centre`, rank: 1 })
  }
  for (const g of others) if (g.axis === axis) out.push({ at: g.at, what: 'guide', rank: 2 })
  return out
}

/**
 * Where each guide's number sits on its ruler: beside its mark, on the far side when the near side
 * would run off; one that would overlap the label before it is left out (align-ui `rulerGuideLabels`).
 */
export function rulerGuideLabels(
  spots: readonly { at: number; text: string; width: number }[],
  start: number,
  end: number,
  gap = 4,
): { at: number; text: string; from: number }[] {
  const out: { at: number; text: string; from: number }[] = []
  let lastEnd = Number.NEGATIVE_INFINITY
  for (const s of [...spots].sort((a, b) => a.at - b.at)) {
    if (s.at < start || s.at > end) continue
    let from = s.at + 3
    if (from + s.width > end) from = s.at - 3 - s.width
    if (from < start || from < lastEnd + gap) continue
    out.push({ at: s.at, text: s.text, from })
    lastEnd = from + s.width
  }
  return out
}
