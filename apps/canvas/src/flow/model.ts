// The skill flow as a tree (planning 14). The file keeps a flat list; a step listed in another's `next`
// is a branch under it, every other step is a root of its phase. Every edit returns a new list, in an
// order the file can keep: a step always comes after its parent.

import type { FlowRun, FlowStep, FlowView, SkipAsk, TaskKind } from '../state/api.ts'

export type Phase = FlowStep['phase']
export const PHASES: { id: Phase; name: string }[] = [
  { id: 'build', name: 'While building' },
  { id: 'after', name: 'After building' },
]

export function parents(steps: readonly FlowStep[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const s of steps) for (const n of s.next ?? []) out.set(n, s.id)
  return out
}

export function roots(steps: readonly FlowStep[], phase: Phase): FlowStep[] {
  const p = parents(steps)
  return steps.filter((s) => s.phase === phase && !p.has(s.id))
}

export function kids(steps: readonly FlowStep[], id: string): FlowStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]))
  const step = byId.get(id)
  return (step?.next ?? []).flatMap((n) => byId.get(n) ?? [])
}

/** The step and everything under it. */
export function subtree(steps: readonly FlowStep[], id: string): Set<string> {
  const out = new Set<string>()
  const walk = (i: string) => {
    if (out.has(i)) return // a loop in a hand-edited file
    out.add(i)
    for (const k of kids(steps, i)) walk(k.id)
  }
  walk(id)
  return out
}

export const isPrompt = (s: FlowStep) => s.kind === 'prompt'
/** What a step is called in messages: its skill, or "prompt". */
export const nameOf = (s: FlowStep) => (isPrompt(s) ? 'prompt' : s.skill)

/** Same limit and count as the server (flow.ts PROMPTS_MAX): Claude Code shows hook context in full
 * only up to 10,000 characters. */
export const PROMPTS_MAX = 9000
export const promptChars = (steps: readonly FlowStep[]) =>
  steps.reduce((n, s) => n + (isPrompt(s) ? (s.text?.trim().length ?? 0) + 24 : 0), 0)

export function newId(steps: readonly FlowStep[]): string {
  const max = steps.reduce((m, s) => Math.max(m, Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0)), 0)
  return `s${max + 1}`
}

/** A new step at the end of a phase. */
export function addRoot(steps: readonly FlowStep[], skill: string, phase: Phase) {
  const step: FlowStep = { id: newId(steps), skill, phase }
  return { steps: [...steps, step], step }
}

/** A new top-level step placed before `before` (and anything beside it); null = at the end. */
export function insertRoot(
  steps: readonly FlowStep[],
  skill: string,
  phase: Phase,
  before: string | null,
) {
  return place(steps, { id: newId(steps), skill, phase }, before)
}

/** A new, empty prompt at the top level of a phase, before `before` (null = at the end). */
export function addPrompt(steps: readonly FlowStep[], phase: Phase, before: string | null) {
  return place(steps, { id: newId(steps), kind: 'prompt', skill: '', text: '', phase }, before)
}

function place(steps: readonly FlowStep[], step: FlowStep, before: string | null) {
  const at = before ? steps.findIndex((s) => s.id === before) : -1
  if (at < 0) return { steps: [...steps, step], step }
  const next = [...steps]
  next.splice(at, 0, step)
  return { steps: next, step }
}

/** A prompt's text, with its line breaks kept. */
export function setPrompt(steps: readonly FlowStep[], id: string, text: string) {
  const v = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
  return steps.map((s) => (s.id === id ? { ...s, text: v } : s))
}

/** A new step with this skill, or an empty prompt. */
const make = (
  steps: readonly FlowStep[],
  skill: string,
  phase: Phase,
  prompt: boolean,
): FlowStep =>
  prompt
    ? { id: newId(steps), kind: 'prompt', skill: '', text: '', phase }
    : { id: newId(steps), skill, phase }

/** A new branch under `parent` (a step, or with `prompt` an empty prompt): it applies only when the parent ran. */
export function addChild(
  steps: readonly FlowStep[],
  parent: string,
  skill: string,
  prompt = false,
) {
  const p = steps.find((s) => s.id === parent)
  if (!p) return { steps: [...steps], step: null }
  const step = make(steps, skill, p.phase, prompt)
  const next = steps.map((s) =>
    s.id === parent ? { ...s, next: [...(s.next ?? []), step.id] } : s,
  )
  const at = Math.max(...[...subtree(steps, parent)].map((i) => next.findIndex((s) => s.id === i)))
  next.splice(at + 1, 0, step)
  return { steps: next, step }
}

