// Worst-case content (planning 19 step 11): the same layout measurements, with longer text and then
// with more items. Two passes, so a finding says which one broke it.
import { readFileSync } from 'node:fs'
import type { DesignSystem } from '../objects/design-system.ts'
import { measureScript, type QualityFinding } from './measure.ts'

const source = readFileSync(new URL('./stress-page.js', import.meta.url), 'utf8')
const fn = source.slice(source.indexOf('(kind) =>'))

export const STRESS = ['text', 'items'] as const
export type Stress = (typeof STRESS)[number]

/** Evaluated in a page of its own: it changes the page, then returns Facts. */
export const stressScript = (kind: Stress, design?: DesignSystem) =>
  `(() => { (${fn})(${JSON.stringify(kind)}); return ${measureScript(design)} })()`

const MAX = 8

/** What breaks only with that content: the problems the page already has are reported as they are. */
export function stressReport(base: QualityFinding[], runs: [Stress, QualityFinding[]][]) {
  const key = (f: QualityFinding) => `${f.selector}|${f.fix}`
  const had = new Set(base.filter((f) => f.metric === 'layout').map(key))
  const found = runs.flatMap(([kind, list]) =>
    list
      .filter((f) => f.metric === 'layout' && !had.has(key(f)))
      .map(({ metric: _, hint: __, ...f }) => ({
        with: kind === 'text' ? 'longer text' : 'twice the items',
        ...f,
      })),
  )
  return {
    breaks: found.slice(0, MAX),
    ...(found.length > MAX ? { more: found.length - MAX } : {}),
  }
}
