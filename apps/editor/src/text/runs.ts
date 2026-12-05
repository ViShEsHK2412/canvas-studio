/**
 * The editing model between a text node (`characters` + style `runs`) and Lexical (PLAN 2f).
 * Pure, so it is unit-tested without a DOM.
 *
 *   TextContent  ──toLines──▶  Line[] (each line: segments of same-style text)  ──Lexical
 *   TextContent  ◀─fromLines──  Line[]                                          ◀─Lexical
 *
 * A line becomes one Lexical paragraph; each segment's style is kept on its Lexical text node as-is
 * (and shown through the node's CSS), so runs survive an edit exactly.
 */

import { cleanFeatures, featureOn } from '@canvas/codec'
import type {
  FeatureTag,
  Font,
  FontFeatures,
  ParagraphStyle,
  RunStyle as SchemaRunStyle,
} from '@canvas/schema'

export type RunStyle = Readonly<SchemaRunStyle>

export interface TextRun {
  start: number
  length: number
  style: SchemaRunStyle
}

export interface TextContent {
  characters: string
  runs: TextRun[]
  /** List state per paragraph (schema TextContent.paragraphs); left out when there is none. */
  paragraphs?: ParagraphStyle[] | undefined
}

export interface Segment {
  text: string
  /** null = the node's own style (no run). */
  style: RunStyle | null
}

/** One line of text (no '\n' inside); an empty line has no segments. */
export type Line = Segment[]

export const EMPTY_TEXT: TextContent = { characters: '', runs: [] }

const isEmptyStyle = (style: RunStyle | null | undefined) =>
  !style || Object.values(style).every((v) => v === undefined)

/** Equal style values: plain values by identity, feature maps by their tags and switches. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const kx = Object.keys(x).filter((k) => x[k] !== undefined)
  const ky = Object.keys(y).filter((k) => y[k] !== undefined)
  return kx.length === ky.length && kx.every((k) => x[k] === y[k])
}

/** Same keys and values, order ignored. */
export function sameStyle(a: RunStyle | null, b: RunStyle | null): boolean {
  if (isEmptyStyle(a) && isEmptyStyle(b)) return true
  if (!a || !b) return false
  const ka = defined(a)
  if (ka.length !== defined(b).length) return false
  return ka.every((k) => sameValue(a[k], b[k]))
}

/**
 * The feature switches a range needs on top of the node's (`base`) to show `want` (both stored
 * minimal: a tag left out has its default). Undefined when the node already shows `want`.
 */
export function featureDiff(
  want: FontFeatures | undefined,
  base: FontFeatures | undefined,
): FontFeatures | undefined {
  const out: FontFeatures = {}
  const tags = new Set([...Object.keys(want ?? {}), ...Object.keys(base ?? {})]) as Set<FeatureTag>
  for (const tag of [...tags].sort()) {
    const on = featureOn(want, tag)
    if (on !== featureOn(base, tag)) out[tag] = on
  }
  return Object.keys(out).length ? out : undefined
}

/** What a range shows: the node's features with the range's own over them, minimal. */
export const shownFeatures = (
  base: FontFeatures | undefined,
  own: FontFeatures | undefined,
): FontFeatures | undefined => cleanFeatures({ ...base, ...own })

/** One paragraph style in its normal form: `{}` when plain, level left out at 1. */
export function normalParagraph(p: ParagraphStyle | null | undefined): ParagraphStyle {
  if (!p?.list) return {}
  const level = Math.max(1, Math.min(5, Math.round(p.level ?? 1)))
  return level > 1 ? { list: p.list, level } : { list: p.list }
}

/**
 * Paragraph styles for `count` paragraphs: at most one per paragraph, trailing plain entries
 * trimmed, undefined when none is left (text without lists has no `paragraphs` key).
 */
export function trimParagraphs(
  paragraphs: readonly ParagraphStyle[] | undefined,
  count: number,
): ParagraphStyle[] | undefined {
  if (!paragraphs?.length) return undefined
  const out = paragraphs.slice(0, count).map(normalParagraph)
  while (out.length && !out.at(-1)?.list) out.pop()
  return out.length ? out : undefined
}

const withParagraphs = (
  text: TextContent,
  paragraphs: readonly ParagraphStyle[] | undefined,
): TextContent => {
  const trimmed = trimParagraphs(paragraphs, text.characters.split('\n').length)
  return trimmed ? { ...text, paragraphs: trimmed } : text
}

type Key = keyof SchemaRunStyle
const defined = (s: RunStyle) => (Object.keys(s) as Key[]).filter((k) => s[k] !== undefined)

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff

