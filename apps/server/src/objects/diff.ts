// What an agent edit changed on the page (planning 18b step 5). The page is snapshotted before and
// after the write (snapshot-page.js); this file compares the two and ties each change to the rule
// that made it, at file:line. Research: a structured diff bound to source repairs far more than a
// screenshot does (LiveWorkspace, arXiv 2611.12112).
import { readFileSync } from 'node:fs'
import { cssOutline } from './outline.ts'

/** The computed styles compared, in the order the page returns them. */
export const PROPS = [
  'display',
  'position',
  'color',
  'background-color',
  'background-image',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'padding',
  'margin',
  'gap',
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  'box-shadow',
  'opacity',
  'flex-direction',
  'justify-content',
  'align-items',
  'grid-template-columns',
  'transform',
  'visibility',
  'z-index',
  'overflow',
] as const

export interface SnapRule {
  file: string
  sel: string
  at: string
  decl: string[]
}
export interface SnapEl {
  k: string
  b: [number, number, number, number]
  p: string[]
  t?: string
  m?: [number, number][]
  own?: string[]
}
export interface Probe {
  count: number
  mediaMatches?: boolean
  values: Record<string, string>[]
  m: [number, number][]
}
export interface Snap {
  vw: number
  vh: number
  rules: SnapRule[]
  els: SnapEl[]
  truncated?: boolean
  unbound?: boolean
  probe?: Probe
  issues?: { s: string; f: string[] }[]
}

const snapSource = readFileSync(new URL('./snapshot-page.js', import.meta.url), 'utf8')
const snapFn = snapSource.slice(snapSource.indexOf('(opts) =>'))
const inspectSource = readFileSync(new URL('./inspect-page.js', import.meta.url), 'utf8')
const inspectFn = inspectSource.slice(inspectSource.indexOf('(opts) =>'))

/** The script run in the page before and after an edit: the snapshot plus inspect's problem flags. */
export function snapshotScript(probe?: { selector: string; props: string[]; media?: string }) {
  const opts = JSON.stringify({ props: PROPS, ...(probe ? { probe } : {}) })
  return `(() => { const s = (${snapFn})(${opts}); s.issues = (${inspectFn})({ depth: 1, maxBytes: 1e9 }).issues; return s })()`
}

