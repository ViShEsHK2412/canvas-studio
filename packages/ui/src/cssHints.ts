// CSS value hints for the textarea holding one rule's declarations (`property: value;` per line).
// Type at the start of a line and property names open; type after a property's colon and its values
// open; an explicit request (Ctrl+Space, Alt+ArrowDown) opens whichever the caret is on.
// Pure and DOM-free: components/hints.tsx owns the keyboard, the list and the preview.

import { GENERATED_INITIAL, GENERATED_VALUES } from './cssData.generated.ts'
import { type HintElement, noEffect } from './cssEffect.ts'
import { type HintNames, namesFor } from './cssNames.ts'

const SPACE = ['0', '4px', '8px', '12px', '16px', '24px', '32px', '48px']
const SIZE = [
  'auto',
  '100%',
  'fit-content',
  'min-content',
  'max-content',
  '0',
  '160px',
  '240px',
  '320px',
  '480px',
]
const COLORS = [
  'currentColor',
  'transparent',
  'var(--paper)',
  '#111111',
  '#555555',
  '#888888',
  '#e4e4e4',
  '#f5f5f5',
  '#ffffff',
  '#0d99ff',
  '#e5484d',
  '#30a46c',
  '#f5a524',
]
const ALIGN = ['normal', 'stretch', 'flex-start', 'center', 'flex-end', 'start', 'end', 'baseline']
const JUSTIFY = [
  'normal',
  'flex-start',
  'center',
  'flex-end',
  'space-between',
  'space-around',
  'space-evenly',
  'start',
  'end',
]
const LINE = ['none', 'solid', 'dashed', 'dotted', 'double']
const BORDER = [
  'none',
  '1px solid #e4e4e4',
  '1px solid currentColor',
  '2px solid #111111',
  '1px dashed #888888',
]
const OVERFLOW = ['visible', 'hidden', 'clip', 'auto', 'scroll']

