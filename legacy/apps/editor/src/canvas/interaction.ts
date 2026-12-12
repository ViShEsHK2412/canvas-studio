import type { GapGuide, Guide } from '@canvas/geometry'
import {
  type Box,
  type Handle,
  type Rect,
  type SnapTarget,
  toLocal,
  type Vec,
} from '@canvas/geometry'
import type { Op } from '@canvas/schema'
import type { ConstrainedChild } from './constraints.ts'
import type { Structure } from './dropTarget.ts'
import type { GuideOwner, GuideRef } from './guides.ts'
import type { DrawTool, InsertTarget } from './insert.ts'
import type { Linear } from './measure.ts'
import type { Band, Bands } from './spacing.ts'

export type { Handle }

/** FEEL.md §2: a press becomes a drag after 3 px. */
export const DRAG_THRESHOLD = 3
/** FEEL.md §2: handles are drawn 8 px but grabbed within 14 px; edges are invisible 8 px bands. */
export const HANDLE_DRAWN = 8
export const HANDLE_HIT = 14
export const EDGE_HIT = 8
/** An edge handle needs this much side length (FEEL.md §2). */
export const EDGE_MIN = 40
/** Frame names sit above the frame in a 20 px band (screen space). */
export const TITLE_HEIGHT = 20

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
 *   < 40 px  corners only (edge bands would cover too much of the body)
 *   else     corners + edges
 */
export function handleVisibility(rect: Rect): 'none' | 'corners' | 'all' {
  const smallest = Math.min(rect.width, rect.height)
  if (smallest < 8) return 'none'
  if (smallest < 40) return 'corners'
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
    if (Math.min(w, h) < 24 && !outside) continue
    return handle
  }
  // Edge bands per axis: the left/right bands need 40px of width, top/bottom 40px of height,
  // so a one-line text keeps its left/right handles.
  const ew = w >= EDGE_MIN
  const ns = h >= EDGE_MIN
  const band = EDGE_HIT / 2
  const insideX = p.x > x + corner && p.x < x + w - corner
  const insideY = p.y > y + corner && p.y < y + h - corner
  if (ns && insideX && near(p.y, y, band)) return 'n'
  if (ns && insideX && near(p.y, y + h, band)) return 's'
  if (ew && insideY && near(p.x, x, band)) return 'w'
  if (ew && insideY && near(p.x, x + w, band)) return 'e'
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

/** FEEL.md §5: just outside a corner rotates (Figma). */
export const ROTATE_HIT = 16

/** What the pointer is over on a selection box (screen space; the box may be rotated). */
export type BoxHit = { kind: 'handle'; handle: Handle } | { kind: 'rotate' } | null

export function hitBox(box: Box, p: Vec, rotatable: boolean): BoxHit {
  const rect = { x: 0, y: 0, width: box.width, height: box.height }
  const local = toLocal(box, p)
  const handle = hitHandle(rect, local)
  if (handle) return { kind: 'handle', handle }
  if (!rotatable || handleVisibility(rect) === 'none') return null
  const outside = local.x < 0 || local.x > box.width || local.y < 0 || local.y > box.height
  if (!outside) return null
  const reach = HANDLE_HIT / 2 + ROTATE_HIT
  for (const [cx, cy] of [
    [0, 0],
    [box.width, 0],
    [box.width, box.height],
    [0, box.height],
  ] as const) {
    if (Math.abs(local.x - cx) <= reach && Math.abs(local.y - cy) <= reach)
      return { kind: 'rotate' }
  }
  return null
}

const HANDLE_ANGLE: Record<Handle, number> = {
  e: 0,
  se: 45,
  s: 90,
  sw: 135,
  w: 180,
  nw: 225,
  n: 270,
  ne: 315,
}
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']

/** Resize cursor for a handle on a box rotated by `angle` (radians). */
export function handleCursor(handle: Handle, angle: number): string {
  const deg = HANDLE_ANGLE[handle] + (angle * 180) / Math.PI
  const step = ((Math.round(deg / 45) % 4) + 4) % 4
  return CURSORS[step] as string
}

/** A curved-arrow rotate cursor (monochrome, readable on any design). */
export const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M6 15a7 7 0 1 0 2-8" fill="none" stroke="#000" stroke-width="4" stroke-linecap="round"/><path d="M6 15a7 7 0 1 0 2-8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M4 4v5h5" fill="none" stroke="#000" stroke-width="4" stroke-linejoin="round"/><path d="M4 4v5h5" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>',
)}") 12 12, crosshair`