const norm = (s: string) => s.replace(/\s+/g, '').replace(/["']/g, '').toLowerCase()

/** file:line for each snapshot rule, found by selector (and @media) in the object's own files. */
export function ruleLocations(rules: SnapRule[], files: Record<string, string>) {
  const index = new Map<string, number[]>()
  const add = (file: string, outline: ReturnType<typeof cssOutline>, offset: number) => {
    if (!Array.isArray(outline)) return
    for (const [sel, line] of outline) {
      const key = `${file}|${norm(sel)}`
      index.set(key, [...(index.get(key) ?? []), line + offset])
    }
  }
  for (const [path, text] of Object.entries(files)) {
    if (path.endsWith('.css')) add(path, cssOutline(text), 0)
    else if (path.endsWith('.html'))
      for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
        const start = (m.index ?? 0) + m[0].indexOf('>') + 1
        add(path, cssOutline(m[1] ?? ''), text.slice(0, start).split('\n').length - 1)
      }
  }
  const used = new Map<string, number>()
  return rules.map((r) => {
    const key = `${r.file}|${norm(r.at + r.sel)}`
    const n = used.get(key) ?? 0
    used.set(key, n + 1)
    const line = index.get(key)?.[n]
    return line ? `${r.file}:${line}` : undefined
  })
}

const SIDES = '(top|right|bottom|left|block|inline)(-start|-end)?'
/** Whether a rule's declared longhands set this (possibly shorthand) property. */
export function declares(decl: string[], prop: string) {
  const border = /^border-(width|style|color)$/.exec(prop)
  const side = border ? new RegExp(`^border-${SIDES}-${border[1]}$`) : null
  return decl.some(
    (l) =>
      l === prop ||
      l.startsWith(`${prop}-`) ||
      (side?.test(l) ?? false) ||
      (prop === 'border-radius' && /^border-.*-radius$/.test(l)) ||
      (prop === 'gap' && (l === 'row-gap' || l === 'column-gap')),
  )
}

/** The matched rule that sets prop and wins the cascade (specificity, then order). */
export function winner(m: [number, number][] | undefined, rules: SnapRule[], prop: string) {
  let best: [number, number] | undefined
  for (const [i, spec] of m ?? []) {
    const r = rules[i]
    if (!r || !declares(r.decl, prop)) continue
    if (!best || spec > best[1] || (spec === best[1] && i > best[0])) best = [i, spec]
  }
  return best?.[0]
}

const label = (key: string) => (key.split('>').pop() ?? key).replace(/:\d+$/, '')
const parentOf = (key: string) => key.slice(0, Math.max(0, key.lastIndexOf('>')))
const near = (a: number, b: number) => Math.abs(a - b) <= 1
const move = (dx: number, dy: number) =>
  [
    dx ? `${dx > 0 ? '→' : '←'}${Math.abs(dx)}` : '',
    dy ? `${dy > 0 ? '↓' : '↑'}${Math.abs(dy)}` : '',
  ]
    .filter(Boolean)
    .join(' ')

const MAX_CHANGED = 20
const MAX_MOVED = 8
const MAX_LISTED = 10

export interface Diff {
  changed?: Record<string, string | number>[]
  more_changed?: number
  inherited?: number
  moved?: string[]
  more_moved?: number
  added?: string[]
  removed?: string[]
  new_issues?: { s: string; f: string }[]
  fixed_issues?: { s: string; f: string }[]
  no_change?: true
  note?: string
}

/** Compare two snapshots of one object: style and text changes with their rule, then what moved. */
export function diffSnaps(a: Snap, b: Snap, files: Record<string, string>): Diff {
  const at = ruleLocations(b.rules, files)
  const before = new Map(a.els.map((e) => [e.k, e]))
  const after = new Map(b.els.map((e) => [e.k, e]))
  const changed: Record<string, string | number>[] = []
  const delta = new Map<string, [number, number]>()
  const moved: string[] = []
  let inherited = 0

  for (const e of b.els) {
    const o = before.get(e.k)
    if (!o) continue
    const props: Record<string, string> = {}
    const where = new Set<string>()
    let own = 0
    for (let i = 0; i < PROPS.length; i++) {
      if (o.p[i] === e.p[i]) continue
      const prop = PROPS[i] as string
      const w = winner(e.m, b.rules, prop)
      const byAttr = e.own ? declares(e.own, prop) : false
      // Nothing on this element sets it: the value came down from a parent.
      if (w === undefined && !byAttr && !b.unbound) continue
      own++
      props[prop] = `${o.p[i]} → ${e.p[i]}`
      if (byAttr) where.add('its style attribute')
      else if (w !== undefined) where.add(at[w] ?? b.rules[w]?.sel ?? '?')
    }
    const styleDiffers = PROPS.some((_, i) => o.p[i] !== e.p[i])
    if (styleDiffers && !own && (o.t ?? '') === (e.t ?? '')) inherited++
    const dx = e.b[0] - o.b[0]
    const dy = e.b[1] - o.b[1]
    const resized = !near(e.b[2], o.b[2]) || !near(e.b[3], o.b[3])
    const shifted = !near(dx, 0) || !near(dy, 0)
    if (shifted) delta.set(e.k, [dx, dy])
    const text = (o.t ?? '') !== (e.t ?? '')
    if (own || text) {
      changed.push({
        s: label(e.k),
        ...(where.size ? { at: [...where].join(', ') } : {}),
        ...props,
        ...(text ? { text: `"${o.t ?? ''}" → "${e.t ?? ''}"` } : {}),
        ...(resized ? { size: `${o.b[2]}×${o.b[3]} → ${e.b[2]}×${e.b[3]}` } : {}),
        ...(shifted ? { moved: move(dx, dy) } : {}),
      })
    } else if (resized || shifted) {
      // Report only the top of a subtree that moved as one.
      const pd = delta.get(parentOf(e.k))
      if (!resized && pd && near(pd[0], dx) && near(pd[1], dy)) continue
      moved.push(
        `${label(e.k)} ${[
          shifted ? move(dx, dy) : '',
          resized ? `${o.b[2]}×${o.b[3]} → ${e.b[2]}×${e.b[3]}` : '',
        ]
          .filter(Boolean)
          .join(' ')}`,
      )
    }
  }

  const grouped = group(changed)
  const movedGrouped = groupLines(moved)
  const addedTop = b.els.filter((e) => !before.has(e.k) && before.has(parentOf(e.k)))
  const removedTop = a.els.filter((e) => !after.has(e.k) && after.has(parentOf(e.k)))

  const issueKeys = (s: Snap) =>
    new Set((s.issues ?? []).flatMap((i) => i.f.map((f) => `${i.s}|${f}`)))
  const ib = issueKeys(a)
  const ia = issueKeys(b)
  const split = (k: string) => {
    const n = k.lastIndexOf('|')
    return { s: k.slice(0, n), f: k.slice(n + 1) }
  }
  const newIssues = [...ia].filter((k) => !ib.has(k)).map(split)
  const fixed = [...ib].filter((k) => !ia.has(k)).map(split)

  const out: Diff = {}
  if (grouped.length) out.changed = grouped.slice(0, MAX_CHANGED)
  if (grouped.length > MAX_CHANGED) out.more_changed = grouped.length - MAX_CHANGED
  if (inherited) out.inherited = inherited
  if (movedGrouped.length) out.moved = movedGrouped.slice(0, MAX_MOVED)
  if (movedGrouped.length > MAX_MOVED) out.more_moved = movedGrouped.length - MAX_MOVED
  if (addedTop.length) out.added = groupLines(addedTop.map((e) => label(e.k))).slice(0, MAX_LISTED)
  if (removedTop.length)
    out.removed = groupLines(removedTop.map((e) => label(e.k))).slice(0, MAX_LISTED)
  if (newIssues.length) out.new_issues = newIssues.slice(0, MAX_LISTED)
  if (fixed.length) out.fixed_issues = fixed.slice(0, MAX_LISTED)
  if (!Object.keys(out).length) out.no_change = true
  const notes = [
    a.truncated || b.truncated ? 'page has over 1500 elements: only the first were compared' : '',
    b.unbound ? 'too many rules to tie changes to rules' : '',
  ].filter(Boolean)
  if (notes.length) out.note = notes.join('; ')
  return out
}

/** Identical entries (same element label, same change) become one with a count. */
function group(entries: Record<string, string | number>[]) {
  const seen = new Map<string, Record<string, string | number>>()
  for (const e of entries) {
    const key = JSON.stringify(e)
    const hit = seen.get(key)
    if (hit) hit.count = ((hit.count as number | undefined) ?? 1) + 1
    else seen.set(key, { ...e })
  }
  return [...seen.values()]
}
function groupLines(lines: string[]) {
  const counts = new Map<string, number>()
  for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1)
  return [...counts].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l))
}

