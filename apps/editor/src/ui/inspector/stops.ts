import type { GradientStop } from '@canvas/schema'

/**
 * One more stop, halfway across the widest gap between neighbours (in position order), with the
 * colour of the stop before it. The other stops keep their positions.
 */
export function withStopAdded(list: readonly GradientStop[]): GradientStop[] {
  const sorted = [...list].sort((a, b) => a.position - b.position)
  let at = 0
  for (let j = 1; j < sorted.length - 1; j++) {
    const gap = (k: number) => (sorted[k + 1]?.position ?? 0) - (sorted[k]?.position ?? 0)
    if (gap(j) > gap(at)) at = j
  }
  const left = sorted[at] as GradientStop
  const right = sorted[at + 1] ?? left
  const stop = {
    ...left,
    position: Math.round(((left.position + right.position) / 2) * 1000) / 1000,
  }
  return [...sorted.slice(0, at + 1), stop, ...sorted.slice(at + 1)]
}
