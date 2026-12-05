import { isAutoLayout } from '@canvas/codec'
import { type Box, boxQuad, type Rect, toLocal, type Vec } from '@canvas/geometry'
import type { CanvasNode, Op } from '@canvas/schema'
import type { Services } from '../state/app.ts'
import { toParent } from './gestures.ts'
import type { NodeStart } from './interaction.ts'
import {
  type ContentFrame,
  contentFrame,
  fromContent,
  isTopLevel,
  localOrigin,
  measureNode,
  toContent,
} from './measure.ts'
import { lockedDeep } from './selection.ts'

/**
 * Auto-layout drag and drop (PLAN 2d, FEEL.md §6): which container the pointer is over, where in
 * its flow the dragged layers would land, and the preview ops while dragging.
 */

/** Where a drag would drop. `absolute` = outside the target's flow (no auto layout, or Ctrl). */
export interface Drop {
  parentId: string
  beforeId: string | null
  absolute: boolean
}

/** State of a drag that can change the layer tree (nested layers only). */
export interface Structure {
  /** The dragged layers' shared parent. */
  parentId: string
  /** The parent's content space on the canvas (its children's x / y). */
  parentFrame: ContentFrame | null
  /** Its children when the drag started (to tell a real reorder from a no-op). */
  siblings: readonly string[]
  /** Every dragged layer sits in that parent's auto layout. */
  flow: boolean
  /** The accepted target container (null: none under the pointer, so the source parent). */
  target: string | null
  /** A new target waits one more frame and 2px of movement before it is accepted. */
  candidate: { id: string | null; at: Vec } | null
  drop: Drop | null
  /** Insertion bar in world space. */
  bar: [Vec, Vec] | null
  /** The target container's box, outlined. */
  outline: Box | null
  /** The slot the live reflow shows now, to start the sibling slide only when it changes. */
  slot: string | null
  /** Elements given a temporary translate / z-index (cleared when the drag ends). */
  lifted: HTMLElement[]
  /** Ancestors whose clipping is lifted while a layer is dragged outside them, with the old value. */
  unclipped: [HTMLElement, string][]
  /** The pointer is where these layers can't go (a non-frame over empty canvas). */
  blocked: boolean
  /** Running sibling slides; cancelled the moment the slot closes or the drag ends. */
  slides: Animation[]
}

/** Is `id` one of `dragged` or inside one of them? */
export function inDragged(
  get: (id: string) => CanvasNode | undefined,
  dragged: ReadonlySet<string>,
  id: string,
): boolean {
  for (let cur: string | null = id; cur; cur = get(cur)?.parentId ?? null) {
    if (dragged.has(cur)) return true
  }
  return false
}

/**
 * The topmost container (frame) under a world point inside a live top-level frame, skipping the
 * dragged layers, their contents, locked and hidden layers (FEEL.md §6: the target follows the
 * pointer, not the dragged box).
 */
export function containerUnder(
  services: Services,
  frameId: string,
  world: Vec,
  dragged: ReadonlySet<string>,
): string | null {
  const { store, frames } = services
  const get = (id: string) => store.get(id)
  const frame = get(frameId)
  const doc = frames.renderer(frameId)?.frameDocument
  if (!frame || !doc) return null
  const accept = (id: string) => {
    const node = get(id)
    return node?.type === 'frame' && !inDragged(get, dragged, id) && !lockedDeep(get, id)
  }
  const elements = doc.elementsFromPoint(world.x - (frame.x ?? 0), world.y - (frame.y ?? 0))
  for (const el of elements) {
    const id = el.closest<HTMLElement>('[data-id]')?.dataset.id
    if (!id || inDragged(get, dragged, id)) continue
    for (let cur: string | null = id; cur; cur = get(cur)?.parentId ?? null) {
      if (get(cur)?.type === 'page') break
      if (accept(cur)) return cur
    }
  }
  return accept(frameId) ? frameId : null
}

type Axis = 'row' | 'column'

/** The auto-layout main axis of a container (grid fills rows, so it reads as a wrapping row). */
export function mainAxis(node: CanvasNode | undefined): Axis {
  return node?.layout?.mode === 'column' ? 'column' : 'row'
}

/**
 * FEEL.md §6: near the edge of a container that itself sits in an auto layout, the drop goes next
 * to it in its parent instead of inside it. The band is 8 screen px, or a quarter of a small box.
 */
export function edgeRedirect(
  services: Services,
  containerId: string,
  world: Vec,
  zoom: number,
): string {
  const { store, frames } = services
  const node = store.get(containerId)
  const parent = node?.parentId ? store.get(node.parentId) : undefined
  if (!node || !parent || isTopLevel(store, node) || !isAutoLayout(parent)) return containerId
  if (lockedDeep((id) => store.get(id), parent.id)) return containerId
  const box = measureNode(store, frames, containerId)?.box
  if (!box) return containerId
  const local = toLocal(box, world)
  const horizontal = mainAxis(parent) === 'row'
  const along = horizontal ? local.x : local.y
  const size = horizontal ? box.width : box.height
  const band = Math.min(8 / zoom, size / 4)
  return along < band || along > size - band ? parent.id : containerId
}

