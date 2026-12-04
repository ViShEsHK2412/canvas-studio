import { isAutoLayout } from '@canvas/codec'
import { boxQuad, DEG, rotate, round2, type Vec } from '@canvas/geometry'
import { ALLOWED_CHILDREN, type CanvasNode, type Op, type PropKey } from '@canvas/schema'
import { cloneOps, documentMeasure, serializeClip, topmostOf } from '../clipboard/format.ts'
import type { Services } from '../state/app.ts'
import { newNodeId } from './insert.ts'
import {
  boxLinear,
  contentFrame,
  isTopLevel,
  localOrigin,
  measureNode,
  toContent,
} from './measure.ts'
import { reparentOps } from './reparent.ts'
import { editLocked } from './selection.ts'

/**
 * Structure commands on the selection (Phase 2g): z-order, frame selection, group / ungroup, flip,
 * duplicate in place (Alt-drag) and paste properties. Each returns the ops for one undo step; the
 * callers in state/actions.ts apply them. Behaviour is ported from open-pencil (MIT):
 * `editor/structure/reorder.ts`, `structure/container-wrap.ts`, `structure/group/ungroup.ts`,
 * `alignment/flip-rotate.ts`, `clipboard/paste/properties.ts`.
 */

type Lookup = (id: string) => CanvasNode | undefined

/** Layers a command may change: not pages, not locked (themselves or through a parent). */
export function editable(get: Lookup, ids: readonly string[]): string[] {
  return topmostOf(get, ids).filter((id) => {
    const node = get(id)
    return !!node && node.type !== 'page' && !editLocked(get, id)
  })
}

// ---------- z-order (open-pencil reorder.ts; Figma Ctrl+] / Ctrl+[ / Ctrl+Alt+] / Ctrl+Alt+[) ----------

export type ZOrder = 'forward' | 'front' | 'backward' | 'back'

/** Children are bottom → top. open-pencil `moveAdjacent`: each selected layer swaps with the
 *  unselected neighbour above (forward) or below (backward); front / back move them all to the end. */
export function reorderChildren(
  children: readonly string[],
  selected: ReadonlySet<string>,
  kind: ZOrder,
): string[] {
  if (kind === 'front')
    return [
      ...children.filter((id) => !selected.has(id)),
      ...children.filter((id) => selected.has(id)),
    ]
  if (kind === 'back')
    return [
      ...children.filter((id) => selected.has(id)),
      ...children.filter((id) => !selected.has(id)),
    ]
  const result = [...children]
  const forward = kind === 'forward'
  const start = forward ? result.length - 2 : 1
  const end = forward ? -1 : result.length
  const step = forward ? -1 : 1
  for (let i = start; i !== end; i += step) {
    const j = i - step
    const current = result[i]
    const neighbour = result[j]
    if (current && neighbour && selected.has(current) && !selected.has(neighbour)) {
      result[i] = neighbour
      result[j] = current
    }
  }
  return result
}

/** `move` ops that turn `from` into `to` (same members): the moved layers, last first. */
export function orderOps(parentId: string, from: readonly string[], to: readonly string[]): Op[] {
  if (from.every((id, i) => id === to[i])) return []
  // Every layer that is out of place relative to the unmoved ones goes before its successor in `to`.
  const keep = longestKept(from, to)
  const ops: Op[] = []
  for (let i = to.length - 1; i >= 0; i--) {
    const id = to[i] as string
    if (keep.has(id)) continue
    ops.push({ op: 'move', id, parentId, beforeId: to[i + 1] ?? null })
  }
  return ops
}

