// Do two variants look alike, and on which axis (planning 19 steps 9 and 10)? Pixels can't say: a
// recoloured copy scores as different and a shifted one as new. So each page becomes a small
// signature and every pair is compared per axis: naming the shared axis is what lets the agent
// diverge on purpose.
import { readFileSync } from 'node:fs'

export interface Signature {
  /** 24×24 cells over the viewport: . empty, t text, c control, m picture, b box. */
  grid: string
  paths: string[]
  colors: [[number, number, number], number][]
  font: string
  display: string
  text: number
  radius: number
  gap: number
}
export const AXES = ['layout', 'density', 'colour', 'type', 'shape'] as const
export type Axis = (typeof AXES)[number]

const source = readFileSync(new URL('./signature-page.js', import.meta.url), 'utf8')
/** Evaluated in an object's page; returns a Signature. */
export const signatureScript = () => `(${source.slice(source.indexOf('() =>'))})()`

/** Share of drawn cells that hold the same kind of thing, allowing a one-cell shift. */
export function gridMatch(a: string, b: string) {
  const n = Math.sqrt(a.length)
  let drawn = 0
  let same = 0
  const near = (g: string, i: number, k: string) => {
    const [x, y] = [i % n, Math.floor(i / n)]
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const [u, v] = [x + dx, y + dy]
        if (u >= 0 && v >= 0 && u < n && v < n && g[v * n + u] === k) return true
      }
    return false
  }
  for (let i = 0; i < a.length; i++) {
    const [p, q] = [a[i] as string, b[i] as string]
    if (p === '.' && q === '.') continue
    drawn++
    if (p === q) same++
    else if ((p === '.' || near(b, i, p)) && (q === '.' || near(a, i, q))) same += 0.5
  }
  return drawn ? same / drawn : 1
}

const jaccard = (a: string[], b: string[]) => {
  const s = new Set(b)
  const both = a.filter((x) => s.has(x)).length
  return both / (a.length + b.length - both || 1)
}

/** Share of the painted area whose colours both pages use. */
function paletteMatch(a: Signature['colors'], b: Signature['colors']) {
  const share = (xs: Signature['colors'], ys: Signature['colors']) => {
    const total = xs.reduce((n, [, w]) => n + Math.sqrt(w), 0)
    const shared = xs
      .filter(([c]) => ys.some(([d]) => Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]) < 24))
      // Square root, or the page background decides alone and an accent never counts.
      .reduce((n, [, w]) => n + Math.sqrt(w), 0)
    return total ? shared / total : 1
  }
  return Math.min(share(a, b), share(b, a))
}

const close = (a: number, b: number, ratio: number, px: number) =>
  Math.abs(a - b) <= Math.max(px, Math.max(a, b) * ratio)

export const measures = (a: Signature, b: Signature) => ({
  grid: gridMatch(a.grid, b.grid),
  paths: jaccard(a.paths, b.paths),
  palette: paletteMatch(a.colors, b.colors),
})

/** The axes two pages share. */
export function shared(a: Signature, b: Signature): Axis[] {
  const m = measures(a, b)
  const same: Record<Axis, boolean> = {
    layout: m.grid >= 0.8 && m.paths >= 0.7,
    density: close(a.gap, b.gap, 0.15, 1) && close(a.text, b.text, 0.06, 0.5),
    colour: m.palette >= 0.85,
    type: a.font === b.font && a.display === b.display,
    shape: close(a.radius, b.radius, 0.15, 1),
  }
  return AXES.filter((x) => same[x])
}

export interface Alike {
  ids: [string, string]
  verdict: 'same look' | 'reskin'
  same: Axis[]
}

/** Pairs a user would call the same design. A shared layout alone is not one: it may be the brief. */
export function alike(list: { id: string; sig: Signature }[]): Alike[] {
  const out: Alike[] = []
  for (const [i, a] of list.entries())
    for (const b of list.slice(i + 1)) {
      const same = shared(a.sig, b.sig)
      if (!same.includes('layout')) continue
      const rest = AXES.length - same.length
      if (rest === 0) out.push({ ids: [a.id, b.id], verdict: 'same look', same })
      else if (same.includes('density')) out.push({ ids: [a.id, b.id], verdict: 'reskin', same })
    }
  return out
}
