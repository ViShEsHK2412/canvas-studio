import { type Color, converter, formatHex, type Hsv, parse, type Rgb, toGamut } from 'culori'

/**
 * Color helpers for ColorField / ColorPicker (pure). Colors are CSS strings as the schema allows;
 * opacity lives beside the color, so the strings these helpers produce are always opaque.
 */

export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch'
export interface ColorValue {
  color: string
  opacity: number
}
/** Hue in degrees, saturation and value 0..1 (sRGB). */
export interface HSV {
  h: number
  s: number
  v: number
}

const toRgb = converter('rgb')
const toOklch = converter('oklch')
const toHsvMode = converter('hsv')
const toHsl = converter('hsl')
const mapToSrgb = toGamut('rgb', 'oklch')

const fixed = (value: number, digits: number) => {
  const n = Number(value.toFixed(digits))
  return String(Object.is(n, -0) ? 0 : n)
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function parseColor(css: string): Color | undefined {
  try {
    return parse(css.trim())
  } catch {
    return undefined
  }
}

/** The format a color string is written in, so edits keep writing it the same way. */
export function formatOf(css: string): ColorFormat {
  const text = css.trim().toLowerCase()
  if (text.startsWith('oklch') || text.startsWith('oklab')) return 'oklch'
  if (text.startsWith('rgb')) return 'rgb'
  if (text.startsWith('hsl')) return 'hsl'
  return 'hex'
}

/** The color mapped into sRGB (CSS Color 4 gamut mapping), or black when it doesn't parse. */
export function srgb(css: string): Rgb {
  const color = parseColor(css)
  if (!color) return { mode: 'rgb', r: 0, g: 0, b: 0 }
  const rgb = toRgb(color)
  const mapped = inSrgb(color) ? rgb : mapToSrgb(color)
  return {
    mode: 'rgb',
    r: clamp(mapped.r, 0, 1),
    g: clamp(mapped.g, 0, 1),
    b: clamp(mapped.b, 0, 1),
  }
}

/** True when the color can be shown in sRGB without gamut mapping. */
export function inSrgb(css: string | Color): boolean {
  const rgb = toRgb(typeof css === 'string' ? parseColor(css) : css)
  if (!rgb) return true
  const e = 1e-4
  return [rgb.r, rgb.g, rgb.b].every((c) => c >= -e && c <= 1 + e)
}

/** "#RRGGBB" (upper-case) of the color as shown in sRGB. */
export function hexOf(css: string): string {
  return formatHex(srgb(css)).toUpperCase()
}

/** Alpha written inside the color string itself (e.g. #ff000080), 1 when there is none. */
export function alphaOf(css: string): number {
  return parseColor(css)?.alpha ?? 1
}

/**
 * The same color with its own alpha set to `alpha` (1 removes it), written in its own notation so
 * nothing else changes: oklch / lab / color(display-p3 …) stay wide-gamut, rgb()/hsl() keep their
 * syntax, and only hex and named colors become "#RRGGBB" (+ two alpha digits when not opaque).
 */
export function withAlpha(css: string, alpha: number): string {
  const raw = css.trim()
  const parsed = parseColor(raw)
  if (!parsed) return raw
  const a = clamp(alpha, 0, 1)
  const solid = a >= 1
  const fn = /^([a-z-]+)\((.*)\)$/is.exec(raw)
  if (fn) {
    const name = fn[1] as string
    const body = fn[2] as string
    if (body.includes(',')) {
      // Legacy comma syntax: rgb(1, 2, 3) / rgba(1, 2, 3, 0.5), and the same for hsl.
      const channels = body
        .split(',')
        .slice(0, 3)
        .map((part) => part.trim())
        .join(', ')
      const base = name.replace(/a$/i, '')
      return solid ? `${base}(${channels})` : `${base}a(${channels}, ${fixed(a, 3)})`
    }
    const channels = body.replace(/\s*\/.*$/s, '').trim()
    return solid ? `${name}(${channels})` : `${name}(${channels} / ${fixed(a, 3)})`
  }
  // A named color with no alpha of its own stays as written when opaque.
  if (solid && !raw.startsWith('#') && (parsed.alpha ?? 1) >= 1) return raw
  const hex = formatHex(parsed).toUpperCase()
  if (solid) return hex
  return `${hex}${Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')}`
}

/** HSV of the color in sRGB; `hue` stands in where the color has none (grays, black, white). */
export function hsvOf(css: string, hue = 0): HSV {
  const hsv = toHsvMode(srgb(css))
  const h = hsv.h === undefined || Number.isNaN(hsv.h) || hsv.s < 1e-4 ? hue : hsv.h
  return { h, s: hsv.s, v: hsv.v }
}

/** Write an sRGB color in the chosen format. HSL keeps `hue` for grays so the plane doesn't jump. */
export function formatColor(rgb: Rgb, format: ColorFormat, hue?: number): string {
  if (format === 'hex') return formatHex(rgb)
  if (format === 'rgb') {
    const c = [rgb.r, rgb.g, rgb.b].map((v) => fixed(clamp(v, 0, 1) * 255, 0))
    return `rgb(${c.join(' ')})`
  }
  if (format === 'hsl') {
    const [h, s, l] = channelsOf(rgb, 'hsl')
    return `hsl(${fixed(s === 0 && hue !== undefined ? hue : (h ?? 0), 1)} ${fixed(s ?? 0, 1)}% ${fixed(l ?? 0, 1)}%)`
  }
  const [l, c, h] = channelsOf(rgb, 'oklch')
  return oklchString(l ?? 0, c ?? 0, h ?? 0)
}

const oklchString = (l: number, c: number, h: number) =>
  `oklch(${fixed(l / 100, 4)} ${fixed(c, 4)} ${fixed(h, 2)})`

export function fromHsv({ h, s, v }: HSV, format: ColorFormat): string {
  const rgb = toRgb({ mode: 'hsv', h, s, v } satisfies Hsv)
  return formatColor(rgb, format, h)
}

export interface Channel {
  handle: string
  label: string
  min: number
  max: number
  step: number
  precision: number
  unit?: string
}

export const CHANNELS: Record<Exclude<ColorFormat, 'hex'>, readonly Channel[]> = {
  rgb: [
    { handle: 'R', label: 'Red', min: 0, max: 255, step: 1, precision: 0 },
    { handle: 'G', label: 'Green', min: 0, max: 255, step: 1, precision: 0 },
    { handle: 'B', label: 'Blue', min: 0, max: 255, step: 1, precision: 0 },
  ],
  hsl: [
    { handle: 'H', label: 'Hue', min: 0, max: 360, step: 1, precision: 1, unit: '°' },
    { handle: 'S', label: 'Saturation', min: 0, max: 100, step: 1, precision: 1 },
    { handle: 'L', label: 'Lightness', min: 0, max: 100, step: 1, precision: 1 },
  ],
  oklch: [
    { handle: 'L', label: 'Lightness', min: 0, max: 100, step: 1, precision: 2 },
    { handle: 'C', label: 'Chroma', min: 0, max: 0.4, step: 0.01, precision: 4 },
    { handle: 'H', label: 'Hue', min: 0, max: 360, step: 1, precision: 2, unit: '°' },
  ],
}

/**
 * Channel values in display units: RGB 0..255, HSL degrees/percent, OKLCH lightness 0..100,
 * chroma, hue. RGB and HSL read the sRGB-mapped color; OKLCH reads the color itself (it may be
 * outside sRGB). Missing hues (grays) read as `hue`.
 */
export function channelsOf(
  css: string | Rgb,
  format: Exclude<ColorFormat, 'hex'>,
  hue = 0,
): number[] {
  const source = typeof css === 'string' ? (format === 'oklch' ? parseColor(css) : srgb(css)) : css
  if (format === 'rgb') {
    const rgb = toRgb(source) ?? { r: 0, g: 0, b: 0 }
    return [rgb.r * 255, rgb.g * 255, rgb.b * 255]
  }
  if (format === 'hsl') {
    const hsl = toHsl(source) ?? { h: 0, s: 0, l: 0 }
    return [hsl.h ?? hue, hsl.s * 100, hsl.l * 100]
  }
  const ok = toOklch(source) ?? { l: 0, c: 0, h: 0 }
  return [ok.l * 100, ok.c, ok.c < 1e-4 || ok.h === undefined ? hue : ok.h]
}

/** Inverse of channelsOf: the color string for edited channel values. */
export function fromChannels(
  values: readonly number[],
  format: Exclude<ColorFormat, 'hex'>,
): string {
  const [a = 0, b = 0, c = 0] = values
  if (format === 'rgb')
    return formatColor({ mode: 'rgb', r: a / 255, g: b / 255, b: c / 255 }, 'rgb')
  if (format === 'hsl') return `hsl(${fixed(a, 1)} ${fixed(b, 1)}% ${fixed(c, 1)}%)`
  return oklchString(a, b, c)
}

/** Schema rule (packages/schema Color): hex, a color function, or a named color. */
const COLOR_SYNTAX =
  /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\([0-9a-zA-Z.%,/\s+-]*\))$/

