import { isAutoLayout } from '@canvas/codec'
import {
  type Box,
  boxAround,
  boxQuad,
  quadBounds,
  type Rect,
  rotate,
  round2,
  toLocal,
  type Vec,
} from '@canvas/geometry'
import { type CanvasNode, isSpread, type Layout, type Op } from '@canvas/schema'
import {
  boxLinear,
  contentFrameOfBox,
  fromContent,
  isTopLevel,
  measureNode,
  parentLinear,
  toLinear,
} from '../../canvas/measure.ts'
import { editLocked } from '../../canvas/selection.ts'
import { applyOps } from '../../state/actions.ts'
import { type Services, useUi } from '../../state/app.ts'
import { announce } from '../announce.tsx'

/*
 * Align and distribute (Figma "Adjust alignment…", open-pencil core/editor/alignment.ts, Penpot
 * menus/align.cljs + common/geom/align.cljc). One layer aligns to its parent (Figma; Penpot
 * `align-to-parent`, in the parent's own space); several align to the box around them.
 * Distribute spaces three or more layers evenly between the two outermost ones. Layers that auto
 * layout places can't move: aligning one of them sets its parent's alignment instead (Figma: "if you
 * select a layer in an auto layout frame, the alignment options change the frame's alignment").
 */

export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
export type DistributeAxis = 'horizontal' | 'vertical'

/** How far each box moves so its `edge` lines up with the same edge of `target`. */
export function alignDeltas(boxes: readonly Rect[], target: Rect, edge: AlignEdge): Vec[] {
  return boxes.map((b) => {
    switch (edge) {
      case 'left':
        return { x: target.x - b.x, y: 0 }
      case 'right':
        return { x: target.x + target.width - (b.x + b.width), y: 0 }
      case 'hcenter':
        return { x: target.x + target.width / 2 - (b.x + b.width / 2), y: 0 }
      case 'top':
        return { x: 0, y: target.y - b.y }
      case 'bottom':
        return { x: 0, y: target.y + target.height - (b.y + b.height) }
      default:
        return { x: 0, y: target.y + target.height / 2 - (b.y + b.height / 2) }
    }
  })
}

/**
 * Equal gaps between neighbours along the axis (open-pencil core/editor/alignment.ts
 * `distributeNodes`): the boxes are ordered by their leading edge, the first and the last stay put,
 * and `gap = (lastEnd − firstStart − Σsize) / (n − 1)`. Fewer than three boxes: no deltas.
 */
export function distributeDeltas(boxes: readonly Rect[], axis: DistributeAxis): Vec[] {
  const zero = boxes.map(() => ({ x: 0, y: 0 }))
  if (boxes.length < 3) return zero
  const [pos, size] = axis === 'horizontal' ? (['x', 'width'] as const) : (['y', 'height'] as const)
  const order = boxes
    .map((_b, i) => i)
    .sort((a, b) => {
      const A = boxes[a] as Rect
      const B = boxes[b] as Rect
      return A[pos] - B[pos] || a - b
    })
  const first = boxes[order[0] as number] as Rect
  const last = boxes[order.at(-1) as number] as Rect
  const start = first[pos]
  const end = last[pos] + last[size]
  const total = boxes.reduce((sum, b) => sum + b[size], 0)
  const gap = (end - start - total) / (boxes.length - 1)
  let at = start
  for (const i of order) {
    const b = boxes[i] as Rect
    ;(zero[i] as Vec)[axis === 'horizontal' ? 'x' : 'y'] = at - b[pos]
    at += b[size] + gap
  }
  return zero
}

// ---------------------------------------------------------------- the document side

/**
 * A layer's world box: measured live, or placed from the document through its parents' content
 * spaces (rotations and flips, as canvas/measure.ts `contentFrame` does) when its frame isn't live.
 */
export function boxOf(services: Services, id: string): Box | null {
  const measured = measureNode(services.store, services.frames, id)?.box
  if (measured) return measured
  const { store } = services
  const node = store.get(id)
  if (!node || node.type === 'page') return null
  const parent = node.parentId ? store.get(node.parentId) : undefined
  const parentBox = parent && parent.type !== 'page' ? boxOf(services, parent.id) : null
  if (parent && parent.type !== 'page' && !parentBox) return null
  const space = parent && parentBox ? contentFrameOfBox(store, parent, parentBox) : null
  const width = node.width?.value ?? 100
  const height = node.height?.value ?? 100
  // CSS turns a layer about its centre (codec css.ts), so the centre is where x / y put it.
  const local = { x: (node.x ?? 0) + width / 2, y: (node.y ?? 0) + height / 2 }
  const center = space ? fromContent(space, local) : local
  return boxAround(center, width, height, boxLinear(store, node).angle)
}