/** A phase's top-level steps in rows: a step and those beside it share a row, side by side. */
export function rows(steps: readonly FlowStep[], phase: Phase): FlowStep[][] {
  const list = roots(steps, phase)
  const ids = new Set(list.map((s) => s.id))
  const out: FlowStep[][] = []
  const row = new Map<string, FlowStep[]>()
  for (const s of list) {
    const lead = s.beside && ids.has(s.beside) && s.beside !== s.id ? s.beside : null
    const r = lead ? row.get(lead) : undefined
    if (r) r.push(s)
    else {
      const fresh = [s]
      row.set(s.id, fresh)
      out.push(fresh)
    }
  }
  return out
}

/** A new step at the same level as `id`: another branch of its parent, or beside it at the top. */
export function addBeside(steps: readonly FlowStep[], id: string, skill: string, prompt = false) {
  const at = steps.find((s) => s.id === id)
  if (!at) return { steps: [...steps], step: null }
  const parent = parents(steps).get(id)
  const step = make(steps, skill, at.phase, prompt)
  let next: FlowStep[]
  let after: string[]
  if (parent) {
    next = steps.map((s) => {
      if (s.id !== parent) return s
      const n = [...(s.next ?? [])]
      n.splice(n.indexOf(id) + 1, 0, step.id)
      return { ...s, next: n }
    })
    after = [...subtree(steps, id)]
  } else {
    const lead = rows(steps, at.phase).find((r) => r.some((s) => s.id === id))?.[0] ?? at
    step.beside = lead.id
    next = [...steps]
    after = rows(steps, at.phase)
      .find((r) => r[0] === lead)
      ?.flatMap((s) => [...subtree(steps, s.id)]) ?? [id]
  }
  const pos = Math.max(...after.map((i) => next.findIndex((s) => s.id === i)))
  next.splice(pos + 1, 0, step)
  return { steps: next, step }
}

/** Removes a step with everything under it; returns how many went. */
export function remove(steps: readonly FlowStep[], id: string) {
  const gone = subtree(steps, id)
  // Steps beside a removed one stay a row: the first of them leads it now.
  const heir = steps.find((s) => s.beside === id && !gone.has(s.id))?.id
  const next = steps
    .filter((s) => !gone.has(s.id))
    .map((s) => {
      if (s.beside === id) {
        const { beside: _b, ...rest } = s
        s = s.id === heir || !heir ? rest : { ...rest, beside: heir }
      }
      if (!s.next?.some((n) => gone.has(n))) return s
      const left = s.next.filter((n) => !gone.has(n))
      const { next: _drop, ...rest } = s
      return left.length ? { ...rest, next: left } : rest
    })
  return { steps: next, removed: gone.size }
}

/** Sets `when` or `note`; empty text removes the field. */
export function setText(
  steps: readonly FlowStep[],
  id: string,
  field: 'when' | 'note',
  text: string,
) {
  const v = text.replace(/\s+/g, ' ').trim()
  return steps.map((s) => {
    if (s.id !== id) return s
    const { [field]: _old, ...rest } = s
    return v ? { ...rest, [field]: v } : rest
  })
}

export const KINDS: { id: TaskKind; name: string }[] = [
  { id: 'new-design', name: 'New designs' },
  { id: 'variants', name: 'Variants' },
  { id: 'edit-style', name: 'Style changes' },
  { id: 'edit-copy', name: 'Text changes' },
  { id: 'layout', name: 'Layout changes' },
  { id: 'motion', name: 'Motion' },
  { id: 'fix-comments', name: 'Comment fixes' },
]
/** The kinds of work a step runs on; all of them when it runs on every build. */
export const kindsOf = (step: FlowStep, inferred: TaskKind[] | null | undefined): TaskKind[] =>
  step.triggers ?? inferred ?? KINDS.map((k) => k.id)
export const kindsLabel = (kinds: readonly TaskKind[]) =>
  kinds.length === KINDS.length
    ? 'Every build'
    : KINDS.filter((k) => kinds.includes(k.id))
        .map((k, i) => (i ? k.name.toLowerCase() : k.name))
        .join(', ')

