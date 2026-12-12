import {
  ALL_LINES,
  type Box,
  boxCenter,
  cullTargets,
  DEG,
  type Handle,
  intersects,
  type Lines,
  layoutGridLines,
  MID_ONLY,
  NO_LINES,
  type Rect,
  resizeBox,
  rotate,
  round2,
  type SnapTarget,
  snapAngle,
  unionRects,
  type Vec,
} from '@canvas/geometry'
import type { CanvasNode, Op } from '@canvas/schema'
import type { Services } from '../state/app.ts'
import { guideOwners, guideSnapLines } from './guides.ts'
import type { NodeStart } from './interaction.ts'
import {
  boxLinear,
  IDENTITY,
  inFlowOf,
  isTopLevel,
  type Linear,
  measureNode,
  parentAngle,
  parentLinear,
  toLinear,
  visualAngle,
} from './measure.ts'
import { editLocked } from './selection.ts'

/**
 * Gesture maths for the canvas (PLAN 2b/2c, FEEL.md §4–5). Positions are written in each node's
 * parent space; live values are rounded to whole pixels (pixel grid), commits to 0.01.
 */

/** Snapshot a node for a gesture. Null if it can't be measured (frame not live). */
export function nodeStart(services: Services, id: string): NodeStart | null {
  const { store, frames } = services
  const node = store.get(id)
  const m = node ? measureNode(store, frames, id) : null
  if (!node || !m) return null
  const own = visualAngle(node)
  const top = isTopLevel(store, node)
  return {
    id,
    name: node.name,
    x: node.x ?? 0,
    y: node.y ?? 0,
    width: m.box.width,
    height: m.box.height,
    angle: top ? 0 : own,
    parentAngle: top ? 0 : parentLinear(store, node).angle,
    parentLinear: parentLinear(store, node),
    boxLinear: boxLinear(store, node),
    world: m.bounds,
    box: m.box,
    flow: !isTopLevel(store, node) && inFlowOf(store, node),
    text: node.type === 'text',
  }
}

/** The selection without nodes inside other selected nodes (moving a parent moves its children). */
export function topmost(services: Services, ids: readonly string[]): string[] {
  const set = new Set(ids)
  return ids.filter((id) => {
    let parent = services.store.get(id)?.parentId
    while (parent) {
      if (set.has(parent)) return false
      parent = services.store.get(parent)?.parentId ?? null
    }
    return true
  })
}

/**
 * Snap targets for moving `ids` (FEEL.md §4): siblings + parent box + parent padding box, or the
 * other top-level frames on the page; only near the viewport, capped.
 */
export function snapTargets(
  services: Services,
  ids: readonly string[],
  pageId: string | null,
  view: Rect,
): SnapTarget[] {
  const { store, frames } = services
  const moving = new Set(ids)
  const parents = new Set(ids.map((id) => store.get(id)?.parentId ?? null))
  if (parents.size !== 1) return []
  const parentId = [...parents][0] ?? null
  const parent = parentId ? store.get(parentId) : undefined
  if (!parent) return []
  const out: SnapTarget[] = []
  const pageLevel = parent.type === 'page'
  if (pageLevel && parent.id !== pageId) return []
  for (const childId of parent.children) {
    if (moving.has(childId)) continue
    const child = store.get(childId)
    if (!child || child.hidden) continue
    const m = measureNode(store, frames, childId)
    if (m) out.push({ rect: m.bounds, tier: pageLevel ? 5 : 2 })
  }
  if (!pageLevel) {
    const m = measureNode(store, frames, parent.id)
    if (m && m.box.angle === 0) {
      out.push({ rect: m.bounds, tier: 2 })
      // The parent's layout guides, hidden ones too (Figma; open-pencil explicit-targets.ts
      // `layoutGuideTargets`): every section start and end, or every grid line (tier 0).
      for (const grid of parent.layoutGrids ?? []) {
        for (const l of layoutGridLines(m.bounds, grid)) {
          const b = m.bounds
          out.push({
            line:
              l.axis === 'x'
                ? { axis: 'x', pos: b.x + l.pos, from: b.y, to: b.y + b.height }
                : { axis: 'y', pos: b.y + l.pos, from: b.x, to: b.x + b.width },
            tier: 0,
          })
        }
      }
      const p = parent.layout?.padding
      if (p?.some((v) => v > 0)) {
        const [top, right, bottom, left] = p
        out.push({
          rect: {
            x: m.bounds.x + left,
            y: m.bounds.y + top,
            width: Math.max(0, m.bounds.width - left - right),
            height: Math.max(0, m.bounds.height - top - bottom),
          },
          tier: 1,
        })
      }
    }
  }
  // Ruler guides: the page's snap everything, a top-level frame's only its own layers (tier 0).
  if (pageId)
    for (const line of guideSnapLines(
      guideOwners((id) => store.get(id), pageId),
      pageId,
      parent.id,
    ))
      out.push({ line, tier: 0 })
  // Viewport plus one screen on every side.
  const area = {
    x: view.x - view.width,
    y: view.y - view.height,
    width: view.width * 3,
    height: view.height * 3,
  }
  return cullTargets(out, area)
}

