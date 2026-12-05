import type { Rect, Vec } from './camera.ts'

/**
 * Snapping (FEEL.md §4). Everything is in world coordinates; the caller passes the threshold already
 * divided by zoom (6 screen px by default).
 *
 * Priority, smallest distance first inside a tier, a better tier wins ties:
 *   0 explicit lines (ruler guides, layout-grid lines: the user's intent, research 20 §2.2) ·
 *   1 parent padding box · 2 sibling / parent edges and centres · 3 equal gaps · 5 top-level frames.
 * Pixel-grid rounding happens after this, in parent space, in the caller.
 */

export const SNAP_THRESHOLD_PX = 6
/** Candidate targets are capped (FEEL.md §4). */
export const MAX_SNAP_TARGETS = 300

export type SnapTier = 0 | 1 | 2 | 3 | 5

/** An explicit snap line: vertical at x = pos when axis is 'x', spanning from..to on the other axis. */
export interface SnapLine {
  axis: 'x' | 'y'
  pos: number
  from: number
  to: number
}

/**
 * A box (its edges and centre snap) or, at tier 0, an explicit line (open-pencil
 * snap/explicit-targets.ts: page guides, frame guides, layout-grid lines).
 */
export type SnapTarget = { rect: Rect; tier: Exclude<SnapTier, 0> } | { line: SnapLine; tier: 0 }

const isLine = (t: SnapTarget): t is { line: SnapLine; tier: 0 } => 'line' in t

/** Which of the moving box's lines take part on an axis: start, middle, end. */
export type Lines = { start: boolean; mid: boolean; end: boolean }
export const ALL_LINES: Lines = { start: true, mid: true, end: true }
export const MID_ONLY: Lines = { start: false, mid: true, end: false }
export const NO_LINES: Lines = { start: false, mid: false, end: false }

/** A guide line: vertical when axis is 'x' (at x = pos, spanning from..to in y). */
export interface Guide {
  axis: 'x' | 'y'
  pos: number
  from: number
  to: number
  /** Snapped points to mark with ×. */
  marks: Vec[]
}

/** An equal-gap guide: the gap segments that are equal, with their length. */
export interface GapGuide {
  axis: 'x' | 'y'
  /** Each segment runs along `axis` from a to b at cross position c. */
  segments: { a: number; b: number; c: number }[]
  size: number
}

export interface SnapResult {
  dx: number
  dy: number
  guides: Guide[]
  gaps: GapGuide[]
}

const lo = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.x : r.y)
const len = (r: Rect, axis: 'x' | 'y') => (axis === 'x' ? r.width : r.height)
const hi = (r: Rect, axis: 'x' | 'y') => lo(r, axis) + len(r, axis)
const other = (axis: 'x' | 'y'): 'x' | 'y' => (axis === 'x' ? 'y' : 'x')
const overlaps = (a: Rect, b: Rect, axis: 'x' | 'y') =>
  lo(a, axis) < hi(b, axis) && lo(b, axis) < hi(a, axis)

interface Candidate {
  /** Offset to apply to the moving box. */
  delta: number
  tier: SnapTier
  /** Target line position (for guides), or a gap snap. `explicit`: an explicit line target. */
  line?: { pos: number; target: Rect; at: number; explicit?: boolean }
  gap?: GapGuide
}

function movingLines(r: Rect, axis: 'x' | 'y', lines: Lines): number[] {
  const out: number[] = []
  if (lines.start) out.push(lo(r, axis))
  if (lines.mid) out.push(lo(r, axis) + len(r, axis) / 2)
  if (lines.end) out.push(hi(r, axis))
  return out
}

function axisCandidates(
  moving: Rect,
  targets: readonly SnapTarget[],
  axis: 'x' | 'y',
  lines: Lines,
  threshold: number,
  gaps: boolean,
): Candidate[] {
  const out: Candidate[] = []
  const mine = movingLines(moving, axis, lines)
  if (mine.length === 0) return out
  for (const t of targets) {
    if (isLine(t)) {
      if (t.line.axis !== axis) continue
      const pos = t.line.pos
      // The line as a zero-width box, for the guide's extent along it.
      const target =
        axis === 'x'
          ? { x: pos, y: t.line.from, width: 0, height: t.line.to - t.line.from }
          : { x: t.line.from, y: pos, width: t.line.to - t.line.from, height: 0 }
      for (const at of mine) {
        const delta = pos - at
        if (Math.abs(delta) <= threshold)
          out.push({ delta, tier: 0, line: { pos, target, at, explicit: true } })
      }
      continue
    }
    const theirs = [lo(t.rect, axis), lo(t.rect, axis) + len(t.rect, axis) / 2, hi(t.rect, axis)]
    for (const pos of theirs) {
      for (const at of mine) {
        const delta = pos - at
        if (Math.abs(delta) <= threshold)
          out.push({ delta, tier: t.tier, line: { pos, target: t.rect, at } })
      }
    }
  }
  if (gaps && lines.start && lines.end) out.push(...gapCandidates(moving, targets, axis, threshold))
  return out
}

