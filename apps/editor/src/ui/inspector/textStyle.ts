import { cleanFeatures } from '@canvas/codec'
import type { CanvasNode, Font, FontFeatures, NodeProps, Paint, PropKey } from '@canvas/schema'
import { useSyncExternalStore } from 'react'
import {
  type FormatKind,
  formatPatch,
  RUN_FONT_KEYS,
  type RunStyle,
  type StylePatch,
  shownFeatures,
  styleRange,
  stylesInRange,
} from '../../text/runs.ts'
import type { TextEditing, TextRange } from '../../text/textEdit.ts'
import type { Change, Editor } from './edit.ts'

/**
 * Per-range typography from the properties panel (Figma, open-pencil, Penpot: research 02 §6.4).
 *
 * The Typography and Fill sections see one "view" of each text layer per distinct style in it: the
 * layer with that range's run style laid over its font (and its colour as a solid fill). Values
 * that differ between views read "Mixed", like doop `textMixed`. Their edits are routed:
 *  - typing, characters selected: the run keys (family, size, weight, italic, letter spacing,
 *    decoration, colour) style just those characters, inside the typing session (its one undo step);
 *  - typing, caret only, or not typing: the whole layer. The node font changes and the changed keys
 *    are cleared from every run, so the new value shows everywhere (doop `clearTextRuns`).
 * Paragraph-level keys (align, line height, case, spacing, resizing…) always go to the layer.
 */

/** A solid fill for a run colour, so the Fill section can show and edit it. */
const solid = (color: string): Paint => ({ type: 'solid', color, opacity: 1, visible: true })

/** The layer as one of its ranges shows it. */
export function viewOf(node: CanvasNode, style: RunStyle | null): CanvasNode {
  if (!style) return node
  const font: Record<string, unknown> = { ...(node.font ?? {}) }
  for (const key of RUN_FONT_KEYS) if (style[key] !== undefined) font[key] = style[key]
  // A range's features are its difference from the layer's: the view shows both together.
  if (style.features) {
    const shown = shownFeatures(node.font?.features, style.features)
    if (shown) font.features = shown
    else delete font.features
  }
  return { ...node, font: font as Font, ...(style.color ? { fills: [solid(style.color)] } : {}) }
}

/** The top visible solid colour of a fill list (what a coloured range takes), if any. */
function topSolid(fills: readonly Paint[] | undefined): string | null {
  const top = (fills ?? []).filter((f) => f.visible !== false).at(-1)
  return top?.type === 'solid' && (top.opacity ?? 1) >= 1 ? top.color : null
}

export interface Split {
  /** Changes to the range's style (undefined = back to the layer's value). */
  run: StylePatch
  /** Font keys that belong to the whole layer (align, line height…). */
  font: Partial<Record<keyof Font, unknown>>
  /** Everything else the change sets or unsets on the layer. */
  set: Partial<NodeProps>
  unset: PropKey[]
}

/**
 * Split what a panel change did to a view into the range part and the layer part (pure).
 * `fillsToRun`: a fill change becomes the range colour when it is one opaque solid.
 */
export function splitChange(
  view: CanvasNode,
  result: ReturnType<Change>,
  fillsToRun: boolean,
): Split {
  const out: Split = { run: {}, font: {}, set: {}, unset: [] }
  if (!result) return out
  const { font: nextFont, fills, ...rest } = result.set ?? {}
  out.set = rest
  out.unset = (result.unset ?? []).filter((k) => k !== 'font' && k !== 'fills')
  const before = (view.font ?? {}) as Record<string, unknown>
  const after = (nextFont ?? (result.unset?.includes('font') ? {} : before)) as Record<
    string,
    unknown
  >
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue
    if ((RUN_FONT_KEYS as readonly string[]).includes(key))
      (out.run as Record<string, unknown>)[key] = after[key]
    else out.font[key as keyof Font] = after[key]
  }
  if (fills !== undefined && JSON.stringify(fills) !== JSON.stringify(view.fills)) {
    const color = topSolid(fills)
    if (fillsToRun && color && fills.filter((f) => f.visible !== false).length === 1)
      out.run.color = color
    else out.set.fills = fills
  }
  return out
}

/** Values a layer font leaves out rather than stores (regular, upright, undecorated, top). */
const FONT_DEFAULTS: Record<string, unknown> = {
  weight: 400,
  italic: false,
  decoration: 'none',
  verticalAlign: 'top',
}

/** Apply a font-key patch to a node font; undefined (or a default) deletes the key. */
function patchFont(font: Font | undefined, patch: Partial<Record<keyof Font, unknown>>): Font {
  const next: Record<string, unknown> = { ...(font ?? {}) }
  for (const [key, value] of Object.entries(patch)) {
    const kept = key === 'features' ? cleanFeatures(value as FontFeatures | undefined) : value
    if (kept === undefined || FONT_DEFAULTS[key] === kept) delete next[key]
    else next[key] = kept
  }
  return next as Font
}

/**
 * The layer-wide change for one node: new font and fills, with the changed keys cleared from runs
 * (not while typing: the session owns the text then).
 */