// Hand-picked lists for the most used properties (our scale and colours first).
const CURATED: Readonly<Record<string, readonly string[]>> = (() => {
  const v: Record<string, readonly string[]> = {
    display: [
      'block',
      'flex',
      'grid',
      'inline',
      'inline-block',
      'inline-flex',
      'inline-grid',
      'contents',
      'none',
    ],
    position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
    'box-sizing': ['border-box', 'content-box'],
    float: ['none', 'left', 'right', 'inline-start', 'inline-end'],
    clear: ['none', 'both', 'left', 'right'],
    visibility: ['visible', 'hidden', 'collapse'],
    overflow: OVERFLOW,
    'z-index': ['auto', '0', '1', '2', '10', '100', '-1'],
    'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
    'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
    flex: ['1', 'auto', 'none', '0 0 auto', '1 1 0'],
    'flex-grow': ['0', '1', '2'],
    'flex-shrink': ['0', '1'],
    'flex-basis': ['auto', '0', '50%', '100%', 'content'],
    order: ['0', '1', '-1', '2'],
    'align-items': ALIGN,
    'align-self': ['auto', ...ALIGN],
    'align-content': JUSTIFY,
    'justify-content': JUSTIFY,
    'justify-items': ['normal', 'stretch', 'start', 'center', 'end'],
    'justify-self': ['auto', 'stretch', 'start', 'center', 'end'],
    'place-items': ['normal', 'center', 'start', 'end', 'stretch'],
    'place-content': ['normal', 'center', 'start', 'end', 'space-between'],
    'grid-template-columns': [
      'none',
      '1fr',
      '1fr 1fr',
      'repeat(3, 1fr)',
      'auto 1fr',
      '1fr auto',
      'repeat(auto-fill, minmax(120px, 1fr))',
    ],
    'grid-template-rows': ['none', 'auto', 'auto 1fr', '1fr auto', 'repeat(2, 1fr)'],
    'grid-auto-flow': ['row', 'column', 'dense', 'row dense'],
    'grid-column': ['auto', '1 / -1', 'span 2', 'span 3'],
    'grid-row': ['auto', '1 / -1', 'span 2'],
    'font-family': [
      'var(--font-sans)',
      'system-ui, sans-serif',
      'Georgia, serif',
      'ui-monospace, monospace',
      'inherit',
    ],
    'font-size': [
      '11px',
      '12px',
      '13px',
      '14px',
      '16px',
      '18px',
      '20px',
      '24px',
      '28px',
      '32px',
      '40px',
      '48px',
      '1em',
      '1.25em',
      '1.5em',
    ],
    'font-weight': [
      '100',
      '200',
      '300',
      '400',
      '500',
      '600',
      '700',
      '800',
      '900',
      'normal',
      'bold',
    ],
    'font-style': ['normal', 'italic', 'oblique'],
    'font-variant-numeric': ['normal', 'tabular-nums', 'oldstyle-nums', 'slashed-zero'],
    font: [
      '400 14px/20px var(--font-sans)',
      '500 14px/20px var(--font-sans)',
      '600 16px/24px var(--font-sans)',
      '600 20px/28px var(--font-sans)',
      '600 28px/32px var(--font-sans)',
      '700 40px/44px var(--font-sans)',
      'inherit',
    ],
    'line-height': ['normal', '1', '1.2', '1.4', '1.5', '1.6', '16px', '20px', '24px', '32px'],
    'letter-spacing': [
      'normal',
      '-0.03em',
      '-0.02em',
      '-0.01em',
      '0',
      '0.01em',
      '0.02em',
      '0.05em',
      '0.1em',
    ],
    'text-align': ['start', 'left', 'center', 'right', 'justify', 'end'],
    'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'],
    'text-decoration': ['none', 'underline', 'line-through', 'overline', 'underline dotted'],
    'text-decoration-line': ['none', 'underline', 'line-through', 'overline'],
    'text-decoration-style': ['solid', 'dotted', 'dashed', 'wavy', 'double'],
    'text-underline-offset': ['auto', '2px', '0.2em', '4px'],
    'text-overflow': ['clip', 'ellipsis'],
    'text-wrap': ['wrap', 'nowrap', 'balance', 'pretty'],
    'text-shadow': ['none', '0 1px 0 rgb(0 0 0 / 0.2)', '0 1px 2px rgb(0 0 0 / 0.3)'],
    'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line', 'break-spaces'],
    'word-break': ['normal', 'break-all', 'keep-all', 'break-word'],
    'overflow-wrap': ['normal', 'anywhere', 'break-word'],
    hyphens: ['manual', 'auto', 'none'],
    'vertical-align': [
      'baseline',
      'middle',
      'top',
      'bottom',
      'text-top',
      'text-bottom',
      'sub',
      'super',
    ],
    'list-style': ['none', 'disc', 'decimal', 'square'],
    'background-image': [
      'none',
      'linear-gradient(#ffffff, #f5f5f5)',
      'linear-gradient(90deg, #0d99ff, #30a46c)',
    ],
    'background-size': ['auto', 'cover', 'contain', '100% 100%'],
    'background-position': ['center', 'top', 'bottom', 'left', 'right', '0 0'],
    'background-repeat': ['repeat', 'no-repeat', 'repeat-x', 'repeat-y'],
    'background-clip': ['border-box', 'padding-box', 'content-box', 'text'],
    border: BORDER,
    'border-width': ['0', '1px', '2px', '3px', '4px'],
    'border-style': LINE,
    'border-radius': ['0', '2px', '4px', '6px', '8px', '12px', '999px', '50%'],
    'border-collapse': ['separate', 'collapse'],
    outline: ['none', '2px solid #0d99ff', '1px dashed currentColor'],
    'outline-width': ['0', '1px', '2px', '3px'],
    'outline-style': LINE,
    'outline-offset': ['0', '1px', '2px', '4px', '-1px'],
    // No made-up shadow presets: there is no shadow control, so only `none` (it removes the shadow),
    // plus the shadows the stylesheet already uses.
    'box-shadow': ['none'],
    opacity: ['1', '0.9', '0.8', '0.6', '0.5', '0.3', '0'],
    filter: [
      'none',
      'blur(2px)',
      'grayscale(1)',
      'brightness(0.9)',
      'contrast(1.2)',
      'saturate(0)',
    ],
    'backdrop-filter': ['none', 'blur(8px)', 'blur(16px)'],
    'mix-blend-mode': ['normal', 'multiply', 'screen', 'overlay', 'difference'],
    transform: [
      'none',
      'translateY(-1px)',
      'translateY(-4px)',
      'scale(0.97)',
      'scale(1.05)',
      'rotate(-2deg)',
    ],
    'transform-origin': ['center', 'top', 'top left', 'bottom', 'left', 'right'],
    transition: [
      'none',
      'opacity 150ms ease-out',
      'transform 150ms ease-out',
      'background-color 150ms ease-out',
      'color 150ms, background-color 150ms',
    ],
    'transition-duration': ['0ms', '100ms', '150ms', '200ms', '300ms'],
    'transition-timing-function': [
      'ease',
      'ease-out',
      'ease-in-out',
      'linear',
      'cubic-bezier(0.22, 1, 0.36, 1)',
    ],
    animation: ['none'],
    cursor: [
      'auto',
      'default',
      'pointer',
      'text',
      'move',
      'grab',
      'not-allowed',
      'wait',
      'ew-resize',
      'ns-resize',
    ],
    'pointer-events': ['auto', 'none'],
    'user-select': ['auto', 'none', 'text', 'all'],
    resize: ['none', 'both', 'horizontal', 'vertical'],
    'object-fit': ['fill', 'contain', 'cover', 'none', 'scale-down'],
    'object-position': ['center', 'top', 'bottom', 'left', 'right'],
    'aspect-ratio': ['auto', '1', '16 / 9', '4 / 3', '3 / 2'],
    'scroll-behavior': ['auto', 'smooth'],
    isolation: ['auto', 'isolate'],
    'will-change': ['auto', 'transform', 'opacity'],
    content: ['""', 'none', 'attr(title)'],
    direction: ['ltr', 'rtl'],
    'writing-mode': ['horizontal-tb', 'vertical-rl', 'vertical-lr'],
    'table-layout': ['auto', 'fixed'],
    appearance: ['auto', 'none'],
  }
  for (const p of [
    'color',
    'background-color',
    'border-color',
    'outline-color',
    'text-decoration-color',
    'caret-color',
    'accent-color',
    'fill',
    'stroke',
  ])
    v[p] = COLORS
  v.background = [...COLORS, 'none', 'linear-gradient(#ffffff, #f5f5f5)']
  // Two values only where the property takes two (margin-inline / margin-block).
  for (const p of [
    'margin',
    'margin-top',
    'margin-right',
    'margin-bottom',
    'margin-left',
    'margin-inline',
    'margin-block',
  ])
    v[p] = /-(inline|block)$/.test(p) ? [...SPACE, 'auto', '0 auto'] : [...SPACE, 'auto']
  for (const p of [
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'padding-inline',
    'padding-block',
    'gap',
    'row-gap',
    'column-gap',
  ])
    v[p] = SPACE
  v.padding = [...SPACE, '8px 12px', '10px 16px', '12px 20px']
  for (const p of ['top', 'right', 'bottom', 'left', 'inset'])
    v[p] = ['auto', ...SPACE, '50%', '100%']
  for (const p of ['width', 'height', 'min-width', 'min-height', 'inline-size', 'block-size'])
    v[p] = SIZE
  for (const p of ['max-width', 'max-height']) v[p] = ['none', ...SIZE.slice(1)]
  for (const p of ['border-top', 'border-right', 'border-bottom', 'border-left']) v[p] = BORDER
  for (const p of ['overflow-x', 'overflow-y']) v[p] = OVERFLOW
  return v
})()