const px = (v: number) => Math.round(v)

/** The parent's space of a gesture node (a plain rotation unless a flipped layer mirrors it). */
const parentSpace = (n: NodeStart): Linear =>
  n.parentLinear ?? { ...IDENTITY, angle: n.parentAngle }

/** A world delta in the node's parent space (where its x / y live). */
export const toParent = (n: NodeStart, d: Vec): Vec => toLinear(parentSpace(n), d)

/** Move: the full delta from the press, with axis lock (Shift) and snapping (unless Ctrl). */
export function moveOps(
  nodes: readonly NodeStart[],
  union: Rect,
  delta: Vec,
  opts: {
    axisLock: boolean
    snap: ((moving: Rect, lines: { x: Lines; y: Lines }) => Vec) | null
    centersOnly: boolean
  },
): { ops: Op[]; delta: Vec } {
  let d = { ...delta }
  let lines = {
    x: opts.centersOnly ? MID_ONLY : ALL_LINES,
    y: opts.centersOnly ? MID_ONLY : ALL_LINES,
  }
  if (opts.axisLock) {
    if (Math.abs(d.x) >= Math.abs(d.y)) {
      d = { x: d.x, y: 0 }
      lines = { ...lines, y: NO_LINES }
    } else {
      d = { x: 0, y: d.y }
      lines = { ...lines, x: NO_LINES }
    }
  }
  if (opts.snap) {
    const s = opts.snap({ ...union, x: union.x + d.x, y: union.y + d.y }, lines)
    d = { x: d.x + s.x, y: d.y + s.y }
  }
  const ops: Op[] = nodes
    .filter((n) => !n.flow)
    .map((n) => {
      const p = toParent(n, d)
      return { op: 'update', id: n.id, set: { x: px(n.x + p.x), y: px(n.y + p.y) } }
    })
  return { ops, delta: d }
}

function sizing(current: CanvasNode['width'], value: number) {
  return { ...(current ?? {}), mode: 'fixed' as const, value: px(Math.max(1, value)) }
}

/**
 * Resize one node in its own axes (works rotated), or several unrotated nodes inside their union box.
 * Dragged axes become Fixed; an e/w drag on text keeps its auto height (FEEL.md §5).
 */
