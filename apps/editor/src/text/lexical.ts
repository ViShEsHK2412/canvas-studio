import { cssText, runCss } from '@canvas/codec'
import { $forEachSelectedTextNode } from '@lexical/selection'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $getState,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setState,
  createState,
  type LexicalEditor,
  type LexicalNode,
  TextNode,
} from 'lexical'
import { type BaseStyle, type Line, patchStyle, type RunStyle, type StylePatch } from './runs.ts'

/**
 * A run's style rides on its Lexical text node as node state, so it round-trips exactly; the
 * node's CSS `style` is derived from it (registerRunStyles), so the editing view shows the same
 * styled spans the frame renders. Text nodes merge only when their states are equal, so runs
 * never bleed together.
 */
export const runStyleState = createState('canvasRunStyle', {
  parse: (value): RunStyle | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as RunStyle) : null,
  isEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),
})

/**
 * Replace the editor content with these lines: one paragraph per line, the DOM the frame renders
 * (`<p>` per paragraph, research 02 §6.1), so paragraph spacing shows while typing too.
 */
export function $writeLines(lines: readonly Line[]): void {
  const root = $getRoot().clear()
  for (const line of lines.length ? lines : [[]]) {
    const paragraph = $createParagraphNode()
    for (const seg of line) {
      if (!seg.text) continue
      const node = $createTextNode(seg.text)
      if (seg.style) $setState(node, runStyleState, seg.style)
      paragraph.append(node)
    }
    root.append(paragraph)
  }
}

/** Read the editor content back as lines (a line break inside a paragraph also starts a line). */
export function $readLines(): Line[] {
  const lines: Line[] = []
  const walk = (node: LexicalNode) => {
    if ($isLineBreakNode(node)) lines.push([])
    else if ($isTextNode(node)) {
      const line = lines.at(-1) as Line
      line.push({ text: node.getTextContent(), style: $getState(node, runStyleState) })
    } else if ($isElementNode(node)) for (const child of node.getChildren()) walk(child)
  }
  for (const block of $getRoot().getChildren()) {
    lines.push([])
    walk(block)
  }
  return lines.length ? lines : [[]]
}

/**
 * Styles set at a collapsed caret, by their CSS. Lexical carries a caret's pending style as
 * `selection.style` and gives it to the next typed text (`$insertText` makes a new text node with
 * it); registerRunStyles turns that CSS back into the run style it stands for.
 */
const caretStyles = new WeakMap<LexicalEditor, Map<string, RunStyle | null>>()

const cssOf = (style: RunStyle | null) => cssText(runCss(style ?? undefined))

/**
 * Keep each text node's CSS in step with its run style (codec `runCss`, as the frame renders it).
 * A node typed under a caret style (Ctrl+B with no selection) takes that style as its run style.
 */
export function registerRunStyles(editor: LexicalEditor): () => void {
  return editor.registerNodeTransform(TextNode, (node) => {
    const state = $getState(node, runStyleState)
    const pending = caretStyles.get(editor)
    const style = node.getStyle()
    if (pending?.has(style)) {
      const want = pending.get(style) ?? null
      if (JSON.stringify(want) !== JSON.stringify(state)) {
        $setState(node, runStyleState, want)
        return
      }
    }
    const css = cssOf(state)
    if (style !== css) node.setStyle(css)
  })
}

/**
 * The run style the next typed character takes at a collapsed caret: one set by $setCaretStyle,
 * else the style of the text the caret is in. Undefined when the selection is a range.
 */
export function $caretStyle(editor: LexicalEditor): RunStyle | null | undefined {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return undefined
  const pending = caretStyles.get(editor)
  if (pending?.has(selection.style)) return pending.get(selection.style) ?? null
  const node = selection.anchor.getNode()
  return $isTextNode(node) ? $getState(node, runStyleState) : null
}

/**
 * Figma Ctrl+B / I / U with only a caret: the style applies to the characters typed next, not to
 * text already there (break 2g L6). Moving the caret drops it (Lexical resets `selection.style`).
 */
export function $setCaretStyle(editor: LexicalEditor, style: RunStyle | null): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const pending = caretStyles.get(editor) ?? new Map<string, RunStyle | null>()
  caretStyles.set(editor, pending)
  const css = cssOf(style)
  pending.set(css, style)
  selection.setStyle(css)
  return true
}

/** Is there a selected range of characters (not just a caret)? */
export function $hasRange(): boolean {
  const selection = $getSelection()
  return $isRangeSelection(selection) && !selection.isCollapsed()
}

/**
 * The run styles under the selection, distinct (several = "Mixed" in the panel). With `all`, the
 * styles over all of the text (what a caret-only edit restyles).
 */
export function $selectionStyles(all = false): (RunStyle | null)[] {
  const found: (RunStyle | null)[] = []
  const add = (style: RunStyle | null) => {
    const key = JSON.stringify(style ?? null)
    if (!found.some((f) => JSON.stringify(f ?? null) === key)) found.push(style)
  }
  const selection = $getSelection()
  if (all || !$isRangeSelection(selection) || selection.isCollapsed()) {
    for (const node of $getRoot().getAllTextNodes())
      if (node.getTextContentSize() > 0) add($getState(node, runStyleState))
    return found.length ? found : [null]
  }
  const [start, end] = selection.isBackward()
    ? [selection.focus, selection.anchor]
    : [selection.anchor, selection.focus]
  for (const node of selection.getNodes()) {
    if (!$isTextNode(node) || node.getTextContentSize() === 0) continue
    // A text node the range only touches at its edge isn't selected.
    const size = node.getTextContentSize()
    if (node.getKey() === start.key && start.type === 'text' && start.offset >= size) continue
    if (node.getKey() === end.key && end.type === 'text' && end.offset === 0) continue
    add($getState(node, runStyleState))
  }
  return found.length ? found : [null]
}

/**
 * Patch the style of the selected characters (Lexical `$patchStyleText`: text nodes are split at
 * the range ends, the selection stays). `patchFor` gets each piece's current style, so relative
 * edits ("+2", toggles) work per run. With `all`, every character is styled.
 */
export function $patchSelection(
  patchFor: (style: RunStyle | null) => StylePatch,
  base: BaseStyle,
  all = false,
): void {
  const apply = (node: TextNode) => {
    const style = $getState(node, runStyleState)
    $setState(node, runStyleState, patchStyle(style, patchFor(style), base))
  }
  if (all) {
    for (const node of $getRoot().getAllTextNodes()) apply(node)
    return
  }
  $forEachSelectedTextNode(apply)
}