/** One node at the start of a gesture. Positions are in its parent's space; `world` is its bounds. */
export interface NodeStart {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  /** Own visual rotation relative to the parent (radians). */
  angle: number
  /** Sum of ancestor rotations (radians). */
  parentAngle: number
  /**
   * The parent's content space and the node's own box space, with mirrors from flipped layers
   * (measure.ts `Linear`). Absent = no flips: plain rotations by `parentAngle` / `box.angle`.
   */
  parentLinear?: Linear
  boxLinear?: Linear
  world: Rect
  box: Box
  flow: boolean
  text: boolean
}

/** What a press will do once it becomes a drag, or on release without dragging. */
export type Press =
  | { kind: 'handle'; handle: Handle }
  | { kind: 'rotate' }
  /** Drag moves the selection; a click without dragging selects `click`. */
  | { kind: 'node'; click: readonly string[] }
  /** Drag draws a marquee over the page (scope null) or inside a frame; a click selects `click`. */
  | { kind: 'marquee'; scope: string | null; click: readonly string[] }

/**
 * Canvas pointer state machine (PLAN 2a/2b).
 *
 *            down: handle / corner / node / empty                    move ≥ 3px
 *   idle ───────────────────────────────────────────▶ pressed ───────────────▶ resizing | rotating | moving | marquee
 *    ▲   space / middle button ─▶ panning                │ up without dragging: click selection
 *    └──────────── up (commit) / Escape / blur / lost capture (cancel) ───────┘
 */
export type Drag =
  | { kind: 'idle' }
  /** `start` is the screen press point (drag threshold); `origin` the same point in world space. */
  | {
      kind: 'pressed'
      pointerId: number
      start: Vec
      origin: Vec
      press: Press
      additive: boolean
    }
  | { kind: 'panning'; pointerId: number; last: Vec }
  | {
      kind: 'moving'
      pointerId: number
      start: Vec
      origin: Vec
      nodes: NodeStart[]
      union: Rect
      targets: SnapTarget[]
      centersOnly: boolean
      ops: Op[]
      guides: Guide[]
      gaps: GapGuide[]
      /** Nested layers can change parent or flow position (2d); null for top-level frames. */
      structure: Structure | null
      /**
       * Alt-drag (Figma, Excalidraw): the creates for the copies being dragged, sent before the
       * move in the same step, and the originals to select again if the drag is cancelled.
       */
      duplicate?: { ops: Op[]; originals: readonly string[] }
    }
  | {
      kind: 'resizing'
      pointerId: number
      start: Vec
      origin: Vec
      handle: Handle
      nodes: NodeStart[]
      union: Rect
      targets: SnapTarget[]
      ops: Op[]
      guides: Guide[]
      /** Children of resized frames that follow constraints (Ctrl ignores them). */
      constrained: Map<string, ConstrainedChild[]>
    }
  | {
      kind: 'rotating'
      pointerId: number
      start: Vec
      origin: Vec
      node: NodeStart
      center: Vec
      ops: Op[]
      degrees: number
    }
  | {
      kind: 'marquee'
      pointerId: number
      start: Vec
      origin: Vec
      current: Vec
      scope: string | null
      base: readonly string[]
      additive: boolean
    }
  | {
      /** Dragging a padding or gap band of a selected auto-layout frame (Phase 2g, Scootch). */
      kind: 'spacing'
      pointerId: number
      start: Vec
      origin: Vec
      bands: Bands
      band: Band
      value: number
      ops: Op[]
    }
  | {
      /**
       * Creating a ruler guide (press on a ruler) or moving one (press on a guide), research 20 §2.
       * `source` is the guide being moved, null when creating; `owners` the guides as they were.
       */
      kind: 'guide'
      pointerId: number
      start: Vec
      origin: Vec
      axis: 'x' | 'y'
      source: GuideRef | null
      owners: GuideOwner[]
      /** The new guide's id (creating). */
      id: string
      /** World position on `axis` at the press. */
      from: number
      dragged: boolean
      /** Where it lands: owner and offset there, or null when it is dropped on a ruler (removed). */
      to: { ownerId: string; offset: number; world: number } | null
      ops: Op[]
      label: string
    }
  | {
      /** Drawing a new layer with the Frame, Rectangle or Text tool (2f). */
      kind: 'drawing'
      pointerId: number
      start: Vec
      origin: Vec
      tool: DrawTool
      target: InsertTarget
      dragged: boolean
      op: Op | null
    }
