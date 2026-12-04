import { frameSize, isAutoLayout } from '@canvas/codec'
import {
  type Box,
  boxAround,
  boxQuad,
  DEG,
  quadBounds,
  type Rect,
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

/** Sum of the visual rotations of the node's ancestors below its top-level frame. */
export function parentAngle(store: DocStore, node: CanvasNode): number {
  let angle = 0
  let parent = node.parentId ? store.get(node.parentId) : undefined
  while (parent && parent.type !== 'page') {
    const grand = parent.parentId ? store.get(parent.parentId) : undefined
    if (grand?.type === 'page') break // top-level frames never rotate
    angle += visualAngle(parent)
    parent = grand
  }
  return angle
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
  const angle = parentAngle(store, node) + visualAngle(node)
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
