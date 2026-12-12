import { isAutoLayout } from '@canvas/codec'
import { boxQuad, quadBounds, round2, toLocal } from '@canvas/geometry'
import type { CanvasNode, Layout, NodeProps, Op, Sizing } from '@canvas/schema'
import { newNodeId } from '../../canvas/insert.ts'
import { contentFrameOfBox, measureNode, toContent } from '../../canvas/measure.ts'
import { editLocked } from '../../canvas/selection.ts'
import { applyOps, ensureOnline } from '../../state/actions.ts'
import { type Services, useUi } from '../../state/app.ts'
import { announce } from '../announce.tsx'
import { boxOf } from './align.ts'
import { type Extra, editorFor } from './edit.ts'

/*
 * Adding and removing auto layout (Figma "Add auto layout" Shift+A, open-pencil, FigCraft). Shared
 * by the Auto layout section's + / − and the Shift+A shortcut, so both do the same thing.
 */

const ignore = () => {}

/** What + gives a frame (the panel's default since 2e). */
export const NEW_LAYOUT: Layout = { mode: 'row', gap: 8, align: 'start' }

const mode = (size: Sizing | undefined) =>
  size?.mode ?? (size?.value !== undefined ? 'fixed' : 'hug')

/** Removing auto layout: a Hug size has nothing left to hug, so it becomes Fixed at its size. */
export function fixedHug(services: Services, n: CanvasNode): Partial<NodeProps> {
  const set: Partial<NodeProps> = {}
  // Not on screen yet (never rendered): leave the size alone rather than guess.
  const size = measureNode(services.store, services.frames, n.id)?.box
  if (!size) return set
  for (const axis of ['width', 'height'] as const)
    if (mode(n[axis]) === 'hug')
      set[axis] = { ...n[axis], mode: 'fixed', value: round2(size[axis]) }
  return set
}

/**
 * ...and the children stay where the layout put them (Figma): measured x/y, Fill becomes Fixed
 * (outside a flow it would mean 100%), and the absolute flag no longer means anything.
 */
export const stayPut =
  ({ store, frames }: Services): Extra =>
  (nodes) =>
    nodes.flatMap((frame) => {
      const parentBox = measureNode(store, frames, frame.id)?.box
      if (!parentBox) return []
      return frame.children.flatMap((id): Op[] => {
        const child = store.get(id)
        const box = measureNode(store, frames, id)?.box
        if (!child || !box) return []
        const at = toLocal(parentBox, box.origin)
        const set: Record<string, unknown> = { x: round2(at.x), y: round2(at.y) }
        for (const axis of ['width', 'height'] as const) {
          const m = mode(child[axis])
          // Text keeps hugging its words; a Hug frame without auto layout has nothing to hug.
          if (m === 'fill' || (m === 'hug' && child.type !== 'text'))
            set[axis] = { ...child[axis], mode: 'fixed', value: round2(box[axis]) }
        }
        const unset = child.position === 'absolute' ? { unset: ['position'] } : {}
        return [{ op: 'update', id, set, ...unset } as Op]
      })
    })

export function addAutoLayout(services: Services) {
  return editorFor(services).commit(() => ({ set: { layout: NEW_LAYOUT } }), 'auto layout')
}

export function removeAutoLayout(services: Services) {
  return editorFor(services).commit(
    (n) => ({ unset: ['layout'], set: fixedHug(services, n) }),
    'auto layout',
    stayPut(services),
  )
}

/**
 * Shift+A (Figma "Add auto layout"; open-pencil keyboard/actions.ts `selection.wrapInAutoLayout`):
 * one frame toggles auto layout (open-pencil: on as vertical, or off); anything else — one layer
 * that isn't a frame, or several layers — is wrapped in a new auto-layout frame.
 */
export function shiftA(services: Services): false | undefined {
  const ui = useUi.getState()
  const get = (id: string) => services.store.get(id)
  const nodes = ui.selection.map(get).filter((n): n is CanvasNode => !!n && n.type !== 'page')
  if (nodes.length === 0) return false
  if (!ensureOnline(services)) return
  if (nodes.some((n) => editLocked(get, n.id))) {
    ui.toast({ level: 'info', message: 'Unlock the layers to add auto layout.' })
    return
  }
  if (nodes.length === 1 && nodes[0]?.type === 'frame') {
    const on = isAutoLayout(nodes[0])
    const edit = on
      ? removeAutoLayout(services)
      : editorFor(services).commit(
          () => ({ set: { layout: { ...NEW_LAYOUT, mode: 'column' } } }),
          'auto layout',
        )
    void edit.then(() => announce(on ? 'Auto layout removed' : 'Auto layout added')).catch(ignore)
    return
  }
  void wrapInAutoLayout(services, nodes)
}

type Bounds = { x: number; y: number; width: number; height: number }

/** The smallest gap between neighbours along an axis (negative when they overlap). */
function smallestGap(boxes: readonly Bounds[], axis: 'x' | 'y'): number {
  const size = axis === 'x' ? 'width' : 'height'
  const sorted = [...boxes].sort((a, b) => a[axis] - b[axis])
  let min = Number.POSITIVE_INFINITY
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1] as Bounds
    const b = sorted[i] as Bounds
    min = Math.min(min, b[axis] - (a[axis] + a[size]))
  }
  return min
}

/**
 * The gap that keeps the layers' spacing (break 2g M2; Figma's Add auto layout keeps the space
 * between the layers as the new frame's gap): the mean space between neighbours in layout order,
 * so the first and the last layer stay where they are; whole px, never below 0 (overlaps).
 */