export interface SlotChild {
  id: string
  /** In the container's own coordinates. */
  rect: Rect
}

/**
 * Index for a drop into a flow (FEEL.md §6): choose the wrap line by cross-axis position, then the
 * midpoint rule on the main axis. The bar sits in the middle of the gap and spans the line.
 * `children` are the flow children in order, without the dragged ones; `content` is the padding box.
 */
export function insertionSlot(
  children: readonly SlotChild[],
  p: Vec,
  axis: Axis,
  gap: number,
  content: Rect,
  reversed = false,
): { index: number; bar: [Vec, Vec] } {
  // A reversed layout (row-reverse / column-reverse) is solved mirrored along the main axis, where
  // document order runs forward again; `point` maps the bar back (research 21 §4.5).
  const s = reversed ? -1 : 1
  const span = (a: number, b: number) => (reversed ? { a: -b, b: -a } : { a, b })
  const main = (r: Rect) => (axis === 'row' ? span(r.x, r.x + r.width) : span(r.y, r.y + r.height))
  const cross = (r: Rect) =>
    axis === 'row' ? { a: r.y, b: r.y + r.height } : { a: r.x, b: r.x + r.width }
  const pm = s * (axis === 'row' ? p.x : p.y)
  const pc = axis === 'row' ? p.y : p.x
  const point = (m: number, c: number): Vec =>
    axis === 'row' ? { x: s * m, y: c } : { x: c, y: s * m }
  const contentMain = main(content)
  const contentCross = cross(content)
  if (children.length === 0) {
    return {
      index: 0,
      bar: [point(contentMain.a, contentCross.a), point(contentMain.a, contentCross.b)],
    }
  }
  // Lines: a child that starts before the previous one on the main axis begins a new line (wrap).
  const lines: { start: number; items: SlotChild[]; a: number; b: number }[] = []
  children.forEach((child, i) => {
    const prev = children[i - 1]
    const c = cross(child.rect)
    const line = lines.at(-1)
    if (!line || (prev && main(child.rect).a < main(prev.rect).a - 0.5)) {
      lines.push({ start: i, items: [child], a: c.a, b: c.b })
    } else {
      line.items.push(child)
      line.a = Math.min(line.a, c.a)
      line.b = Math.max(line.b, c.b)
    }
  })
  let line = lines[0] as (typeof lines)[number]
  let best = Number.POSITIVE_INFINITY
  for (const l of lines) {
    const distance = pc < l.a ? l.a - pc : pc > l.b ? pc - l.b : 0
    if (distance < best) {
      best = distance
      line = l
    }
  }
  let k = line.items.findIndex((c) => {
    const m = main(c.rect)
    return pm < (m.a + m.b) / 2
  })
  if (k < 0) k = line.items.length
  const prev = line.items[k - 1]
  const next = line.items[k]
  let at: number
  if (prev && next) at = (main(prev.rect).b + main(next.rect).a) / 2
  else if (next) at = Math.max(contentMain.a, main(next.rect).a - gap / 2)
  else at = Math.min(contentMain.b, main((prev as SlotChild).rect).b + gap / 2)
  return { index: line.start + k, bar: [point(at, line.a), point(at, line.b)] }
}

/** The drop slot in a container's flow at a world point, with its insertion bar in world space. */
export function slotIn(
  services: Services,
  containerId: string,
  world: Vec,
  dragged: ReadonlySet<string>,
): { beforeId: string | null; bar: [Vec, Vec] | null } {
  const { store, frames } = services
  const container = store.get(containerId)
  const box = container ? measureNode(store, frames, containerId)?.box : null
  const space = container ? contentFrame(store, frames, containerId) : null
  if (!container || !box || !space) return { beforeId: null, bar: null }
  const flow = container.children.filter((id) => {
    const child = store.get(id)
    return child && !dragged.has(id) && !child.hidden && child.position !== 'absolute'
  })
  // Layout boxes, not what's on screen: offsetLeft/Top ignore transforms, so a sibling still
  // sliding to its new place (the reflow animation) is measured where it will be. Measuring the
  // moving box made the slot flip back and forth near a midpoint.
  const frameId = store.doc.frameOf(containerId)
  const renderer = frameId ? frames.renderer(frameId) : null
  const parentEl = renderer?.element(containerId) ?? null
  const children: SlotChild[] = []
  for (const id of flow) {
    const el = renderer?.element(id)
    if (el && parentEl && el.offsetParent === parentEl) {
      children.push({
        id,
        rect: { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight },
      })
      continue
    }
    const m = measureNode(store, frames, id)
    if (!m) continue
    // The box's corners in the container's content space (mirrored there when it is flipped).
    const corners = boxQuad(m.box).map((q) => toContent(space, q))
    const xs = corners.map((q) => q.x)
    const ys = corners.map((q) => q.y)
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    children.push({ id, rect: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y } })
  }
  const [t, r, b, l] = container.layout?.padding ?? [0, 0, 0, 0]
  const content = {
    x: l,
    y: t,
    width: Math.max(0, box.width - l - r),
    height: Math.max(0, box.height - t - b),
  }
  const slot = insertionSlot(
    children,
    toContent(space, world),
    mainAxis(container),
    container.layout?.gap ?? 0,
    content,
    container.layout?.reverse === true && container.layout.mode !== 'grid',
  )
  const toWorld = (v: Vec) => fromContent(space, v)
  // Anchor to the flow child after the slot; at the end, append (absolute siblings keep their order).
  const beforeId = children[slot.index]?.id ?? null
  return { beforeId, bar: [toWorld(slot.bar[0]), toWorld(slot.bar[1])] }
}

