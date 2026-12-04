import type { Rect, Vec } from '@canvas/geometry'

/** FEEL.md §2: a press becomes a drag after 3 px. */
export const DRAG_THRESHOLD = 3
/** FEEL.md §2: handles are drawn 8 px but grabbed within 14 px; edges are invisible 8 px bands. */
export const HANDLE_DRAWN = 8
export const HANDLE_HIT = 14
export const EDGE_HIT = 8
/** Frame names sit above the frame in a 20 px band (screen space). */
export const TITLE_HEIGHT = 20

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const HANDLE_CURSOR: Record<Handle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
}

/**
 * FEEL.md §2: which handles a selection shows at its on-screen size.
 *   < 8 px   none (the whole thing is the move target)
 *   < 24 px  corners only, grabbed from outside so the body stays movable
 *   else     corners + edges
 */
export function handleVisibility(rect: Rect): 'none' | 'corners' | 'all' {
  const smallest = Math.min(rect.width, rect.height)
  if (smallest < 8) return 'none'
  if (smallest < 24) return 'corners'
  return 'all'
}

/** Which resize handle (if any) of a screen-space rect is under the pointer. Corners win. */
export function hitHandle(rect: Rect, p: Vec): Handle | null {
  const { x, y, width: w, height: h } = rect
  const show = handleVisibility(rect)
  if (show === 'none') return null
  const corner = HANDLE_HIT / 2
  const near = (a: number, b: number, r: number) => Math.abs(a - b) <= r
  const outside = p.x < x || p.x > x + w || p.y < y || p.y > y + h
  const corners: [Handle, number, number][] = [
    ['nw', x, y],
    ['ne', x + w, y],
    ['se', x + w, y + h],
    ['sw', x, y + h],
  ]
  for (const [handle, cx, cy] of corners) {
    if (!near(p.x, cx, corner) || !near(p.y, cy, corner)) continue
    // Small selections: corners only catch the pointer outside the shape.
    if (show === 'corners' && !outside) continue
    return handle
  }
  if (show === 'corners') return null
  const band = EDGE_HIT / 2
  const insideX = p.x > x + corner && p.x < x + w - corner
  const insideY = p.y > y + corner && p.y < y + h - corner
  if (insideX && near(p.y, y, band)) return 'n'
  if (insideX && near(p.y, y + h, band)) return 's'
  if (insideY && near(p.x, x, band)) return 'w'
  if (insideY && near(p.x, x + w, band)) return 'e'
  return null
}

/** Resize a world rect by dragging `handle` by (dx, dy). The opposite side stays put; min size 1. */
export function resizeRect(start: Rect, handle: Handle, dx: number, dy: number): Rect {
  let left = start.x
  let top = start.y
  let right = start.x + start.width
  let bottom = start.y + start.height
  if (handle.includes('w')) left += dx
  if (handle.includes('e')) right += dx
  if (handle.includes('n')) top += dy
  if (handle.includes('s')) bottom += dy
  // Dragging past the opposite edge flips, like Figma.
  const x = Math.min(left, right)
  const y = Math.min(top, bottom)
  return {
    x: round(x),
    y: round(y),
    width: Math.max(1, round(Math.abs(right - left))),
    height: Math.max(1, round(Math.abs(bottom - top))),
  }
}

/** FEEL.md §4: positions are rounded to whole pixels by default (pixel grid snapping). */
export const round = (v: number) => Math.round(v)

/**
 * Canvas pointer state machine (frames only in Phase 1; element editing arrives in Phase 2).
 *
 *            down on handle / frame / empty          move ≥ 3px
 *   idle ─────────────────────────────────▶ pressed ─────────────▶ resizing | moving | (empty: none)
 *    ▲  space / middle button ─▶ panning      │ up (no drag): select / deselect
 *    └────────── up / Escape / lost capture ──┘
 */
export type Drag =
  | { kind: 'idle' }
  | {
      kind: 'pressed'
      pointerId: number
      start: Vec
      frameId: string | null
      handle: Handle | null
    }
  | { kind: 'panning'; pointerId: number; last: Vec }
  | { kind: 'moving'; pointerId: number; frameId: string; start: Vec; startRect: Rect }
  | {
      kind: 'resizing'
      pointerId: number
      frameId: string
      handle: Handle
      start: Vec
      startRect: Rect
    }
