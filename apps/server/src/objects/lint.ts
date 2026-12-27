// Design lint for canvas objects (planning 20 step 1, research 20). Plain CSS and HTML, read
// statically: cheap enough to run after every write. Three rules shape every check:
// - rules come from the project's DESIGN.md when there is one, else the object's own tokens,
//   never a list in this file;
// - silent when unsure: a value it can't resolve (calc, var, JS-set) gets no finding;
// - every finding names the fix, with the nearest allowed value when there is one.
import postcss, { type AtRule, type Container, type Declaration } from 'postcss'
import { type DesignSystem, normColor } from './design-system.ts'

export const LINT_RULES = [
  'no-raw-colors',
  'no-off-scale',
  'no-unknown-tokens',
  'no-new-tokens',
  'no-inline-styles',
  'transition-all',
  'reduced-motion',
  'broken-link',
] as const
export type LintRule = (typeof LINT_RULES)[number]

export interface Finding {
  rule: LintRule
  file: string
  line: number
  /** The offending source, short. */
  text: string
  fix: string
  /** Same rule, file and text more than once. */
  count?: number
}

export interface LintOptions {
  /** Rules the user switched off. */
  off?: readonly string[]
  /** The project's DESIGN.md: its tokens and scales become the rules, and tokens minted outside
   *  it (or redefined with another value) are flagged. */
  design?: DesignSystem | undefined
  /** Whether a `data-go` link leads to a design. Without it, where links go isn't checked. */
  linked?: (to: string) => boolean
}

interface Sheet {
  file: string
  css: string
  /** Line of the sheet's first line in its file, minus one (inline <style> blocks). */
  offset: number
}

const COLOR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[^)]*\)/gi
const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi
const SPACING_PROP =
  /^(?:(?:margin|padding)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?|gap|row-gap|column-gap)$/