/**
 * Read what was typed in a hex field. Bare or #-prefixed hex (3, 4, 6 or 8 digits) becomes
 * "#rrggbb", with any alpha digits split out as `opacity`. Other CSS colors the schema allows are
 * kept as typed. Returns null for anything else.
 */
export function parseColorInput(text: string): { color: string; opacity?: number } | null {
  const raw = text.trim()
  if (/^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) {
    const color = parseColor(raw.startsWith('#') ? raw : `#${raw}`)
    if (!color) return null
    const hex = formatHex(color)
    // Opacity is edited in whole percent, so keep the split-out alpha to 0.01.
    if (color.alpha === undefined) return { color: hex }
    return { color: hex, opacity: Math.round(color.alpha * 100) / 100 }
  }
  const color = raw.length > 64 ? undefined : parseColor(raw)
  if (!color) return null
  let value: string
  if (COLOR_SYNTAX.test(raw)) value = raw
  else if (/^[a-z]+$/i.test(raw)) value = raw.toLowerCase()
  else return null
  if (color.alpha === undefined || color.alpha >= 1) return { color: value }
  // Alpha moves to `opacity` (as for hex), or it would apply twice. "rgb(1 2 3 / 50%)" and
  // "rgba(1, 2, 3, 0.5)" keep their notation without it; anything else (transparent) becomes hex.
  const opaque = value
    .replace(/\s*\/[^)]*\)$/, ')')
    .replace(/^(rgb|hsl)a?\(([^,]*,[^,]*,[^,]*),[^)]*\)$/i, '$1($2)')
  const plain = parseColor(opaque)?.alpha === undefined && opaque !== value
  return { color: plain ? opaque : formatHex(color), opacity: Math.round(color.alpha * 100) / 100 }
}

/** WCAG 2 contrast ratio between two opaque CSS colours, e.g. read from getComputedStyle. */
export function contrastRatio(a: string, b: string): number {
  const lum = (css: string) => {
    const c = srgb(css)
    const ch = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b)
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