/** Move a UTF-16 offset that falls inside a surrogate pair to the end of that pair. */
function snap(text: string, offset: number): number {
  if (offset <= 0 || offset >= text.length) return Math.max(0, Math.min(offset, text.length))
  return isHigh(text.charCodeAt(offset - 1)) && isLow(text.charCodeAt(offset)) ? offset + 1 : offset
}

/**
 * Split the content into lines of styled segments. Runs may be unsorted, overlap (later wins per
 * key) or leave gaps (gaps use the node style); ranges past the end are clipped.
 */
export function toLines(content: TextContent | undefined): Line[] {
  const text = content?.characters ?? ''
  const runs = (content?.runs ?? []).filter((r) => r.length > 0 && !isEmptyStyle(r.style))
  const cuts = new Set<number>([0, text.length])
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') cuts.add(i).add(i + 1)
  for (const r of runs) {
    cuts.add(snap(text, r.start))
    cuts.add(snap(text, r.start + r.length))
  }
  const points = [...cuts].filter((c) => c <= text.length).sort((a, b) => a - b)
  const lines: Line[] = [[]]
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i] as number
    const to = points[i + 1] as number
    const piece = text.slice(from, to)
    if (piece === '\n') {
      lines.push([])
      continue
    }
    let style: SchemaRunStyle | null = null
    for (const r of runs) {
      if (r.start < to && r.start + r.length > from) style = { ...(style ?? {}), ...r.style }
    }
    const line = lines.at(-1) as Line
    const last = line.at(-1)
    if (last && sameStyle(last.style, style)) last.text += piece
    else line.push({ text: piece, style })
  }
  return lines
}

/**
 * Join lines back into characters + runs. Adjacent equal styles merge, also across the '\n'
 * between lines when only newlines sit between them, so styling 12,000 lines at once makes one
 * run, not one per line (break 2g M3; open-pencil `StyleRun`s span line breaks too, and toLines
 * already cuts runs at '\n'). Unstyled text has no run. `paragraphs` (one list state per line)
 * passes through, trimmed (research 21 §1.6).
 */
export function fromLines(
  lines: readonly Line[],
  paragraphs?: readonly ParagraphStyle[],
): TextContent {
  let characters = ''
  const runs: TextRun[] = []
  // True while nothing but newlines has been added since the last run ended.
  let afterRun = false
  lines.forEach((line, i) => {
    if (i > 0) characters += '\n'
    for (const seg of line) {
      if (seg.text.length === 0) continue
      const start = characters.length
      characters += seg.text
      if (isEmptyStyle(seg.style)) {
        afterRun = false
        continue
      }
      const prev = runs.at(-1)
      const touching = afterRun && prev !== undefined
      afterRun = true
      if (prev && touching && sameStyle(prev.style, seg.style)) {
        prev.length = start + seg.text.length - prev.start
      } else {
        runs.push({ start, length: seg.text.length, style: { ...(seg.style as RunStyle) } })
      }
    }
  })
  return withParagraphs({ characters, runs }, paragraphs)
}

/** The content in its normal form (runs merged, paragraphs trimmed): what a round trip gives. */
export const normalText = (content: TextContent | undefined): TextContent =>
  fromLines(toLines(content), content?.paragraphs)

/** Normalised equality (runs compared after a round trip, so equivalent runs compare equal). */
export function sameText(a: TextContent | undefined, b: TextContent | undefined): boolean {
  const x = normalText(a)
  const y = normalText(b)
  if (x.characters !== y.characters || x.runs.length !== y.runs.length) return false
  if (JSON.stringify(x.paragraphs ?? []) !== JSON.stringify(y.paragraphs ?? [])) return false
  return x.runs.every((r, i) => {
    const s = y.runs[i] as TextRun
    return r.start === s.start && r.length === s.length && sameStyle(r.style, s.style)
  })
}

/** C0/C1 controls except tab and newline, LRM/RLM, bidi embeddings/overrides/isolates, BOM. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point.
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/**
 * Plain text from the clipboard, made safe to store: CRLF/CR → LF, no control characters other than
 * tab and newline, no bidi overrides/isolates (Trojan Source), no NUL-like or BOM characters.
 */
export function sanitizePaste(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u2028|\u2029/g, '\n')
    .replace(CONTROLS, '')
    .replace(BIDI, '')
}

export type CommitPlan = 'none' | 'update' | 'delete'

/**
 * What ending an edit session saves. Empty text deletes the layer (Figma); unchanged text saves
 * nothing, unless the node changed elsewhere meanwhile (then the user's text is written back).
 */
export function planCommit(start: TextContent, end: TextContent, conflict: boolean): CommitPlan {
  if (end.characters.length === 0) return 'delete'
  if (!conflict && sameText(start, end)) return 'none'
  return 'update'
}

// ---- per-range styling (Figma: panel edits and Ctrl+B / I / U apply to the selected characters) ----

