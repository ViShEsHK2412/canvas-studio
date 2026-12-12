/**
 * Font picker data (Penpot typography/font_selector): which families are installed, how a picked
 * family is written, and how the list is searched. No DOM here except `canvasMeasure`, so the rest
 * runs in tests.
 */

export type GenericFamily = 'sans-serif' | 'serif' | 'monospace' | 'cursive'

/** Families to look for, with the generic written after them. Windows, macOS, Linux, common downloads. */
export const KNOWN_FONTS: Readonly<Record<GenericFamily, readonly string[]>> = {
  'sans-serif': [
    'Inter',
    'Arial',
    'Helvetica',
    'Helvetica Neue',
    'Segoe UI',
    'Segoe UI Variable Text',
    'Calibri',
    'Candara',
    'Corbel',
    'Bahnschrift',
    'Tahoma',
    'Verdana',
    'Trebuchet MS',
    'Century Gothic',
    'Franklin Gothic Medium',
    'Gill Sans',
    'Lucida Sans Unicode',
    'Avenir',
    'Avenir Next',
    'Futura',
    'Optima',
    'SF Pro Text',
    'Roboto',
    'Open Sans',
    'Lato',
    'Montserrat',
    'Poppins',
    'Noto Sans',
    'Source Sans 3',
    'Fira Sans',
    'IBM Plex Sans',
    'Ubuntu',
    'DejaVu Sans',
    'Liberation Sans',
    'Arial Black',
    'Impact',
  ],
  serif: [
    'Georgia',
    'Times New Roman',
    'Cambria',
    'Constantia',
    'Palatino Linotype',
    'Book Antiqua',
    'Garamond',
    'Sitka Text',
    'Baskerville',
    'Didot',
    'Hoefler Text',
    'Rockwell',
    'Lucida Bright',
    'Noto Serif',
    'IBM Plex Serif',
    'Merriweather',
    'Playfair Display',
    'DejaVu Serif',
    'Liberation Serif',
  ],
  monospace: [
    'Cascadia Code',
    'Cascadia Mono',
    'Consolas',
    'Courier New',
    'Lucida Console',
    'Menlo',
    'Monaco',
    'SF Mono',
    'JetBrains Mono',
    'Fira Code',
    'Source Code Pro',
    'IBM Plex Mono',
    'Roboto Mono',
    'Ubuntu Mono',
    'DejaVu Sans Mono',
    'Liberation Mono',
  ],
  cursive: ['Comic Sans MS', 'Segoe Print', 'Segoe Script', 'Gabriola'],
}

/** CSS generic families, offered last and written bare. */
export const GENERIC_FONTS = [
  'system-ui',
  'sans-serif',
  'serif',
  'monospace',
  'ui-monospace',
  'ui-serif',
  'cursive',
] as const

export interface InstalledFont {
  name: string
  generic: GenericFamily
  /** Found by the Local Font Access API rather than by measuring. */
  local?: boolean
}

/** Width of a test string set in a CSS `font` value; the same font must give the same width. */
export type MeasureText = (font: string) => number

const BASES = ['monospace', 'serif', 'sans-serif'] as const

/**
 * A family is installed when text set in it measures differently from at least one of the
 * fallbacks it would drop to (no network, no permission). Sorted by name.
 */
export function detectInstalledFonts(
  measure: MeasureText,
  known: Readonly<Record<string, readonly string[]>> = KNOWN_FONTS,
): InstalledFont[] {
  const base = BASES.map((b) => [b, measure(`72px ${b}`)] as const)
  const out: InstalledFont[] = []
  for (const [generic, names] of Object.entries(known))
    for (const name of names)
      if (base.some(([b, w]) => measure(`72px ${quoteFamily(name)}, ${b}`) !== w))
        out.push({ name, generic: generic as GenericFamily })
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** A canvas text measurer for `detectInstalledFonts`; null where there is no canvas (SSR, tests). */
export function canvasMeasure(): MeasureText | null {
  if (typeof document === 'undefined') return null
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return null
  const sample = 'mmmmmmmmmmlli1WQ@#'
  return (font) => {
    ctx.font = font
    return ctx.measureText(sample).width
  }
}

/** A family name as a CSS string: `"Segoe UI"`. */
export const quoteFamily = (name: string) => `"${name.replace(/["\\]/g, '\\$&')}"`

/** How an installed family is written into a font-family value: `"Segoe UI", sans-serif`. */
export const familyValue = (name: string, generic: string) => `${quoteFamily(name)}, ${generic}`

/** Two font-family values naming the same stack: quotes, spaces after commas and case don't count. */
export const sameFamily = (a: string, b: string) => {
  const n = (v: string) =>
    v
      .trim()
      .replace(/'/g, '"')
      .replace(/\s*,\s*/g, ', ')
      .toLowerCase()
  return n(a) === n(b)
}

/** The generic fallback a family most likely belongs to, from its name. */
export function guessGeneric(name: string): GenericFamily {
  const n = name.toLowerCase()
  if (/mono|code|consol|courier|terminal|menlo|typewriter/.test(n)) return 'monospace'
  if (/sans/.test(n)) return 'sans-serif'
  if (
    /serif|georgia|times|garamond|cambria|book|palatino|baskerville|didot|bodoni|caslon|minion|charter/.test(
      n,
    )
  )
    return 'serif'
  if (/script|hand|brush|comic/.test(n)) return 'cursive'
  return 'sans-serif'
}

/** Merges Local Font Access results (one per face) into the list, one row per family. */
export function mergeLocalFonts(
  installed: readonly InstalledFont[],
  families: readonly string[],
): InstalledFont[] {
  const seen = new Set(installed.map((f) => f.name))
  const out = [...installed]
  for (const name of families) {
    if (!name || seen.has(name)) continue
    seen.add(name)
    out.push({ name, generic: guessGeneric(name), local: true })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export interface FontEntry {
  /** What is written into the font-family value. */
  value: string
  /** What the row says. */
  label: string
  /** The font-family the row is drawn in. */
  face: string
  group: 'Current' | 'In this file' | 'Installed' | 'Generic'
}

/**
 * The picker's rows: the document's own fonts, then installed, then generic families. A current
 * value none of them names comes first, as "Current", so the list always starts on it.
 */
export function fontEntries(
  documentFonts: readonly string[],
  installed: readonly InstalledFont[],
  current?: string,
): FontEntry[] {
  const own = [...new Set(documentFonts.map((f) => f.trim()).filter(Boolean))]
  const rows = [
    ...own.map((v): FontEntry => ({ value: v, label: v, face: v, group: 'In this file' })),
    ...installed.map(
      (f): FontEntry => ({
        value: familyValue(f.name, f.generic),
        label: f.name,
        face: familyValue(f.name, f.generic),
        group: 'Installed',
      }),
    ),
    ...GENERIC_FONTS.map((g): FontEntry => ({ value: g, label: g, face: g, group: 'Generic' })),
  ]
  const cur = current?.trim()
  if (cur && !rows.some((r) => sameFamily(r.value, cur)))
    rows.unshift({ value: cur, label: cur, face: cur, group: 'Current' })
  return rows
}

/** Rows whose label starts with the query first, then those that contain it; all for an empty query. */
export function matchFonts<T extends { label: string }>(entries: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...entries]
  const starts = entries.filter((e) => e.label.toLowerCase().startsWith(q))
  const rest = entries.filter(
    (e) => !e.label.toLowerCase().startsWith(q) && e.label.toLowerCase().includes(q),
  )
  return [...starts, ...rest]
}