function wholeLayer(node: CanvasNode, split: Split, clearRuns = true): ReturnType<Change> {
  const set: Partial<NodeProps> = { ...split.set }
  const runKeys = Object.keys(split.run) as (keyof StylePatch)[]
  const fontPatch = { ...split.font }
  for (const key of runKeys) if (key !== 'color' && key !== 'link') fontPatch[key] = split.run[key]
  if (Object.keys(fontPatch).length) set.font = patchFont(node.font, fontPatch)
  if (split.run.color !== undefined) set.fills = [solid(split.run.color)]
  // Clearing a key from every run, so the layer's new value shows on all of its characters.
  const clear = [...runKeys, ...(set.fills ? (['color'] as const) : [])]
  const text = node.text
  if (
    clearRuns &&
    clear.length &&
    text?.runs.some((r) => clear.some((k) => r.style[k] !== undefined))
  ) {
    const patch = Object.fromEntries(clear.map((k) => [k, undefined])) as StylePatch
    set.text = styleRange(text, 0, text.characters.length, patch)
  }
  if (Object.keys(set).length === 0 && split.unset.length === 0) return null
  return { set, ...(split.unset.length ? { unset: split.unset } : {}) }
}

/** The typing session's selection, re-rendering the panel as it changes. */
export function useTextRange(textEdit: TextEditing | null | undefined): TextRange | null {
  return useSyncExternalStore(
    (l) => textEdit?.subscribe(l) ?? (() => {}),
    () => textEdit?.range ?? null,
  )
}

export interface TextStyleProps {
  nodes: readonly CanvasNode[]
  ed: Editor
}

/**
 * Views and a routing editor for text layers (see the top of this file). `range` is the typing
 * session's selection; it applies when it belongs to the one selected layer.
 */
export function textStyleProps(
  nodes: readonly CanvasNode[],
  ed: Editor,
  textEdit: TextEditing | null | undefined,
  range: TextRange | null,
): TextStyleProps {
  const only = nodes.length === 1 ? nodes[0] : undefined
  const typing = only && range && range.id === only.id && textEdit ? range : null
  const stylesOf = (n: CanvasNode): readonly (RunStyle | null)[] =>
    typing && n.id === typing.id
      ? typing.styles
      : stylesInRange(n.text ?? { characters: '', runs: [] }, 0, n.text?.characters.length ?? 0)
  const views = nodes.flatMap((n) => stylesOf(n).map((s) => viewOf(n, s)))

  if (typing && only && textEdit) {
    const styles = typing.styles
    const keyOf = (s: RunStyle | null) => JSON.stringify(s ?? null)
    const route = (change: Change, preview: boolean): (() => Promise<void>) | null => {
      const patches = new Map<string, StylePatch>()
      let layer: Split | null = null
      for (const style of styles) {
        const split = splitChange(viewOf(only, style), change(viewOf(only, style)), true)
        if (Object.keys(split.run).length) patches.set(keyOf(style), split.run)
        if (
          !layer &&
          (Object.keys(split.font).length || Object.keys(split.set).length || split.unset.length)
        )
          layer = split
      }
      if (patches.size) {
        const fallback = patches.values().next().value as StylePatch
        textEdit.style((s) => patches.get(keyOf(s)) ?? fallback, preview)
      }
      const rest = layer
      if (!rest) return null
      const layerChange: Change = (n) => wholeLayer(n, { ...rest, run: {} }, false)
      return preview
        ? () => {
            ed.preview(layerChange)
            return Promise.resolve()
          }
        : () => ed.commit(layerChange, 'text')
    }
    return {
      nodes: views,
      ed: {
        preview: (change) => void route(change, true)?.(),
        commit: (change) => route(change, false)?.() ?? Promise.resolve(),
        cancel: () => {
          textEdit.cancelStyle()
          ed.cancel()
        },
      },
    }
  }

  // Not typing in this layer: every change is layer-wide, read off the layer's first view.
  const byLayer =
    (change: Change): Change =>
    (n) => {
      const view = viewOf(n, stylesOf(n)[0] ?? null)
      return wholeLayer(n, splitChange(view, change(view), false))
    }
  return {
    nodes: views,
    ed: {
      preview: (change, extra) => ed.preview(byLayer(change), extra),
      commit: (change, what, extra) => ed.commit(byLayer(change), what, extra),
      cancel: () => ed.cancel(),
    },
  }
}

/** What the undo label names for each shortcut ("Change weight of Title"). */
export const FORMAT_WHAT: Record<FormatKind, string> = {
  bold: 'weight',
  italic: 'italic',
  underline: 'decoration',
  strike: 'decoration',
}

/**
 * Ctrl+B / I / U / Shift+X on selected text layers outside typing (Figma styles the whole layer;
 * break 2g L5). The toggle is decided over every character of every selected text layer, as
 * typing decides it over the selected characters (`formatPatch`: on unless all already have it),
 * and is applied like a Typography edit: the node font changes and the key is cleared from runs.
 * Null when no text layer is among `nodes`.
 */
export function formatChange(nodes: readonly CanvasNode[], kind: FormatKind): Change | null {
  const texts = nodes.filter((n) => n.type === 'text')
  if (texts.length === 0) return null
  const shown = texts.flatMap((n) => {
    const all = stylesInRange(
      n.text ?? { characters: '', runs: [] },
      0,
      n.text?.characters.length ?? 0,
    )
    return all.map((s) => ({ ...(n.font ?? {}), ...(s ?? {}) }) as RunStyle)
  })
  const run = formatPatch(kind, shown)
  return (n) => (n.type === 'text' ? wholeLayer(n, { run, font: {}, set: {}, unset: [] }) : null)
}
