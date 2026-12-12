import { cssText, listMarks, PARAGRAPH_ATTRS, paragraphAttrs, runCss } from '@canvas/codec'
import type { Font, ParagraphStyle } from '@canvas/schema'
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
  $isRootNode,
  $isTextNode,
  $setState,
  COMMAND_PRIORITY_LOW,
  createState,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  SELECTION_CHANGE_COMMAND,
  TextNode,
} from 'lexical'
import {
  changeLevel,
  emptyItemEnter,
  type ListKind,
  type ListValue,
  listValue,
  toggleList,
  withListType,
} from './lists.ts'
import {
  type BaseStyle,
  type Line,
  normalParagraph,
  patchStyle,
  type RunStyle,
  type StylePatch,
} from './runs.ts'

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
export function $writeLines(lines: readonly Line[], paragraphs?: readonly ParagraphStyle[]): void {
  const root = $getRoot().clear()
  ;(lines.length ? lines : [[]]).forEach((line, i) => {
    const paragraph = $createParagraphNode()
    const style = normalParagraph(paragraphs?.[i])
    if (style.list) $setState(paragraph, paragraphStyleState, style)
    for (const seg of line) {
      if (!seg.text) continue
      const node = $createTextNode(seg.text)
      if (seg.style) $setState(node, runStyleState, seg.style)
      paragraph.append(node)
    }
    root.append(paragraph)
  })
}

/**
 * A paragraph's list state rides on its Lexical paragraph node (research 21 §1.6), so editing
 * never does offset arithmetic: reading the paragraphs back gives the array. `{}` is plain.
 */
export const paragraphStyleState = createState('canvasParagraph', {
  parse: (value): ParagraphStyle =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? normalParagraph(value as ParagraphStyle)
      : {},
  isEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),
})

const styleOfBlock = (block: LexicalNode | null | undefined): ParagraphStyle =>
  $isElementNode(block) ? $getState(block, paragraphStyleState) : {}

