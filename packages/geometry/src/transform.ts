import type { Rect, Vec } from './camera.ts'

/**
 * Transform maths for direct editing (FEEL.md §5). Angles are radians, clockwise on screen (y down).
 * A node's box pivots on its top-left corner (CSS transform-origin 0 0), so a box is
 * { origin (top-left corner), width, height, angle }.
 */

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export interface Box {
  origin: Vec
  width: number
  height: number
  angle: number
}

export type Quad = [Vec, Vec, Vec, Vec]

export const DEG = Math.PI / 180

export function rotate(v: Vec, angle: number): Vec {
  if (angle === 0) return v
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }
}

const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y })
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y })

/** Corners of a box: top-left, top-right, bottom-right, bottom-left. */
export function boxQuad(box: Box): Quad {
  const { origin: o, width: w, height: h, angle } = box
  return [
    o,
    add(o, rotate({ x: w, y: 0 }, angle)),
    add(o, rotate({ x: w, y: h }, angle)),
    add(o, rotate({ x: 0, y: h }, angle)),
  ]
}

export function boxCenter(box: Box): Vec {
  return add(box.origin, rotate({ x: box.width / 2, y: box.height / 2 }, box.angle))
}

/** The box of a given size and angle centred on `center`. */
export function boxAround(center: Vec, width: number, height: number, angle: number): Box {
  return {
    origin: sub(center, rotate({ x: width / 2, y: height / 2 }, angle)),
    width,
    height,
    angle,
  }
}

export function quadBounds(points: readonly Vec[]): Rect {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** A point in the box's own coordinates (0,0 = top-left corner, axes along the box). */
export function toLocal(box: Box, p: Vec): Vec {
  return rotate(sub(p, box.origin), -box.angle)
}

export interface ResizeOptions {
  /** Shift: keep the aspect ratio. */
  aspect?: boolean
  /** Alt: resize from the centre. */
  fromCenter?: boolean
}

/**
 * Resize an axis-aligned rect by dragging `handle` by (dx, dy) in the rect's own axes.
 * The opposite side stays put (or the centre, with fromCenter); dragging past it flips.
 * Returns the new rect (min size 1) and whether each axis flipped. Not rounded.
 */
export function resizeBox(
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  options: ResizeOptions = {},
): Rect & { flipX: boolean; flipY: boolean } {
  const hx = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0
  const hy = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0
  const cx = start.x + start.width / 2
  const cy = start.y + start.height / 2
  // Signed sizes measured from the fixed side towards the handle.
  let w = start.width + hx * dx * (options.fromCenter ? 2 : 1)
  let h = start.height + hy * dy * (options.fromCenter ? 2 : 1)
  if (hx === 0) w = start.width
  if (hy === 0) h = start.height
  if (options.aspect && start.width > 0 && start.height > 0) {
    const scale =
      hx !== 0 && hy !== 0
        ? Math.max(Math.abs(w) / start.width, Math.abs(h) / start.height)
        : hx !== 0
          ? Math.abs(w) / start.width
          : Math.abs(h) / start.height
    w = (w < 0 ? -1 : 1) * start.width * scale
    h = (h < 0 ? -1 : 1) * start.height * scale
  }
  const flipX = w < 0
  const flipY = h < 0
  const width = Math.max(1, Math.abs(w))
  const height = Math.max(1, Math.abs(h))
  return {
    x: place(hx, start.x, start.width, width, flipX, options.fromCenter, cx),
    y: place(hy, start.y, start.height, height, flipY, options.fromCenter, cy),
    width,
    height,
    flipX,
    flipY,
  }
}

/** Position along one axis: centred (from centre, or an axis the handle doesn't move), else from the fixed side. */
function place(
  dir: number,
  start: number,
  startSize: number,
  size: number,
  flipped: boolean,
  fromCenter: boolean | undefined,
  centre: number,
): number {
  if (fromCenter) return centre - size / 2
  if (dir === 0) return size === startSize ? start : centre - size / 2
  if (dir > 0) return flipped ? start - size : start
  const fixed = start + startSize
  return flipped ? fixed : fixed - size
}

/** FEEL.md §5: Shift snaps rotation to 15° steps (of the absolute angle). */
export function snapAngle(angle: number, step = 15 * DEG): number {
  return Math.round(angle / step) * step
}

/** Normalise to (-π, π]. */
export function normalizeAngle(angle: number): number {
  let a = angle % (2 * Math.PI)
  if (a <= -Math.PI) a += 2 * Math.PI
  if (a > Math.PI) a -= 2 * Math.PI
  return a
}

/** Round for commit: 0.01 (FEEL.md §4 pixel rounding policy). */
export const round2 = (v: number) => Math.round(v * 100) / 100
