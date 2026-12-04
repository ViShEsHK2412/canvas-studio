import type { Rect, Size } from './camera.ts'

/** Figma constraints (same shape as `Constraints` in @canvas/schema; geometry stays dependency-free). */
export type HorizontalConstraint = 'left' | 'right' | 'leftRight' | 'center' | 'scale'
export type VerticalConstraint = 'top' | 'bottom' | 'topBottom' | 'center' | 'scale'
export interface ConstraintPair {
  h: HorizontalConstraint
  v: VerticalConstraint
}

type AxisRule = 'start' | 'end' | 'both' | 'center' | 'scale'
const H: Record<HorizontalConstraint, AxisRule> = {
  left: 'start',
  right: 'end',
  leftRight: 'both',
  center: 'center',
  scale: 'scale',
}
const V: Record<VerticalConstraint, AxisRule> = {
  top: 'start',
  bottom: 'end',
  topBottom: 'both',
  center: 'center',
  scale: 'scale',
}

/** One axis: position and size of the child in a parent that went from `oldSize` to `newSize`. */
function axis(
  rule: AxisRule,
  pos: number,
  size: number,
  oldSize: number,
  newSize: number,
): [number, number] {
  const delta = newSize - oldSize
  switch (rule) {
    case 'start':
      return [pos, size]
    case 'end':
      // Keeps the gap to the far edge.
      return [pos + delta, size]
    case 'both':
      // Keeps both gaps; the size absorbs the change (never below 0).
      return [pos, Math.max(0, size + delta)]
    case 'center':
      // Keeps the offset of the child's centre from the parent's centre.
      return [pos + delta / 2, size]
    case 'scale': {
      // Position and size stay proportional to the parent. A zero-size parent has no ratio.
      if (oldSize <= 0) return [pos, size]
      const k = newSize / oldSize
      return [pos * k, size * k]
    }
  }
}

/**
 * Figma's constraint rules: where a child goes when its parent is resized from `oldParent` to
 * `newParent`. The child's x/y are relative to the parent's top-left corner. Pure; no rounding.
 * Rotated children: pass their axis-aligned box in the parent's space (Figma does the same).
 */
export function applyConstraints(
  child: Rect,
  constraints: ConstraintPair,
  oldParent: Size,
  newParent: Size,
): Rect {
  const [x, width] = axis(H[constraints.h], child.x, child.width, oldParent.width, newParent.width)
  const [y, height] = axis(
    V[constraints.v],
    child.y,
    child.height,
    oldParent.height,
    newParent.height,
  )
  return { x, y, width, height }
}