/**
 * The style keys the panel edits per range; all but `color` are Font keys too. (`link` is a
 * range key with no Font counterpart; the link popover sets it.)
 */
export const RUN_KEYS = [
  'family',
  'size',
  'weight',
  'italic',
  'letterSpacing',
  'decoration',
  'features',
  'color',
] as const satisfies readonly Key[]
export const RUN_FONT_KEYS = RUN_KEYS.filter((k) => k !== 'color') as readonly Exclude<
  Key,
  'color' | 'link'
>[]

/**
 * A change to a range's style: a value sets the key, `undefined` gives it back to the node.
 * `features` is what the range should show (patchStyle stores only its difference from the node).
 */
export type StylePatch = { -readonly [K in Key]?: SchemaRunStyle[K] | undefined }

/** What a range shows where it sets nothing: the node's font plus its solid text colour. */
export type BaseStyle = Readonly<Font> & { readonly color?: string | undefined }

/** Font defaults as the panel shows them (a key the node leaves out still has a value on screen). */
const DEFAULTS: Partial<Record<Key, unknown>> = { weight: 400, italic: false, decoration: 'none' }

const baseValue = (base: BaseStyle, key: Key): unknown =>
  key === 'color' ? base.color : ((base as Record<string, unknown>)[key] ?? DEFAULTS[key])

/**
 * Apply `patch` to one range's style. Keys that end up equal to what the node already shows are
 * dropped, so runs only ever hold differences (open-pencil `StyleRun` keeps only overrides).
 * null = the range has no style of its own.
 */
export function patchStyle(
  style: RunStyle | null,
  patch: StylePatch,
  base: BaseStyle = {},
): SchemaRunStyle | null {
  const next: Record<string, unknown> = { ...(style ?? {}) }
  for (const key of Object.keys(patch) as Key[]) {
    const value = patch[key]
    if (key === 'features') {
      const own = value === undefined ? undefined : featureDiff(patch.features, base.features)
      if (own) next.features = own
      else delete next.features
    } else if (value === undefined || value === baseValue(base, key)) delete next[key]
    else next[key] = value
  }
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  return Object.keys(next).length ? (next as SchemaRunStyle) : null
}

/**
 * Style characters [from, to) of `content`: runs are split at the range ends, patched inside it and
 * merged again with equal neighbours (Lexical `$patchStyleText` semantics on our run model).
 */
export function styleRange(
  content: TextContent,
  from: number,
  to: number,
  patch: StylePatch | ((style: RunStyle | null) => StylePatch),
  base: BaseStyle = {},
): TextContent {
  const text = content.characters
  const a = snap(text, Math.max(0, Math.min(from, to)))
  const b = snap(text, Math.min(text.length, Math.max(from, to)))
  if (a >= b) return normalText(content)
  const cut = (lines: Line[]) => {
    // Split segments at a and b (lines are joined by one '\n' each).
    let at = 0
    return lines.map((line, i) => {
      if (i > 0) at += 1
      const out: Line = []
      for (const seg of line) {
        const s = at
        const e = at + seg.text.length
        at = e
        const points = [s, Math.max(s, Math.min(e, a)), Math.max(s, Math.min(e, b)), e]
        for (let k = 0; k < 3; k++) {
          const p = points[k] as number
          const q = points[k + 1] as number
          if (q <= p) continue
          const inside = p >= a && q <= b
          const piece = seg.text.slice(p - s, q - s)
          const own = typeof patch === 'function' ? patch(seg.style) : patch
          out.push({ text: piece, style: inside ? patchStyle(seg.style, own, base) : seg.style })
        }
      }
      return out
    })
  }
  return fromLines(cut(toLines(content)), content.paragraphs)
}

/**
 * Set a link on characters [from, to) (or remove it with null). Creating a link underlines the
 * range where it isn't already (open-pencil / Figma look: links draw in the text's own colour and
 * decoration); removing it takes that underline away again (research 21 §2.1, [verify]).
 */
export function linkPatch(url: string | null): (style: RunStyle | null) => StylePatch {
  return (style) => {
    if (url) return style?.decoration ? { link: url } : { link: url, decoration: 'underline' }
    if (!style?.link) return {}
    return style.decoration === 'underline'
      ? { link: undefined, decoration: undefined }
      : { link: undefined }
  }
}

/**
 * The distinct styles over characters [from, to), each as the node shows it there (run over
 * node). One entry = the panel shows a value; several = it shows "Mixed" (doop `textMixed`).
 * An empty range gives the style at the caret (the character before it, else after it).
 */