const parentOf = (services: Services, n: CanvasNode) =>
  n.parentId ? services.store.get(n.parentId) : undefined

/** Placed by its parent's auto layout, so x/y don't apply. */
export const placedByLayout = (services: Services, n: CanvasNode) =>
  !isTopLevel(services.store, n) && isAutoLayout(parentOf(services, n)) && n.position !== 'absolute'

/** Where the selection stands for aligning; `reason` says why a button can't be used. */
export interface AlignPlan {
  /** Layers that move (free, unlocked, measurable). */
  movers: CanvasNode[]
  /** All placed by one auto layout: the buttons set that frame's alignment. */
  layoutParent: CanvasNode | null
  /** Why aligning can't be used, or null. */
  alignReason: string | null
  /** Why distributing can't be used, or null. */
  distributeReason: string | null
}

export function planAlign(services: Services, nodes: readonly CanvasNode[]): AlignPlan {
  const get = (id: string) => services.store.get(id)
  const free = nodes.filter((n) => !editLocked(get, n.id))
  const movers = free.filter((n) => !placedByLayout(services, n))
  const placed = free.filter((n) => placedByLayout(services, n))
  const parents = new Set(placed.map((n) => n.parentId))
  const layoutParent =
    movers.length === 0 && placed.length > 0 && parents.size === 1
      ? (parentOf(services, placed[0] as CanvasNode) ?? null)
      : null
  let alignReason: string | null = null
  if (free.length === 0) alignReason = 'the selection is locked'
  else if (layoutParent) alignReason = null
  // Review 2g #1: say the next step, not only why.
  else if (movers.length === 0)
    alignReason =
      'auto layout places these layers. Select layers in one auto layout frame, or turn on Ignore auto layout'
  else if (nodes.length === 1 && movers.length === 1 && isTopLevel(services.store, movers[0]))
    alignReason = 'select a layer inside a frame, or two or more layers'
  // open-pencil `distributeNodes`: three or more, and every one positionable (not placed by auto
  // layout); Penpot `can-distribute?`: count ≥ 3.
  let distributeReason: string | null = null
  if (nodes.length < 3) distributeReason = 'select three or more layers'
  else if (placed.length > 0)
    distributeReason =
      'auto layout places some of these layers. Turn on Ignore auto layout for them, or select free layers'
  else if (movers.length < 3) distributeReason = 'the selection is locked'
  return { movers, layoutParent, alignReason, distributeReason }
}

interface Measured {
  node: CanvasNode
  /** Bounds in the shared space. */
  bounds: Rect
  /** Turns a move in the shared space into a move of the layer's own x/y. */
  toOwn: (d: Vec) => Vec
}

/**
 * Measures the movers in one space: their common parent's box axes when they share one (so a
 * rotated parent aligns along its own axes, as Figma does; Penpot `align-to-parent`), otherwise
 * world coordinates. The box axes are what the user sees: a flipped parent's content runs the
 * other way, so "left" stays the visual left (break 2g H2). A move in that space becomes a world
 * move, then a move of the layer's own x / y through its parent's linear map, flips included
 * (canvas/nudge.ts does the same with `toLinear(parentLinear(…))`).
 */
function measureAll(services: Services, movers: readonly CanvasNode[]) {
  const { store } = services
  const parentIds = new Set(movers.map((n) => n.parentId))
  const shared = parentIds.size === 1 ? parentOf(services, movers[0] as CanvasNode) : undefined
  const sharedBox = shared && shared.type !== 'page' ? boxOf(services, shared.id) : null
  const space = (p: Vec) => (sharedBox ? toLocal(sharedBox, p) : p)
  const items: Measured[] = []
  for (const node of movers) {
    const box = boxOf(services, node.id)
    if (!box) continue
    const own = parentLinear(store, node)
    const toOwn = (d: Vec) => toLinear(own, sharedBox ? rotate(d, sharedBox.angle) : d)
    items.push({ node, bounds: quadBounds(boxQuad(box).map(space)), toOwn })
  }
  return { items, sharedBox }
}

function moveOps(items: readonly Measured[], deltas: readonly Vec[]): Op[] {
  const ops: Op[] = []
  items.forEach((item, i) => {
    const d = item.toOwn(deltas[i] as Vec)
    if (Math.abs(d.x) < 0.005 && Math.abs(d.y) < 0.005) return
    const x = round2((item.node.x ?? 0) + d.x)
    const y = round2((item.node.y ?? 0) + d.y)
    ops.push({ op: 'update', id: item.node.id, set: { x, y } })
  })
  return ops
}

