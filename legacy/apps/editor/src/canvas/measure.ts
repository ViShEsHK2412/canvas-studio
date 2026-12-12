import { frameSize, isAutoLayout } from '@canvas/codec'
import {
  type Box,
  boxAround,
  boxCenter,
  boxQuad,
  DEG,
  quadBounds,
  type Rect,
  rotate,
  type Vec,
} from '@canvas/geometry'
import type { CanvasNode } from '@canvas/schema'
import type { DocStore } from '../state/docStore.ts'
import type { FrameRenderer } from './frameRenderer.ts'

/**
 * Live frames register their renderer here so the canvas can hit-test and measure inside them
 * (PLAN 2a: call into the frame directly). `flushAll` applies pending DOM patches first, so a
 * measurement never reads a frame that is one change behind.
 */
export class FrameRegistry {
  private readonly entries = new Map<string, { renderer: FrameRenderer; flush: () => void }>()

  register(frameId: string, renderer: FrameRenderer, flush: () => void): () => void {
    const entry = { renderer, flush }
    this.entries.set(frameId, entry)
    return () => {
      if (this.entries.get(frameId) === entry) this.entries.delete(frameId)
    }
  }

  flushAll(): void {
    for (const entry of this.entries.values()) entry.flush()
  }

  renderer(frameId: string): FrameRenderer | null {
    return this.entries.get(frameId)?.renderer ?? null
  }
}

/** A node's box in world coordinates, and its axis-aligned bounds. */
export interface Measured {
  id: string
  box: Box
  bounds: Rect
}

/** The node's own visual rotation (radians, clockwise on screen). Stored rotation is Figma's (counter-clockwise degrees). */
export const visualAngle = (node: CanvasNode | undefined) =>
  node?.rotation ? -node.rotation * DEG : 0

/**
 * A linear map world = R(angle) · diag(sx, sy) · local: rotations and mirrors only. Flips make the
 * diagonal -1 (open-pencil `geometry/scene.ts` `reflections()` walks the parents the same way);
 * with no flips anywhere it is a plain rotation (sx = sy = 1), so unflipped maths is unchanged.
 */
export interface Linear {
  angle: number
  sx: 1 | -1
  sy: 1 | -1
}
export const IDENTITY: Linear = { angle: 0, sx: 1, sy: 1 }

const det = (l: Linear) => l.sx * l.sy

/** a then b: R(a)·Da · R(b)·Db = R(a + det(Da)·b) · Da·Db (a mirror reverses the turn after it). */
export function compose(a: Linear, b: Linear): Linear {
  return {
    angle: a.angle + det(a) * b.angle,
    sx: (a.sx * b.sx) as 1 | -1,
    sy: (a.sy * b.sy) as 1 | -1,
  }
}

/** A world vector in the coordinates of a space with this linear map (its inverse). */
export function toLinear(l: Linear, v: Vec): Vec {
  const r = rotate(v, -l.angle)
  return { x: r.x * l.sx, y: r.y * l.sy }
}

/** A vector of a space with this linear map, in world coordinates. */
export function fromLinear(l: Linear, v: Vec): Vec {
  return rotate({ x: v.x * l.sx, y: v.y * l.sy }, l.angle)
}

const own = (node: CanvasNode): Linear => ({
  angle: 0,
  sx: node.flipX ? -1 : 1,
  sy: node.flipY ? -1 : 1,
})

/**
 * Where a node's own box lives: its parent's content space, turned by its own rotation. Its own
 * flip is not in it (a flip mirrors the content inside the same box), so handles stay on the box.
 */
export function boxLinear(store: DocStore, node: CanvasNode): Linear {
  if (node.type === 'page' || isTopLevel(store, node)) return IDENTITY
  return compose(parentLinear(store, node), { angle: visualAngle(node), sx: 1, sy: 1 })
}

/** The space a container's children's x / y live in: its box, then its own flip. */
export function contentLinear(store: DocStore, node: CanvasNode): Linear {
  if (node.type === 'page') return IDENTITY
  return compose(boxLinear(store, node), own(node))
}

export function parentLinear(store: DocStore, node: CanvasNode): Linear {
  const parent = node.parentId ? store.get(node.parentId) : undefined
  return parent ? contentLinear(store, parent) : IDENTITY
}

/** Rotation of the node's parent space (radians, clockwise on screen); see `parentLinear`. */
export function parentAngle(store: DocStore, node: CanvasNode): number {
  return parentLinear(store, node).angle
}

/** The node's local (0, 0) in world space: its box centre minus half its size in its own axes. */
export function localOrigin(box: Box, lin: Linear): Vec {
  const c = boxCenter(box)
  const h = fromLinear(lin, { x: box.width / 2, y: box.height / 2 })
  return { x: c.x - h.x, y: c.y - h.y }
}

