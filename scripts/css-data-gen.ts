// Generates packages/ui/src/cssData.generated.ts: every CSS property Chrome supports, with the values
// its W3C grammar allows (@webref/css), each one checked by Chrome's own CSS.supports. Run after
// upgrading Chrome or @webref/css:
//
//   node_modules/node/bin/node.exe scripts/css-data-gen.ts
//
// Keywords come from the grammar; open types (length, time, colour…) get a few starting values;
// shorthands get a few complete examples. Anything Chrome rejects is dropped, so every hint is a
// value the browser accepts.

import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const require = createRequire(import.meta.url)
const webref = require('@webref/css/css.json') as {
  properties: { name: string; syntax?: string; initial?: string; styleDeclaration?: string[] }[]
  types?: { name: string; syntax?: string }[]
}

const GLOBAL = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer'])
// Types listed as presets instead of expanded (expanding <color> would list 148 named colours).
const PRESETS: Record<string, string[]> = {
  length: ['0', '1px', '2px', '4px', '8px', '12px', '16px', '24px', '32px', '48px'],
  'length-percentage': ['0', '4px', '8px', '16px', '24px', '50%', '100%'],
  percentage: ['0%', '25%', '50%', '75%', '100%'],
  number: ['0', '0.5', '1', '1.5', '2'],
  integer: ['0', '1', '2', '3', '10'],
  'number-token': ['0', '1', '2', '3'],
  time: ['0s', '150ms', '200ms', '300ms', '500ms', '1s'],
  angle: ['0deg', '45deg', '90deg', '180deg', '-90deg'],
  color: ['currentColor', 'transparent', '#000000', '#ffffff', '#0d99ff'],
  resolution: ['1x', '2x'],
  flex: ['1fr', '2fr'],
}
const OPEN = new Set([
  ...Object.keys(PRESETS),
  'named-color',
  'system-color',
  'image',
  'gradient',
  'url',
  'string',
  'custom-ident',
  'dashed-ident',
  'ident',
  'family-name',
  'generic-family',
  'counter-style-name',
  'keyframes-name',
  'urange',
])
// Complete, common values for shorthands whose grammar is too large to list keyword by keyword.
const EXAMPLES: Record<string, string[]> = {
  animation: [
    'none',
    'spin 1s linear infinite',
    'fade 200ms ease-out both',
    'pulse 2s ease-in-out infinite alternate',
  ],
  transition: [
    'none',
    'opacity 150ms ease-out',
    'transform 200ms ease-out',
    'all 150ms ease',
    'background-color 150ms, color 150ms',
  ],
  background: [
    'none',
    'transparent',
    '#ffffff',
    'linear-gradient(#ffffff, #f5f5f5)',
    'url(image.png) center / cover no-repeat',
  ],
  font: ['16px/1.5 system-ui, sans-serif', '600 14px/1.4 system-ui', 'italic 18px Georgia, serif'],
  grid: ['none', 'auto-flow / 1fr 1fr', '"a b" auto / 1fr 1fr'],
  'grid-template': ['none', '1fr 1fr / auto', '"head head" auto "side main" 1fr / 200px 1fr'],
  'grid-area': ['auto', '1 / 1 / 2 / 3', 'span 2 / span 2'],
  'grid-row': ['auto', '1', '1 / 3', 'span 2', '1 / -1'],
  'grid-column': ['auto', '1', '1 / 3', 'span 2', '1 / -1'],
  'grid-template-columns': [
    'none',
    'repeat(3, 1fr)',
    'repeat(auto-fit, minmax(200px, 1fr))',
    '200px 1fr',
    'subgrid',
  ],
  'grid-template-rows': ['none', 'auto 1fr auto', 'repeat(2, 1fr)', 'subgrid'],
  'grid-template-areas': ['none', '"head head" "side main"'],
  'grid-auto-columns': ['auto', '1fr', 'minmax(100px, auto)', 'min-content', 'max-content'],
  'grid-auto-rows': ['auto', '1fr', 'minmax(100px, auto)', 'min-content', 'max-content'],
  mask: ['none', 'linear-gradient(black, transparent)', 'url(mask.svg) center / contain no-repeat'],
  'mask-image': [
    'none',
    'linear-gradient(black, transparent)',
    'linear-gradient(to right, transparent, black 40px, black calc(100% - 40px), transparent)',
    'url(mask.svg)',
  ],
  'clip-path': [
    'none',
    'inset(0 round 8px)',
    'circle(50%)',
    'ellipse(50% 40%)',
    'polygon(50% 0, 100% 100%, 0 100%)',
  ],
  'shape-outside': ['none', 'circle(50%)', 'margin-box', 'inset(10px)'],
  border: ['none', '1px solid currentColor', '1px solid #e4e4e4', '2px dashed #888888'],
  'border-image': ['none', 'linear-gradient(#0d99ff, #8b5cf6) 1'],
  outline: ['none', '2px solid #0d99ff', '1px dashed currentColor'],
  'column-rule': ['none', '1px solid #e4e4e4', '1px dashed currentColor'],
  columns: ['auto', '2', '3', '2 280px', '200px'],
  'text-decoration': [
    'none',
    'underline',
    'line-through',
    'underline wavy #e5484d',
    'underline dotted',
  ],
  'text-emphasis': ['none', 'filled', 'open circle', 'dot #e5484d'],
  'list-style': ['none', 'disc inside', 'decimal outside', 'square'],
  'list-style-type': [
    'disc',
    'circle',
    'square',
    'decimal',
    'decimal-leading-zero',
    'lower-alpha',
    'upper-alpha',
    'lower-roman',
    'upper-roman',
    'lower-greek',
    'none',
    '"→ "',
  ],
  offset: ['none', 'path("M 0 0 L 100 100")'],
  'offset-path': ['none', 'path("M 0 0 L 100 100")', 'circle(50%)', 'ray(45deg)'],
  'box-shadow': [
    'none',
    '0 1px 2px rgb(0 0 0 / 0.1)',
    '0 4px 12px rgb(0 0 0 / 0.15)',
    'inset 0 0 0 1px rgb(0 0 0 / 0.1)',
  ],
  'text-shadow': ['none', '0 1px 2px rgb(0 0 0 / 0.3)'],
  filter: [
    'none',
    'blur(4px)',
    'brightness(1.2)',
    'contrast(1.2)',
    'grayscale(1)',
    'saturate(1.5)',
    'drop-shadow(0 2px 4px rgb(0 0 0 / 0.2))',
  ],
  'backdrop-filter': ['none', 'blur(8px)', 'saturate(1.4) blur(8px)', 'brightness(0.8)'],
  transform: [
    'none',
    'translateY(-4px)',
    'scale(1.05)',
    'rotate(45deg)',
    'translate(-50%, -50%)',
    'perspective(800px) rotateY(12deg)',
  ],
  'animation-timing-function': [
    'ease',
    'linear',
    'ease-in',
    'ease-out',
    'ease-in-out',
    'cubic-bezier(0.32, 0.72, 0, 1)',
    'steps(4, end)',
  ],
  'transition-timing-function': [
    'ease',
    'linear',
    'ease-in',
    'ease-out',
    'ease-in-out',
    'cubic-bezier(0.32, 0.72, 0, 1)',
    'steps(4, end)',
  ],
  'animation-iteration-count': ['1', '2', 'infinite'],
  'animation-range': ['normal', 'cover', 'contain', 'entry', 'exit', 'entry 0% exit 100%'],
  'scroll-timeline': ['none', '--scroller y'],
  'view-timeline': ['none', '--reveal block'],
  'font-feature-settings': ['normal', '"tnum" 1', '"liga" 0', '"ss01" 1'],
  'font-variation-settings': ['normal', '"wght" 600', '"opsz" 32'],
  'stroke-dasharray': ['none', '4', '4 2', '8 4 2 4'],
  d: ['none', 'path("M 0 0 L 10 10")'],
  quotes: ['auto', 'none', '"“" "”" "‘" "’"'],
  content: ['normal', 'none', '""', '"→"', 'counter(item)', 'attr(data-label)'],
  'counter-reset': ['none', 'item', 'item 0'],
  'counter-increment': ['none', 'item', 'item 2'],
  'counter-set': ['none', 'item 1'],
  'font-family': [
    'system-ui, sans-serif',
    'ui-monospace, monospace',
    'Georgia, serif',
    'Inter, system-ui, sans-serif',
  ],
  'will-change': ['auto', 'transform', 'opacity', 'transform, opacity', 'scroll-position'],
  'transition-property': [
    'all',
    'none',
    'opacity',
    'transform',
    'background-color',
    'color',
    'box-shadow',
  ],
  'aspect-ratio': ['auto', '1', '1 / 1', '16 / 9', '4 / 3'],
  inset: ['auto', '0', '0 auto 0 0', '50%'],
  margin: ['0', 'auto', '0 auto', '8px', '16px', '8px 16px'],
  padding: ['0', '4px', '8px', '16px', '8px 12px', '12px 20px'],
  'border-radius': ['0', '2px', '4px', '8px', '9999px', '50%'],
  gap: ['0', '4px', '8px', '12px', '16px', '24px', '16px 24px'],
  'place-items': ['normal', 'center', 'start', 'end', 'stretch', 'center start'],
  'place-content': ['normal', 'center', 'start', 'end', 'space-between', 'center space-between'],
  'place-self': ['auto', 'center', 'start', 'end', 'stretch'],
  'scroll-snap-type': [
    'none',
    'x mandatory',
    'y mandatory',
    'x proximity',
    'y proximity',
    'both mandatory',
    'block mandatory',
    'inline mandatory',
  ],
  'scroll-padding': ['auto', '0', '16px', '40px', '64px 0 0'],
  'scroll-margin': ['0', '16px', '40px', '80px 0 0'],
  container: ['none', 'card / inline-size', 'sidebar / size'],
  'container-type': ['normal', 'inline-size', 'size', 'scroll-state'],
  'view-transition-name': ['none', 'auto', 'match-element', 'hero'],
  'position-area': [
    'none',
    'top',
    'bottom',
    'left',
    'right',
    'top center',
    'bottom span-right',
    'right span-bottom',
  ],
  'position-try-fallbacks': ['none', 'flip-block', 'flip-inline', 'flip-block, flip-inline'],
  'anchor-name': ['none', '--anchor'],
  'position-anchor': ['auto', '--anchor'],
  'paint-order': ['normal', 'stroke', 'stroke fill markers', 'markers'],
  'font-variant': ['normal', 'small-caps', 'tabular-nums', 'all-small-caps'],
  'font-variant-numeric': [
    'normal',
    'tabular-nums',
    'proportional-nums',
    'lining-nums',
    'oldstyle-nums',
    'slashed-zero',
    'diagonal-fractions',
  ],
  'text-box': ['normal', 'trim-both cap alphabetic', 'trim-both ex alphabetic'],
  'text-box-edge': ['auto', 'cap alphabetic', 'ex alphabetic', 'text'],
  'touch-action': ['auto', 'none', 'manipulation', 'pan-x', 'pan-y', 'pan-x pan-y', 'pinch-zoom'],
  'background-position': [
    'center',
    'top',
    'bottom',
    'left',
    'right',
    '0 0',
    '50% 50%',
    'right 12px center',
  ],
  'object-position': ['center', 'top', 'bottom', 'left', 'right', '50% 50%'],
  'transform-origin': ['center', 'top left', 'left center', 'bottom', '50% 50%'],
  'perspective-origin': ['center', 'top', 'left', '50% 50%'],
  'background-size': ['auto', 'cover', 'contain', '100% 100%', '16px 16px'],
  'mask-size': ['auto', 'cover', 'contain', '100% 100%'],
  'mask-position': ['center', '0 0', '50% 50%'],
  'text-underline-offset': ['auto', '0.2em', '2px', '4px'],
  'text-decoration-thickness': ['auto', 'from-font', '0.09em', '1px', '2px'],
  'line-height': ['normal', '1', '1.2', '1.4', '1.5', '1.6', '24px'],
  'letter-spacing': ['normal', '0', '-0.02em', '-0.01em', '0.01em', '0.05em', '0.08em'],
  'word-spacing': ['normal', '0', '0.1em', '0.25em'],
  'text-indent': ['0', '1em', '2em', '-1em hanging'],
  'tab-size': ['8', '4', '2'],
  'font-size-adjust': ['none', '0.5', 'ex-height 0.5', 'from-font'],
  'font-palette': ['normal', 'light', 'dark'],
  'hyphenate-character': ['auto', '"-"', '"‐"'],
  'initial-letter': ['normal', '3', '3 2'],
  'contain-intrinsic-size': ['none', 'auto 300px', '300px 200px'],
  'scrollbar-color': ['auto', 'rgb(0 0 0 / 0.2) transparent', 'rgb(255 255 255 / 0.2) transparent'],
  'scroll-timeline-name': ['none', '--scroller'],
  'view-timeline-name': ['none', '--reveal'],
  'timeline-scope': ['none', 'all', '--scroller'],
  'view-transition-class': ['none', 'card'],
  zoom: ['normal', '1', '1.25', '0.8', '125%'],
}

