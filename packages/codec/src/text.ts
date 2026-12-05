/*
 * Text lists and OpenType features → CSS (research 21 §1.4, §3.4). Pure: no DOM.
 *
 * The list numbering rules and the feature defaults are ported from open-pencil
 * (https://github.com/open-pencil/open-pencil: `packages/scene-graph/src/text/paragraphs.ts`
 * `textListItems`, `packages/vue/src/controls/typography/features.ts` `DEFAULT_ON`).
 * open-pencil is MIT licensed:
 *
 *   Copyright (c) open-pencil contributors
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 *   and associated documentation files (the "Software"), to deal in the Software without
 *   restriction, including without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 *   Software is furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or substantial portions of
 *   the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */
import type { FeatureTag, FontFeatures, ParagraphStyle } from '@canvas/schema'

// TODO(P6 export, research 21 §1.5 / §2.3): HTML export renders lists as nested <ul>/<ol> (port
// open-pencil dom-css `blockContent`) and links as <a href target="_blank" rel="noopener
// noreferrer"> (no target for mailto:), re-validating each href with the LinkUrl allow-list,
// plus a canvas-vs-export pixel test. There is no export path yet; the canvas draws spans.

type Css = Record<string, string>

// ---- OpenType features ----

/** Features a font turns on by itself: "on" is not stored, off is stored as false (open-pencil). */
export const DEFAULT_ON_FEATURES: ReadonlySet<FeatureTag> = new Set(['liga', 'calt', 'kern'])

/** Is a feature on, given a stored map (a tag left out has its default)? */
export const featureOn = (features: FontFeatures | undefined, tag: FeatureTag): boolean =>
  features?.[tag] ?? DEFAULT_ON_FEATURES.has(tag)

/**
 * A feature map with only what differs from the defaults, sorted by tag, or undefined when nothing
 * does (so documents stay small and maps compare by their JSON).
 */
export function cleanFeatures(features: FontFeatures | undefined): FontFeatures | undefined {
  if (!features) return undefined
  const out: FontFeatures = {}
  for (const tag of (Object.keys(features) as FeatureTag[]).sort()) {
    const on = features[tag]
    if (on === undefined || on === DEFAULT_ON_FEATURES.has(tag)) continue
    out[tag] = on
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * CSS for a feature map. `font-feature-settings` is the one source of truth, tags sorted so the
 * output is stable; `kern` maps to `font-kerning`. With `override`, an empty list is written as
 * `normal`, so a range can turn off what its paragraph turned on (a span's list replaces the
 * paragraph's, it doesn't add to it).
 */
export function featureCss(features: FontFeatures | undefined, override = false): Css {
  const css: Css = {}
  if (!features) return css
  const tags = (Object.keys(features) as FeatureTag[]).sort()
  const list = tags
    .filter((t) => t !== 'kern' && features[t] !== undefined)
    .map((t) => `"${t}" ${features[t] ? 1 : 0}`)
  if (list.length) css['font-feature-settings'] = list.join(', ')
  else if (override) css['font-feature-settings'] = 'normal'
  if (features.kern === false) css['font-kerning'] = 'none'
  else if (override && features.kern === true) css['font-kerning'] = 'normal'
  return css
}

// ---- lists ----

export interface ListMark {
  list: 'bullet' | 'number'
  level: number
  /** 1-based position among its siblings (numbered lists show it). */
  ordinal: number
}

/**
 * One entry per paragraph of `characters`: null for plain. Numbering as open-pencil
 * `textListItems`: each level counts its own items; a deeper item leaves the counts above it
 * running, a shallower item restarts the counts below it, and a plain paragraph or an item of the
 * other kind restarts the count.
 */
export function listMarks(
  text: { characters: string; paragraphs?: readonly ParagraphStyle[] | undefined } | undefined,
): (ListMark | null)[] {
  let count = 1
  for (const ch of text?.characters ?? '') if (ch === '\n') count++
  const styles = text?.paragraphs ?? []
  const counters: ({ list: ListMark['list']; n: number } | undefined)[] = []
  const marks: (ListMark | null)[] = []
  for (let i = 0; i < count; i++) {
    const p = styles[i]
    if (!p?.list) {
      counters.length = 0
      marks.push(null)
      continue
    }
    const level = Math.max(1, Math.min(5, p.level ?? 1))
    counters.length = level + 1
    const at = counters[level]
    const n = at && at.list === p.list ? at.n + 1 : 1
    counters[level] = { list: p.list, n }
    marks.push({ list: p.list, level, ordinal: n })
  }
  return marks
}

/**
 * Attributes and inline CSS for one paragraph's `<p>` (the frame renderer and the text editor
 * both use it). `counter-set` forces the ordinal listMarks computed, so numbering is decided here
 * and not by CSS counter scoping.
 */
export function paragraphAttrs(mark: ListMark | null): {
  attrs: Record<string, string>
  css: Css
} {
  if (!mark) return { attrs: {}, css: {} }
  return {
    attrs: { 'data-list': mark.list, 'data-level': String(mark.level) },
    css: mark.list === 'number' ? { 'counter-set': `list-item ${mark.ordinal}` } : {},
  }
}

/** Attributes paragraphAttrs may set, so stale ones can be removed. */
export const PARAGRAPH_ATTRS = ['data-list', 'data-level'] as const

/**
 * Rules for list paragraphs, added to TEXT_RULES. Lists render as flat `<p>`s with
 * `display: list-item` (the DOM Lexical edits), 1.5em indent per level (open-pencil
 * `LIST_INDENT_EMS`), numbers cycling decimal → lower-alpha → lower-roman (open-pencil
 * `listNumberFormat`), list spacing between two items, and a visible marker on gradient text.
 */
export const LIST_RULES = [
  '[data-text] > p[data-list] { display: list-item; list-style-position: outside; }',
  '[data-text] > p[data-list="bullet"] { list-style-type: disc; }',
  '[data-text] > p[data-list="number"][data-level="1"], [data-text] > p[data-list="number"][data-level="4"] { list-style-type: decimal; }',
  '[data-text] > p[data-list="number"][data-level="2"], [data-text] > p[data-list="number"][data-level="5"] { list-style-type: lower-alpha; }',
  '[data-text] > p[data-list="number"][data-level="3"] { list-style-type: lower-roman; }',
  '[data-text] > p[data-level="1"] { padding-inline-start: var(--cs-list-hang, 1.5em); }',
  '[data-text] > p[data-level="2"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 1.5em); }',
  '[data-text] > p[data-level="3"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 3em); }',
  '[data-text] > p[data-level="4"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 4.5em); }',
  '[data-text] > p[data-level="5"] { padding-inline-start: calc(var(--cs-list-hang, 1.5em) + 6em); }',
  '[data-text] > p[data-list] + p[data-list] { margin-top: var(--cs-list-spacing, 0px); }',
  '[data-text] > p::marker { color: var(--cs-marker-color, currentColor); }',
].join(' ')