export function stylesInRange(content: TextContent, from: number, to: number): (RunStyle | null)[] {
  const lines = toLines(content)
  const a = Math.min(from, to)
  const b = Math.max(from, to)
  const found: (RunStyle | null)[] = []
  const add = (style: RunStyle | null) => {
    if (!found.some((f) => sameStyle(f, style))) found.push(style)
  }
  let at = 0
  let before: RunStyle | null | undefined
  let after: RunStyle | null | undefined
  lines.forEach((line, i) => {
    if (i > 0) at += 1
    for (const seg of line) {
      const s = at
      const e = at + seg.text.length
      at = e
      if (a < b && s < b && e > a) add(seg.style)
      if (s < a && e >= a) before = seg.style
      if (after === undefined && s >= a) after = seg.style
    }
  })
  if (a === b) add(before !== undefined ? before : (after ?? null))
  return found.length ? found : [null]
}

/**
 * Move what every character agrees on into the node font (Figma: styling all the text styles the
 * layer), drop run keys equal to the font, and return both. Colour stays in runs (fills are paints).
 */
export function foldRuns(content: TextContent, font: Font = {}): { text: TextContent; font: Font } {
  const text = normalText(content)
  if (text.characters.length === 0 || text.runs.length === 0) return { text, font }
  const nextFont: Record<string, unknown> = { ...font }
  const covered = (r: TextRun[]) => {
    let at = 0
    for (const run of r) {
      // Only newlines may sit between runs that cover the text.
      if (/[^\n]/.test(text.characters.slice(at, run.start))) return false
      at = run.start + run.length
    }
    return !/[^\n]/.test(text.characters.slice(at))
  }
  let foldedFeatures = false
  for (const key of RUN_FONT_KEYS) {
    const values = text.runs.map((r) => r.style[key])
    const first = values[0]
    if (first === undefined || values.some((v) => !sameValue(v, first)) || !covered(text.runs))
      continue
    if (key === 'features') {
      // Runs hold their difference from the node's features: fold what they show.
      const shown = shownFeatures(font.features, first as FontFeatures)
      if (shown) nextFont.features = shown
      else delete nextFont.features
      foldedFeatures = true
    } else if (first === DEFAULTS[key]) delete nextFont[key]
    else nextFont[key] = first
  }
  const base = nextFont as BaseStyle
  const runs: TextRun[] = []
  for (const r of text.runs) {
    const { features: _, ...rest } = r.style
    const own = foldedFeatures ? rest : r.style
    const style = patchStyle(own, {}, base)
    const cleaned = style ? patchStyle(style, pickEqual(style, base), base) : null
    if (cleaned) runs.push({ ...r, style: cleaned })
  }
  return {
    text: fromLines(toLines({ characters: text.characters, runs }), content.paragraphs),
    font: nextFont as Font,
  }
}

/** The keys of `style` whose value the base already shows, as a patch that removes them. */
function pickEqual(style: RunStyle, base: BaseStyle): StylePatch {
  const patch: StylePatch = {}
  for (const key of defined(style))
    if (key !== 'features' && style[key] === baseValue(base, key)) patch[key] = undefined
  return patch
}

/** Figma Ctrl+B: bold unless everything selected already is, then back to regular. */
export const toggledWeight = (weights: readonly number[]): number =>
  weights.length > 0 && weights.every((w) => w >= 600) ? 400 : 700

/** Figma's text style shortcuts: Ctrl+B, Ctrl+I, Ctrl+U and Ctrl+Shift+X. */
export type FormatKind = 'bold' | 'italic' | 'underline' | 'strike'

/**
 * The toggle a style shortcut makes over `styles` (each a range's run style, null = the node's):
 * on unless every one already has it, then off (Figma; Google Docs works the same way).
 */
export function formatPatch(
  kind: FormatKind,
  styles: readonly (RunStyle | null)[],
  base: BaseStyle = {},
): StylePatch {
  const value = (s: RunStyle | null, key: Key): unknown =>
    s?.[key] ?? (base as Record<string, unknown>)[key] ?? DEFAULTS[key]
  if (kind === 'bold')
    return { weight: toggledWeight(styles.map((s) => value(s, 'weight') as number)) }
  if (kind === 'italic') return { italic: !styles.every((s) => value(s, 'italic') === true) }
  const line = kind === 'strike' ? 'strike' : 'underline'
  return { decoration: styles.every((s) => value(s, 'decoration') === line) ? 'none' : line }
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: names drop control characters.
const NAME_UNSAFE = /[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩﻿]/g

/**
 * A text layer's name from its text (Figma names text layers after their content): whitespace
 * runs become one space, unsafe characters go, capped at the schema's 200. '' = no usable name.
 */
export function nameFromText(content: TextContent | string): string {
  const text = typeof content === 'string' ? content : content.characters
  const flat = text.replace(/\s+/g, ' ').replace(NAME_UNSAFE, '').trim()
  let name = ''
  for (const ch of flat) {
    if (name.length + ch.length > 200) break
    name += ch
  }
  return name.trim()
}
