// Design measurements on the rendered page (planning 19 step 3, plan 20 step 1b). measure-page.js
// reads facts; the functions here judge them. Same rules as the lint: the scales come from the
// project's DESIGN.md when there is one, silent when unsure, and every finding names its fix.
import { readFileSync } from 'node:fs'
import type { DesignSystem, Scale } from '../objects/design-system.ts'

export const METRICS = [
  'layout',
  'contrast',
  'spacing',
  'type',
  'hierarchy',
  'components',
  'data',
  'palette',
  'target-size',
] as const
export type Metric = (typeof METRICS)[number]
type Rgb = [number, number, number]

/**
 * Trusted to say "fix this": they passed the admission harness (npm run quality:admit, results in
 * planning 19). The others are advice, reported apart.
 */
export const GATES: ReadonlySet<Metric> = new Set([
  'layout',
  'contrast',
  'type',
  'hierarchy',
  'data',
])

export interface QualityFinding {
  metric: Metric
  selector: string
  /** The text it is about, to find it by. */
  text?: string
  value: string
  fix: string
  /** The same finding on more elements. */
  count?: number
  /** Only at these viewport widths. */
  widths?: number[]
  /** Advice even though its metric is a gate: a rule the harness has not proved. */
  hint?: true
}

export interface ControlFact {
  s: string
  t: string
  b: [number, number, number, number]
  button: boolean
  fs: number
  fw: number
  px: number
  py: number
  r: number
  fg: Rgb
  bg?: Rgb
  behind?: Rgb
  inline?: boolean
  /** Inside a zoomed preview: its drawn size says nothing about the real one. */
  scaled?: boolean
  disabled?: boolean
  state?: boolean
}

export interface TextFact {
  s: string
  t: string
  n: number
  fs: number
  fw: number
  ff: string
  upper?: boolean
  disabled?: boolean
  hidden?: boolean
  covered?: boolean
  /** [text colour, background] as painted, one per colour the background can take. */
  pairs?: [Rgb, Rgb][]
}

/** What measure-page.js returns. Short keys: s selector, t text, v value in px. */
export interface Facts {
  viewport: [number, number]
  ms: number
  texts: TextFact[]
  /** Texts over a picture or an effect, whose background can't be read from styles. */
  unknownBg: number
  layout: {
    k: 'cut' | 'spill' | 'overlap' | 'scroll'
    s: string
    t: string
    px: number
    /** The other element: the box it leaves, or the text it covers. */
    o?: string
    ot?: string
  }[]
  gaps: { v: number; s: string }[]
  paddings: { v: number; s: string }[]
  controls: ControlFact[]
  headings: { s: string; t: string; level: number; fs: number; fw: number; aside?: boolean }[]
  bars: { s: string; said: number; drawn: number; from: string }[]
  sums: { s: string; t: string; said: number; sum: number; slack: number; whole: boolean }[]
  paints: { c: Rgb; s: string; n: number }[]
  palette: [string, [number, number, number, number]][]
}

const pageSource = readFileSync(new URL('./measure-page.js', import.meta.url), 'utf8')
const pageFn = pageSource.slice(pageSource.indexOf('(opts) =>'))

/** Evaluated in an object's page; returns Facts. */
export const measureScript = (design?: DesignSystem) =>
  `(${pageFn})(${JSON.stringify({
    palette: Object.fromEntries([...(design?.colors ?? [])].map(([value, name]) => [name, value])),
  })})`

// --- colour ---------------------------------------------------------------------------------------

const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** WCAG 2 contrast ratio. */
export const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
const apart = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const tokensOf = (f: Facts) =>
  f.palette
    .filter(([, c]) => c[3] === 1)
    .map(([name, c]) => ({ name, c: [c[0], c[1], c[2]] as Rgb }))