/** The layers that can stay put: the longest run of `to` that is already in order in `from`. */
function longestKept(from: readonly string[], to: readonly string[]): Set<string> {
  const index = new Map(from.map((id, i) => [id, i]))
  const seq = to.map((id) => index.get(id) ?? -1)
  // Longest increasing subsequence (n is a sibling list: O(n²) is fine).
  const len = seq.map(() => 1)
  const prev = seq.map(() => -1)
  for (let i = 0; i < seq.length; i++)
    for (let j = 0; j < i; j++)
      if ((seq[j] as number) < (seq[i] as number) && (len[j] as number) + 1 > (len[i] as number)) {
        len[i] = (len[j] as number) + 1
        prev[i] = j
      }
  let best = 0
  for (let i = 1; i < len.length; i++) if ((len[i] as number) > (len[best] as number)) best = i
  const kept = new Set<string>()
  for (let i = len.length ? best : -1; i >= 0; i = prev[i] as number) kept.add(to[i] as string)
  return kept
}

export function zOrderOps(get: Lookup, ids: readonly string[], kind: ZOrder): Op[] {
  const selected = new Set(editable(get, ids))
  const parents = new Set([...selected].map((id) => get(id)?.parentId).filter((p) => !!p))
  const ops: Op[] = []
  for (const parentId of parents as Set<string>) {
    const parent = get(parentId)
    if (!parent) continue
    const next = reorderChildren(parent.children, selected, kind)
    ops.push(...orderOps(parentId, parent.children, next))
  }
  return ops
}

// ---------- frame selection / group (open-pencil container-wrap.ts `wrapEachParent`) ----------

/** "Frame 3": one more than the highest number used by that name among the parent's children. */
export function nextNumberedName(get: Lookup, parentId: string, base: string): string {
  let n = 0
  const pattern = new RegExp(`^${base} (\\d+)$`)
  for (const id of get(parentId)?.children ?? []) {
    const m = get(id)?.name.match(pattern)
    if (m) n = Math.max(n, Number(m[1]))
  }
  return `${base} ${n + 1}`
}

export type WrapKind = 'frame' | 'group'

/**
 * Wrap the selected layers in a new container per parent, keeping every layer where it is on the
 * canvas (open-pencil `wrapNodes`: bounds of the layers in the parent's axes, no fill, in the
 * topmost wrapped layer's place). Groups are a frame named "Group N" that doesn't clip: canvas
 * studio has no group node yet (a group's box would have to follow its children on every change).
 */
export function wrapOps(
  services: Services,
  ids: readonly string[],
  kind: WrapKind,
): { ops: Op[]; containers: string[]; skipped: number } {
  const { store, frames } = services
  const get = (id: string) => store.get(id)
  const chosen = editable(get, ids)
  const byParent = new Map<string, string[]>()
  for (const id of chosen) {
    const parentId = get(id)?.parentId
    if (!parentId || (editLocked(get, parentId) && get(parentId)?.type !== 'page')) continue
    byParent.set(parentId, [...(byParent.get(parentId) ?? []), id])
  }
  const ops: Op[] = []
  const containers: string[] = []
  let skipped = 0
  for (const [parentId, list] of byParent) {
    const parent = get(parentId)
    if (!parent) continue
    const space = contentFrame(store, frames, parentId)
    const order = parent.children
    const nodes = [...list].sort((a, b) => order.indexOf(a) - order.indexOf(b))
    // Measured where they are now, in the parent's content axes.
    const placed: {
      id: string
      origin: Vec
      box: NonNullable<ReturnType<typeof measureNode>>['box']
    }[] = []
    for (const id of nodes) {
      const node = get(id) as CanvasNode
      const m = measureNode(store, frames, id)
      if (!m || !space) continue
      placed.push({
        id,
        origin: toContent(space, localOrigin(m.box, boxLinear(store, node))),
        box: m.box,
      })
    }
    if (!space || placed.length === 0) {
      skipped += nodes.length
      continue
    }
    const corners = placed.flatMap((p) => boxQuad(p.box).map((q) => toContent(space, q)))
    const x0 = Math.min(...corners.map((c) => c.x))
    const y0 = Math.min(...corners.map((c) => c.y))
    const x1 = Math.max(...corners.map((c) => c.x))
    const y1 = Math.max(...corners.map((c) => c.y))
    const top = placed.at(-1)?.id as string
    const after = order.slice(order.indexOf(top) + 1).find((id) => !list.includes(id)) ?? null
    const flow = isAutoLayout(parent) && parent.type !== 'page'
    const container: CanvasNode = {
      id: newNodeId(),
      type: 'frame',
      name: nextNumberedName(get, parentId, kind === 'group' ? 'Group' : 'Frame'),
      parentId,
      children: [],
      width: { mode: 'fixed', value: round2(Math.max(1, x1 - x0)) },
      height: { mode: 'fixed', value: round2(Math.max(1, y1 - y0)) },
      fills: [],
    }
    if (!flow) {
      container.x = round2(x0)
      container.y = round2(y0)
    }
    if (kind === 'group') container.clip = false
    ops.push({ op: 'create', node: container, parentId, beforeId: after })
    containers.push(container.id)
    for (const p of placed) {
      const node = get(p.id) as CanvasNode
      const set: Record<string, unknown> = {
        x: round2(p.origin.x - x0),
        y: round2(p.origin.y - y0),
      }
      const unset: PropKey[] = []
      if (node.position === 'absolute') unset.push('position')
      // Outside a flow, Fill means "100% of the parent": keep the size it has now.
      for (const axis of ['width', 'height'] as const) {
        const size = node[axis]
        if (size?.mode === 'fill')
          set[axis] = { ...size, mode: 'fixed', value: round2(p.box[axis]) }
      }
      ops.push({ op: 'move', id: p.id, parentId: container.id, beforeId: null })
      ops.push({ op: 'update', id: p.id, set, ...(unset.length ? { unset } : {}) } as Op)
    }
  }
  return { ops, containers, skipped }
}

