/*
 * Bulleted and numbered lists (research 21 §1): the rules on paragraph styles, pure.
 *
 * Ported from open-pencil `packages/vue/src/canvas/text-edit/paragraphs.ts` (`toggleListType`,
 * `withListType`, `changeIndentation`) and `packages/scene-graph/src/text/paragraphs.ts`
 * (`MAX_LIST_INDENTATION`, `trimParagraphStyles`), https://github.com/open-pencil/open-pencil,
 * MIT License:
 *
 *   Copyright (c) open-pencil contributors
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 *   and associated documentation files (the "Software"), to deal in the Software without
 *   restriction, including without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 *   Software is furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or substantial portions of
 *   the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */
import { type CanvasNode, MAX_LIST_LEVEL, type ParagraphStyle } from '@canvas/schema'
import type { Change } from '../ui/inspector/edit.ts'
import { normalParagraph, type TextContent, trimParagraphs } from './runs.ts'

export type ListKind = NonNullable<ParagraphStyle['list']>
/** What the panel's List control shows for some paragraphs. */
export type ListValue = 'none' | ListKind | 'mixed'

const levelOf = (p: ParagraphStyle) => p.level ?? 1

/** open-pencil `withListType`: a list item keeps its level (at least 1); leaving the list drops it. */
export function withListType(p: ParagraphStyle, kind: ListKind | null): ParagraphStyle {
  if (!kind) return {}
  return normalParagraph({ list: kind, level: p.list ? levelOf(p) : 1 })
}

/**
 * Figma Ctrl+Shift+8 / 7 (open-pencil `toggleListType`): if every paragraph already has that kind
 * they become plain; otherwise they all take it.
 */
export function toggleList(styles: readonly ParagraphStyle[], kind: ListKind): ParagraphStyle[] {
  const off = styles.length > 0 && styles.every((p) => p.list === kind)
  return styles.map((p) => withListType(p, off ? null : kind))
}

/** Tab / Shift+Tab (open-pencil `changeIndentation`): list items only, clamped to 1..5. */
export function changeLevel(p: ParagraphStyle, delta: number): ParagraphStyle {
  if (!p.list) return p
  const level = Math.max(1, Math.min(MAX_LIST_LEVEL, levelOf(p) + delta))
  return normalParagraph({ list: p.list, level })
}

/**
 * Enter on an empty list item ([verify] in Figma; the Google Docs convention): a nested item
 * moves out one level, a top-level item leaves the list. Null when `p` is not a list item.
 */
export function emptyItemEnter(p: ParagraphStyle): ParagraphStyle | null {
  if (!p.list) return null
  return levelOf(p) > 1 ? changeLevel(p, -1) : {}
}

/** Paragraph count of a text: one more than its newlines. */
export function paragraphCount(characters: string): number {
  let count = 1
  for (const ch of characters) if (ch === '\n') count++
  return count
}

/** Every paragraph's style, plain ones filled in as `{}`. */
export function paragraphsOf(text: TextContent | undefined): ParagraphStyle[] {
  const count = paragraphCount(text?.characters ?? '')
  return Array.from({ length: count }, (_, i) => normalParagraph(text?.paragraphs?.[i]))
}

/** The kind the given paragraphs share: none, bullet, number, or mixed. */
export function listValue(styles: readonly ParagraphStyle[]): ListValue {
  const kinds = new Set(styles.map((p) => p.list ?? 'none'))
  return kinds.size === 1 ? ([...kinds][0] as ListValue) : 'mixed'
}

/** The text with these paragraph styles (trimmed; the key left out when nothing is a list). */
export function withParagraphStyles(
  text: TextContent,
  styles: readonly ParagraphStyle[],
): TextContent {
  const { paragraphs: _, ...rest } = text
  const trimmed = trimParagraphs(styles, paragraphCount(text.characters))
  return trimmed ? { ...rest, paragraphs: trimmed } : rest
}

/**
 * Ctrl+Shift+8 / 7 on selected text layers, not typing: the toggle is decided over every
 * paragraph of every selected text layer and applied to all of them (open-pencil `listRange`:
 * with the layer selected but not edited, the whole text). Null when no text layer is selected.
 */
export function listToggleChange(nodes: readonly CanvasNode[], kind: ListKind): Change | null {
  const texts = nodes.filter((n) => n.type === 'text' && n.text)
  if (texts.length === 0) return null
  const all = texts.flatMap((n) => paragraphsOf(n.text))
  const off = all.every((p) => p.list === kind)
  return (n) => {
    if (n.type !== 'text' || !n.text) return null
    const styles = paragraphsOf(n.text).map((p) => withListType(p, off ? null : kind))
    return { set: { text: withParagraphStyles(n.text, styles) } }
  }
}

/** The panel's List control on whole layers: every paragraph takes the kind (or none). */
export function listSetChange(kind: ListKind | null): Change {
  return (n) => {
    if (n.type !== 'text' || !n.text) return null
    const styles = paragraphsOf(n.text).map((p) => withListType(p, kind))
    return { set: { text: withParagraphStyles(n.text, styles) } }
  }
}
