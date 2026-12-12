import { inFlow } from '@canvas/codec'
import { applyConstraints, type Rect, round2, type Size } from '@canvas/geometry'
import type { CanvasNode, Op } from '@canvas/schema'
import type { DocStore } from '../state/docStore.ts'
import type { FrameRegistry } from './measure.ts'

/** A child that follows its parent's resizes (PLAN 2e constraints), as it was before the resize. */
export interface ConstrainedChild {
  id: string
  rect: Rect
  constraints: NonNullable<CanvasNode['constraints']>
  fixedWidth: boolean
  fixedHeight: boolean
}

/**
 * The children of `parentId` that react to a resize: absolute (not in an auto-layout flow) and with
 * constraints other than left/top. Sizes that aren't Fixed are read from the frame's DOM.
 */
export function constrainedChildren(
  store: DocStore,
  frames: FrameRegistry,
  parentId: string,
): ConstrainedChild[] {
  const parent = store.get(parentId)
  if (!parent || parent.type === 'page') return []
  const out: ConstrainedChild[] = []
  const frameId = store.doc.frameOf(parentId)
  const renderer = frameId ? frames.renderer(frameId) : null
  for (const id of parent.children) {
    const child = store.get(id)
    const c = child?.constraints
    if (!child || !c || inFlow(child, parent)) continue
    if (c.h === 'left' && c.v === 'top') continue
    const el = renderer?.element(id)
    const w = child.width?.mode === 'fixed' ? (child.width.value ?? 0) : (el?.offsetWidth ?? 0)
    const h = child.height?.mode === 'fixed' ? (child.height.value ?? 0) : (el?.offsetHeight ?? 0)
    out.push({
      id,
      rect: { x: child.x ?? 0, y: child.y ?? 0, width: w, height: h },
      constraints: c,
      fixedWidth: child.width?.mode === 'fixed',
      fixedHeight: child.height?.mode === 'fixed',
    })
  }
  return out
}

/** Updates that keep each child where its constraints say after the parent goes from `from` to `to`. */
export function constraintOps(children: readonly ConstrainedChild[], from: Size, to: Size): Op[] {
  if (from.width === to.width && from.height === to.height) return []
  const ops: Op[] = []
  for (const child of children) {
    const next = applyConstraints(child.rect, child.constraints, from, to)
    const set: Record<string, unknown> = {}
    if (next.x !== child.rect.x) set.x = round2(next.x)
    if (next.y !== child.rect.y) set.y = round2(next.y)
    // Stretch and scale change the size, which then has to be Fixed.
    if (next.width !== child.rect.width)
      set.width = { mode: 'fixed', value: round2(Math.max(1, next.width)) }
    if (next.height !== child.rect.height)
      set.height = { mode: 'fixed', value: round2(Math.max(1, next.height)) }
    if (Object.keys(set).length > 0) ops.push({ op: 'update', id: child.id, set } as Op)
  }
  return ops
}