/** The nearest colour that passes on every background: a token when one does, else a shade. */
function readable(fg: Rgb, bgs: Rgb[], need: number, f: Facts): string {
  const passes = (c: Rgb) => bgs.every((b) => contrast(c, b) >= need)
  const token = tokensOf(f)
    .filter((t) => passes(t.c))
    .sort((a, b) => apart(a.c, fg) - apart(b.c, fg))[0]
  if (token) return `color: var(${token.name})`
  for (let k = 1; k <= 25; k++)
    for (const end of [0, 255]) {
      const c = fg.map((v) => Math.round(v + ((end - v) * k) / 25)) as Rgb
      if (passes(c)) return `color: ${hex(c)}`
    }
  return 'Change the background: no text colour passes on this one.'
}

// --- the metrics ----------------------------------------------------------------------------------

type Judge = (f: Facts, d?: DesignSystem) => Omit<QualityFinding, 'metric'>[]

const layout: Judge = (f) =>
  f.layout.map((x) => {
    const base = { selector: x.s, ...(x.t ? { text: x.t } : {}) }
    if (x.k === 'cut')
      return {
        ...base,
        value: `text cut off by ${x.px}px`,
        fix: 'Give its box room (min-height, wrapping), or end it with text-overflow: ellipsis.',
      }
    if (x.k === 'spill')
      return {
        ...base,
        value: `text runs ${x.px}px out of ${x.o}`,
        fix: 'Let it wrap, or let the box grow with it (no fixed width or height; min-width: 0 in flex).',
      }
    if (x.k === 'overlap')
      return {
        ...base,
        value: `drawn over "${x.ot}" (${x.o})`,
        fix: 'Give both their own space: remove the negative margin or absolute position.',
      }
    return {
      ...base,
      value: `page scrolls sideways by ${x.px}px`,
      fix: `Make ${x.s} fit: max-width: 100%, wrap, or scroll inside its own box.`,
    }
  })

const contrastOf: Judge = (f) =>
  f.texts.flatMap((t) => {
    // Disabled text is exempt. A hidden glyph is decoration; hidden words are still read by eye.
    if (!t.pairs || t.disabled || (t.hidden && (t.t.match(/[\p{L}\p{N}]/gu) ?? []).length < 3))
      return []
    const need = t.fs >= 24 || (t.fs >= 18.66 && t.fw >= 700) ? 3 : 4.5
    // Over a gradient only what fails on every stop: the rest depends on where the text sits.
    const best = Math.max(...t.pairs.map(([fg, bg]) => contrast(fg, bg)))
    if (best >= need - 0.05) return []
    const [fg, bg] = t.pairs[0] as [Rgb, Rgb]
    return [
      {
        selector: t.s,
        text: t.t,
        value: `${(Math.floor(best * 10) / 10).toFixed(1)}:1 (${hex(fg)} on ${hex(bg)}), needs ${need}:1`,
        fix: readable(
          fg,
          t.pairs.map((p) => p[1]),
          need,
          f,
        ),
      },
    ]
  })

const nearest = (v: number, scale: Scale[]) =>
  [...scale].sort((a, b) => Math.abs(a.px - v) - Math.abs(b.px - v))[0] as Scale

const spacing: Judge = (f, d) => {
  const uses = new Map<number, { n: number; s: string; gap: boolean }>()
  const count = (list: Facts['gaps'], gap: boolean) => {
    for (const { v, s } of list) {
      const u = uses.get(v)
      if (u) u.n++
      else uses.set(v, { n: 1, s, gap })
    }
  }
  count(f.gaps, true)
  count(f.paddings, false)
  return [...uses].flatMap(([v, u]) => {
    let fix: string
    if (d?.spacing.length) {
      const to = nearest(v, d.spacing)
      if (Math.abs(to.px - v) <= 0.6) return []
      fix = `${to.use} (${to.px}px)`
    } else {
      // No scale to check against: only a value that just misses one used far more often.
      const main = [...uses].find(
        ([w, x]) => Math.abs(w - v) > 0.6 && Math.abs(w - v) <= 1.6 && x.n >= 4 && x.n >= u.n * 4,
      )
      if (!main) return []
      fix = `${main[0]}px, as ${main[1].n} others here`
    }
    return [
      {
        selector: u.s,
        value: `${v}px ${u.gap ? 'gap' : 'padding'}`,
        fix,
        ...(u.n > 1 ? { count: u.n } : {}),
      },
    ]
  })
}

