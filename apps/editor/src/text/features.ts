/*
 * OpenType feature switches for the Typography "…" popover, Details tab (research 21 §3).
 *
 * Ported from open-pencil `packages/vue/src/controls/typography/features.ts` (`withFeatures`,
 * `numberStyleOf`, `numberPositionOf`, `numberStyleChanges`, `numberPositionChanges`), with
 * lower-case tags and our map storage instead of a `{tag, enabled}` list.
 * https://github.com/open-pencil/open-pencil, MIT License:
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
import { cleanFeatures, featureOn } from '@canvas/codec'
import type { FeatureTag, FontFeatures } from '@canvas/schema'

/** A change per tag: true / false switches it, null puts it back to the font's default. */
export type FeatureChanges = Partial<Record<FeatureTag, boolean | null>>

/** Apply changes and keep the map minimal (open-pencil `withFeatures`: the default is not stored). */
export function withFeatures(
  features: FontFeatures | undefined,
  changes: FeatureChanges,
): FontFeatures | undefined {
  const next: FontFeatures = { ...features }
  for (const [tag, value] of Object.entries(changes) as [FeatureTag, boolean | null][]) {
    if (value === null) delete next[tag]
    else next[tag] = value
  }
  return cleanFeatures(next)
}

/** Figma Type details → Numbers → Style (open-pencil `NUMBER_STYLE_FEATURES`). */
export const NUMBER_STYLES = [
  { value: 'default', label: 'Default', tags: [] },
  { value: 'proportional-lining', label: 'Proportional lining', tags: ['pnum', 'lnum'] },
  { value: 'tabular-lining', label: 'Tabular lining', tags: ['tnum', 'lnum'] },
  { value: 'proportional-oldstyle', label: 'Proportional old-style', tags: ['pnum', 'onum'] },
  { value: 'tabular-oldstyle', label: 'Tabular old-style', tags: ['tnum', 'onum'] },
] as const satisfies readonly { value: string; label: string; tags: readonly FeatureTag[] }[]
export type NumberStyle = (typeof NUMBER_STYLES)[number]['value']

const NUMBER_TAGS = ['pnum', 'tnum', 'lnum', 'onum'] as const satisfies readonly FeatureTag[]

/** The Style a map shows: the option whose pair is on and nothing else of the four. */
export function numberStyleOf(features: FontFeatures | undefined): NumberStyle {
  const on = NUMBER_TAGS.filter((t) => featureOn(features, t))
  for (const style of NUMBER_STYLES)
    if (style.tags.length === on.length && style.tags.every((t) => on.includes(t)))
      return style.value
  return 'default'
}

/** Picking a Style writes exactly its pair; the other two are removed (`numberStyleChanges`). */
export function numberStyleChanges(style: NumberStyle): FeatureChanges {
  const tags: readonly FeatureTag[] = NUMBER_STYLES.find((s) => s.value === style)?.tags ?? []
  return Object.fromEntries(NUMBER_TAGS.map((t) => [t, tags.includes(t) ? true : null]))
}

/** Figma Type details → Numbers → Position. */
export const NUMBER_POSITIONS = [
  { value: 'normal', label: 'Normal' },
  { value: 'sups', label: 'Superscript' },
  { value: 'subs', label: 'Subscript' },
] as const
export type NumberPosition = (typeof NUMBER_POSITIONS)[number]['value']

export function numberPositionOf(features: FontFeatures | undefined): NumberPosition {
  if (featureOn(features, 'sups')) return 'sups'
  if (featureOn(features, 'subs')) return 'subs'
  return 'normal'
}

export function numberPositionChanges(position: NumberPosition): FeatureChanges {
  return {
    sups: position === 'sups' ? true : null,
    subs: position === 'subs' ? true : null,
  }
}

/**
 * The switches Phase A offers, by Details section (open-pencil `FontFeaturesPopover.vue` order).
 * Phase B (stylistic sets, detection from the font's GSUB/GPOS) is not built.
 */
export const FEATURE_SWITCHES: readonly {
  caption: string
  items: readonly { tag: FeatureTag; label: string }[]
}[] = [
  {
    caption: 'Letter case',
    items: [{ tag: 'case', label: 'Case-sensitive forms' }],
  },
  {
    caption: 'Ligatures and letterforms',
    items: [
      { tag: 'liga', label: 'Standard ligatures' },
      { tag: 'calt', label: 'Contextual alternates' },
      { tag: 'dlig', label: 'Discretionary ligatures' },
      { tag: 'ordn', label: 'Ordinals' },
      { tag: 'salt', label: 'Stylistic alternates' },
    ],
  },
  {
    caption: 'Spacing',
    items: [{ tag: 'kern', label: 'Kerning' }],
  },
]
