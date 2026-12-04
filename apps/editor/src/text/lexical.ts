import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getState,
  $isElementNode,
  $isLineBreakNode,
  $isTextNode,
  $setState,
  createState,
  type LexicalNode,
} from 'lexical'
import type { Line, RunStyle } from './runs.ts'

/**
 * A run's style rides on its Lexical text node as node state (not Lexical's CSS `style`), so it
 * round-trips exactly and the editing view looks like the rendered frame (2f renders no run
 * styles). Text nodes merge only when their states are equal, so runs never bleed together.
 */
export const runStyleState = createState('canvasRunStyle', {
  parse: (value): RunStyle | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as RunStyle) : null,
  isEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),
})

/** Replace the editor content with these lines: one paragraph, lines separated by line breaks. */
export function $writeLines(lines: readonly Line[]): void {
  const paragraph = $createParagraphNode()
  lines.forEach((line, i) => {
    if (i > 0) paragraph.append($createLineBreakNode())
    for (const seg of line) {
      if (!seg.text) continue
      const node = $createTextNode(seg.text)
      if (seg.style) $setState(node, runStyleState, seg.style)
      paragraph.append(node)
    }
  })
  $getRoot().clear().append(paragraph)
}

/** Read the editor content back as lines (extra paragraphs, e.g. from a drop, become new lines). */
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