const MONO = /mono|code|consol|courier|menlo/i
const MAX_SIZES = 7
const type: Judge = (f, d) => {
  const out: ReturnType<Judge> = []
  const texts = f.texts.filter((t) => !t.covered)
  const sizes = new Map<number, { chars: number; s: string; t: string }>()
  for (const t of texts) {
    const u = sizes.get(t.fs)
    if (u) u.chars += t.n
    else sizes.set(t.fs, { chars: t.n, s: t.s, t: t.t })
  }
  const sorted = [...sizes].sort((a, b) => a[0] - b[0])
  const scale = d?.fontSize ?? []
  for (const [i, [fs, u]] of sorted.entries()) {
    if (scale.length) {
      const to = nearest(fs, scale)
      if (Math.abs(to.px - fs) > 0.3)
        out.push({
          selector: u.s,
          text: u.t,
          value: `${fs}px text, not on the type scale`,
          fix: `${to.use} (${to.px}px)`,
        })
      continue
    }
    const below = sorted[i - 1]
    if (!below || fs - below[0] >= 1) continue
    const [odd, main] = below[1].chars < u.chars ? [below[1], fs] : [u, below[0]]
    out.push({
      selector: odd.s,
      text: odd.t,
      value: `${below[0]}px beside ${fs}px: too close to read as two sizes`,
      fix: `font-size: ${main}px`,
    })
  }
  if (!scale.length && sorted.length > MAX_SIZES)
    out.push({
      selector: 'body',
      value: `${sorted.length} text sizes (${sorted.map(([s]) => s).join(', ')}px)`,
      fix: `Keep ${MAX_SIZES} or fewer: merge the sizes that sit next to each other.`,
      // A type specimen or a design-system page has many on purpose.
      hint: true,
    })
  const tiny = texts.filter((t) => t.fs < (t.upper ? 10 : 11) && /\p{L}{2}/u.test(t.t))
  if (tiny[0])
    out.push({
      selector: tiny[0].s,
      text: tiny[0].t,
      value: `${tiny[0].fs}px text`,
      fix: 'Use 12px or more; 11px only for short labels.',
      ...(tiny.length > 1 ? { count: tiny.length } : {}),
    })
  const families = [...new Set(texts.map((t) => t.ff))].filter((x) => !MONO.test(x))
  if (families.length > 2)
    out.push({
      selector: 'body',
      value: `${families.length} typefaces (${families.join(', ')})`,
      fix: 'Keep two, plus one monospace.',
    })
  return out
}

const hierarchy: Judge = (f) => {
  const out: ReturnType<Judge> = []
  const hs = f.headings.filter((h) => !h.aside)
  hs.forEach((h, i) => {
    // The heading this one sits under: the last one before it with a higher rank.
    const parent = hs.slice(0, i).findLast((p) => p.level < h.level)
    if (parent && h.fs > parent.fs + 0.5)
      out.push({
        selector: h.s,
        text: h.t,
        value: `h${h.level} at ${h.fs}px is bigger than its h${parent.level} "${parent.t}" at ${parent.fs}px`,
        fix: `Make it smaller than ${parent.fs}px, or swap the two levels.`,
      })
  })
  // Only a page has a title to judge, not a panel: wide, with an h1 and running text.
  const top = hs.find((h) => h.level === 1)
  const chars = new Map<number, number>()
  for (const t of f.texts) if (t.n >= 40) chars.set(t.fs, (chars.get(t.fs) ?? 0) + t.n)
  const body = [...chars].sort((a, b) => b[1] - a[1])[0]
  if (top && body && body[1] >= 200 && f.viewport[0] >= 900 && top.fs < body[0] * 1.6 - 0.5)
    out.push({
      selector: top.s,
      text: top.t,
      value: `the title is ${top.fs}px, only ${(top.fs / body[0]).toFixed(1)}× the body text`,
      fix: `font-size: ${Math.ceil(body[0] * 1.6)}px or more`,
      hint: true,
    })
  return out
}

