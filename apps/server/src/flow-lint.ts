// Lint for the flow's skills (planning 20 C10): steps that say much the same thing, skills with
// nothing the canvas can check, skills too big to survive compaction whole, and descriptions that
// don't say when to use them. Plain text work, no model. False alarms cost more than misses here
// (research 22), so each check flags only clear cases.
import { readFileSync } from 'node:fs'
import { compileRules } from './rules.ts'

export type LintKind = 'alike' | 'unchecked' | 'big' | 'vague'
export interface LintFinding {
  kind: LintKind
  /** The steps it is about: two for `alike`, one otherwise. */
  steps: string[]
  text: string
}
interface Step {
  id: string
  skill: string
}
interface Skill {
  name: string
  description: string
  path: string
}

/** Cosine of two skills' weighted words. Measured on the user's 474 skills: real overlaps ≥ 0.26. */
const ALIKE = 0.25
/** Claude Code re-attaches an invoked skill after compaction up to about 5k tokens (~4 chars each). */
const BIG_CHARS = 20_000
/** Anthropic's limit on a skill description. */
const DESCRIPTION_MAX = 1024
const WHEN = /\b(?:use|when|whenever|triggers?)\b/i
const STOP = new Set(
  'the a an and or of to in for is it on with as be by that this when use not at are from your you its can into than then them they their each one only any all more most but if so do no never what which who how should must every same other own over under via per'.split(
    ' ',
  ),
)

const words = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/```[\s\S]*?```/g, ' ')
      .match(/[a-z][a-z-]{2,}/g) ?? []
  ).filter((w) => !STOP.has(w))
const counts = (text: string) => {
  const c = new Map<string, number>()
  for (const w of words(text)) c.set(w, (c.get(w) ?? 0) + 1)
  return c
}
const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * `corpus`: every skill on disk. Words common to most skills ("component", "user") say nothing about
 * what one covers, so they weigh by how rare they are across all of them, not just the flow's.
 */
export function lintFlow(
  steps: readonly Step[],
  skills: readonly Skill[],
  corpus: readonly Skill[] = skills,
): LintFinding[] {
  const known = new Map(skills.map((s) => [s.name, s]))
  const used = steps.filter((s) => s.skill && known.has(s.skill))
  const text = new Map<string, string>()
  for (const s of used)
    if (!text.has(s.skill)) text.set(s.skill, read(known.get(s.skill)?.path ?? ''))
  const out: LintFinding[] = []

  // Rarity of each word across the corpus.
  const df = new Map<string, number>()
  for (const s of corpus)
    for (const w of counts(text.get(s.name) ?? read(s.path)).keys()) df.set(w, (df.get(w) ?? 0) + 1)
  const n = Math.max(corpus.length, 2)
  const weigh = (c: Map<string, number>) => {
    const v = new Map<string, number>()
    for (const [w, k] of c) v.set(w, (1 + Math.log(k)) * Math.log(n / (df.get(w) ?? 1)))
    return v
  }
  const vec = new Map([...text].map(([name, t]) => [name, weigh(counts(t))]))
  const cos = (a: Map<string, number>, b: Map<string, number>) => {
    let dot = 0
    let x = 0
    let y = 0
    for (const [w, v] of a) {
      x += v * v
      dot += v * (b.get(w) ?? 0)
    }
    for (const v of b.values()) y += v * v
    return x && y ? dot / Math.sqrt(x * y) : 0
  }
  for (const [i, a] of used.entries())
    for (const b of used.slice(i + 1)) {
      if (a.skill === b.skill) continue
      const va = vec.get(a.skill)
      const vb = vec.get(b.skill)
      const alike = va && vb ? cos(va, vb) : 0
      if (alike >= ALIKE)
        out.push({
          kind: 'alike',
          steps: [a.id, b.id],
          text: `${a.id} ${a.skill} and ${b.id} ${b.skill} say much the same thing (${Math.round(alike * 100)}% alike). Keep one, or keep both on purpose.`,
        })
    }

  const seen = new Set<string>()
  for (const s of used) {
    if (seen.has(s.skill)) continue
    seen.add(s.skill)
    const body = text.get(s.skill) ?? ''
    const description = known.get(s.skill)?.description.trim() ?? ''
    if (!compileRules(body, s.skill).length)
      out.push({
        kind: 'unchecked',
        steps: [s.id],
        text: `${s.id} ${s.skill} has no checklist, rule list or table of mistakes, so nothing it asks can be checked.`,
      })
    if (body.length > BIG_CHARS)
      out.push({
        kind: 'big',
        steps: [s.id],
        text: `${s.id} ${s.skill} is about ${Math.round(body.length / 4000)}k tokens; after Claude compacts a long chat only about 5k come back.`,
      })
    if (!description || description.length > DESCRIPTION_MAX || !WHEN.test(description))
      out.push({
        kind: 'vague',
        steps: [s.id],
        text: !description
          ? `${s.id} ${s.skill} has no description, so Claude can't tell when to use it.`
          : description.length > DESCRIPTION_MAX
            ? `${s.id} ${s.skill}'s description is over ${DESCRIPTION_MAX} characters; Claude cuts it.`
            : `${s.id} ${s.skill}'s description says what it does, not when to use it.`,
      })
  }
  return out
}