const props = new Map(webref.properties.map((p) => [p.name, p]))
const types = new Map<string, string>()
for (const t of webref.types ?? []) if (t.syntax) types.set(t.name.replace(/^<|>$/g, ''), t.syntax)

// Keywords, function names and open types a property's grammar reaches (types expanded, bounded).
function expand(syntax: string, seen = new Set<string>(), depth = 0) {
  const words = new Set<string>()
  const open = new Set<string>()
  const re =
    /<'([a-z-]+)'>|<([a-z-]+)(?:\s*\[[^\]]*\])?>|([a-z][a-z0-9-]*)\(|\b([a-z][a-z0-9-]*)\b/g
  for (const m of syntax.matchAll(re)) {
    const [, pref, type, fn, word] = m
    if (word) {
      if (!GLOBAL.has(word)) words.add(word)
    } else if (fn) {
      // A function value can't be guessed from its name; examples cover the useful ones.
    } else {
      const name = (pref ?? type) as string
      if (!pref && OPEN.has(name)) {
        open.add(name)
        continue
      }
      const s = pref ? props.get(name)?.syntax : types.get(name)
      if (s && !seen.has(name) && depth < 6) {
        seen.add(name)
        const r = expand(s, seen, depth + 1)
        for (const w of r.words) words.add(w)
        for (const o of r.open) open.add(o)
      } else open.add(name)
    }
  }
  return { words, open }
}