/** Each line's list state, in the order $readLines gives the lines. */
export function $readParagraphs(): ParagraphStyle[] {
  const out: ParagraphStyle[] = []
  for (const block of $getRoot().getChildren()) {
    const style = styleOfBlock(block)
    out.push(style)
    // A line break inside a paragraph starts a line too; it continues the same item style.
    if ($isElementNode(block))
      for (const node of block.getChildren()) if ($isLineBreakNode(node)) out.push(style)
  }
  return out.length ? out : [{}]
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

// ---- lists (research 21 §1.6) ----

type Point = { getNode: () => LexicalNode; offset: number; type: 'text' | 'element' }

/** The top-level paragraph a selection point is in. */
function blockOf(point: Point): ElementNode | null {
  const node = point.getNode()
  if ($isRootNode(node)) {
    const child = node.getChildAtIndex(point.offset) ?? node.getLastChild()
    return $isElementNode(child) ? child : null
  }
  const top = node.getTopLevelElement()
  return $isElementNode(top) ? top : null
}

/** Is the point at the very start of its paragraph? */
function atBlockStart(point: Point): boolean {
  if (point.offset !== 0) return false
  if (point.type === 'element') return true
  for (
    let n: LexicalNode | null = point.getNode();
    n && !$isRootNode(n.getParent());
    n = n.getParent()
  )
    if (n.getPreviousSibling()) return false
  return true
}

/**
 * The paragraphs a list command applies to (open-pencil `listRange`): the ones the selection
 * touches. A caret touches its own; a range that ends at the start of a paragraph (right after
 * its newline) does not reach it.
 */
export function $selectedBlocks(): ElementNode[] {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return []
  const [start, end] = selection.isBackward()
    ? [selection.focus, selection.anchor]
    : [selection.anchor, selection.focus]
  const first = blockOf(start)
  const last = blockOf(end)
  if (!first || !last) return []
  const blocks: ElementNode[] = []
  for (let n: LexicalNode | null = first; n; n = n.getNextSibling()) {
    if ($isElementNode(n)) blocks.push(n)
    if (n.is(last)) break
  }
  if (!selection.isCollapsed() && blocks.length > 1 && atBlockStart(end)) blocks.pop()
  return blocks
}

const setBlockStyle = (block: ElementNode, style: ParagraphStyle) => {
  const next = normalParagraph(style)
  if (JSON.stringify(styleOfBlock(block)) !== JSON.stringify(next))
    $setState(block, paragraphStyleState, next)
}

/** Ctrl+Shift+8 / 7 while typing: toggle the kind over the paragraphs in the selection. */
export function $toggleList(kind: ListKind): void {
  const blocks = $selectedBlocks()
  const next = toggleList(blocks.map(styleOfBlock), kind)
  blocks.forEach((block, i) => {
    setBlockStyle(block, next[i] ?? {})
  })
}

/** The panel's List control while typing: the selected paragraphs take the kind (or none). */
export function $setList(kind: ListKind | null): void {
  for (const block of $selectedBlocks())
    setBlockStyle(block, withListType(styleOfBlock(block), kind))
}

/**
 * Tab / Shift+Tab: one level in or out for the list items in the selection. False when none of
 * the selected paragraphs is a list item (Tab then types a tab, open-pencil keyboard.ts).
 */
export function $indentList(delta: 1 | -1): boolean {
  const blocks = $selectedBlocks().filter((b) => styleOfBlock(b).list)
  for (const block of blocks) setBlockStyle(block, changeLevel(styleOfBlock(block), delta))
  return blocks.length > 0
}

/** The list kind over the selected paragraphs, and whether any paragraph of the text is a list. */
export function $selectionList(): { list: ListValue; any: boolean } {
  const list = listValue($selectedBlocks().map(styleOfBlock))
  const any = $getRoot()
    .getChildren()
    .some((b) => !!styleOfBlock(b).list)
  return { list, any }
}

/**
 * Enter, and each line of a paste: a new paragraph that continues the list item it splits
 * (open-pencil `paragraphStylesAfterEdit`: paragraphs an inserted newline starts take its
 * style). Set on both halves, not left to Lexical's copying of node state.
 */
export function $insertParagraphKeepingList(): void {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return
  const start = selection.isBackward() ? selection.focus : selection.anchor
  const style = styleOfBlock(blockOf(start))
  selection.insertParagraph()
  const after = $getSelection()
  if (!$isRangeSelection(after)) return
  const block = blockOf(after.anchor)
  if (!block) return
  setBlockStyle(block, style)
  const before = block.getPreviousSibling()
  if ($isElementNode(before)) setBlockStyle(before, style)
}

/**
 * Enter with the caret in an empty list item: out one level, or out of the list (lists.ts
 * `emptyItemEnter`), and no new paragraph. False when that isn't the case.
 */
export function $enterOnEmptyItem(): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const block = blockOf(selection.anchor)
  if (!block || block.getTextContentSize() > 0) return false
  const next = emptyItemEnter(styleOfBlock(block))
  if (!next) return false
  setBlockStyle(block, next)
  return true
}

/**
 * Backspace with the caret at the start of a list item removes its marker and keeps its text; the
 * next Backspace joins it to the paragraph above ([verify] in Figma; common editor convention).
 */
export function $backspaceAtItemStart(): boolean {
  const selection = $getSelection()
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false
  const block = blockOf(selection.anchor)
  if (!block || !styleOfBlock(block).list || !atBlockStart(selection.anchor)) return false
  setBlockStyle(block, {})
  return true
}

/**
 * Show list markers while typing: after each update, number the paragraphs (numbering depends on
 * their neighbours) and give each `<p>` the attributes and `counter-set` the frame renders
 * (codec `paragraphAttrs`), so entering and leaving typing moves nothing.
 */
export function registerListMarks(editor: LexicalEditor): () => void {
  return editor.registerUpdateListener(({ editorState }) => {
    editorState.read(() => {
      const blocks = $getRoot().getChildren()
      const marks = listMarks({
        characters: '\n'.repeat(Math.max(0, blocks.length - 1)),
        paragraphs: blocks.map(styleOfBlock),
      })
      blocks.forEach((block, i) => {
        const el = editor.getElementByKey(block.getKey())
        if (!el) return
        const { attrs, css } = paragraphAttrs(marks[i] ?? null)
        for (const name of PARAGRAPH_ATTRS) {
          const value = attrs[name]
          if (value === undefined) el.removeAttribute(name)
          else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
        }
        const counter = css['counter-set']
        if (counter) el.style.setProperty('counter-set', counter)
        else el.style.removeProperty('counter-set')
      })
    })
  })
}