const components: Judge = (f) => {
  const out: ReturnType<Judge> = []
  const buttons = f.controls.filter((c) => c.button && c.t.length > 1 && !c.disabled && !c.state)
  const filled: (ControlFact & { bg: Rgb })[] = []
  for (const c of buttons) {
    const { bg, behind } = c
    if (!bg || !behind || contrast(bg, behind) < 3) continue
    // Hover and pressed shades of one fill are the same button.
    if (!filled.some((x) => apart(x.bg, bg) < 60)) filled.push({ ...c, bg })
  }
  const last = filled[2]
  if (last)
    out.push({
      selector: last.s,
      text: last.t,
      value: `${filled.length} filled button colours (${filled.map((x) => hex(x.bg)).join(', ')})`,
      fix: 'Keep one for the main action; make the others outlined or plain.',
    })
  // Buttons that are clearly the same kind, with a radius or padding that just misses. A 2px step in
  // padding is often meant (a compact button); in a radius it never is.
  const kinds = Map.groupBy(buttons, (c) =>
    [c.bg ? hex(c.bg) : 'none', hex(c.fg), c.fs, c.fw].join('|'),
  )
  for (const group of kinds.values())
    for (const [k, name, most] of [
      ['r', 'border-radius', 3],
      ['px', 'horizontal padding', 1.6],
      ['py', 'vertical padding', 1.6],
    ] as const) {
      const [first, ...rest] = [...Map.groupBy(group, (c) => c[k])].sort(
        (a, b) => b[1].length - a[1].length,
      )
      if (!first) continue
      const [main, same] = first
      for (const [v, odd] of rest) {
        const off = Math.abs(v - main)
        const o = odd[0]
        if (!o || off < 0.8 || off > most || same.length < odd.length * 2) continue
        out.push({
          selector: o.s,
          text: o.t,
          value: `${name} ${v}px; the ${same.length} other buttons like it have ${main}px`,
          fix: `${name}: ${main}px`,
          ...(odd.length > 1 ? { count: odd.length } : {}),
        })
      }
    }
  return out
}

const data: Judge = (f) => [
  ...f.bars
    .filter((b) => Math.abs(b.said - b.drawn) > 5)
    .map((b) => ({
      selector: b.s,
      value: `bar drawn at ${Math.round(b.drawn)}%, but ${b.from} says ${b.said}%`,
      fix: `Set the fill to ${b.said}%, or correct the number.`,
    })),
  ...f.sums
    .filter((s) => Math.abs(s.said - s.sum) > (s.whole ? 0.5 : s.slack))
    .map((s) => ({
      selector: s.s,
      text: s.t,
      value: `total says ${s.said}, the rows add up to ${s.sum}`,
      fix: 'Correct the total or the rows.',
    })),
]

const palette: Judge = (f) => {
  const known = tokensOf(f)
  if (!known.length) return []
  return f.paints.flatMap(({ c, s, n }) => {
    const to = [...known].sort((a, b) => apart(a.c, c) - apart(b.c, c))[0]
    // Black and white are always allowed, as in the lint. A few steps apart is rounding.
    if (!to || apart(to.c, c) <= 4 || hex(c) === '#000000' || hex(c) === '#ffffff') return []
    return [
      {
        selector: s,
        value: `${hex(c)} is not a project colour`,
        fix: `var(${to.name})`,
        ...(n > 1 ? { count: n } : {}),
      },
    ]
  })
}

