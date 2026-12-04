/**
 * The editing model between a text node (`characters` + style `runs`) and Lexical (PLAN 2f).
 * Pure, so it is unit-tested without a DOM.
 *
 *   TextContent  ──toLines──▶  Line[] (each line: segments of same-style text)  ──Lexical
 *   TextContent  ◀─fromLines──  Line[]                                          ◀─Lexical
 *
 * A line becomes one run of Lexical text nodes separated by line breaks; each segment's style is
 * kept on its Lexical text node as-is, so runs survive an edit exactly (2f renders no run styles).
 */

export type RunStyle = Readonly<Record<string, string | number>>

export interface TextRun {
  start: number
  length: number
  style: Record<string, string | number>
}

export interface TextContent {
  characters: string
  runs: TextRun[]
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
  !style || Object.keys(style).length === 0

/** Same keys and values, order ignored. */
export function sameStyle(a: RunStyle | null, b: RunStyle | null): boolean {
  if (isEmptyStyle(a) && isEmptyStyle(b)) return true
  if (!a || !b) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k])
}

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
    let style: Record<string, string | number> | null = null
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

/** Join lines back into characters + runs. Adjacent equal styles merge; unstyled text has no run. */
export function fromLines(lines: readonly Line[]): TextContent {
  let characters = ''
  const runs: TextRun[] = []
  lines.forEach((line, i) => {
    if (i > 0) characters += '\n'
    for (const seg of line) {
      if (seg.text.length === 0) continue
      const start = characters.length
      characters += seg.text
      if (isEmptyStyle(seg.style)) continue
      const prev = runs.at(-1)
      if (prev && prev.start + prev.length === start && sameStyle(prev.style, seg.style)) {
        prev.length += seg.text.length
      } else {
        runs.push({ start, length: seg.text.length, style: { ...(seg.style as RunStyle) } })
      }
    }
  })
  return { characters, runs }
}

/** Normalised equality (runs compared after a round trip, so equivalent runs compare equal). */
export function sameText(a: TextContent | undefined, b: TextContent | undefined): boolean {
  const x = fromLines(toLines(a))
  const y = fromLines(toLines(b))
  if (x.characters !== y.characters || x.runs.length !== y.runs.length) return false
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
