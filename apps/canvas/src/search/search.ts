// Search designs (Ctrl+K): every word must hit a name, round, page text, comment or branch.
// is:used, has:comment and branch:x narrow the list.

export interface Design {
  id: string
  name: string
  round: string
  branch: string
  text: string
  comments: string[]
  used: boolean
  /** ms since epoch */
  edited: number
}

export interface Why {
  label: '' | 'Comment' | 'On the page' | 'Branch'
  text: string
}

export interface Hit {
  d: Design
  why: Why
}

const FILTER = /^(is|has|branch):/

export const terms = (q: string) =>
  q
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w && !FILTER.test(w))

/** A short piece of `s` around the first term it holds, so the match is on screen. */
function excerpt(s: string, tm: string[]) {
  const low = s.toLowerCase()
  const at = Math.min(...tm.map((t) => low.indexOf(t)).filter((i) => i >= 0))
  if (!Number.isFinite(at) || at < 40) return s.slice(0, 120)
  const from = s.lastIndexOf(' ', at - 24)
  return `…${s.slice(from < 0 ? at - 24 : from + 1, at + 96)}`
}

export function search(all: Design[], q: string): Hit[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const filters = words.filter((w) => FILTER.test(w))
  const tm = words.filter((w) => !FILTER.test(w))
  const out: (Hit & { score: number })[] = []
  for (const d of all) {
    if (
      filters.some(
        (f) =>
          (f === 'is:used' && !d.used) ||
          (f === 'has:comment' && !d.comments.length) ||
          (f.startsWith('branch:') && !d.branch.toLowerCase().includes(f.slice(7))),
      )
    )
      continue
    const comment = d.comments.join(' · ')
    const fields: [keyof typeof weight, string][] = [
      ['name', d.name],
      ['round', d.round],
      ['text', d.text],
      ['comment', comment],
      ['branch', d.branch],
    ]
    let score = 0
    let ok = true
    const hits = new Set<string>()
    for (const t of tm) {
      let best = 0
      for (const [k, v] of fields) {
        const s = v.toLowerCase()
        const at = s.indexOf(t)
        if (at < 0) continue
        hits.add(k)
        const start = at === 0 || /[\s·/:#_-]/.test(s[at - 1] as string)
        best = Math.max(best, weight[k] + (start ? 1 : 0))
      }
      if (!best) {
        ok = false
        break
      }
      score += best
    }
    if (!ok) continue
    let why: Why = { label: '', text: d.round }
    if (tm.length && !hits.has('name') && !hits.has('round')) {
      if (hits.has('comment')) {
        const c = d.comments.find((x) => tm.some((t) => x.toLowerCase().includes(t))) ?? comment
        why = { label: 'Comment', text: `“${excerpt(c, tm)}”` }
      } else if (hits.has('text')) why = { label: 'On the page', text: `“${excerpt(d.text, tm)}”` }
      else if (hits.has('branch')) why = { label: 'Branch', text: d.branch }
    }
    out.push({ d, why, score })
  }
  return out.sort((a, b) => b.score - a.score || b.d.edited - a.d.edited)
}

const weight = { name: 4, round: 3, text: 2, comment: 2, branch: 1 }