/** tldraw's two equal-gap kinds: centre in a gap, and repeat a neighbour's gap. */
function gapCandidates(
  moving: Rect,
  targets: readonly SnapTarget[],
  axis: 'x' | 'y',
  threshold: number,
): Candidate[] {
  const cross = other(axis)
  const row = targets
    .flatMap((t) => (isLine(t) || t.tier === 1 ? [] : [t.rect]))
    .filter((r) => overlaps(r, moving, cross))
    .sort((a, b) => lo(a, axis) - lo(b, axis))
  const size = len(moving, axis)
  const before = row.filter((r) => hi(r, axis) <= lo(moving, axis) + threshold).at(-1)
  const after = row.find((r) => lo(r, axis) >= hi(moving, axis) - threshold)
  const c = (r: Rect) => {
    const a = Math.max(lo(r, cross), lo(moving, cross))
    const b = Math.min(hi(r, cross), hi(moving, cross))
    return (a + b) / 2
  }
  const out: Candidate[] = []
  // Centre between the neighbours on both sides.
  if (before && after) {
    const space = lo(after, axis) - hi(before, axis) - size
    if (space >= 0) {
      const start = hi(before, axis) + space / 2
      const delta = start - lo(moving, axis)
      if (Math.abs(delta) <= threshold) {
        const g = space / 2
        out.push({
          delta,
          tier: 3,
          gap: {
            axis,
            size: g,
            segments: [
              { a: hi(before, axis), b: start, c: c(before) },
              { a: start + size, b: lo(after, axis), c: c(after) },
            ],
          },
        })
      }
    }
  }
  // Repeat the gap between `before` and its own previous neighbour.
  if (before) {
    const prev = row.filter((r) => r !== before && hi(r, axis) <= lo(before, axis)).at(-1)
    if (prev) {
      const g = lo(before, axis) - hi(prev, axis)
      const start = hi(before, axis) + g
      const delta = start - lo(moving, axis)
      if (Math.abs(delta) <= threshold)
        out.push({
          delta,
          tier: 3,
          gap: {
            axis,
            size: g,
            segments: [
              { a: hi(prev, axis), b: lo(before, axis), c: c(before) },
              { a: hi(before, axis), b: start, c: c(before) },
            ],
          },
        })
    }
  }
  if (after) {
    const next = row.find((r) => r !== after && lo(r, axis) >= hi(after, axis))
    if (next) {
      const g = lo(next, axis) - hi(after, axis)
      const end = lo(after, axis) - g
      const delta = end - hi(moving, axis)
      if (Math.abs(delta) <= threshold)
        out.push({
          delta,
          tier: 3,
          gap: {
            axis,
            size: g,
            segments: [
              { a: end, b: lo(after, axis), c: c(after) },
              { a: hi(after, axis), b: lo(next, axis), c: c(after) },
            ],
          },
        })
    }
  }
  return out
}

/** Smallest distance wins; a better (lower) tier wins ties. Every candidate tied with it is kept. */
function best(candidates: Candidate[]): Candidate[] {
  if (candidates.length === 0) return []
  let winner = candidates[0] as Candidate
  for (const c of candidates) {
    const d = Math.abs(c.delta)
    const w = Math.abs(winner.delta)
    if (d < w - 1e-6 || (Math.abs(d - w) <= 1e-6 && c.tier < winner.tier)) winner = c
  }
  return candidates.filter((c) => Math.abs(c.delta - winner.delta) <= 1e-6)
}

/**
 * Snap a moving box. `lines` picks which of its lines may snap per axis (all for a move, the
 * dragged edges for a resize, centres for rotated boxes). Returns the offset to add and the guides.
 */
