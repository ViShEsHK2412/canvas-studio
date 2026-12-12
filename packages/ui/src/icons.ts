import { createLucideIcon } from 'lucide-react'

/**
 * Icons lucide doesn't have, drawn to lucide's rules (24 grid, 2px padding, stroke 2, round caps
 * and joins) so they take the same `size`, `strokeWidth` and `className` props as any lucide icon.
 */

/**
 * A needle on a ruler: the CssRuleBlock header switch that makes the rule's numbers draggable
 * (plan 11, "Scrub numbers"). Ticks sit 5 units apart so they stay separate at 14px.
 */
export const RulerNeedle = createLucideIcon('ruler-needle', [
  ['path', { d: 'M2 20h20', key: 'base' }],
  ['path', { d: 'M2 20v-4', key: 'tick-l' }],
  ['path', { d: 'M7 20v-2', key: 'tick-ml' }],
  ['path', { d: 'M17 20v-2', key: 'tick-mr' }],
  ['path', { d: 'M22 20v-4', key: 'tick-r' }],
  ['path', { d: 'M12 20V10', key: 'needle' }],
  ['circle', { cx: '12', cy: '6', r: '3', key: 'knob' }],
])