export function resizeOps(
  services: Services,
  nodes: readonly NodeStart[],
  union: Rect,
  handle: Handle,
  delta: Vec,
  opts: {
    aspect: boolean
    fromCenter: boolean
    snap: ((moving: Rect, lines: { x: Lines; y: Lines }) => Vec) | null
  },
): Op[] {
  const hx = handle.includes('e') || handle.includes('w')
  const hy = handle.includes('n') || handle.includes('s')
  const changesW = hx || opts.aspect
  const changesH = hy || opts.aspect
  const lines = {
    x: handle.includes('w')
      ? { start: true, mid: false, end: false }
      : handle.includes('e')
        ? { start: false, mid: false, end: true }
        : NO_LINES,
    y: handle.includes('n')
      ? { start: true, mid: false, end: false }
      : handle.includes('s')
        ? { start: false, mid: false, end: true }
        : NO_LINES,
  }
  const canSnap = opts.snap && !opts.aspect && !opts.fromCenter

  if (nodes.length === 1) {
    const n = nodes[0] as NodeStart
    const node = services.store.get(n.id)
    if (!node) return []
    // The box's own axes on screen; a mirrored box (flipped parent) runs its local axes backwards.
    const total = n.boxLinear?.angle ?? n.parentAngle + n.angle
    const mirror = n.boxLinear ?? IDENTITY
    let local = rotate(delta, -total)
    const start = { x: 0, y: 0, width: n.width, height: n.height }
    let r = resizeBox(start, handle, local.x, local.y, opts)
    if (canSnap && total === 0 && opts.snap) {
      const s = opts.snap(
        { x: n.world.x + r.x, y: n.world.y + r.y, width: r.width, height: r.height },
        lines,
      )
      if (s.x || s.y) {
        local = { x: local.x + s.x, y: local.y + s.y }
        r = resizeBox(start, handle, local.x, local.y, opts)
      }
    }
    const width = px(r.width)
    const height = px(r.height)
    const set: Record<string, unknown> = {}
    if (!n.flow) {
      // The new box in screen-box axes, back in the node's own axes (mirrored axes count from the
      // far side), then turned into the parent's space by the node's own rotation.
      const lx = mirror.sx < 0 ? n.width - r.x - r.width : r.x
      const ly = mirror.sy < 0 ? n.height - r.y - r.height : r.y
      const o = rotate({ x: lx, y: ly }, n.angle)
      set.x = px(n.x + o.x)
      set.y = px(n.y + o.y)
    }
    const textWidthOnly = n.text && hx && !hy && !opts.aspect
    if (changesW) set.width = sizing(node.width, width)
    if (changesH && !textWidthOnly) set.height = sizing(node.height, height)
    if (textWidthOnly && node.height?.mode !== 'fixed')
      set.height = { ...(node.height ?? {}), mode: 'hug' }
    return [{ op: 'update', id: n.id, set }]
  }

  // Several nodes: scale each inside the union box.
  let r = resizeBox(union, handle, delta.x, delta.y, opts)
  if (canSnap && opts.snap) {
    const s = opts.snap(r, lines)
    if (s.x || s.y) r = resizeBox(union, handle, delta.x + s.x, delta.y + s.y, opts)
  }
  const sx = r.width / union.width
  const sy = r.height / union.height
  const ops: Op[] = []
  for (const n of nodes) {
    const node = services.store.get(n.id)
    if (!node || n.flow) continue
    const relX = r.flipX ? union.x + union.width - (n.world.x + n.world.width) : n.world.x - union.x
    const relY = r.flipY
      ? union.y + union.height - (n.world.y + n.world.height)
      : n.world.y - union.y
    const nx = r.x + relX * sx
    const ny = r.y + relY * sy
    const set: Record<string, unknown> = {
      x: px(n.x + (nx - n.world.x)),
      y: px(n.y + (ny - n.world.y)),
    }
    if (sx !== 1) set.width = sizing(node.width, n.width * sx)
    if (sy !== 1) set.height = sizing(node.height, n.height * sy)
    ops.push({ op: 'update', id: n.id, set })
  }
  return ops
}

/**
 * Rotate about the centre (FEEL.md §5). Stored rotation is counter-clockwise degrees (Figma);
 * the box pivots on its top-left, so x/y move to keep the centre still. Shift snaps to 15°.
 */
export function rotateOps(
  n: NodeStart,
  center: Vec,
  start: Vec,
  now: Vec,
  step: boolean,
): { ops: Op[]; degrees: number } {
  const a0 = Math.atan2(start.y - center.y, start.x - center.x)
  const a1 = Math.atan2(now.y - center.y, now.x - center.x)
  // Behind a mirrored parent the stored turn runs the other way to the pointer.
  const p = parentSpace(n)
  let visual = n.angle + p.sx * p.sy * (a1 - a0)
  // Stored value, counter-clockwise degrees in (-180, 180].
  let degrees = -visual / DEG
  degrees = ((((degrees + 180) % 360) + 360) % 360) - 180
  if (step) degrees = snapAngle(degrees * DEG) / DEG
  degrees = round2(degrees === -180 ? 180 : degrees)
  visual = -degrees * DEG
  // Centre in parent space stays where it was.
  const half = { x: n.width / 2, y: n.height / 2 }
  const c0 = rotate(half, n.angle)
  const c1 = rotate(half, visual)
  return {
    ops: [
      {
        op: 'update',
        id: n.id,
        set: { rotation: degrees, x: round2(n.x + c0.x - c1.x), y: round2(n.y + c0.y - c1.y) },
      },
    ],
    degrees,
  }
}