// ---------- ungroup (open-pencil group/ungroup.ts) ----------

/**
 * Take the selected frames apart: their children go into the parent in the frame's place, where
 * they are on the canvas, and the frame is deleted. A frame whose children can't live in the parent
 * (shapes on the page) stays. Returns the freed children too, which become the selection.
 */
export function ungroupOps(
  services: Services,
  ids: readonly string[],
): { ops: Op[]; freed: string[]; kept: string[] } {
  const get = (id: string) => services.store.get(id)
  const ops: Op[] = []
  const freed: string[] = []
  const kept: string[] = []
  for (const id of editable(get, ids)) {
    const node = get(id)
    const parent = node?.parentId ? get(node.parentId) : undefined
    if (!node || !parent || node.type !== 'frame' || node.children.length === 0) {
      kept.push(id)
      continue
    }
    const fits = node.children.every((c) => {
      const child = get(c)
      return child && ALLOWED_CHILDREN[parent.type].includes(child.type)
    })
    if (!fits || (parent.type !== 'page' && editLocked(get, parent.id))) {
      kept.push(id)
      continue
    }
    const moved = reparentOps(services, node.children, parent.id, node.id)
    ops.push(...moved, { op: 'delete', id })
    freed.push(...node.children)
  }
  return { ops, freed, kept }
}

// ---------- flip (open-pencil alignment/flip-rotate.ts `flipNodes`) ----------

export type FlipAxis = 'horizontal' | 'vertical'

/**
 * Mirror one layer along its parent's x (horizontal) or y (vertical) axis, about its own centre.
 * open-pencil applies the reflection outside the rotation; here the rotation is outside (CSS
 * `rotate() … scale()`), and a reflection outside a turn equals the opposite turn inside it, so
 * the stored rotation changes sign and x / y move to keep the centre still. `size` is the box.
 */