export function snapRect(
  moving: Rect,
  targets: readonly SnapTarget[],
  threshold: number,
  lines: { x: Lines; y: Lines } = { x: ALL_LINES, y: ALL_LINES },
): SnapResult {
  const result: SnapResult = { dx: 0, dy: 0, guides: [], gaps: [] }
  for (const axis of ['x', 'y'] as const) {
    const winners = best(
      axisCandidates(moving, targets, axis, lines[axis], threshold, lines[axis] === ALL_LINES),
    )
    if (winners.length === 0) continue
    const delta = (winners[0] as Candidate).delta
    if (axis === 'x') result.dx = delta
    else result.dy = delta
    for (const w of winners) if (w.gap) result.gaps.push(w.gap)
  }
  // Guides are built from the snapped box, so their extents and marks are exact.
  const snapped = { ...moving, x: moving.x + result.dx, y: moving.y + result.dy }
  for (const axis of ['x', 'y'] as const) {
    const delta = axis === 'x' ? result.dx : result.dy
    const winners = best(
      axisCandidates(moving, targets, axis, lines[axis], threshold, false),
    ).filter((w) => w.line && Math.abs(w.delta - delta) <= 1e-6)
    const byPos = new Map<number, Guide>()
    const cross = other(axis)
    for (const w of winners) {
      const line = w.line as NonNullable<Candidate['line']>
      const pos = Math.round(line.pos * 1000) / 1000
      let guide = byPos.get(pos)
      // An explicit line is already drawn: the guide marks only the snapped box along it.
      const tgt = line.explicit ? snapped : line.target
      const from = Math.min(lo(snapped, cross), lo(tgt, cross))
      const to = Math.max(hi(snapped, cross), hi(tgt, cross))
      if (!guide) {
        guide = { axis, pos, from, to, marks: [] }
        byPos.set(pos, guide)
      } else {
        guide.from = Math.min(guide.from, from)
        guide.to = Math.max(guide.to, to)
      }
      const point = (along: number): Vec =>
        axis === 'x' ? { x: pos, y: along } : { x: along, y: pos }
      for (const v of [lo(tgt, cross), hi(tgt, cross), lo(snapped, cross), hi(snapped, cross)])
        guide.marks.push(point(v))
    }
    result.guides.push(...byPos.values())
  }
  return result
}

/**
 * Keep the targets near the viewport, nearest first, capped. Explicit lines in the area are all
 * kept (they are the user's own guides, and cost one comparison each).
 */
export function cullTargets(
  targets: SnapTarget[],
  area: Rect,
  max = MAX_SNAP_TARGETS,
): SnapTarget[] {
  const cx = area.x + area.width / 2
  const cy = area.y + area.height / 2
  const lines: SnapTarget[] = []
  const near: { rect: Rect; tier: Exclude<SnapTier, 0> }[] = []
  for (const t of targets) {
    if (isLine(t)) {
      const { axis, pos, from, to } = t.line
      const [a0, a1, c0, c1] =
        axis === 'x'
          ? [area.x, area.x + area.width, area.y, area.y + area.height]
          : [area.y, area.y + area.height, area.x, area.x + area.width]
      if (pos >= a0 && pos <= a1 && from < c1 && to > c0) lines.push(t)
      continue
    }
    if (
      t.rect.x < area.x + area.width &&
      t.rect.x + t.rect.width > area.x &&
      t.rect.y < area.y + area.height &&
      t.rect.y + t.rect.height > area.y
    )
      near.push(t)
  }
  if (near.length <= max) return [...lines, ...near]
  const dist = (r: Rect) => Math.hypot(r.x + r.width / 2 - cx, r.y + r.height / 2 - cy)
  return [
    ...lines,
    ...near.sort((a, b) => a.tier - b.tier || dist(a.rect) - dist(b.rect)).slice(0, max),
  ]
}

/**
 * Alt-hover measurement (FEEL.md §4 / PLAN 2c): distances from the selection to another box.
 * Inside it → the four distances to its edges. Apart → the gap on each separated axis.
 */
export interface Measure {
  axis: 'x' | 'y'
  a: number
  b: number
  /** Cross-axis position of the line. */
  c: number
}

export function measureBetween(sel: Rect, target: Rect): Measure[] {
  const out: Measure[] = []
  const contains =
    target.x <= sel.x &&
    target.y <= sel.y &&
    target.x + target.width >= sel.x + sel.width &&
    target.y + target.height >= sel.y + sel.height
  const midX = sel.x + sel.width / 2
  const midY = sel.y + sel.height / 2
  if (contains) {
    out.push({ axis: 'x', a: target.x, b: sel.x, c: midY })
    out.push({ axis: 'x', a: sel.x + sel.width, b: target.x + target.width, c: midY })
    out.push({ axis: 'y', a: target.y, b: sel.y, c: midX })
    out.push({ axis: 'y', a: sel.y + sel.height, b: target.y + target.height, c: midX })
    return out.filter((m) => m.b - m.a > 0)
  }
  const cross = (axis: 'x' | 'y') => {
    const o = other(axis)
    const a = Math.max(lo(sel, o), lo(target, o))
    const b = Math.min(hi(sel, o), hi(target, o))
    return a < b ? (a + b) / 2 : lo(sel, o) + len(sel, o) / 2
  }
  for (const axis of ['x', 'y'] as const) {
    if (hi(target, axis) <= lo(sel, axis))
      out.push({ axis, a: hi(target, axis), b: lo(sel, axis), c: cross(axis) })
    else if (lo(target, axis) >= hi(sel, axis))
      out.push({ axis, a: hi(sel, axis), b: lo(target, axis), c: cross(axis) })
  }
  return out
}
