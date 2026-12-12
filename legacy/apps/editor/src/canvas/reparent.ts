import { isAutoLayout } from '@canvas/codec'
import { type Box, DEG, round2 } from '@canvas/geometry'
import { ALLOWED_CHILDREN, type CanvasNode, type Op, type PropKey } from '@canvas/schema'
import type { Services } from '../state/app.ts'
import type { DocStore } from '../state/docStore.ts'
import {
  boxLinear,
  type ContentFrame,
  compose,
  contentFrame,
  contentLinear,
  type FrameRegistry,
  IDENTITY,
  localOrigin,
  measureNode,
  toContent,
} from './measure.ts'

export interface ReparentOptions {
  /** Keep the nodes out of the new parent's auto layout (Ctrl-drag, "ignore auto layout"). */
  absolute?: boolean
  /**
   * The layers as they are in the saved document, when a preview is showing them elsewhere: their
   * props decide the conversion, while positions are measured from what is on screen now.
   */
  original?: ReadonlyMap<string, CanvasNode>
}

/**
 * Ops that move `ids` under `parentId` before `beforeId` (null = last) and keep every node where it
 * is on screen (PLAN 2e, break report phase 1 L4): x/y and rotation are converted into the new
 * parent's space, Fill sizes that would lose their meaning become Fixed at the measured size, and a
 * node entering an auto layout joins its flow unless `absolute` is set.
 *
 * Ids that can't move there (cycles, type rules, the target itself) are skipped; ids whose ancestor
 * is also listed move with that ancestor.
 */
/**
 * A layer's world box: measured from its live frame, or worked out from the document when the frame
 * isn't rendered (parked or far away; break report M7). The fallback adds up x/y along the parents
 * and uses Fixed sizes (100 px otherwise), so it is exact for absolute, unrotated layouts.
 */
function boxOf(store: DocStore, frames: FrameRegistry, id: string): Box | null {
  const measured = measureNode(store, frames, id)?.box
  if (measured) return measured
  const node = store.get(id)
  if (!node || node.type === 'page') return null
  let x = 0
  let y = 0
  for (let cur: CanvasNode | undefined = node; cur && cur.type !== 'page'; ) {
    x += cur.x ?? 0
    y += cur.y ?? 0
    cur = cur.parentId ? store.get(cur.parentId) : undefined
  }
  const size = (axis: 'width' | 'height') => node[axis]?.value ?? 100
  return { origin: { x, y }, width: size('width'), height: size('height'), angle: 0 }
}

export function reparentOps(
  services: Services,
  ids: readonly string[],
  parentId: string,
  beforeId: string | null,
  options: ReparentOptions = {},
): Op[] {
  const { store, frames } = services
  const parent = store.get(parentId)
  if (!parent) return []
  const listed = new Set(ids)
  const movable = ids.filter((id) => {
    const node = store.get(id)
    if (!node || node.type === 'page' || id === parentId || id === beforeId) return false
    if (!ALLOWED_CHILDREN[parent.type].includes(node.type)) return false
    if (store.doc.isAncestor(id, parentId)) return false
    // An ancestor in the list carries this node along.
    for (let p = node.parentId; p; p = store.get(p)?.parentId ?? null)
      if (listed.has(p)) return false
    return true
  })
  if (movable.length === 0) return []

  const toPage = parent.type === 'page'
  const flow = isAutoLayout(parent) && !options.absolute && !toPage
  const parentBox = toPage ? null : boxOf(store, frames, parentId)
  // The new parent's content space (mirrored when it or a parent is flipped). Without a live frame,
  // the document-only box with the parent's own linear map is the best estimate.
  const space: ContentFrame | null = toPage
    ? null
    : (contentFrame(store, frames, parentId) ??
      (parentBox ? { origin: parentBox.origin, linear: contentLinear(store, parent) } : null))
  const ops: Op[] = []
  for (const id of movable) {
    const node = options.original?.get(id) ?? (store.get(id) as CanvasNode)
    ops.push({ op: 'move', id, parentId, beforeId })
    // A new place among the same siblings is only an order change: the layer keeps its props
    // (an absolute child stays absolute; break report 2d/2e M6). Ctrl-drop is the exception.
    if (node.parentId === parentId && !options.absolute) continue
    const measured = { box: boxOf(store, frames, id) }
    const set: Record<string, unknown> = {}
    const unset: PropKey[] = []
    if (flow) {
      if (node.position === 'absolute') unset.push('position')
    } else {
      if (isAutoLayout(parent)) set.position = 'absolute'
      else if (node.position === 'absolute') unset.push('position')
      if (measured.box) {
        const box = measured.box
        const current = store.get(id) ?? node
        // The world map the layer's content is drawn with now: its box, then its own flip.
        const before = compose(boxLinear(store, current), {
          angle: 0,
          sx: node.flipX ? -1 : 1,
          sy: node.flipY ? -1 : 1,
        })
        const target = space?.linear ?? IDENTITY
        // Keep it looking the same: turn it to the same world angle, and when the new parent
        // mirrors differently, flip it so its content isn't mirrored by the move.
        const angle = (box.angle - target.angle) * target.sx * target.sy
        const own = compose(target, { angle, sx: 1, sy: 1 })
        const fx = (before.sx * own.sx) as 1 | -1
        const fy = (before.sy * own.sy) as 1 | -1
        const origin = localOrigin(box, own)
        const local = space ? toContent(space, origin) : origin
        set.x = round2(local.x)
        set.y = round2(local.y)
        const rotation = round2(-angle / DEG)
        if (toPage || Math.abs(rotation) < 0.005) {
          if (node.rotation) unset.push('rotation')
        } else if (rotation !== (node.rotation ?? 0)) set.rotation = rotation
        if (fx < 0 !== !!node.flipX) {
          if (fx < 0) set.flipX = true
          else unset.push('flipX')
        }
        if (fy < 0 !== !!node.flipY) {
          if (fy < 0) set.flipY = true
          else unset.push('flipY')
        }
        // Outside a flow, Fill means "100% of the parent", which would resize the node.
        for (const axis of ['width', 'height'] as const) {
          const size = node[axis]
          const mode = size?.mode ?? (size?.value !== undefined ? 'fixed' : 'hug')
          if (mode === 'fill' || (toPage && mode !== 'fixed')) {
            set[axis] = { ...size, mode: 'fixed', value: round2(measured.box[axis]) }
          }
        }
      }
    }
    if (Object.keys(set).length > 0 || unset.length > 0) {
      ops.push({ op: 'update', id, set, ...(unset.length ? { unset } : {}) } as Op)
    }
  }
  return ops
}