/** A container's content space placed in the world: world = origin + fromLinear(linear, local). */
export interface ContentFrame {
  origin: Vec
  linear: Linear
}

export function contentFrame(
  store: DocStore,
  frames: FrameRegistry,
  id: string,
): ContentFrame | null {
  const node = store.get(id)
  if (!node) return null
  if (node.type === 'page') return { origin: { x: 0, y: 0 }, linear: IDENTITY }
  const m = measureNode(store, frames, id)
  if (!m) return null
  return contentFrameOfBox(store, node, m.box)
}

/** `contentFrame` for a container whose world box is already known (measured or added up). */
export function contentFrameOfBox(store: DocStore, node: CanvasNode, world: Box): ContentFrame {
  if (node.type === 'page') return { origin: { x: 0, y: 0 }, linear: IDENTITY }
  const box = boxLinear(store, node)
  const linear = compose(box, own(node))
  // Content (0, 0) is the box corner the flip moved the local origin to.
  const o = localOrigin(world, box)
  const shift = fromLinear(box, {
    x: node.flipX ? world.width : 0,
    y: node.flipY ? world.height : 0,
  })
  return { origin: { x: o.x + shift.x, y: o.y + shift.y }, linear }
}

export const toContent = (f: ContentFrame, p: Vec): Vec =>
  toLinear(f.linear, { x: p.x - f.origin.x, y: p.y - f.origin.y })
export const fromContent = (f: ContentFrame, v: Vec): Vec => {
  const w = fromLinear(f.linear, v)
  return { x: f.origin.x + w.x, y: f.origin.y + w.y }
}

export const isTopLevel = (store: DocStore, node: CanvasNode | undefined) =>
  !!node?.parentId && store.get(node.parentId)?.type === 'page'

/** Is the node placed by its parent's auto layout (so x/y don't apply)? */
export function inFlowOf(store: DocStore, node: CanvasNode): boolean {
  const parent = node.parentId ? store.get(node.parentId) : undefined
  return isAutoLayout(parent) && node.position !== 'absolute'
}

/**
 * Measure a node in world coordinates. Top-level frames come from the document; anything inside a
 * frame is read from the frame's DOM (so auto layout, hug and fill sizes are exact). Returns null
 * when the frame isn't live (placeholder) or the node isn't rendered (hidden).
 */
export function measureNode(store: DocStore, frames: FrameRegistry, id: string): Measured | null {
  const node = store.get(id)
  if (!node || node.type === 'page') return null
  if (isTopLevel(store, node)) {
    const size = frameSize(node)
    const box: Box = {
      origin: { x: node.x ?? 0, y: node.y ?? 0 },
      width: size.width,
      height: size.height,
      angle: 0,
    }
    return {
      id,
      box,
      bounds: { x: box.origin.x, y: box.origin.y, width: size.width, height: size.height },
    }
  }
  const frameId = store.doc.frameOf(id)
  const frame = frameId ? store.get(frameId) : undefined
  const el = frameId ? frames.renderer(frameId)?.element(id) : null
  if (!frame || !el?.isConnected) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0 && el.offsetParent === null) return null
  const fx = frame.x ?? 0
  const fy = frame.y ?? 0
  const angle = boxLinear(store, node).angle
  if (angle === 0) {
    const box: Box = {
      origin: { x: fx + r.left, y: fy + r.top },
      width: r.width,
      height: r.height,
      angle: 0,
    }
    return {
      id,
      box,
      bounds: { x: box.origin.x, y: box.origin.y, width: r.width, height: r.height },
    }
  }
  // A rotated box's bounds share its centre; its own size is the untransformed layout size.
  const center = { x: fx + r.left + r.width / 2, y: fy + r.top + r.height / 2 }
  // Computed width/height are the untransformed border-box size, with fractions (offsetWidth rounds).
  const style = el.ownerDocument.defaultView?.getComputedStyle(el)
  const w = Number.parseFloat(style?.width ?? '') || el.offsetWidth
  const h = Number.parseFloat(style?.height ?? '') || el.offsetHeight
  const box = boxAround(center, w, h, angle)
  return { id, box, bounds: quadBounds(boxQuad(box)) }
}

/** The deepest node id under a world point inside a live frame (the frame itself if none). */
export function deepestAt(
  store: DocStore,
  frames: FrameRegistry,
  frameId: string,
  world: Vec,
): string {
  const frame = store.get(frameId)
  const doc = frames.renderer(frameId)?.frameDocument
  if (!frame || !doc) return frameId
  const el = doc.elementFromPoint(world.x - (frame.x ?? 0), world.y - (frame.y ?? 0))
  const hit = el?.closest<HTMLElement>('[data-id]')
  return hit?.dataset.id ?? frameId
}
