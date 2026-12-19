// Accept only if better (planning 19 step 6): what an edit did to the measurements. Gates only: a
// hint is advice, and an edit that trades one hint for another is not a regression.
import { isGate, type QualityFinding } from './measure.ts'

/** How bad a finding is, where its metric has a size; bigger is worse. */
const size = (f: QualityFinding) => {
  const n = Number.parseFloat(/\d+(?:\.\d+)?/.exec(f.value)?.[0] ?? '')
  if (f.metric === 'contrast') return -n
  return f.metric === 'layout' ? n || 0 : 0
}
/** Ratio steps or pixels below this are noise between two renders. */
const NOISE = { contrast: 0.2, layout: 2 } as const
const keyOf = (f: QualityFinding) =>
  // A layout fix names the kind of problem; its value holds pixels that move with every edit.
  `${f.metric}|${f.selector}${f.metric === 'layout' ? `|${f.fix}` : ''}`

export interface QualityDelta {
  worse: Omit<QualityFinding, 'hint'>[]
  better: number
}

/** Undefined when the edit changed nothing a gate measures. Takes findings before they are merged. */
export function qualityDelta(
  before: QualityFinding[],
  after: QualityFinding[],
): QualityDelta | undefined {
  const left = before.filter(isGate)
  const take = (same: (f: QualityFinding) => boolean) => {
    const i = left.findIndex(same)
    return i < 0 ? undefined : left.splice(i, 1)[0]
  }
  const worse: QualityFinding[] = []
  const unknown: QualityFinding[] = []
  let better = 0
  for (const f of after.filter(isGate)) {
    const was = take((x) => keyOf(x) === keyOf(f))
    if (!was) unknown.push(f)
    else {
      const grew = size(f) - size(was)
      const noise = NOISE[f.metric as keyof typeof NOISE] ?? 0
      if (grew > noise) worse.push(f)
      else if (-grew > noise) better++
    }
  }
  // The same problem under another selector is a renamed class, not a new problem.
  for (const f of unknown)
    if (!take((x) => x.metric === f.metric && x.value === f.value && x.text === f.text))
      worse.push(f)
  better += left.length
  if (!worse.length && !better) return undefined
  return { worse: worse.map(({ hint: _, ...f }) => f), better }
}