/** Turns one kind on or off. The last one stays: a step that never runs is a removed step. */
export function toggleKind(
  steps: readonly FlowStep[],
  id: string,
  kind: TaskKind,
  from: readonly TaskKind[],
) {
  const triggers = KINDS.map((k) => k.id).filter((k) => from.includes(k) !== (k === kind))
  return steps.map((s) => (s.id === id && triggers.length ? { ...s, triggers } : s))
}

export type Status =
  | 'asked'
  | 'ran'
  | 'skipped'
  | 'user_only'
  | 'waiting'
  | 'unmatched'
  | 'unreached'
  | 'none'
  | 'missing'

/** What the last build did with a step, and the one line that says why. */
export function status(
  steps: readonly FlowStep[],
  run: FlowRun | null,
  id: string,
): { status: Status; reason: string } {
  const parent = parents(steps).get(id)
  if (parent && run) {
    const p = status(steps, run, parent)
    if (p.status !== 'ran' && p.status !== 'waiting')
      return { status: 'unreached', reason: 'Its parent step did not run' }
  }
  const r = run?.reports[id]
  if (r) return r
  if (run && !run.matched.includes(id))
    return { status: 'unmatched', reason: 'The last build had no work for this step' }
  if (run?.live) return { status: 'waiting', reason: 'Not reported yet in this build' }
  return { status: 'none', reason: run ? 'Added after the last build' : 'Nothing built yet' }
}

export const STATUS_LABEL: Record<Status, string> = {
  asked: 'Asks to skip',
  unmatched: 'Not needed',
  ran: 'Ran',
  skipped: 'Skipped',
  user_only: 'Only you',
  waiting: 'Waiting',
  unreached: 'Not reached',
  none: 'Not run yet',
  missing: 'Not found',
}

/** status(), plus what the skills folders say: a skill that isn't there, or one only the user runs. */
export function stepStatus(
  steps: readonly FlowStep[],
  run: FlowRun | null,
  skills: ReadonlyMap<string, { userOnly: boolean }>,
  step: FlowStep,
  asks: readonly SkipAsk[] = [],
): { status: Status; reason: string } {
  const ask = asks.find((a) => a.step === step.id)
  if (ask) return { status: 'asked', reason: ask.reason }
  const info = skills.get(step.skill)
  if (skills.size && !info)
    return { status: 'missing', reason: `No skill called ${step.skill} in your skills folders` }
  const st = status(steps, run, step.id)
  if (info?.userOnly && st.status === 'none')
    return { status: 'user_only', reason: `Claude reminds you to run /${step.skill}` }
  return st
}

/** The problems a card already shows (unknown or user-only skill) don't repeat above the flow. */
export const onCard = (problem: string) =>
  /^Step \S+: (no skill called|.+ can only be run by you)|^Prompt \S+ is empty/.test(problem)