export const centerOf = (n: NodeStart) => boxCenter(n.box)

/**
 * Marquee hits (FEEL.md §3). On the page: top-level frames it touches, but frames with children
 * must be fully enclosed. Inside a frame: the frame's direct children it touches. Alt: enclose only.
 */
export function marqueeHits(
  services: Services,
  scope: string,
  rect: Rect,
  encloseOnly: boolean,
): string[] {
  const { store, frames } = services
  const container = store.get(scope)
  if (!container) return []
  const pageLevel = container.type === 'page'
  const out: string[] = []
  for (const id of container.children) {
    const node = store.get(id)
    if (!node || node.hidden || node.locked) continue
    const m = measureNode(store, frames, id)
    if (!m) continue
    const b = m.bounds
    const enclosed =
      b.x >= rect.x &&
      b.y >= rect.y &&
      b.x + b.width <= rect.x + rect.width &&
      b.y + b.height <= rect.y + rect.height
    const mustEnclose = encloseOnly || (pageLevel && node.children.length > 0)
    if (mustEnclose ? enclosed : intersects(rect, b)) out.push(id)
  }
  return out
}

/** Union of measured bounds, or null if nothing measures. */
export function boundsOf(services: Services, ids: readonly string[]): Rect | null {
  return unionRects(
    ids
      .map((id) => measureNode(services.store, services.frames, id)?.bounds)
      .filter((r): r is Rect => !!r),
  )
}

/** Is this node movable by dragging (not a page, not locked, not placed by auto layout)? */
/** Can this layer be dragged (unlocked; auto-layout children drag to a new slot, 2d)? */
export function movable(services: Services, id: string): boolean {
  const node = services.store.get(id)
  return !!node && node.type !== 'page' && !editLocked((i) => services.store.get(i), id)
}

/** Does this layer have its own x/y (movable and not placed by an auto layout)? Nudges and group resize. */
export function placeable(services: Services, id: string): boolean {
  const node = services.store.get(id)
  if (!node || !movable(services, id)) return false
  return isTopLevel(services.store, node) || !inFlowOf(services.store, node)
}

/** Can this node be rotated by hand (nested, absolute, unlocked)? Top-level frames don't rotate. */
export function rotatable(services: Services, id: string): boolean {
  const node = services.store.get(id)
  if (!node || editLocked((i) => services.store.get(i), id) || isTopLevel(services.store, node))
    return false
  return !inFlowOf(services.store, node)
}

/** World box of the current selection: the node's own box, or the union of several. */
export function selectionBox(services: Services, ids: readonly string[]): Box | null {
  if (ids.length === 0) return null
  if (ids.length === 1)
    return measureNode(services.store, services.frames, ids[0] as string)?.box ?? null
  const u = boundsOf(services, ids)
  return u ? { origin: { x: u.x, y: u.y }, width: u.width, height: u.height, angle: 0 } : null
}

/** Server limit for an undo label. */
export const LABEL_MAX = 120

/** "Move Card", "Resize 3 layers": names are shortened so the label always fits. */
export function gestureLabel(verb: string, names: readonly string[]): string {
  if (names.length !== 1) return `${verb} ${names.length} layers`
  const room = LABEL_MAX - verb.length - 1
  // Cut by code point, so an emoji is never split in half (break report 2d/2e L7).
  // The limit counts UTF-16 units (string length), so whole code points are added until it's full.
  const full = names[0] as string
  if (full.length <= room) return `${verb} ${full}`
  let name = ''
  for (const ch of full) {
    if (name.length + ch.length > room - 1) break
    name += ch
  }
  return `${verb} ${name}…`
}

export { parentAngle }