const px = (v: number) => Math.round(v)

/**
 * Preview for dragging layers outside their flow: each follows the pointer as an absolute layer in
 * its own parent (so its slot closes). Fill sizes become the measured size so nothing jumps.
 */
export function liftOps(
  starts: readonly NodeStart[],
  parent: ContentFrame | null,
  delta: Vec,
): Op[] {
  return starts.map((n) => {
    const set: Record<string, unknown> = {}
    if (n.flow && parent) {
      // The node's own top-left (not the box's screen corner: a mirrored box counts from the far side).
      const o = localOrigin(n.box, n.boxLinear ?? { angle: n.box.angle, sx: 1, sy: 1 })
      const local = toContent(parent, { x: o.x + delta.x, y: o.y + delta.y })
      set.position = 'absolute'
      set.x = px(local.x)
      set.y = px(local.y)
      set.width = { mode: 'fixed', value: px(n.width) }
      set.height = { mode: 'fixed', value: px(n.height) }
    } else {
      const d = toParent(n, delta)
      set.x = px(n.x + d.x)
      set.y = px(n.y + d.y)
    }
    return { op: 'update', id: n.id, set } as Op
  })
}

/** Would dropping `ids` before `beforeId` in their own parent leave the order as it was? */
export function sameOrder(
  siblings: readonly string[],
  ids: readonly string[],
  beforeId: string | null,
): boolean {
  const moving = new Set(ids)
  const rest = siblings.filter((id) => !moving.has(id))
  const at = beforeId === null ? rest.length : rest.indexOf(beforeId)
  if (at < 0) return false
  const next = [...rest.slice(0, at), ...ids, ...rest.slice(at)]
  return next.every((id, i) => id === siblings[i])
}

/**
 * Keyboard path for auto-layout order (the drag's equivalent): an arrow along the parent's main
 * axis moves the selected flow children one slot earlier (-1) or later (+1). Null when the
 * selection isn't flow children of one auto layout, or the arrow runs across its axis.
 */
export function reorderOps(
  get: (id: string) => CanvasNode | undefined,
  ids: readonly string[],
  dx: number,
  dy: number,
): Op[] | null {
  const nodes = ids.map(get)
  const parentId = nodes[0]?.parentId
  const parent = parentId ? get(parentId) : undefined
  if (!parent || !isAutoLayout(parent)) return null
  if (!nodes.every((n) => n && n.parentId === parentId && n.position !== 'absolute')) return null
  // Reversed: the arrow moves the layer on screen, which is the other way in document order.
  const flip = parent.layout?.reverse && parent.layout.mode !== 'grid' ? -1 : 1
  const step = flip * (mainAxis(parent) === 'row' ? Math.sign(dx) : Math.sign(dy))
  if (step === 0) return null
  const selected = new Set(ids)
  const order = parent.children.filter((id) => selected.has(id))
  // Hidden siblings are skipped, so every press visibly moves the layer (break report L2).
  const flow = parent.children.filter((id) => {
    const n = get(id)
    return selected.has(id) || (n?.position !== 'absolute' && !n?.hidden)
  })
  const first = flow.indexOf(order[0] as string)
  const last = flow.indexOf(order.at(-1) as string)
  let beforeId: string | null
  if (step < 0) {
    const prev = flow
      .slice(0, first)
      .reverse()
      .find((id) => !selected.has(id))
    if (!prev) return []
    beforeId = prev
  } else {
    const after = flow.slice(last + 1).find((id) => !selected.has(id))
    if (!after) return []
    const i = parent.children.indexOf(after)
    beforeId = parent.children.slice(i + 1).find((id) => !selected.has(id)) ?? null
  }
  return order.map((id) => ({ op: 'move', id, parentId: parent.id, beforeId }) as Op)
}
