// Direction contracts (planning 19 step 9): when variants are meant as different directions, the
// agent says where each one sits on a few axes. The server checks that every pair is really apart,
// first in what was declared, then in what the pages show (signature.ts). Only declared directions
// are checked: variants of one detail on one frame look alike because they should.
import { alike, type Signature } from './signature.ts'

export const DIRECTION_AXES = [
  'layout',
  'density',
  'theme',
  'hue',
  'fonts',
  'radius',
  'imagery',
] as const
export type Direction = Partial<Record<(typeof DIRECTION_AXES)[number], string>>

export interface TooClose {
  ids: [string, string]
  why: string
}

const norm = (s: string | undefined) => s?.toLowerCase().replace(/\s+/g, ' ').trim()

export function tooClose(
  list: { id: string; direction: Direction; sig?: Signature | undefined }[],
): TooClose[] {
  const out: TooClose[] = []
  const looks = alike(list.flatMap((x) => (x.sig ? [{ id: x.id, sig: x.sig }] : [])))
  for (const [i, a] of list.entries())
    for (const b of list.slice(i + 1)) {
      const ids: [string, string] = [a.id, b.id]
      const apart = DIRECTION_AXES.filter((k) => {
        const [x, y] = [norm(a.direction[k]), norm(b.direction[k])]
        return x && y && x !== y
      })
      if (apart.length < 2 || !(apart.includes('layout') || apart.includes('density'))) {
        out.push({
          ids,
          why: apart.length
            ? `they differ only in ${apart.join(' and ')}`
            : 'nothing in their directions differs',
        })
        continue
      }
      const look = looks.find((l) => l.ids[0] === a.id && l.ids[1] === b.id)
      if (look)
        out.push({
          ids,
          why:
            look.verdict === 'same look'
              ? 'declared apart, but the pages look the same'
              : `declared apart, but the pages share ${look.same.join(', ')}`,
        })
    }
  return out
}
