/**
 * Font size steps from the keyboard.
 *
 * - Ctrl+Shift+> / Ctrl+Shift+< : Figma and Excalidraw (`textWysiwyg.tsx`), one point per press.
 *   (Ctrl+Alt+> / < is Figma's font weight, text/textKeys.ts.)
 * - Ctrl+= / Ctrl+- (and Ctrl++ on keyboards where + needs Shift): the same step, but only while
 *   typing in a text layer. Outside typing these keys zoom the canvas (Figma).
 *
 * Mixed sizes each move by the step (Figma), so a 12/24 heading stays proportionate.
 */

export const DEFAULT_SIZE = 16
const MIN = 1
const MAX = 1000

/** One step from `size`, kept inside the schema's 1–1000 (FontSize) and to two decimals. */
export function stepSize(size: number, delta: number): number {
  return Math.min(MAX, Math.max(MIN, Math.round((size + delta) * 100) / 100))
}

type KeyLike = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>

/**
 * The size step a key press asks for, or 0. `typing`: the caret is in a text layer, where
 * Ctrl+= / Ctrl+- also change the size instead of zooming.
 */
export function sizeKeyDelta(e: KeyLike, typing: boolean): number {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return 0
  const step = 1
  if (e.shiftKey && e.code === 'Period') return step
  if (e.shiftKey && e.code === 'Comma') return -step
  if (!typing) return 0
  if (e.code === 'Equal' || e.code === 'NumpadAdd') return step
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') return -step
  return 0
}