const RADIUS_PROP = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/
export const KINDS = {
  spacing: { prop: SPACING_PROP, token: /^--(?:space|spacing|gap)(?:-|$)/, base: 4 },
  radius: { prop: RADIUS_PROP, token: /^--(?:radius|rounded|corner)(?:-|$)/, base: 0 },
  'font-size': { prop: /^font-size$/, token: /^--(?:text|font-size|fs|type)-/, base: 0 },
} as const
type Kind = keyof typeof KINDS
// Pure black and white (any alpha) are allowed, as in shadcn/lint: shadows and image outlines use them.
const BLACK_WHITE =
  /^(?:#(?:000|fff)(?:[0-9a-f]|[0-9a-f]{2}0{0}|000|fff)?|#(?:000000|ffffff)(?:[0-9a-f]{2})?|rgba?\(\s*(?:0[\s,]+0[\s,]+0|255[\s,]+255[\s,]+255)\b[^)]*\)|ok(?:lch|lab)\(\s*(?:0|1|100%|0%)(?:\.0+)?\s+0(?:\.0+)?\s+0(?:\.0+)?(?:\s*\/[^)]*)?\))$/i
const TIMING = /^(?:ease(?:-in|-out|-in-out)?|linear|step-start|step-end|initial|inherit|unset)$/
const MOTION_TRANSITION = /\b(?:all|transform|translate|scale|rotate)\b/

/** Every stylesheet in an object: its .css files and the <style> blocks of its HTML files. */
function sheets(files: Record<string, string>): Sheet[] {
  const out: Sheet[] = []
  for (const [file, src] of Object.entries(files)) {
    if (file.endsWith('.css')) out.push({ file, css: src, offset: 0 })
    else if (file.endsWith('.html'))
      for (const m of src.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
        const start = (m.index ?? 0) + m[0].indexOf('>') + 1
        out.push({ file, css: m[1] ?? '', offset: lineAt(src, start) - 1 })
      }
  }
  return out
}

const lineAt = (s: string, i: number) => s.slice(0, i).split('\n').length

function parse(css: string): postcss.Root | undefined {
  try {
    return postcss.parse(css)
  } catch {
    return undefined
  }
}

/** Declarations with their @media/@supports context. */
function decls(root: postcss.Root) {
  const out: { d: Declaration; at: string }[] = []
  const walk = (node: Container, at: string) => {
    for (const c of node.nodes ?? []) {
      if (c.type === 'decl') out.push({ d: c, at })
      else if (c.type === 'rule') walk(c, at)
      else if (c.type === 'atrule') {
        const a = c as AtRule
        if (a.name === 'keyframes' || a.name.endsWith('-keyframes')) continue
        if (a.nodes) walk(a, `${at}@${a.name} ${a.params} `)
      }
    }
  }
  walk(root, '')
  return out
}

/** A length in px, or undefined when it isn't a plain px/rem length. */
export function px(v: string): number | undefined {
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(v.trim())
  if (!m) return undefined
  const n = Number(m[1])
  if (m[2] === 'rem') return n * 16
  if (!m[2] && n !== 0) return undefined
  return n
}

const short = (s: string) => (s.length > 80 ? `${s.slice(0, 77)}…` : s)

export function lintObject(files: Record<string, string>, opts: LintOptions = {}): Finding[] {
  const design = opts.design
  const off = new Set([...(opts.off ?? []), ...(design?.off ?? [])])
  const on = (r: LintRule) => !off.has(r)
  const all = sheets(files)
  const roots = all.map((s) => ({ ...s, root: parse(s.css) }))
  const findings: Finding[] = []
  const add = (f: Finding) => {
    if (on(f.rule)) findings.push(f)
  }

  // --- what the object defines -----------------------------------------------------------------
  const tokens = new Map<string, { value: string; file: string; line: number }>()
  for (const s of roots)
    s.root?.walkDecls(/^--/, (d) => {
      if (!tokens.has(d.prop))
        tokens.set(d.prop, {
          value: d.value,
          file: s.file,
          line: s.offset + (d.source?.start?.line ?? 1),
        })
    })
  const inline = [...Object.entries(files)].filter(([f]) => f.endsWith('.html'))
  for (const [, src] of inline)
    for (const m of src.matchAll(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi))
      for (const p of (m[1] ?? m[2] ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g))
        if (!tokens.has(p[1] as string))
          tokens.set(p[1] as string, { value: (p[2] as string).trim(), file: '', line: 0 })
  const scripts = Object.entries(files)
    .filter(([f]) => f.endsWith('.js') || f.endsWith('.html'))
    .map(([, s]) => s)
    .join('\n')
  // A script that builds token names ('--r-' + key, `--${k}-text`) may define any with that prefix.
  const built = [...scripts.matchAll(/['"`](--[\w-]*)(?:['"]\s*\+|\$\{)/g)].map(
    (m) => m[1] as string,
  )
  const dynamic = (name: string) => built.some((p) => name.startsWith(p))

  // The rules: the project's DESIGN.md when there is one, else what the object defines itself.
  const colorTokens = new Map<string, string>(design?.colors)
  if (!design)
    for (const [name, t] of tokens) {
      const v = t.value.trim()
      if (
        /^#[0-9a-f]{3,8}$/i.test(v) ||
        /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(v)
      )
        colorTokens.set(normColor(v), name)
    }
  /** px → what to write, e.g. 8 → "var(--space-8)". */
  const scales: Record<Kind, Map<number, string>> = {
    spacing: new Map(design?.spacing.map((x) => [x.px, x.use])),
    radius: new Map(design?.radius.map((x) => [x.px, x.use])),
    'font-size': new Map(design?.fontSize.map((x) => [x.px, x.use])),
  }
  for (const [name, t] of tokens)
    for (const k of Object.keys(KINDS) as Kind[]) {
      if (design?.[k === 'font-size' ? 'fontSize' : k].length) continue
      if (!KINDS[k].token.test(name)) continue
      const n = px(t.value)
      if (n !== undefined && !scales[k].has(n)) scales[k].set(n, `var(${name})`)
    }

  // --- per declaration -------------------------------------------------------------------------
  let rawColors = 0
  let firstRaw: Finding | undefined
  let offGrid = 0
  let firstOffGrid: Finding | undefined
  let motion: Finding | undefined
  const reducedMotion = all.some((s) => /prefers-reduced-motion/.test(s.css))
  for (const s of roots) {
    if (!s.root) continue
    for (const { d, at } of decls(s.root)) {
      const line = s.offset + (d.source?.start?.line ?? 1)
      const where = { file: s.file, line }
      const value = d.value
      const isToken = d.prop.startsWith('--')

      // no-new-tokens: a token minted here that DESIGN.md doesn't have, or one of its tokens
      // redefined with another value (a copy that drifted).
      if (isToken && design) {
        const want = design.tokens.get(d.prop)
        if (want === undefined)
          add({
            rule: 'no-new-tokens',
            ...where,
            text: short(`${d.prop}: ${value}`),
            fix: `${d.prop} isn't in ${design.source}: use one of its tokens, or ask the user to add it there.`,
          })
        else if (drifted(value, want))
          add({
            rule: 'no-new-tokens',
            ...where,
            text: short(`${d.prop}: ${value}`),
            fix: retiredBy(value, design)
              ? `${d.prop} changed from ${value.trim()} to ${want} in ${design.source}: copy the new value.`
              : `${d.prop} is ${want} in ${design.source}: copy that value; change it there, not here.`,
          })
      }
      if (isToken) continue

      // no-raw-colors
      const colors = [...value.matchAll(HEX), ...value.matchAll(COLOR_FN)]
        .map((m) => m[0])
        .filter((c) => !BLACK_WHITE.test(c))
      for (const c of colors) {
        rawColors++
        const tok = colorTokens.get(normColor(c))
        const old = design && retiredBy(c, design)
        const f: Finding = {
          rule: 'no-raw-colors',
          ...where,
          text: short(`${d.prop}: ${value}`),
          fix: tok
            ? `${c} is ${tok}: write var(${tok}).`
            : old
              ? `${c} was ${old.token} until ${design?.source} changed it${old.now ? ` to ${old.now}` : ''}: write var(${old.token}).`
              : colorTokens.size
                ? `${c} isn't a token: ${closest(c, colorTokens)}, or define a new role token in :root.`
                : `Define the colours as tokens in :root (e.g. --color-accent: ${c}) and use var(--…).`,
        }
        if (colorTokens.size) add(f)
        else firstRaw ??= f
      }

      // no-unknown-tokens: var(--x) with no fallback, defined nowhere in the object.
      for (const m of value.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
        const name = m[1] as string
        if (m[2] || dynamic(name) || tokens.has(name) || scripts.includes(name)) continue
        const fromDesign = design?.tokens.get(name)
        add({
          rule: 'no-unknown-tokens',
          ...where,
          text: short(`${d.prop}: ${value}`),
          fix:
            fromDesign !== undefined
              ? `${name} is in ${design?.source} but this object never defines it (objects are self-contained): add ${name}: ${fromDesign}; to its :root.`
              : `${name} is never defined: define it in :root, use an existing token${nearestName(name, tokens)}, or add a fallback var(${name}, …).`,
        })
      }

      // no-off-scale
      for (const k of Object.keys(KINDS) as Kind[]) {
        if (!KINDS[k].prop.test(d.prop)) continue
        const scale = scales[k]
        for (const part of value.split(/\s+/)) {
          const n = px(part)
          if (n === undefined) continue
          const a = Math.abs(n)
          if (a === 0) continue
          if (scale.size) {
            // On the scale already: right value, not worth a finding (silent when it's only style).
            if (scale.has(a)) continue
            const [near, use] = nearest(a, scale)
            add({
              rule: 'no-off-scale',
              ...where,
              text: short(`${d.prop}: ${value}`),
              fix: `${part} is off the ${k} scale: nearest is ${use} = ${near}px.`,
            })
          } else if (KINDS[k].base && a > 2 && a % KINDS[k].base !== 0) {
            const b = KINDS[k].base
            const lo = Math.max(b, Math.floor(a / b) * b)
            const hi = Math.ceil(a / b) * b
            const near =
              a - lo === hi - a && lo !== hi
                ? `${lo}px or ${hi}px`
                : `${a - lo < hi - a ? lo : hi}px`
            offGrid++
            firstOffGrid ??= {
              rule: 'no-off-scale',
              ...where,
              text: short(`${d.prop}: ${value}`),
              fix: `${part} is off the ${b}px ${k} grid: use ${near} (or define --space-* tokens).`,
            }
          }
        }
      }

      // transition-all: "all", or a shorthand that names no property (it means all).
      if (d.prop === 'transition' || d.prop === 'transition-property')
        for (const part of value.split(',')) {
          const words = part.trim().split(/\s+(?![^(]*\))/)
          const names = words.filter(
            (w) =>
              !/^-?[\d.]+m?s$/.test(w) && !TIMING.test(w) && !/^(?:cubic-bezier|steps)\(/.test(w),
          )
          const implicit = d.prop === 'transition' && names.length === 0
          if (names.includes('all') || implicit) {
            add({
              rule: 'transition-all',
              ...where,
              text: short(`${d.prop}: ${value}`),
              fix: 'Name the properties that change (e.g. transition: opacity 150ms ease-out, transform 150ms ease-out); "all" also animates layout.',
            })
            break
          }
        }

      // reduced-motion: movement with no prefers-reduced-motion anywhere in the object.
      if (!reducedMotion && !motion && !at.includes('prefers-reduced-motion')) {
        const moves =
          ((d.prop === 'animation' || d.prop === 'animation-name') && !/^none\b/.test(value)) ||
          ((d.prop === 'transition' || d.prop === 'transition-property') &&
            MOTION_TRANSITION.test(value))
        if (moves)
          motion = {
            rule: 'reduced-motion',
            ...where,
            text: short(`${d.prop}: ${value}`),
            fix: 'Add @media (prefers-reduced-motion: reduce) that removes the movement (keep an opacity fade at most).',
          }
      }
    }
  }
  if (motion) add(motion)
  // Without spacing tokens the grid is a default, not the user's system: one summary, not a wall.
  if (firstOffGrid)
    add({
      ...firstOffGrid,
      text:
        offGrid > 1
          ? `${offGrid} spacing values off the 4px grid, first ${firstOffGrid.text}`
          : firstOffGrid.text,
    })
  if (firstRaw && rawColors)
    add({
      ...firstRaw,
      text: `${rawColors} raw colour${rawColors > 1 ? 's' : ''} and no colour tokens`,
    })

  // no-inline-styles: style="" with anything other than custom properties; 3 per file, then a count.
  for (const [file, src] of inline) {
    let seen = 0
    for (const m of src.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const body = (m[1] ?? m[2] ?? '').trim()
      const real = body
        .split(';')
        .map((x) => x.trim())
        .filter((x) => x && !x.startsWith('--'))
      if (!real.length) continue
      seen++
      if (seen <= 3)
        add({
          rule: 'no-inline-styles',
          file,
          line: lineAt(src, m.index ?? 0),
          text: short(`style="${body}"`),
          fix: 'Move it to a class in styles.css (inline custom properties like style="--i: 2" are fine).',
        })
    }
    if (seen > 3)
      add({
        rule: 'no-inline-styles',
        file,
        line: 0,
        text: `${seen - 3} more inline styles`,
        fix: 'Move them to classes in styles.css.',
      })
  }

  // broken-link: a data-go (links between screens) that names no design, or that Tab can't reach.
  // A value a script fills in is left alone.
  for (const [file, src] of inline) {
    const html = src.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '))
    for (const m of html.matchAll(
      /<([a-z][\w-]*)\b([^<>]*?\sdata-go\s*=\s*(?:"([^"]*)"|'([^']*)')[^<>]*)>/gi,
    )) {
      const to = plain(m[3] ?? m[4] ?? '').trim()
      if (to.includes('${')) continue
      const at = { rule: 'broken-link', file, line: lineAt(src, m.index ?? 0) } as const
      const text = short(`data-go="${to}"`)
      if (to.toLowerCase() !== 'back' && opts.linked?.(to) === false)
        add({
          ...at,
          text,
          fix: 'No design in this round has that name. Create it or fix the name.',
        })
      const tag = (m[1] ?? '').toLowerCase()
      const reach =
        /^(?:button|form|input)$/.test(tag) ||
        (tag === 'a' ? /\shref\s*=/i : /\stabindex\s*=/i).test(m[2] ?? '')
      if (!reach)
        add({
          ...at,
          text: short(`<${tag} ${text}>`),
          fix: 'The keyboard can\'t reach it. Put data-go on a button, a form or an <a href="#">.',
        })
    }
  }

  return group(findings)
}

const plain = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** sRGB hex or rgb() → OKLab, for "closest token" (ΔE as in design-evals). Others: undefined. */
export function oklab(c: string): [number, number, number] | undefined {
  let r: number
  let g: number
  let b: number
  const s = c.trim().toLowerCase()
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(s)
  if (hex) {
    const h =
      (hex[1] as string).length <= 4
        ? [...(hex[1] as string)].map((x) => x + x).join('')
        : (hex[1] as string)
    r = Number.parseInt(h.slice(0, 2), 16)
    g = Number.parseInt(h.slice(2, 4), 16)
    b = Number.parseInt(h.slice(4, 6), 16)
  } else if (fn) {
    r = Number(fn[1])
    g = Number(fn[2])
    b = Number(fn[3])
  } else return undefined
  const lin = (v: number) => {
    const x = v / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B)
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B)
  const q = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q,
  ]
}

/** The two closest colour tokens by OKLab distance, or a plain pointer when it can't measure. */
function closest(c: string, tokens: Map<string, string>): string {
  const here = oklab(c)
  if (!here) return 'use a colour token'
  const near = [...tokens]
    .map(([v, name]) => {
      const t = oklab(v)
      return t
        ? { name, v, d: Math.hypot(t[0] - here[0], t[1] - here[1], t[2] - here[2]) }
        : undefined
    })
    .filter((x) => x !== undefined)
    .sort((a, b) => a.d - b.d)
    .filter((x, i, arr) => arr.findIndex((y) => y.name === x.name) === i)
    .slice(0, 2)
  return near.length
    ? `closest are ${near.map((x) => `var(${x.name}) ${x.v}`).join(' and ')} (pick by the job, not the look)`
    : 'use a colour token'
}

/** The token that had this value before the repo changed it (plan 17 B4). */
function retiredBy(value: string, design: DesignSystem) {
  const v = value.trim()
  return design.retired?.get(isColorValue(v) ? normColor(v) : v)
}
const isColorValue = (v: string) =>
  /^#[0-9a-f]{3,8}$/i.test(v) || /^(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\(/i.test(v)

/** A token value that differs from DESIGN.md's, judged only where both resolve (colours, lengths). */
function drifted(here: string, want: string) {
  const h = here.trim()
  const w = want.trim()
  const isC = (v: string) =>
    /^#[0-9a-f]{3,8}$/i.test(v) || /^(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i.test(v)
  if (isC(h) && isC(w)) return normColor(h) !== normColor(w)
  const a = px(h)
  const b = px(w)
  return a !== undefined && b !== undefined && a !== b
}

function nearest(n: number, scale: Map<number, string>): [number, string] {
  let best: [number, string] = [0, '']
  let d = Number.POSITIVE_INFINITY
  for (const [v, name] of scale)
    if (Math.abs(v - n) < d) {
      d = Math.abs(v - n)
      best = [v, name]
    }
  return best
}

function nearestName(name: string, tokens: Map<string, unknown>) {
  const stem = name.slice(0, name.lastIndexOf('-') + 1)
  const like = [...tokens.keys()].filter((t) => t.startsWith(stem)).slice(0, 4)
  return like.length ? ` (${like.join(', ')})` : ''
}

/** One finding per rule, file and text, with a count; sorted by file then line. */
function group(findings: Finding[]): Finding[] {
  const map = new Map<string, Finding>()
  for (const f of findings) {
    const key = `${f.rule}|${f.file}|${f.text}|${f.fix}`
    const had = map.get(key)
    if (had) had.count = (had.count ?? 1) + 1
    else map.set(key, { ...f })
  }
  return [...map.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

/** Stable identity of a finding, independent of line numbers (the setup skill's baseline key). */
export const findingKey = (f: Finding) => `${f.rule}|${f.file}|${f.text}`

const MAX_FINDINGS = 25

/** The report the agent reads: findings capped, plus counts per rule. */
export function lintReport(findings: Finding[]) {
  const by: Record<string, number> = {}
  for (const f of findings) by[f.rule] = (by[f.rule] ?? 0) + (f.count ?? 1)
  return {
    count: findings.reduce((n, f) => n + (f.count ?? 1), 0),
    by_rule: by,
    findings: findings.slice(0, MAX_FINDINGS),
    ...(findings.length > MAX_FINDINGS ? { more: findings.length - MAX_FINDINGS } : {}),
  }
}

/** What an edit changed in the lint: findings it introduced, and how many it fixed. */
export function lintDelta(before: Finding[], after: Finding[]) {
  const was = new Map(before.map((f) => [findingKey(f), f.count ?? 1]))
  const now = new Map(after.map((f) => [findingKey(f), f.count ?? 1]))
  const added = after.filter((f) => (f.count ?? 1) > (was.get(findingKey(f)) ?? 0))
  let fixed = 0
  for (const [k, n] of was) fixed += Math.max(0, n - (now.get(k) ?? 0))
  if (!added.length && !fixed) return undefined
  return {
    ...(added.length
      ? { new: added.slice(0, 10), ...(added.length > 10 ? { more: added.length - 10 } : {}) }
      : {}),
    ...(fixed ? { fixed } : {}),
    remaining: after.reduce((n, f) => n + (f.count ?? 1), 0),
  }
}
