import type { Op } from '@canvas/schema'
import { describeFailure, type Services, useUi } from '../state/app.ts'
import { guideOps, guideOwners } from './guides.ts'

/** Save a guide gesture as one undo step, showing it at once (like the canvas gestures). */
export function applyGuideOps(services: Services, ops: Op[], label: string): void {
  const { store, connection } = services
  if (ops.length === 0 || !store.setPreview(ops)) {
    store.clearPreview()
    return
  }
  store.commitPending()
  connection
    .run('document.apply', { ops, label })
    .then(() => store.settlePending())
    .catch((error: unknown) => {
      store.clearPreview()
      useUi.getState().toast({ level: 'error', message: describeFailure(error) })
    })
}

/**
 * Delete / Backspace with a guide selected removes it (Penpot guides.cljs: "Del / Backspace …
 * remove the guide"). Returns false when no guide is selected, so the layer delete runs instead.
 */
export function removeSelectedGuide(services: Services): boolean {
  const ui = useUi.getState()
  const sel = ui.guide
  if (!sel) return false
  const owners = guideOwners((id) => services.store.get(id), ui.pageId)
  const owner = owners.find((o) => o.id === sel.ownerId)
  const guide = owner?.guides.find((g) => g.id === sel.guideId)
  ui.setGuide(null)
  if (!guide) return true
  const { ops, label } = guideOps(owners, sel, guide.axis, null, '')
  applyGuideOps(services, ops, label)
  return true
}

/** Set a guide's position from a typed value (owner-relative), one undo step. */
export function setGuideOffset(
  services: Services,
  ownerId: string,
  guideId: string,
  offset: number,
) {
  const owners = guideOwners((id) => services.store.get(id), useUi.getState().pageId)
  const guide = owners.find((o) => o.id === ownerId)?.guides.find((g) => g.id === guideId)
  if (!guide || guide.offset === offset || !Number.isFinite(offset)) return
  const { ops, label } = guideOps(owners, { ownerId, guideId }, guide.axis, { ownerId, offset }, '')
  applyGuideOps(services, ops, label)
}
