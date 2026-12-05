import { cssText, runCss } from '@canvas/codec'
import type { Font } from '@canvas/schema'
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
  COMMAND_PRIORITY_LOW,
  createState,
  type LexicalEditor,
  type LexicalNode,
  SELECTION_CHANGE_COMMAND,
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
/** The node font each editor's runs merge their OpenType features over (registerRunStyles). */
const baseFonts = new WeakMap<LexicalEditor, () => Font | undefined>()

/**
 * A run's CSS in the editing view: codec `runCss` over the node font, plus a marker for links.
 * Links draw like the text around them, so without the marker a link and its neighbour would
 * have the same CSS, and Lexical (which compares a caret's style by CSS text) could not keep
 * typing at a link's end out of the link.
 */
export const cssOf = (style: RunStyle | null, base?: Font): string => {
  const css = cssText(runCss(style ?? undefined, base))
  if (!style?.link) return css
  return css ? `${css}; --cs-link: 1` : '--cs-link: 1'
}

const cssFor = (editor: LexicalEditor, style: RunStyle | null) =>
  cssOf(style, baseFonts.get(editor)?.())

/**
 * Keep each text node's CSS in step with its run style (codec `runCss`, as the frame renders it).
 * A node typed under a caret style (Ctrl+B with no selection) takes that style as its run style.
 * `font` is the node's font, which runs with OpenType features merge theirs over.
 */
export function registerRunStyles(
  editor: LexicalEditor,
  font: () => Font | undefined = () => undefined,
): () => void {
  baseFonts.set(editor, font)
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
    const css = cssFor(editor, state)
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
  const css = cssFor(editor, style)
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

// ---- links (research 21 §2.4) ----

const linkOf = (node: LexicalNode | null | undefined): string | undefined =>
  $isTextNode(node) ? $getState(node, runStyleState)?.link : undefined

/**
 * Ctrl+K with the caret inside a link selects the whole link (its neighbouring text nodes with the
 * same link, which differ only in other styles). Returns that link, or undefined.
 */
export function $selectLinkAtCaret(): string | undefined {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return undefined
  const node = selection.anchor.getNode()
  const url = linkOf(node)
  if (!url || !$isTextNode(node)) return undefined
  let first: TextNode = node
  let last: TextNode = node
  for (let n = node.getPreviousSibling(); n && linkOf(n) === url; n = n.getPreviousSibling())
    first = n as TextNode
  for (let n = node.getNextSibling(); n && linkOf(n) === url; n = n.getNextSibling())
    last = n as TextNode
  selection.setTextNodeRange(first, 0, last, last.getTextContentSize())
  return url
}

/** The one link over the selected characters: a URL, null for none, 'mixed' when they differ. */
export function $selectionLink(): string | null | 'mixed' {
  const links = new Set($selectionStyles().map((s) => s?.link ?? null))
  return links.size === 1 ? ([...links][0] ?? null) : 'mixed'
}

/**
 * Typing at either end of a link doesn't extend it (common editor convention, research 21 §2.1
 * [verify]): a caret at a link's edge gets the link's style without the link, and without the
 * underline the link added, as its caret style, so Lexical starts a new text node there.
 */
export function registerLinkEdges(editor: LexicalEditor): () => void {
  return editor.registerCommand(
    SELECTION_CHANGE_COMMAND,
    () => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
      const node = selection.anchor.getNode()
      const style = $isTextNode(node) ? $getState(node, runStyleState) : null
      if (!$isTextNode(node) || !style?.link) return false
      const offset = selection.anchor.offset
      const atEnd =
        offset >= node.getTextContentSize() && linkOf(node.getNextSibling()) !== style.link
      const atStart = offset === 0 && linkOf(node.getPreviousSibling()) !== style.link
      if (!atEnd && !atStart) return false
      const rest: Record<string, unknown> = { ...style }
      delete rest.link
      if (rest.decoration === 'underline') delete rest.decoration
      $setCaretStyle(editor, Object.keys(rest).length ? (rest as RunStyle) : null)
      return false
    },
    COMMAND_PRIORITY_LOW,
  )
}
