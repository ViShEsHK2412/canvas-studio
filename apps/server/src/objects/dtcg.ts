// W3C Design Tokens (DTCG) files turned into the same DesignSystem a DESIGN.md gives (plan 17 B4).
// Groups nest; $type is inherited from the group; {a.b} aliases resolve; CSS names are the path in
// kebab case (--color-accent), as Style Dictionary writes them. Composite types other than
// typography's fontSize are skipped: the lint only reads colours, lengths and fonts.
import { type DesignSystem, isColor, normColor, type Scale } from './design-system.ts'

type Node = Record<string, unknown>

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[\s_.]+/g, '-')
    .toLowerCase()

const isGroup = (v: unknown): v is Node => !!v && typeof v === 'object' && !Array.isArray(v)

/** A DTCG value as CSS text, or undefined for types the lint can't use. */
function cssValue(v: unknown, type: string | undefined): string | undefined {
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return type === 'fontFamily' ? v.map(String).join(', ') : undefined
  if (!isGroup(v)) return undefined
  if (typeof v.hex === 'string') return v.hex
  if (Array.isArray(v.components) && typeof v.colorSpace === 'string') {
    const c = v.components.map((n) => (typeof n === 'number' ? n : 0))
    const a = typeof v.alpha === 'number' && v.alpha !== 1 ? ` / ${v.alpha}` : ''
    return v.colorSpace === 'srgb'
      ? `rgb(${c.map((n) => Math.round(n * 255)).join(' ')}${a})`
      : `color(${v.colorSpace} ${c.join(' ')}${a})`
  }
  if ('value' in v && typeof v.unit === 'string') return `${v.value}${v.unit}`
  return undefined
}

const pxOf = (v: string): number | undefined => {
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(v.trim())
  if (!m) return undefined
  if (m[2] === 'rem') return Number(m[1]) * 16
  if (!m[2] && Number(m[1]) !== 0) return undefined
  return Number(m[1])
}

const KIND = {
  spacing: /^(?:spacing|space|spaces|gap|gaps|size-spacing)$/,
  radius: /^(?:radius|radii|rounded|corner|corners|border-radius)$/,
  fontSize: /^(?:font-size|font-sizes|text|type-size)$/,
}

export function parseDtcg(json: unknown, source = 'tokens.json'): DesignSystem | undefined {
  if (!isGroup(json)) return undefined
  const raw = new Map<string, { value: unknown; type?: string; path: string[] }>()
  const walk = (node: Node, path: string[], type: string | undefined) => {
    const t = typeof node.$type === 'string' ? node.$type : type
    if ('$value' in node) {
      raw.set(path.join('.'), { value: node.$value, ...(t ? { type: t } : {}), path })
      return
    }
    for (const [k, v] of Object.entries(node))
      if (!k.startsWith('$') && isGroup(v)) walk(v, [...path, k], t)
  }
  walk(json, [], undefined)
  if (!raw.size) return undefined

  const resolve = (v: unknown, depth = 0): unknown => {
    if (typeof v !== 'string') return v
    const whole = /^\{([^{}]+)\}$/.exec(v.trim())
    if (whole) {
      const target = raw.get(whole[1] as string)
      return target && depth < 8 ? resolve(target.value, depth + 1) : v
    }
    return v.replace(/\{([^{}]+)\}/g, (all, ref: string) => {
      const r = depth < 8 ? resolve(raw.get(ref)?.value, depth + 1) : undefined
      return typeof r === 'string' || typeof r === 'number' ? String(r) : all
    })
  }

  const tokens = new Map<string, string>()
  const colors = new Map<string, string>()
  const spacing: Scale[] = []
  const radius: Scale[] = []
  const fontSize: Scale[] = []
  for (const { value, type, path } of raw.values()) {
    const name = `--${path.map(kebab).join('-')}`
    const v = resolve(value)
    if (type === 'typography' && isGroup(v)) {
      const size = cssValue(resolve(v.fontSize), 'dimension')
      if (!size) continue
      tokens.set(name, size)
      const n = pxOf(size)
      if (n !== undefined && !fontSize.some((s) => s.px === n))
        fontSize.push({ px: n, name, use: `font: var(${name})` })
      continue
    }
    const css = cssValue(v, type)
    if (css === undefined) continue
    tokens.set(name, css)
    if (type === 'color' || isColor(css)) colors.set(normColor(css), name)
    const n = pxOf(css)
    if (n === undefined) continue
    const segs = path.map(kebab)
    const has = (re: RegExp) => segs.slice(0, -1).some((s) => re.test(s))
    const scale = { px: n, name, use: `var(${name})` }
    if (has(KIND.spacing)) spacing.push(scale)
    else if (has(KIND.radius)) radius.push(scale)
    else if (has(KIND.fontSize) && !fontSize.some((s) => s.px === n)) fontSize.push(scale)
  }
  return { source, tokens, colors, spacing, radius, fontSize, off: [] }
}

/** DESIGN.md first: on a name both define, its value wins; its scales win when it has them. */
export function mergeDesign(
  parts: (DesignSystem | undefined)[],
  source: string,
): DesignSystem | undefined {
  const list = parts.filter((p): p is DesignSystem => !!p)
  if (!list.length) return undefined
  if (list.length === 1) return { ...(list[0] as DesignSystem), source }
  const tokens = new Map<string, string>()
  const colors = new Map<string, string>()
  for (const p of [...list].reverse()) {
    for (const [k, v] of p.tokens) tokens.set(k, v)
    for (const [k, v] of p.colors) colors.set(k, v)
  }
  const first = (k: 'spacing' | 'radius' | 'fontSize') => list.find((p) => p[k].length)?.[k] ?? []
  return {
    source,
    tokens,
    colors,
    spacing: first('spacing'),
    radius: first('radius'),
    fontSize: first('fontSize'),
    off: [...new Set(list.flatMap((p) => p.off))],
  }
}
