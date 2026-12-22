// A project's DESIGN.md (Google design.md front matter, as scripts/ds-theme.ts reads it) turned into
// what the design lint checks against (planning 20). CSS names follow ds-theme's output: colours,
// spacing, sizes, shadows, motion and layers as --<name>; fonts --font-<k>; radii --radius-<k>;
// typography --<k> as a font shorthand. The lint reads its rules from here, never its own list.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { parse } from 'yaml'

export interface Scale {
  px: number
  /** CSS custom property, e.g. --space-8. */
  name: string
  /** What to write, e.g. "var(--space-8)" or "font: var(--text-body)". */
  use: string
}

export interface DesignSystem {
  /** Where it was read from, for reports. */
  source: string
  /** Every CSS custom property the system defines, with its resolved value. */
  tokens: Map<string, string>
  /** Normalised colour value → token name. */
  colors: Map<string, string>
  spacing: Scale[]
  radius: Scale[]
  fontSize: Scale[]
  /** Lint rules the user switched off: front matter `lint: { off: [...] }`. Policy is the user's. */
  off: string[]
  /** Values the repo's tokens no longer have (plan 17 B4): normalised old value → the token that
   *  had it and what it is now. Objects still using one were made before the change. */
  retired?: Map<string, { token: string; now?: string }>
}

type Group = Record<string, unknown>

export function normColor(c: string): string {
  const s = c.trim().toLowerCase()
  if (s.startsWith('#') && (s.length === 4 || s.length === 5))
    return `#${[...s.slice(1)].map((ch) => ch + ch).join('')}`
  return s.replace(/\s+/g, '')
}

export const isColor = (v: string) =>
  /^#[0-9a-f]{3,8}$/i.test(v.trim()) ||
  /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(v.trim())

const pxOf = (v: unknown): number | undefined => {
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(String(v).trim())
  if (!m) return undefined
  if (m[2] === 'rem') return Number(m[1]) * 16
  if (!m[2] && Number(m[1]) !== 0) return undefined
  return Number(m[1])
}

export function parseDesignMd(text: string, source = 'DESIGN.md'): DesignSystem | undefined {
  const m = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
  if (!m) return undefined
  let fm: Group
  try {
    fm = (parse(m[1] as string) ?? {}) as Group
  } catch {
    return undefined
  }
  const group = (k: string) => (fm[k] && typeof fm[k] === 'object' ? (fm[k] as Group) : {})
  const colors = group('colors')
  const resolve = (v: unknown, depth = 0): string =>
    String(v).replace(/\{colors\.([\w-]+)\}/g, (all, name: string) =>
      depth < 8 && name in colors ? resolve(colors[name], depth + 1) : all,
    )

  const tokens = new Map<string, string>()
  const colorMap = new Map<string, string>()
  for (const [k, v] of Object.entries(colors)) {
    const value = resolve(v)
    tokens.set(`--${k}`, value)
    // Primitives and roles can share a value; the role (defined later) is the one to suggest.
    if (isColor(value)) colorMap.set(normColor(value), `--${k}`)
  }
  for (const [k, v] of Object.entries(group('fonts'))) tokens.set(`--font-${k}`, String(v))
  for (const k of ['spacing', 'sizes', 'shadows', 'motion', 'layers'])
    for (const [n, v] of Object.entries(group(k))) tokens.set(`--${n}`, resolve(v))

  const spacing: Scale[] = []
  for (const [n, v] of Object.entries(group('spacing'))) {
    const px = pxOf(v)
    if (px !== undefined) spacing.push({ px, name: `--${n}`, use: `var(--${n})` })
  }
  const radius: Scale[] = []
  for (const [n, v] of Object.entries(group('rounded'))) {
    tokens.set(`--radius-${n}`, String(v))
    const px = pxOf(v)
    if (px !== undefined) radius.push({ px, name: `--radius-${n}`, use: `var(--radius-${n})` })
  }
  const fontSize: Scale[] = []
  for (const [n, t] of Object.entries(group('typography'))) {
    const style = (t ?? {}) as Group
    tokens.set(`--${n}`, String(style.fontSize ?? ''))
    const px = pxOf(style.fontSize)
    if (px !== undefined && !fontSize.some((s) => s.px === px))
      fontSize.push({ px, name: `--${n}`, use: `font: var(--${n})` })
  }
  const lint = group('lint')
  const off = Array.isArray(lint.off) ? lint.off.map(String) : []
  return { source, tokens, colors: colorMap, spacing, radius, fontSize, off }
}

/** Reads a DESIGN.md when it exists, again only when it changed. */
export function designMdReader(path: string, label = 'DESIGN.md') {
  let mtime = -1
  let cached: DesignSystem | undefined
  return (): DesignSystem | undefined => {
    if (!existsSync(path)) {
      mtime = -1
      cached = undefined
      return undefined
    }
    const t = statSync(path).mtimeMs
    if (t !== mtime) {
      mtime = t
      cached = parseDesignMd(readFileSync(path, 'utf8'), label)
    }
    return cached
  }
}