export function flipOp(
  node: CanvasNode,
  size: { width: number; height: number },
  axis: FlipAxis,
  topLevel: boolean,
): Op {
  const key = axis === 'horizontal' ? 'flipX' : 'flipY'
  const set: Record<string, unknown> = {}
  const unset: PropKey[] = []
  if (node[key]) unset.push(key)
  else set[key] = true
  const rotation = node.rotation ?? 0
  if (rotation && !topLevel) {
    set.rotation = round2(-rotation)
    const half = { x: size.width / 2, y: size.height / 2 }
    const c0 = rotate(half, -rotation * DEG)
    const c1 = rotate(half, rotation * DEG)
    if (node.x !== undefined) set.x = round2(node.x + c0.x - c1.x)
    if (node.y !== undefined) set.y = round2(node.y + c0.y - c1.y)
  }
  return { op: 'update', id: node.id, set, ...(unset.length ? { unset } : {}) } as Op
}

export function flipOps(services: Services, ids: readonly string[], axis: FlipAxis): Op[] {
  const { store, frames } = services
  const get = (id: string) => store.get(id)
  return editable(get, ids).flatMap((id) => {
    const node = get(id) as CanvasNode
    const m = measureNode(store, frames, id)
    const size = m
      ? { width: m.box.width, height: m.box.height }
      : { width: node.width?.value ?? 0, height: node.height?.value ?? 0 }
    return [flipOp(node, size, axis, isTopLevel(store, node))]
  })
}

// ---------- Alt-drag duplicate (Figma, Excalidraw `App.duplicate`) ----------

/**
 * Copies of `ids` right above their originals, at the same place (one create per layer and its
 * contents). The drag then moves the copies; the originals stay.
 */
export function duplicateInPlace(
  get: Lookup,
  ids: readonly string[],
): { ops: Op[]; copies: string[] } | null {
  const roots = topmostOf(get, ids).filter((id) => {
    const parentId = get(id)?.parentId
    return parentId && (get(parentId)?.type === 'page' || !editLocked(get, parentId))
  })
  const clip = serializeClip(get, roots, documentMeasure(get))
  if (!clip) return null
  const placements = clip.roots.map((root) => {
    const node = get(root.id) as CanvasNode
    const parent = get(node.parentId as string) as CanvasNode
    const siblings = parent.children
    return {
      parentId: parent.id,
      beforeId: siblings[siblings.indexOf(node.id) + 1] ?? null,
      ...(node.x === undefined ? {} : { x: node.x }),
      ...(node.y === undefined ? {} : { y: node.y }),
    }
  })
  const { ops, rootIds } = cloneOps(clip, placements, newNodeId)
  return rootIds.length ? { ops, copies: rootIds } : null
}

// ---------- copy / paste properties (open-pencil clipboard/paste/properties.ts, Figma) ----------

/** Look only: fills, strokes, effects, opacity, blend (open-pencil APPEARANCE_FIELDS). */
const APPEARANCE = ['fills', 'strokes', 'effects', 'opacity', 'blend'] as const
/** Corners, except on text (Figma text has no corners). */
const CORNERS = ['radius', 'cornerSmoothing'] as const

/**
 * The look of `source` applied to `targets`. Position, size, rotation, name, constraints, content
 * and structure never move; auto layout only frame → frame; type style only text → text.
 */
export function pastePropertiesOps(source: CanvasNode, targets: readonly CanvasNode[]): Op[] {
  return targets.flatMap((target) => {
    const keys: PropKey[] = [...APPEARANCE]
    if (source.type !== 'text' && target.type !== 'text') keys.push(...CORNERS)
    if (source.type === 'frame' && target.type === 'frame') keys.push('layout', 'clip')
    if (source.type === 'text' && target.type === 'text') keys.push('font')
    const set: Record<string, unknown> = {}
    const unset: PropKey[] = []
    for (const key of keys) {
      const value = source[key]
      if (value === undefined) {
        if (target[key] !== undefined) unset.push(key)
      } else if (JSON.stringify(value) !== JSON.stringify(target[key]))
        set[key] = structuredClone(value)
    }
    if (Object.keys(set).length === 0 && unset.length === 0) return []
    return [{ op: 'update', id: target.id, set, ...(unset.length ? { unset } : {}) } as Op]
  })
}