export interface Effect {
  matches: number
  note?: string
  no_effect?: { prop: string; why: string; value?: string; by?: string }[]
}

/**
 * set_style only, from the page after the write: for each property it set, whether the page uses it.
 * When not, why: the browser dropped the declaration, a stronger rule wins (file:line), the @media
 * does not match the viewport, or the selector matches nothing.
 */
export function styleEffect(
  b: Snap,
  files: Record<string, string>,
  edit: { selector: string; media?: string | undefined; props: string[] },
): Effect | undefined {
  const p = b.probe
  if (!p) return undefined
  if (p.count === 0) return { matches: 0, note: `${edit.selector} matches no element on the page` }
  if (p.mediaMatches === false)
    return {
      matches: p.count,
      note: `@media ${edit.media} does not match the object's ${b.vw}×${b.vh} viewport, so nothing changed at this size`,
    }
  const at = ruleLocations(b.rules, files)
  // set_style edits the last rule with its selector.
  const self = b.rules.findLastIndex(
    (r) =>
      norm(r.at + r.sel) === norm(`${edit.media ? `@media ${edit.media} ` : ''}${edit.selector}`),
  )
  const noEffect: { prop: string; why: string; value?: string; by?: string }[] = []
  for (const prop of edit.props) {
    const value = p.values[0]?.[prop] ?? ''
    if (self >= 0 && !declares(b.rules[self]?.decl ?? [], prop)) {
      noEffect.push({ prop, why: 'the browser dropped it: invalid value or property name', value })
      continue
    }
    const w = winner(p.m, b.rules, prop)
    if (w !== undefined && w !== self)
      noEffect.push({
        prop,
        why: 'a stronger rule wins',
        value,
        by: `${at[w] ?? '?'} (${b.rules[w]?.sel})`,
      })
  }
  return { matches: p.count, ...(noEffect.length ? { no_effect: noEffect } : {}) }
}