/**
 * Values offered per property, before the ones the stylesheet already uses: the hand-picked list,
 * then every other value Chrome accepts for it (cssData.generated.ts, from the W3C grammar).
 */
export const CSS_VALUES: Readonly<Record<string, readonly string[]>> = (() => {
  const v: Record<string, readonly string[]> = {}
  for (const p of new Set([...Object.keys(GENERATED_VALUES), ...Object.keys(CURATED)]))
    v[p] = [...new Set([...(CURATED[p] ?? []), ...(GENERATED_VALUES[p] ?? [])])]
  return v
})()

/** Every property the hints know (every one Chrome supports), sorted. */
export const CSS_PROPERTIES: readonly string[] = Object.keys(CSS_VALUES).sort()

const GLOBAL = ['inherit', 'initial', 'unset', 'revert']

/** What CSS uses when the property isn't written (display left out: it depends on the element). */
export const INITIAL: Readonly<Record<string, string>> = {
  ...GENERATED_INITIAL,
  position: 'static',
  visibility: 'visible',
  overflow: 'visible',
  'flex-direction': 'row',
  'flex-wrap': 'nowrap',
  'align-items': 'normal',
  'justify-content': 'normal',
  'font-style': 'normal',
  'font-weight': '400',
  'text-transform': 'none',
  'text-decoration': 'none',
  'white-space': 'normal',
  'text-align': 'start',
  opacity: '1',
  transform: 'none',
  'box-shadow': 'none',
  'border-style': 'none',
  cursor: 'auto',
  'z-index': 'auto',
  'letter-spacing': 'normal',
  'line-height': 'normal',
  'pointer-events': 'auto',
  'user-select': 'auto',
  float: 'none',
  'object-fit': 'fill',
  'text-wrap': 'wrap',
  filter: 'none',
  'mix-blend-mode': 'normal',
  'aspect-ratio': 'auto',
  'flex-grow': '0',
  'flex-shrink': '1',
  'flex-basis': 'auto',
  order: '0',
}