/** "4 min ago", from the run's time. */
export function ago(at: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** A copied block: a step with everything under it, in file order (the step first). */
export function copyOf(steps: readonly FlowStep[], id: string): FlowStep[] {
  const ids = subtree(steps, id)
  const list = steps.filter((s) => ids.has(s.id))
  const head = list.find((s) => s.id === id)
  if (!head) return []
  const { beside: _b, ...top } = head
  return [top, ...list.filter((s) => s.id !== id)]
}

/**
 * Pastes a copied block onto `made`, a step just added where the paste goes (with the block's first
 * skill): it takes the block's text, and the rest of the block comes in under it with new ids, in the
 * phase it lands in.
 */
export function graft(
  out: { steps: FlowStep[]; step: FlowStep | null },
  block: readonly FlowStep[],
): { steps: FlowStep[]; step: FlowStep | null } {
  const head = block[0]
  const made = out.step
  if (!head || !made) return out
  const ids = new Map<string, string>([[head.id, made.id]])
  let n = Number(/^s(\d+)$/.exec(newId(out.steps))?.[1] ?? 1)
  for (const s of block.slice(1)) ids.set(s.id, `s${n++}`)
  const remap = (s: FlowStep): FlowStep => {
    const { next, when, note, ...rest } = s
    const kept = (next ?? []).flatMap((x) => ids.get(x) ?? [])
    return {
      ...rest,
      id: ids.get(s.id) as string,
      phase: made.phase,
      ...(when ? { when } : {}),
      ...(note ? { note } : {}),
      ...(kept.length ? { next: kept } : {}),
    }
  }
  const top = { ...remap(head), ...(made.beside ? { beside: made.beside } : {}) }
  const rest = block.slice(1).map(remap)
  const at = out.steps.findIndex((s) => s.id === made.id)
  const steps = [...out.steps]
  steps.splice(at, 1, top, ...rest)
  return { steps, step: top }
}

/** The blocks of a selection, in file order: a selected step inside another selected block goes with it. */
export function blocksOf(steps: readonly FlowStep[], ids: ReadonlySet<string>): FlowStep[][] {
  const up = parents(steps)
  const covered = (id: string) => {
    for (let p = up.get(id), n = 0; p && n < steps.length; p = up.get(p), n++)
      if (ids.has(p)) return true
    return false
  }
  return steps.filter((s) => ids.has(s.id) && !covered(s.id)).map((s) => copyOf(steps, s.id))
}

/** Removes several steps (each with everything under it); returns how many went. */
export function removeAll(steps: readonly FlowStep[], ids: Iterable<string>) {
  let out = [...steps]
  let removed = 0
  for (const id of ids) {
    if (!out.some((s) => s.id === id)) continue // already gone under another
    const r = remove(out, id)
    out = r.steps
    removed += r.removed
  }
  return { steps: out, removed }
}

/** A template's steps added after the flow's own, each phase at its end, with fresh ids. */
export function append(steps: readonly FlowStep[], more: readonly FlowStep[]): FlowStep[] {
  let n = Number(/^s(\d+)$/.exec(newId(steps))?.[1] ?? 1)
  const ids = new Map(more.map((s) => [s.id, `s${n++}`]))
  const added = more.map((s) => {
    const { next, beside, ...rest } = s
    const kept = (next ?? []).flatMap((x) => ids.get(x) ?? [])
    const by = beside && ids.get(beside)
    return {
      ...rest,
      id: ids.get(s.id) as string,
      ...(kept.length ? { next: kept } : {}),
      ...(by ? { beside: by } : {}),
    }
  })
  return [...steps, ...added]
}

// --- skill lint on the cards (planning 20 C10, design: round-095 "Skill flow C · every state") ---

export type Lint = NonNullable<FlowView['lint']>[number]

const isAlike = (f: Lint, a: string, b: string) =>
  f.kind === 'alike' && f.steps.includes(a) && f.steps.includes(b)

/**
 * Next steps in one column that say much the same thing, in runs of two or more. They get one bracket
 * and note beside them, so their cards keep their normal status.
 */
export function alikeRuns(ids: readonly string[], lint: readonly Lint[]): string[][] {
  const runs: string[][] = []
  let cur: string[] = []
  ids.forEach((id, i) => {
    const prev = ids[i - 1]
    if (prev !== undefined && lint.some((f) => isAlike(f, prev, id))) cur.push(id)
    else {
      if (cur.length > 1) runs.push(cur)
      cur = [id]
    }
  })
  if (cur.length > 1) runs.push(cur)
  return runs
}

/** How alike a run is, from the findings inside it: "38%" or "27–43%". */
export function alikeRange(run: readonly string[], lint: readonly Lint[]): string {
  const pcts = lint
    .filter((f) => f.kind === 'alike' && f.steps.every((id) => run.includes(id)))
    .map((f) => Number(/\((\d+)% alike\)/.exec(f.text)?.[1]))
    .filter((n) => Number.isFinite(n))
  if (!pcts.length) return ''
  const lo = Math.min(...pcts)
  const hi = Math.max(...pcts)
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`
}

/** A step's findings, less the alike ones its bracket already shows (`run`: the steps in it). */
export function lintOf(lint: readonly Lint[], id: string, run: readonly string[] = []): Lint[] {
  return lint.filter(
    (f) => f.steps.includes(id) && !(f.kind === 'alike' && f.steps.every((x) => run.includes(x))),
  )
}

/** The amber label in a card's status spot, or null when the lint found nothing there. */
export function lintLabel(found: readonly Lint[], id: string): string | null {
  if (found.length > 1) return `${found.length} to look at`
  const f = found[0]
  if (!f) return null
  if (f.kind === 'alike') {
    return `Like ${f.steps.find((x) => x !== id)}`
  }
  return { big: 'Too long', vague: 'Vague', unchecked: 'Nothing to check' }[f.kind]
}
