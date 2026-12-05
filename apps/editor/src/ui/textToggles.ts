import type { Services } from '../state/app.ts'
import { useUi } from '../state/app.ts'
import { sizeStepChange } from '../text/fontSize.ts'
import type { FormatKind } from '../text/runs.ts'
import { editorFor } from './inspector/edit.ts'
import { FORMAT_WHAT, formatChange } from './inspector/textStyle.ts'

/*
 * Ctrl+B / I / U and Ctrl+Shift+X on selected text layers outside typing (Figma: the text
 * shortcuts also style whole selected text layers; break 2g L5). While typing, the text editor's
 * own handler (text/textEdit.ts FORMAT_KEYS) takes these keys, so the registry never sees them.
 */

export type TextToggle = FormatKind

/** Is a text layer selected (the only layers these shortcuts style)? */
export function hasTextSelected(services: Services): boolean {
  return useUi.getState().selection.some((id) => services.store.get(id)?.type === 'text')
}

/** The whole-layer toggle exists (textStyle.ts `formatChange`), so menus and the palette offer it. */
export const TEXT_TOGGLES_READY = true

/**
 * Ctrl+Shift+> / < on selected text layers outside typing (Figma): every selected text layer and
 * each of its sized runs moves by `delta`, in one undo step. False leaves the key alone.
 */
export function stepSelectedTextSize(services: Services, delta: number): boolean {
  if (services.textEdit.active || !hasTextSelected(services)) return false
  // Presses that arrive before the last one is applied add up into one step: each commit reads
  // the document, so two in the same tick would both start from the old size and one would be lost.
  if (pendingDelta === 0) {
    queueMicrotask(() => {
      const total = pendingDelta
      pendingDelta = 0
      if (!total) return
      void editorFor(services)
        .commit((n) => sizeStepChange(n, total), 'font size')
        .catch(() => {})
    })
  }
  pendingDelta += delta
  return true
}
let pendingDelta = 0

/**
 * Toggle a style on every selected text layer, with the same rule as typing (`formatPatch`:
 * on unless every character already has it) applied as a Typography edit, in one undo step.
 * Returns false to leave the key to the browser (no text layer selected, or typing).
 */
export function toggleSelectedText(services: Services, kind: TextToggle): boolean {
  if (services.textEdit.active) return false
  const nodes = useUi
    .getState()
    .selection.map((id) => services.store.get(id))
    .filter((n) => n !== undefined)
  const change = formatChange(nodes, kind)
  if (!change) return false
  void editorFor(services)
    .commit(change, FORMAT_WHAT[kind])
    .catch(() => {})
  return true
}