const MIN_TARGET = 24
const targetSize: Judge = (f) => {
  const centre = (c: ControlFact) => [c.b[0] + c.b[2] / 2, c.b[1] + c.b[3] / 2] as const
  return f.controls.flatMap((c) => {
    if (c.inline || c.scaled || c.disabled || Math.min(c.b[2], c.b[3]) >= MIN_TARGET - 0.5)
      return []
    // WCAG 2.5.8 allows a small target with enough room around it.
    const [x, y] = centre(c)
    const crowded = f.controls.some((o) => {
      const [a, b] = centre(o)
      return o !== c && Math.hypot(a - x, b - y) < MIN_TARGET - 0.5
    })
    if (!crowded) return []
    return [
      {
        selector: c.s,
        ...(c.t ? { text: c.t } : {}),
        value: `${Math.round(c.b[2])}×${Math.round(c.b[3])}px, with another control closer than ${MIN_TARGET}px`,
        fix: `At least ${MIN_TARGET}×${MIN_TARGET}px; a ::before with negative inset is enough.`,
      },
    ]
  })
}

const JUDGES: Record<Metric, Judge> = {
  layout,
  contrast: contrastOf,
  spacing,
  type,
  hierarchy,
  components,
  data,
  palette,
  'target-size': targetSize,
}

/** The same problem on many elements is one finding with a count. */
function merge(list: QualityFinding[]): QualityFinding[] {
  const by = new Map<string, QualityFinding>()
  for (const f of list) {
    // Layout values hold pixel amounts that differ per element: the kind of problem is enough.
    const what = f.metric === 'layout' ? f.fix : f.value
    // One colour pair that fails is one cause, whichever elements use it.
    const key = `${f.metric}|${f.metric === 'contrast' ? '' : f.selector}|${what}`
    const have = by.get(key)
    if (have) have.count = (have.count ?? 1) + (f.count ?? 1)
    else by.set(key, { ...f })
  }
  return [...by.values()]
}

/** Every finding on its own, for comparing two states of a page. */
export const judgeEach = (f: Facts, design?: DesignSystem): QualityFinding[] =>
  METRICS.filter((m) => !design?.off.includes(m)).flatMap((metric) =>
    JUDGES[metric](f, design).map((x) => ({ metric, ...x })),
  )

export const judge = (f: Facts, design?: DesignSystem): QualityFinding[] =>
  merge(judgeEach(f, design))

/** Layout problems that other viewport widths add to the ones already found at the object's own. */
export function atWidths(base: QualityFinding[], others: [number, QualityFinding[]][]) {
  const key = (f: QualityFinding) => `${f.selector}|${f.fix}`
  const had = new Set(base.filter((f) => f.metric === 'layout').map(key))
  const added = new Map<string, QualityFinding>()
  for (const [width, found] of others)
    for (const f of found) {
      if (f.metric !== 'layout' || had.has(key(f))) continue
      const have = added.get(key(f))
      if (have) have.widths?.push(width)
      else added.set(key(f), { ...f, widths: [width] })
    }
  return [...added.values()]
}

const MAX_GATES = 20
const MAX_HINTS = 8

export const isGate = (f: QualityFinding) => GATES.has(f.metric) && !f.hint

/** What the agent gets: what to fix, what to consider, and what could not be checked. */
export function qualityReport(findings: QualityFinding[], f: Facts) {
  const gates = findings.filter(isGate)
  const hints = findings.filter((x) => !isGate(x)).map(({ hint: _, ...x }) => x)
  return {
    gates: gates.slice(0, MAX_GATES),
    ...(gates.length > MAX_GATES ? { more_gates: gates.length - MAX_GATES } : {}),
    hints: hints.slice(0, MAX_HINTS),
    ...(hints.length > MAX_HINTS ? { more_hints: hints.length - MAX_HINTS } : {}),
    // Text over a picture or an effect: look at it with capture.
    ...(f.unknownBg ? { contrast_unknown: f.unknownBg } : {}),
  }
}