export function measuredGap(sorted: readonly Bounds[], axis: 'x' | 'y'): number {
  if (sorted.length < 2) return 0
  const size = axis === 'x' ? 'width' : 'height'
  let total = 0
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1] as Bounds
    const b = sorted[i] as Bounds
    total += b[axis] - (a[axis] + a[size])
  }
  return Math.max(0, Math.round(total / (sorted.length - 1)))
}

/**
 * Wrap sibling layers in a new auto-layout frame (open-pencil core/editor/structure/
 * auto-layout-wrap.ts): a frame named "Frame" at the selection's bounds, no fill, Hug × Hug,
 * aligned to the start, no padding. Horizontal when the smallest horizontal gap between
 * neighbours is larger than the smallest vertical one (one layer: vertical); children ordered by
 * their centres along the axis, then across it; the frame goes just above the topmost selected
 * layer and is selected. One undo step. The gap is the measured spacing (`measuredGap`), and the
 * layers are measured in the parent's content axes (`contentFrame` / `toContent`, as
 * canvas/structure.ts `wrapOps`), so a flipped or turned parent gets the frame in the right place
 * and the order the user sees (break 2g M1).
 */
export async function wrapInAutoLayout(services: Services, nodes: readonly CanvasNode[]) {
  const ui = useUi.getState()
  const plan = autoLayoutWrapOps(services, nodes)
  if (typeof plan === 'string') {
    ui.toast({ level: 'info', message: plan })
    return
  }
  const done = await applyOps(services, plan.ops, 'Wrap in auto layout')
  if (!done) return
  ui.setSelection([plan.id])
  announce(
    `Wrapped ${nodes.length === 1 ? `“${nodes[0]?.name}”` : `${nodes.length} layers`} in auto layout`,
  )
}

/** The ops for `wrapInAutoLayout` and the new frame's id, or why it can't wrap. */
export function autoLayoutWrapOps(
  services: Services,
  nodes: readonly CanvasNode[],
): { ops: Op[]; id: string } | string {
  const { store } = services
  const parentId = nodes[0]?.parentId
  const parent = parentId ? store.get(parentId) : undefined
  if (!parent || nodes.some((n) => n.parentId !== parentId))
    return 'Select layers in the same frame to wrap them in auto layout.'
  const toPage = parent.type === 'page'
  const parentBox = toPage ? null : boxOf(services, parent.id)
  const measured: { id: string; bounds: Bounds }[] = []
  for (const n of nodes) {
    const box = boxOf(services, n.id)
    if (!box || (!toPage && !parentBox)) return 'Scroll the layers into view, then try again.'
    const space = parentBox ? contentFrameOfBox(store, parent, parentBox) : null
    const local = (p: { x: number; y: number }) => (space ? toContent(space, p) : p)
    measured.push({ id: n.id, bounds: quadBounds(boxQuad(box).map(local)) })
  }
  const all = measured.map((m) => m.bounds)
  const row = all.length > 1 && smallestGap(all, 'x') > smallestGap(all, 'y')
  const [along, across] = row ? (['x', 'y'] as const) : (['y', 'x'] as const)
  const centre = (b: Bounds, axis: 'x' | 'y') => b[axis] + (axis === 'x' ? b.width : b.height) / 2
  const sorted = [...measured].sort(
    (a, b) =>
      centre(a.bounds, along) - centre(b.bounds, along) ||
      centre(a.bounds, across) - centre(b.bounds, across),
  )
  const left = Math.min(...all.map((b) => b.x))
  const top = Math.min(...all.map((b) => b.y))
  const gap = measuredGap(
    sorted.map((m) => m.bounds),
    along,
  )
  // A top-level frame keeps a fixed size: the size the new layout gives it (as Hug would), so
  // with the measured gap nothing is cut off and nothing moves along the axis.
  const sizeAlong = (axis: 'x' | 'y') => (axis === 'x' ? 'width' : 'height')
  const mainSize =
    all.reduce((sum, b) => sum + b[sizeAlong(along)], 0) + gap * Math.max(0, all.length - 1)
  const crossSize = Math.max(...all.map((b) => b[sizeAlong(across)]))
  const width = row ? mainSize : crossSize
  const height = row ? crossSize : mainSize
  const inFlow = isAutoLayout(parent) && nodes.every((n) => n.position !== 'absolute')
  // Just above the topmost selected layer: before the first unselected sibling after it.
  const ids = new Set(nodes.map((n) => n.id))
  const topmost = Math.max(...parent.children.map((id, i) => (ids.has(id) ? i : -1)))
  const beforeId = parent.children.slice(topmost + 1).find((id) => !ids.has(id)) ?? null
  const id = newNodeId()
  const frame: CanvasNode = {
    id,
    type: 'frame',
    name: 'Frame',
    parentId: parent.id,
    children: [],
    layout: { mode: row ? 'row' : 'column', align: 'start', ...(gap > 0 ? { gap } : {}) },
    // Top-level frames keep a fixed size in this editor (as canvas/reparent.ts does on the page).
    width: toPage ? { mode: 'fixed', value: round2(width) } : { mode: 'hug' },
    height: toPage ? { mode: 'fixed', value: round2(height) } : { mode: 'hug' },
    ...(inFlow ? {} : { x: round2(left), y: round2(top) }),
    ...(isAutoLayout(parent) && !inFlow ? { position: 'absolute' as const } : {}),
  }
  const ops: Op[] = [{ op: 'create', node: frame, parentId: parent.id, beforeId }]
  for (const { id: child } of sorted) {
    const node = store.get(child) as CanvasNode
    ops.push({ op: 'move', id: child, parentId: id, beforeId: null })
    // In the new flow the absolute flag means nothing (x/y are ignored there).
    if (node.position === 'absolute')
      ops.push({ op: 'update', id: child, set: {}, unset: ['position'] })
  }
  return { ops, id }
}