interface Plan {
  name: string
  singles: string[]
  pairs: string[][]
  examples: string[]
  initial: string | null
}

const plans: Plan[] = []
for (const p of webref.properties) {
  if (p.name.startsWith('-')) continue
  const { words, open } = expand(p.syntax ?? '')
  const kws = [...words]
  const presets = [...open].flatMap((o) => PRESETS[o] ?? [])
  plans.push({
    name: p.name,
    singles: [...kws, ...presets],
    // Keyword pairs ("x mandatory"): only for small grammars, where a lone keyword may be invalid.
    pairs:
      kws.length <= 16 ? kws.flatMap((a) => kws.filter((b) => b !== a).map((b) => [a, b])) : [],
    examples: EXAMPLES[p.name] ?? [],
    initial: p.initial && /^[\w.%#-]+$/.test(p.initial) ? p.initial : null,
  })
}

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
const chromeVersion = browser.version()
const result = (await page.evaluate((plans: Plan[]) => {
  const ok = (p: string, v: string) => {
    try {
      return CSS.supports(p, v)
    } catch {
      return false
    }
  }
  const out: Record<string, { values: string[]; initial: string | null }> = {}
  for (const pl of plans) {
    if (!ok(pl.name, 'inherit')) continue
    const vals: string[] = []
    const add = (v: string) => {
      if (!vals.includes(v) && ok(pl.name, v)) vals.push(v)
    }
    // Curated examples lead (they're the common, complete values), then the grammar's own order.
    for (const v of pl.examples) add(v)
    const lone = new Set<string>()
    for (const v of pl.singles) {
      if (ok(pl.name, v)) {
        add(v)
        lone.add(v)
      }
    }
    // A keyword that's invalid alone but valid after another ("mandatory" after "x").
    for (const [a, b] of pl.pairs)
      if (a && b && lone.has(a) && !lone.has(b) && vals.length < 40) add(`${a} ${b}`)
    out[pl.name] = {
      values: vals,
      initial: pl.initial && ok(pl.name, pl.initial) ? pl.initial : null,
    }
  }
  return out
}, plans)) as Record<string, { values: string[]; initial: string | null }>
await browser.close()

const names = Object.keys(result).sort()
const values: Record<string, string[]> = {}
const initial: Record<string, string> = {}
for (const n of names) {
  const r = result[n]
  if (!r) continue
  values[n] = r.values
  if (r.initial) initial[n] = r.initial
}
const empty = names.filter((n) => !values[n]?.length)
const header = `// Generated by scripts/css-data-gen.ts from @webref/css (W3C, MIT) and checked with CSS.supports
// in Chrome ${chromeVersion}. Do not edit by hand: run the script again.
// ${names.length} properties; every value listed is one this Chrome accepts.
`
writeFileSync(
  'packages/ui/src/cssData.generated.ts',
  `${header}
/** Every property Chrome supports, with values it accepts (examples first, then the grammar's order). */
export const GENERATED_VALUES: Readonly<Record<string, readonly string[]>> = ${JSON.stringify(values, null, 2)}

/** The spec's initial value, where it's a single value Chrome accepts. */
export const GENERATED_INITIAL: Readonly<Record<string, string>> = ${JSON.stringify(initial, null, 2)}
`,
)
console.log(
  `${names.length} properties (Chrome ${chromeVersion}); ${empty.length} with no values: ${empty.join(' ')}`,
)