/** Align and justify values an edge sets on an auto layout (Figma: the frame's alignment). */
export function layoutAlignment(layout: Layout, edge: AlignEdge): Layout | null {
  const horizontal = edge === 'left' || edge === 'hcenter' || edge === 'right'
  const value =
    edge === 'left' || edge === 'top'
      ? 'start'
      : edge === 'right' || edge === 'bottom'
        ? 'end'
        : 'center'
  // Row and grid run horizontally: x is the main axis (justify); a column runs down.
  const main = layout.mode === 'column' ? !horizontal : horizontal
  if (main) {
    // A spread gap (between / around / evenly) owns the main axis, as in the 3×3 pad.
    if (isSpread(layout.justify)) return null
    // Reversed (Penpot row-reverse): flex start is the right / bottom edge.
    const flex =
      layout.reverse && layout.mode !== 'grid'
        ? value === 'start'
          ? 'end'
          : value === 'end'
            ? 'start'
            : value
        : value
    return layout.justify === flex ? null : { ...layout, justify: flex }
  }
  return layout.align === value ? null : { ...layout, align: value }
}

/** The ops that align the selection, or null when there is nothing to do. */
export function alignOps(services: Services, nodes: readonly CanvasNode[], edge: AlignEdge): Op[] {
  const plan = planAlign(services, nodes)
  if (plan.alignReason) return []
  if (plan.layoutParent) {
    const parent = plan.layoutParent
    const next = parent.layout ? layoutAlignment(parent.layout, edge) : null
    return next ? [{ op: 'update', id: parent.id, set: { layout: next } }] : []
  }
  const { items, sharedBox } = measureAll(services, plan.movers)
  if (items.length === 0) return []
  let target: Rect
  if (nodes.length === 1 && items.length === 1) {
    // One layer: its parent frame (Figma). In the parent's box axes that is 0,0 → its size, so
    // the layer always lands inside it.
    if (!sharedBox) return []
    target = { x: 0, y: 0, width: sharedBox.width, height: sharedBox.height }
  } else {
    const all = items.map((i) => i.bounds)
    const x = Math.min(...all.map((b) => b.x))
    const y = Math.min(...all.map((b) => b.y))
    const right = Math.max(...all.map((b) => b.x + b.width))
    const bottom = Math.max(...all.map((b) => b.y + b.height))
    target = { x, y, width: right - x, height: bottom - y }
  }
  return moveOps(
    items,
    alignDeltas(
      items.map((i) => i.bounds),
      target,
      edge,
    ),
  )
}

export function distributeOps(
  services: Services,
  nodes: readonly CanvasNode[],
  axis: DistributeAxis,
): Op[] {
  const plan = planAlign(services, nodes)
  if (plan.distributeReason) return []
  const { items } = measureAll(services, plan.movers)
  return moveOps(
    items,
    distributeDeltas(
      items.map((i) => i.bounds),
      axis,
    ),
  )
}

const selectedNodes = (services: Services) =>
  useUi
    .getState()
    .selection.map((id) => services.store.get(id))
    .filter((n): n is CanvasNode => !!n && n.type !== 'page')

/** Shared by the panel buttons and Alt+A/D/W/S/H/V (Figma), so both give the same feedback. */
export async function runAlign(services: Services, edge: AlignEdge): Promise<void> {
  const nodes = selectedNodes(services)
  if (nodes.length === 0) return
  const { alignReason } = planAlign(services, nodes)
  if (alignReason) {
    useUi.getState().toast({ level: 'info', message: `Can’t align: ${alignReason}.` })
    return
  }
  const ops = alignOps(services, nodes, edge)
  if (ops.length === 0) {
    announce('Already aligned')
    return
  }
  if (await applyOps(services, ops, ALIGN_NAMES[edge])) announce(ALIGN_NAMES[edge])
}

export async function runDistribute(services: Services, axis: DistributeAxis): Promise<void> {
  const nodes = selectedNodes(services)
  if (nodes.length === 0) return
  const { distributeReason } = planAlign(services, nodes)
  if (distributeReason) {
    useUi.getState().toast({ level: 'info', message: `Can’t distribute: ${distributeReason}.` })
    return
  }
  const ops = distributeOps(services, nodes, axis)
  if (ops.length === 0) {
    announce('Already evenly spaced')
    return
  }
  if (await applyOps(services, ops, DISTRIBUTE_NAMES[axis])) announce(DISTRIBUTE_NAMES[axis])
}

/** Which way an align button moves layers, for its undo label. */
// Penpot en.po labels ("Align left", "Align horizontal center", …).
export const ALIGN_NAMES: Record<AlignEdge, string> = {
  left: 'Align left',
  hcenter: 'Align horizontal center',
  right: 'Align right',
  top: 'Align top',
  vcenter: 'Align vertical center',
  bottom: 'Align bottom',
}
export const DISTRIBUTE_NAMES: Record<DistributeAxis, string> = {
  horizontal: 'Distribute horizontal spacing',
  vertical: 'Distribute vertical spacing',
}