/** A declaration elsewhere in the stylesheet (structurally a CssDeclaration). */
export interface HintDeclaration {
  property: string
  value: string
}

/** Properties whose values are colours: their rows carry a swatch. */
export const isColorProperty = (prop: string | null) =>
  !!prop && /color|^background$|^fill$|^stroke$/.test(prop)

/**
 * Values the property takes: the object's own names it accepts (keyframes for animation-name…),
 * the table, what the rest of the stylesheet already uses for it, then its custom properties as var().
 */
export function valuesFor(
  prop: string,
  others: readonly HintDeclaration[] = [],
  names?: HintNames,
): string[] {
  const used = others.filter((d) => d.property === prop && d.value).map((d) => d.value)
  if (isColorProperty(prop))
    used.push(...others.map((d) => d.value).filter((v) => /^#[0-9a-f]{3,8}$|^var\(/i.test(v)))
  // Properties that take property names: the ones this stylesheet writes.
  if (prop === 'transition-property' || prop === 'will-change')
    used.push(...others.map((d) => d.property).filter((p) => !p.startsWith('--')))
  const own = names ? namesFor(prop, names) : []
  const vars = names && !prop.startsWith('--') ? names.customProps.map((c) => `var(${c})`) : []
  const base = CSS_VALUES[prop] ?? (prop.startsWith('--') ? [] : GLOBAL)
  return [...new Set([...own, ...base, ...used, ...vars])]
}

/** Matches first (start of the word), then the ones that contain what's typed. */
export function filterHints(items: readonly string[], typed: string): string[] {
  const t = typed.toLowerCase()
  const starts = items.filter((x) => x.toLowerCase().startsWith(t))
  return [...starts, ...items.filter((x) => !starts.includes(x) && x.toLowerCase().includes(t))]
}

export interface CssHint {
  kind: 'prop' | 'value'
  /** The property whose values are listed; null for property names. */
  prop: string | null
  /** The replaced range in the text. */
  from: number
  to: number
  /** What the person typed (filters and is marked in rows); '' on an explicit open. */
  typed: string
  items: string[]
  /** What the range holds now on an explicit open (tagged "current"), else null. */
  current: string | null
  /** The element the rule is for, when known: property rows that can't affect it are tagged. */
  element?: HintElement | null
}

export interface FindHintOptions {
  /** Ctrl+Space / Alt+ArrowDown: every option, wherever the caret is in the word. */
  explicit?: boolean
  /** Declarations elsewhere in the stylesheet: their values join the list. */
  others?: readonly HintDeclaration[]
  /** Names the object defines (keyframes, custom properties, containers, grid areas…). */
  names?: HintNames
  /** The picked element's layout: property names that can't affect it get a "no effect" tag. */
  element?: HintElement | null
  /** The host owns this spot (a colour or font picker opens there): return null. */
  isBlocked?: (
    prop: string,
    range: { from: number; to: number; value: string; explicit: boolean },
  ) => boolean
}

/** What the caret is on, or null. Explicit: every option; otherwise only while typing. */
export function findHint(
  text: string,
  caret: number,
  options: FindHintOptions = {},
): CssHint | null {
  const { explicit = false, others = [], isBlocked, names, element = null } = options
  const p = caret
  const start = text.lastIndexOf('\n', p - 1) + 1
  const nl = text.indexOf('\n', p)
  const line = text.slice(start, nl < 0 ? text.length : nl)

  // A property name being typed (nothing after it yet).
  const n = line.match(/^(\s*)([a-z-]*)(\s*:?.*)$/)
  if (n) {
    const lead = n[1] ?? ''
    const name = n[2] ?? ''
    const rest = n[3] ?? ''
    const nFrom = start + lead.length
    const nTo = nFrom + name.length
    if (p >= nFrom && p <= nTo && (explicit || (rest === '' && name))) {
      // A name typed in full stays listed: picking it still writes the colon and opens its values.
      const items = filterHints(CSS_PROPERTIES, explicit ? '' : name)
      if (!items.length) return null
      return {
        kind: 'prop',
        prop: null,
        from: nFrom,
        to: nTo,
        typed: explicit ? '' : name,
        current: name || null,
        items,
        element,
      }
    }
  }

  const m = line.match(/^(\s*)([a-z-]+)(\s*:\s*)([^;]*?)(\s*;?\s*)$/)
  if (!m) return null
  const prop = m[2] ?? ''
  const value = m[4] ?? ''
  const from = start + (m[1] ?? '').length + prop.length + (m[3] ?? '').length
  const to = from + value.length
  if (p < from || p > to) return null
  if (isBlocked?.(prop, { from, to, value, explicit })) return null
  const vals = valuesFor(prop, others, names)
  if (explicit) {
    const items = value && !vals.includes(value) ? [value, ...vals] : vals
    return { kind: 'value', prop, from, to, typed: '', current: value, items }
  }
  if (p !== to) return null
  // Not the half-typed value itself, unless the table offers it.
  const items = filterHints(
    vals.filter((x) => x !== value || CSS_VALUES[prop]?.includes(x)),
    value,
  )
  if (!items.length || (items.length === 1 && items[0] === value)) return null
  return { kind: 'value', prop, from, to, typed: value, current: null, items }
}

/** The text with `item` in the hint's range: the live preview while a row is highlighted. */
export const previewHint = (text: string, hint: CssHint, item: string) =>
  text.slice(0, hint.from) + item + text.slice(hint.to)

/**
 * Picks `item`. A property writes `: ` (its values open next, the caret sits after the colon); a value
 * writes `;`. An existing colon or semicolon on the same line is kept, not doubled.
 */
export function applyHint(
  text: string,
  hint: CssHint,
  item: string,
): { text: string; caret: number } {
  const { from, to } = hint
  const after = text.slice(to)
  const head = text.slice(0, from) + item
  if (hint.kind === 'prop') {
    const k = after.match(/^[ \t]*:/)?.[0].length
    if (k === undefined) return { text: `${head}: ${after}`, caret: head.length + 2 }
    return { text: head + after, caret: head.length + k + (after[k] === ' ' ? 1 : 0) }
  }
  const k = after.match(/^[ \t]*;/)?.[0].length
  if (k === undefined) return { text: `${head};${after}`, caret: head.length + 1 }
  return { text: head + after, caret: head.length + k }
}

/**
 * The quiet tag a row carries: a property that can't affect the picked element ("no effect"), what's
 * there now, CSS's default, or what `none` means for shadows.
 */
export function hintTag(hint: CssHint, item: string): string | null {
  if (hint.kind === 'prop' && noEffect(item, hint.element)) return 'no effect'
  if (item === hint.current) return 'current'
  if (hint.prop === 'box-shadow' && item === 'none') return 'no shadow'
  if (hint.kind === 'value' && hint.prop && INITIAL[hint.prop] === item) return 'default'
  return null
}

/** A row's text split around the typed part (marked), case-insensitive. */
export function hintParts(
  item: string,
  typed: string,
): { before: string; match: string; after: string } {
  const i = typed ? item.toLowerCase().indexOf(typed.toLowerCase()) : -1
  if (i < 0) return { before: item, match: '', after: '' }
  return {
    before: item.slice(0, i),
    match: item.slice(i, i + typed.length),
    after: item.slice(i + typed.length),
  }
}

/** Why a property row is tagged "no effect" (its tooltip), or null. */
export const hintReason = (hint: CssHint, item: string): string | null =>
  hint.kind === 'prop' ? noEffect(item, hint.element) : null
