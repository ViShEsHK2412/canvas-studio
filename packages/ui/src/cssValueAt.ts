// What a click in a CSS rule's text lands on: a colour (opens the ColorPicker) or a font family
// (opens the FontPicker). Ported from the decided prototype (canvas object 77/79, palette.js and
// fonts.js `at`). Pure. A declaration may span lines; brackets, strings and comments are respected,
// and a trailing `!important` or comment is never part of the range.

import { parseColor } from './color.ts'

export interface ValueRange {
  prop: string
  from: number
  to: number
}

interface Decl {
  prop: string
  /** The value without a trailing `!important` / comment / spaces. */
  from: number
  to: number
}

// Declarations as spans of the text: split on `;` outside brackets, strings and comments.
function declarations(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2)
      i = close < 0 ? text.length : close + 1
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (c === ';' && depth === 0) {
      out.push({ start, end: i })
      start = i + 1
    }
  }
  out.push({ start, end: text.length })
  return out
}

/** The declaration the caret is in (from its property to its value's end, inclusive of the end). */
function declAt(text: string, caret: number): Decl | null {
  const span = declarations(text).find((d) => caret >= d.start && caret <= d.end)
  if (!span) return null
  const body = text.slice(span.start, span.end)
  const m = body.match(/^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)([a-zA-Z-]+)(\s*:\s*)/)
  if (!m) return null
  const [, lead = '', prop = '', colon = ''] = m
  const from = span.start + lead.length + prop.length + colon.length
  // Trim a trailing comment, `!important` and spaces off the value.
  let value = text.slice(from, span.end)
  for (;;) {
    const before = value
    value = value
      .replace(/\s+$/, '')
      .replace(/\/\*[\s\S]*?\*\/$/, '')
      .replace(/!\s*important$/i, '')
    if (value === before) break
  }
  return { prop: prop.toLowerCase(), from, to: from + value.length }
}

// Value tokens with balanced brackets: `color-mix(in srgb, rgb(0 0 0) 40%, white)` is one token.
function tokens(value: string): { text: string; index: number }[] {
  const out: { text: string; index: number }[] = []
  let i = 0
  while (i < value.length) {
    while (i < value.length && /[\s,/]/.test(value[i] ?? '')) i++
    if (i >= value.length) break
    const s = i
    let depth = 0
    while (i < value.length) {
      const c = value[i]
      if (c === '(') depth++
      else if (c === ')') depth--
      else if (depth === 0 && /[\s,/]/.test(c ?? '')) break
      i++
      if (depth < 0) break
    }
    out.push({ text: value.slice(s, i), index: s })
  }
  return out
}

/**
 * A colour the ColorPicker can edit without losing meaning: hex, rgb(), hsl(), oklch() or a named
 * colour. Not currentColor, system colours, var(), color-mix(), light-dark() or color(display-p3),
 * which a picker would flatten into a plain colour.
 */
export function isEditableColor(t: string): boolean {
  const s = t.trim().toLowerCase()
  if (s === 'currentcolor' || s === 'inherit' || s === 'initial' || s === 'unset') return false
  if (!/^(#[0-9a-f]{3,8}|(rgba?|hsla?|oklch)\([^()]*\)|[a-z]+)$/.test(s)) return false
  return parseColor(s) !== undefined
}

export interface ColorAtOptions {
  /** True when the token is a colour the picker may edit. Default: isEditableColor. */
  isColor?: (token: string) => boolean
}

const COLOR_ONLY =
  /^(color|background-color|background|caret-color|accent-color|fill|stroke|outline-color|text-decoration-color|border(-top|-right|-bottom|-left)?-color)$/

/** The colour token under the caret, or the whole value of a colour property with no colour written yet. */
export function colorAt(
  text: string,
  caret: number,
  { isColor = isEditableColor }: ColorAtOptions = {},
): ValueRange | null {
  const d = declAt(text, caret)
  if (!d || caret < d.from || caret > d.to) return null
  const value = text.slice(d.from, d.to)
  for (const t of tokens(value)) {
    const a = d.from + t.index
    const b = a + t.text.length
    if (caret >= a && caret <= b && isColor(t.text)) return { prop: d.prop, from: a, to: b }
  }
  // Nothing written yet, or a keyword like none: the whole value.
  if (
    COLOR_ONLY.test(d.prop) &&
    !/[\d#(]/.test(value) &&
    !/^(currentcolor|inherit|initial|unset)$/i.test(value.trim())
  )
    return { prop: d.prop, from: d.from, to: d.to }
  return null
}

// The size in a `font` shorthand has a unit, is a keyword, or is a math function; a bare number
// before it is the weight.
const SIZE =
  /^(?:(?:[\d.]+(?:px|em|rem|%|pt|vw|vh|ch|ex|lh|cqi|svh|dvh)|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger|(?:clamp|min|max|calc)\(.*\))(?:\/\S+)?)$/i

/** The family under the caret: a font-family value, or what follows the size in a `font` shorthand. */
export function fontAt(text: string, caret: number): ValueRange | null {
  const d = declAt(text, caret)
  if (!d || (d.prop !== 'font-family' && d.prop !== 'font')) return null
  let from = d.from
  if (d.prop === 'font') {
    const value = text.slice(d.from, d.to)
    const all = tokens(value)
    // `14px/20px` splits on the slash: the size is the token before it.
    const k = all.findIndex((t) => SIZE.test(t.text))
    const size = all[k]
    if (!size) return null
    let next = k + 1
    const after = value.slice(size.index + size.text.length).match(/^\s*\/\s*/)
    if (after) next++
    const fam = all[next]
    if (!fam) return null
    from = d.from + fam.index
  }
  if (caret < from || caret > d.to) return null
  return { prop: d.prop, from, to: d.to }
}

/** Every value a picker opens on: each editable colour and each font family, as text ranges. */
export function pickableRanges(text: string): [number, number][] {
  const out: [number, number][] = []
  for (const span of declarations(text)) {
    const d = declAt(text, span.end)
    if (!d) continue
    const f = fontAt(text, d.to)
    if (f) out.push([f.from, f.to])
    const value = text.slice(d.from, d.to)
    for (const t of tokens(value))
      if (isEditableColor(t.text)) out.push([d.from + t.index, d.from + t.index + t.text.length])
  }
  return out.sort((a, b) => a[0] - b[0])
}
