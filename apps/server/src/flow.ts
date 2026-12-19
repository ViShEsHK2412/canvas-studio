// Skill flows (planning 14): the skills the user wants run every time an agent builds. The flow is
// `.canvas/flow.json` in the workspace; this module reads it, checks it against the skills on disk,
// and keeps one record per turn of what was built, which skills were invoked and which steps were
// reported. It picks the steps from what a call does (kinds.ts), and no client builds before they
// are done (planning 22): the MCP server asks `gate`, Claude Code's hooks ask `hold`.

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { guessKinds, isKind, type TaskKind } from './kinds.ts'
import type { Finding } from './objects/lint.ts'
import { compileRules, type Rule } from './rules.ts'

export interface SkillInfo {
  name: string
  description: string
  path: string
  /** `disable-model-invocation: true`: only the user can run it, so no agent can run it in a flow. */
  userOnly: boolean
}

export interface FlowStep {
  id: string
  /** `prompt`: no skill, just `text` the agent is given on every turn. Absent = a skill step. */
  kind?: 'prompt'
  /** The skill to run; empty for a prompt. */
  skill: string
  /** A prompt's instructions, given to the agent as written. */
  text?: string
  /** The user's words for when it runs; `stepKinds` reads them unless `triggers` is set. */
  when?: string
  /** The kinds of work it runs on (kinds.ts); absent = from `when`, else every build. */
  triggers?: TaskKind[]
  phase: 'build' | 'after'
  note?: string
  /** Child steps: they run only when this one ran. */
  next?: string[]
  /** A top-level step drawn beside this one (same level, order doesn't matter between them). */
  beside?: string
}

export type StepStatus = 'ran' | 'skipped' | 'user_only'

export const isPrompt = (s: FlowStep) => s.kind === 'prompt'

/** Claude Code hands a hook's added context over in full only up to 10,000 characters; past that
 * it shows a 2,000-character preview. The prompts, with their framing, must fit. */
export const PROMPTS_MAX = 9000

/** The last turn that built something: what each step reported. `live` while that turn is still going. */
export interface FlowRun {
  at: string
  live: boolean
  reports: Record<string, { status: StepStatus; reason: string }>
}

/** The fields of a SKILL.md frontmatter we use. A small YAML subset: `key: value`, quotes, `>`/`|` blocks. */
export function parseFrontmatter(text: string): Record<string, string> {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return {}
  const out: Record<string, string> = {}
  let i = 1
  while (i < lines.length && lines[i]?.trim() !== '---') {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i] as string)
    i++
    if (!m) continue
    const key = m[1] as string
    let value = (m[2] as string).trim()
    if (/^[>|][+-]?$/.test(value)) {
      const block: string[] = []
      while (
        i < lines.length &&
        /^(\s+|$)/.test(lines[i] as string) &&
        lines[i]?.trim() !== '---'
      ) {
        block.push((lines[i] as string).trim())
        i++
      }
      value = (value.startsWith('>') ? block.join(' ') : block.join('\n')).trim()
    } else if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1)
    out[key] = value
  }
  return out
}

/** Skills in these folders (each `<dir>/<name>/SKILL.md`); an earlier folder wins a name clash. */
export function listSkills(dirs: readonly string[]): SkillInfo[] {
  const byName = new Map<string, SkillInfo>()
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry, 'SKILL.md')
      try {
        if (!statSync(join(dir, entry)).isDirectory() || !existsSync(path)) continue
        const fm = parseFrontmatter(readFileSync(path, 'utf8'))
        const name = fm.name || entry
        if (byName.has(name)) continue
        byName.set(name, {
          name,
          description: fm.description ?? '',
          path,
          userOnly: fm['disable-model-invocation'] === 'true',
        })
      } catch {
        // Unreadable skill folder: leave it out.
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Problems with a flow, in words the user can act on. Empty = fine. */
/** The flow file as read; `broken` is the parse error when the file can't be read. */
export interface FlowFile {
  steps: FlowStep[]
  problems: string[]
  broken?: string
}

export function checkFlow(steps: readonly FlowStep[], skills: readonly SkillInfo[]): string[] {
  const out: string[] = []
  const ids = new Set<string>()
  const known = new Map(skills.map((s) => [s.name, s]))
  for (const s of steps) {
    if (ids.has(s.id)) out.push(`Step ${s.id} appears twice.`)
    ids.add(s.id)
    if (isPrompt(s)) {
      if (!s.text?.trim()) out.push(`Prompt ${s.id} is empty, so Claude gets nothing from it.`)
      continue
    }
    const skill = known.get(s.skill)
    if (!skill) out.push(`Step ${s.id}: no skill called "${s.skill}" in your skills folders.`)
    else if (skill.userOnly)
      out.push(
        `Step ${s.id}: ${s.skill} can only be run by you (/${s.skill}); Claude will remind you.`,
      )
  }
  for (const s of steps)
    for (const n of s.next ?? [])
      if (!ids.has(n)) out.push(`Step ${s.id} leads to ${n}, which isn't in the flow.`)
  // A cycle would make a step its own parent.
  const byId = new Map(steps.map((s) => [s.id, s]))
  const visit = (id: string, path: Set<string>): boolean => {
    if (path.has(id)) return true
    path.add(id)
    const hit = (byId.get(id)?.next ?? []).some((n) => visit(n, path))
    path.delete(id)
    return hit
  }
  if (steps.some((s) => visit(s.id, new Set()))) out.push('The flow loops back on itself.')
  const size = promptChars(steps)
  if (size > PROMPTS_MAX)
    out.push(
      `The prompts are ${size.toLocaleString('en')} characters; Claude only sees all of them up to ${PROMPTS_MAX.toLocaleString('en')}. Shorten them.`,
    )
  return out
}

export function parseSteps(raw: unknown): FlowStep[] {
  const list = (raw as { steps?: unknown })?.steps
  if (!Array.isArray(list)) throw new Error('flow.json needs a "steps" list')
  return list.map((s, i) => {
    const o = s as Record<string, unknown>
    const id = typeof o.id === 'string' && o.id ? o.id : `s${i + 1}`
    if (o.kind === 'prompt')
      return {
        id,
        kind: 'prompt' as const,
        skill: '',
        text: typeof o.text === 'string' ? o.text : '',
        phase: o.phase === 'build' ? ('build' as const) : ('after' as const),
        ...(typeof o.beside === 'string' && o.beside ? { beside: o.beside } : {}),
      }
    if (typeof o.skill !== 'string' || !o.skill) throw new Error(`step ${i + 1} has no skill`)
    return {
      id,
      skill: o.skill,
      phase: o.phase === 'build' ? 'build' : 'after',
      ...(typeof o.when === 'string' && o.when.trim() ? { when: o.when.trim() } : {}),
      ...(Array.isArray(o.triggers) && o.triggers.some(isKind)
        ? { triggers: o.triggers.filter(isKind) }
        : {}),
      ...(typeof o.note === 'string' && o.note.trim() ? { note: o.note.trim() } : {}),
      ...(Array.isArray(o.next)
        ? { next: o.next.filter((n): n is string => typeof n === 'string') }
        : {}),
      ...(typeof o.beside === 'string' && o.beside ? { beside: o.beside } : {}),
    }
  })
}

/** At most this many Stop-hook blocks per turn (Claude Code itself caps continuations at 8). */
export const MAX_STOP_BLOCKS = 4

/** Turns kept at once: one per open session and subagent, with room for the ones just finished. */
const MAX_TURNS = 50
/** A client without hooks doesn't say when a turn ends: this long without a call starts a new one. */
const IDLE_MS = 30 * 60_000
/** Rules handed over at once: past a handful, agents drop most of them (planning 20 C4). */
const MAX_RULES = 5
/** The same refused build this many times: the agent is told to stop and ask. */
const MAX_REFUSALS = 3

/** The one rule of the flow, word for word wherever an agent reads about it. */
export const FLOW_RULE =
  'Every step in `matched` must be invoked and reported before the first build (while building) or before you finish (after building). Only the user can skip a matched step.'
const noteRule = (note: string) =>
  `Your rule for this step: ${note.replace(/[.\s]+$/, '')}. It overrides the skill where they conflict.`

const START: TaskKind[] = ['new-design', 'variants']
const WHEN: [TaskKind, RegExp][] = [
  ['motion', /\b(?:animat|motion|transition|interaction)/i],
  [
    'edit-style',
    /\b(?:colou?r|type\b|typograph|font|text style|surface|border|shadow|theme|styl)/i,
  ],
  ['layout', /\b(?:layout|align|spacing|responsive|grid)/i],
  ['edit-copy', /\b(?:writing|wording|copy\b|label|text\b)/i],
]
/**
 * The kinds of work a step runs on: the ones the user picked, else what their "when" says in words
 * this can read. Null = every build. A new design sets everything, so it always counts.
 */
export function stepKinds(s: FlowStep): TaskKind[] | null {
  if (s.triggers?.length) return s.triggers
  if (!s.when || /\balways\b/i.test(s.when)) return null
  const found = WHEN.filter(([, re]) => re.test(s.when as string)).map(([k]) => k)
  if (found.length) return [...START, ...found]
  return /\b(?:start\w*|prototyp\w*|variants?|new designs?)\b/i.test(s.when) ? START : null
}

/** Something the canvas checked itself that fails on what this turn built. */
export interface Found {
  /** Same finding, same key, also after a partial fix. */
  key: string
  text: string
}
/** Findings named at once, and how often they alone may hold a turn. */
const MAX_FOUND = 5
const MAX_FOUND_BLOCKS = 2

interface Turn {
  key: string
  /** The call came through Claude Code's hooks, so its transcript says what was invoked. */
  hooked: boolean
  at: number
  built: boolean
  /** What this turn has done so far (planning 20 C2). Only grows. */
  kinds: Set<TaskKind | 'unknown'>
  /** From the user's words, to show the checklist early. Never opens a gate. */
  guess: TaskKind[]
  invoked: Set<string>
  reported: Map<string, { status: StepStatus; reason: string }>
  /** Skips the agent asked for, waiting for the user; `no` once they said to run it. */
  asks: Map<string, { reason: string; no?: boolean }>
  /** Skips the user allowed in this turn. */
  allowed: Map<string, string>
  refusals: number
  stopBlocks: number
  /** Rules handed over so far, and the kinds of work they were picked for. */
  handed: Set<string>
  handedFor: Set<TaskKind | 'unknown'>
  /** Objects this turn made: all of their findings are its own. */
  made: Set<string>
  lint: Map<string, Finding[]>
  /** Per object: what its last check found, and which check that was. */
  found: Map<string, { check: number; list: Found[] }>
  checking: Set<Promise<void>>
  /** A finding's short name (f1), for waiving it, and the reasons given. */
  names: Map<string, string>
  waived: Map<string, string>
  foundBlocks: number
  /** What the app shows for this turn, once it built something. */
  run?: FlowRun
}
const freshTurn = (key: string, hooked: boolean): Turn => ({
  key,
  hooked,
  at: Date.now(),
  built: false,
  kinds: new Set(),
  guess: [],
  invoked: new Set(),
  reported: new Map(),
  asks: new Map(),
  allowed: new Map(),
  refusals: 0,
  stopBlocks: 0,
  handed: new Set(),
  handedFor: new Set(),
  made: new Set(),
  lint: new Map(),
  found: new Map(),
  checking: new Set(),
  names: new Map(),
  waived: new Map(),
  foundBlocks: 0,
})

/** A skip the agent asked for; the user answers it in the Skill flow panel. */
export interface SkipAsk {
  turn: string
  step: string
  reason: string
}

export class Flow {
  readonly file: string
  /** One record per prompt of each session, and per subagent: nobody can clear or use another's. */
  private readonly turns = new Map<string, Turn>()
  /** The turn the running request belongs to. Requests overlap, so it can't be a field. */
  private readonly scope = new AsyncLocalStorage<Turn>()
  private readonly outside = freshTurn('', false)
  /** Canvas calls Claude Code's hook announced, until the call itself arrives. */
  private readonly tickets: { key: string; tool: string; hash: string }[] = []

  readonly skillDirs: readonly string[]
  private skillList: { at: number; list: SkillInfo[] } | null = null
  private lastRun: FlowRun | null = null
  private lastTurn: Turn | null = null
  private readonly compiled = new Map<string, { at: number; rules: Rule[] }>()
  private readonly designFile: string
  /** Called whenever what the app shows changes: the file was saved, a build started, a step was reported. */
  onChange: () => void = () => {}

  constructor(workspaceDir: string, skillDirs: readonly string[]) {
    this.skillDirs = skillDirs
    this.designFile = join(workspaceDir, 'DESIGN.md')
    this.file = join(workspaceDir, '.canvas', 'flow.json')
  }

  /** The app saves the whole flow. Written to a temp file first, so a crash never leaves half a file. */
  save(raw: unknown): FlowFile {
    // A file the user broke by hand is theirs to fix; saving over it would lose what they wrote.
    const now = this.load()
    if (now.broken)
      throw new Error(`.canvas/flow.json can't be read, so it wasn't overwritten: ${now.broken}`)
    const steps = parseSteps(raw)
    if (new Set(steps.map((s) => s.id)).size !== steps.length)
      throw new Error('Two steps share an id')
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ version: 1, steps: forFile(steps) }, null, 2)}\n`)
    renameSync(tmp, this.file)
    this.onChange()
    return this.load()
  }

  /** What the last build reported, or null when nothing was built since the server started. */
  run(): (FlowRun & { matched: string[] }) | null {
    const { lastRun, lastTurn } = this
    if (!lastRun || !lastTurn) return null
    return {
      ...lastRun,
      reports: { ...lastRun.reports },
      matched: this.load()
        .steps.filter((s) => !isPrompt(s) && this.matches(s, lastTurn.kinds))
        .map((s) => s.id),
    }
  }

  /** Everything the Skill flow panel shows. `runsOn`: a step's kinds of work, null = every build. */
  view() {
    const flow = this.load()
    const runsOn = Object.fromEntries(
      flow.steps.filter((s) => !isPrompt(s)).map((s) => [s.id, stepKinds(s)]),
    )
    return { ...flow, run: this.run(), asks: this.asks(), runsOn }
  }

  /** Read again after two seconds: one request asks several times, and there can be hundreds. */
  skills(): SkillInfo[] {
    if (!this.skillList || Date.now() - this.skillList.at > 2000)
      this.skillList = { at: Date.now(), list: listSkills(this.skillDirs) }
    return this.skillList.list
  }
  private skill(name: string) {
    return this.skills().find((s) => s.name === name)
  }

  /** The flow as it is on disk now (read each time: the user or the app may have just changed it). */
  load(): FlowFile {
    if (!existsSync(this.file)) return { steps: [], problems: [] }
    try {
      const steps = parseSteps(JSON.parse(readFileSync(this.file, 'utf8')))
      return { steps, problems: checkFlow(steps, this.skills()) }
    } catch (e) {
      const broken = (e as Error).message
      return { steps: [], problems: [`.canvas/flow.json can't be read: ${broken}`], broken }
    }
  }

  // --- turns (planning 22 L1, L3) --------------------------------------------------------------
  private get turn(): Turn {
    return this.scope.getStore() ?? this.outside
  }

  private open(key: string, hooked: boolean): Turn {
    const known = this.turns.get(key)
    if (known && (hooked || Date.now() - known.at < IDLE_MS)) {
      known.at = Date.now()
      return known
    }
    const turn = freshTurn(key, hooked)
    this.turns.delete(key)
    this.turns.set(key, turn)
    for (const old of this.turns.keys()) {
      if (this.turns.size <= MAX_TURNS) break
      this.turns.delete(old)
    }
    return turn
  }

  /** Runs `fn` on a Claude Code turn: `session:prompt`, or `session:prompt:agent` in a subagent. */
  within<T>(key: string, fn: () => T): T {
    return this.scope.run(this.open(key, true), fn)
  }

  /** The user's next message: whatever this session last built is no longer live. */
  next(key: string, prompt = '') {
    const last = this.latest(key.split(':')[0] as string)
    const before = last && last !== key ? this.turns.get(last) : undefined
    const turn = this.open(key, true)
    turn.guess = guessKinds(prompt)
    // Claude may have stopped to wait for the user's answer about a skip, so an answer also holds
    // for the message after it, and no longer.
    if (before && !before.built) {
      for (const [id, ask] of before.asks) turn.asks.set(id, ask)
      for (const [id, reason] of before.allowed)
        turn.reported.set(id, { status: 'skipped', reason })
      before.asks.clear()
    }
    if (this.lastRun?.live) {
      this.lastRun.live = false
      this.onChange()
    }
  }

  /** A subagent starts with its own empty record, and its parent's guess at the work. */
  startAgent(parent: string, key: string) {
    const from = this.turns.get(parent)
    const turn = this.open(key, true)
    if (from) turn.guess = [...new Set([...from.guess, ...known(from.kinds)])]
  }

  /** The last turn of a session itself (not a subagent's), for hooks that don't name a prompt. */
  latest(session: string): string | null {
    const own = (k: string) => k.startsWith(`${session}:`) && k.split(':').length === 2
    return [...this.turns.keys()].filter(own).at(-1) ?? null
  }

  /** The hook before a canvas tool says which turn the call it lets through belongs to. */
  ticket(key: string, tool: string, hash: string) {
    this.tickets.push({ key, tool, hash })
    if (this.tickets.length > 200) this.tickets.shift()
  }

  /**
   * Runs an MCP call on the turn it belongs to. A call the hooks announced (same tool and arguments)
   * is that turn's; any other comes from a client without hooks and gets a record of its own, so it
   * never counts what a Claude Code turn did.
   */
  receive<T>(tool: string, hash: string, client: string, fn: () => T): T {
    let i = this.tickets.findIndex((t) => t.tool === tool && t.hash === hash)
    // The client may have changed the arguments after the hook; with one such call open it is clear.
    if (i < 0 && this.tickets.filter((t) => t.tool === tool).length === 1)
      i = this.tickets.findIndex((t) => t.tool === tool)
    const [hit] = i < 0 ? [] : this.tickets.splice(i, 1)
    return this.scope.run(hit ? this.open(hit.key, true) : this.open(`client:${client}`, false), fn)
  }

  built() {
    if (this.turn.built) return
    this.turn.built = true
    // Steps reported before the first build tool (the "while building" ones) belong to this run too.
    this.turn.run = {
      at: new Date().toISOString(),
      live: true,
      reports: Object.fromEntries(this.turn.reported),
    }
    this.lastRun = this.turn.run
    this.lastTurn = this.turn
    this.onChange()
  }
  invoked(skill: string) {
    // `plugin:name` and `/name` both count as the skill's own name.
    this.turn.invoked.add(skill.replace(/^\//, '').split(':').pop() as string)
  }

  /** The skill a "ran" report needs to see invoked, or null when there is nothing to look for. */
  needsProof(stepId: unknown, status: unknown): string | null {
    const skill = this.load().steps.find((s) => s.id === stepId)?.skill
    return status === 'ran' && skill && !this.turn.invoked.has(skill) ? skill : null
  }

  /** A step's skill, for a client without the Skill tool. Reading it here is its proof (T7). */
  read(stepId: string): string {
    const step = this.step(stepId)
    const skill = this.skill(step.skill)
    if (!skill) throw new Error(`${step.skill} isn't in the skills folders. Tell the user.`)
    if (skill.userOnly) throw new Error(`Only the user can run ${step.skill}: report it user_only.`)
    if (!this.turn.hooked) this.invoked(step.skill)
    const text = readFileSync(skill.path, 'utf8')
    return step.note ? `${noteRule(step.note)}\n\n${text}` : text
  }

  private step(id: string): FlowStep {
    const { steps } = this.load()
    const step = steps.find((s) => s.id === id)
    if (!step)
      throw new Error(`No step ${id} in the flow (steps: ${steps.map((s) => s.id).join(', ')})`)
    if (isPrompt(step)) throw new Error(`${id} is a prompt: follow it, there is nothing to report.`)
    return step
  }

  /** Whether a step runs on this work. No kind yet (nothing done) matches every step. */
  private matches(s: FlowStep, kinds: ReadonlySet<TaskKind | 'unknown'>): boolean {
    const on = stepKinds(s)
    return !on || !kinds.size || kinds.has('unknown') || on.some((k) => kinds.has(k))
  }

  /** Matched steps of `phase` still waiting for a report: a child waits only once its parent ran. */
  pending(phase: 'build' | 'after', kinds: ReadonlySet<TaskKind | 'unknown'> = this.turn.kinds) {
    const { steps } = this.load()
    const parent = parentsOf(steps)
    return steps.filter((s) => {
      if (isPrompt(s) || s.phase !== phase || this.turn.reported.has(s.id)) return false
      if (!this.matches(s, kinds)) return false
      const p = parent.get(s.id)
      return !p || this.turn.reported.get(p.id)?.status === 'ran'
    })
  }

  /** Claude reports a step. `ran` only counts once the skill was really invoked this turn. */
  report(stepId: string, status: StepStatus, reason: string) {
    const step = this.step(stepId)
    const { turn } = this
    const skill = this.skill(step.skill)
    if (status === 'ran' && !turn.invoked.has(step.skill))
      throw new Error(
        `${step.skill} wasn't invoked this turn: ${this.howTo(step)}, then report it again.`,
      )
    if (status === 'user_only' && !skill?.userOnly)
      throw new Error(`${step.skill} isn't user-only: ${this.howTo(step)}, then report it ran.`)
    if (status === 'skipped') {
      if (!reason.trim()) throw new Error('Say in one line why the step does not fit this work.')
      if (turn.kinds.size && !this.matches(step, turn.kinds))
        return { step: stepId, status: 'not_matched', left: this.left() }
      // A skill that isn't there can't run; the panel already shows the user that it is missing.
      if (skill) this.ask(step, reason.trim())
    }
    turn.reported.set(stepId, { status, reason: reason.trim() })
    turn.asks.delete(stepId)
    if (turn.run) turn.run.reports[stepId] = { status, reason: reason.trim() }
    this.onChange()
    return { step: stepId, status, left: this.left() }
  }
  private left() {
    return [...this.pending('build'), ...this.pending('after')].map((s) => `${s.id} ${s.skill}`)
  }

  /** Only the user skips a matched step: the request waits in the panel (planning 22 L5). */
  private ask(step: FlowStep, reason: string): never {
    const had = this.turn.asks.get(step.id)
    if (had?.no)
      throw new Error(`The user wants ${step.id} ${step.skill} to run: ${this.howTo(step)}.`)
    this.turn.asks.set(step.id, { reason })
    this.onChange()
    throw new Error(
      `${step.id} ${step.skill} is matched, so only the user can skip it. They were asked in the Skill flow panel. ${cap(this.howTo(step))}, or end your turn and tell the user which skips you are waiting for.`,
    )
  }
  asks(): SkipAsk[] {
    return [...this.turns.values()].flatMap((t) =>
      [...t.asks]
        .filter(([, a]) => !a.no)
        .map(([step, { reason }]) => ({ turn: t.key, step, reason })),
    )
  }
  private allow(turn: Turn, stepId: string, reason: string) {
    turn.asks.delete(stepId)
    turn.allowed.set(stepId, reason)
    turn.reported.set(stepId, { status: 'skipped', reason })
    if (turn.run) turn.run.reports[stepId] = { status: 'skipped', reason }
  }
  /** The user's answer, from the panel. */
  answer(key: unknown, stepId: unknown, allow: unknown) {
    const turn = this.turns.get(String(key))
    const ask = turn?.asks.get(String(stepId))
    if (!turn || !ask) throw new Error('That request is no longer open')
    if (allow === true) this.allow(turn, String(stepId), ask.reason)
    else ask.no = true
    this.onChange()
  }

  // --- the skills' own rules (planning 20 C3, C4, C6) --------------------------------------------
  /** Compiled again only when the file changed. */
  private rulesIn(path: string, name: string): Rule[] {
    try {
      const at = statSync(path).mtimeMs
      const had = this.compiled.get(path)
      if (had?.at === at) return had.rules
      const rules = compileRules(readFileSync(path, 'utf8'), name)
      this.compiled.set(path, { at, rules })
      return rules
    } catch {
      return [] // no such file, or not readable: no rules to hand over
    }
  }
  /** A step's rules, for the panel: each with its line in the skill. */
  rules(stepId: string): { file: string; rules: Rule[] } {
    const { skill: name } = this.step(stepId)
    const file = this.skill(name)?.path ?? ''
    return { file, rules: file ? this.rulesIn(file, name) : [] }
  }
  /** The project's DESIGN.md comes before every skill: its Do's and Don'ts. */
  private designRules(): Rule[] {
    return this.rulesIn(this.designFile, 'DESIGN.md')
  }

  /**
   * A few rules to hold the build against, right after it: the project's own first, then one from
   * each step that ran, in flow order, only about this kind of work. What the canvas checks itself
   * is left out. Once per kind of work in a turn, so small edits don't repeat it.
   */
  handOver(): string | null {
    const { turn } = this
    if (![...turn.kinds].some((k) => !turn.handedFor.has(k))) return null
    for (const k of turn.kinds) turn.handedFor.add(k)
    const wide = turn.kinds.has('unknown') || START.some((k) => turn.kinds.has(k))
    const about = (r: Rule) => wide || WHEN.some(([k, re]) => turn.kinds.has(k) && re.test(r.text))
    const ran = this.load().steps.filter(
      (s) => s.phase === 'build' && !isPrompt(s) && turn.reported.get(s.id)?.status === 'ran',
    )
    const queues = [
      { from: 'DESIGN.md', rules: this.designRules() },
      ...ran.map((s) => ({ from: s.skill, rules: this.rules(s.id).rules })),
    ].map(({ from, rules }) => ({
      from,
      rules: rules
        .filter((r) => !r.check && !turn.handed.has(r.text.toLowerCase()) && about(r))
        .sort((a, b) => Number(b.kind === 'end-check') - Number(a.kind === 'end-check')),
    }))
    const out: string[] = []
    const take = (q: (typeof queues)[number]) => {
      // Two skills often share a rule: it takes one place, not two.
      let r = q.rules.shift()
      while (r && turn.handed.has(r.text.toLowerCase())) r = q.rules.shift()
      if (!r || out.length >= MAX_RULES) return
      turn.handed.add(r.text.toLowerCase())
      out.push(`- ${r.text} (${q.from})`)
    }
    while (queues[0]?.rules.length && out.length < MAX_RULES) take(queues[0])
    while (out.length < MAX_RULES && queues.some((q) => q.rules.length)) queues.forEach(take)
    return out.length
      ? ['Check what you built against these, and fix what fails:', ...out].join('\n')
      : null
  }

  // --- what the canvas checked itself (planning 22 L5): passes, or is waived with a reason ---------
  /** This turn made the object, so everything wrong with it counts. */
  made(object: string) {
    this.turn.made.add(object)
  }
  isMade(object: string) {
    return this.turn.made.has(object)
  }
  /** An edited object's lint before this turn first touched it: only what the turn adds counts. */
  lintAtStart(object: string, now: Finding[]): Finding[] {
    const had = this.turn.lint.get(object)
    if (!had) this.turn.lint.set(object, now)
    return had ?? now
  }
  /** A check running in the background; only an object's newest one counts. */
  check(object: string, work: Promise<Found[]>) {
    const { turn } = this
    const check = (turn.found.get(object)?.check ?? 0) + 1
    turn.found.set(object, { check, list: [] })
    // A page that can't be checked (deleted, no renderer) says nothing.
    const done = work
      .catch((): Found[] => [])
      .then((list) => {
        turn.checking.delete(done)
        if (turn.found.get(object)?.check === check) turn.found.set(object, { check, list })
      })
    turn.checking.add(done)
  }
  /** Waits for the checks still running, but not longer than `ms`. */
  async settled(ms: number) {
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<void>((ok) => {
      timer = setTimeout(ok, ms)
    })
    await Promise.race([Promise.all(this.turn.checking), late])
    clearTimeout(timer)
  }
  /** What is neither fixed nor waived, each with its short name. */
  private findings(exists: (object: string) => boolean = () => true): string[] {
    const { turn } = this
    return [...turn.found]
      .filter(([object]) => exists(object))
      .flatMap(([object, { list }]) => list.map((f) => ({ key: `${object}|${f.key}`, object, f })))
      .filter(({ key }) => !turn.waived.has(key))
      .map(({ key, object, f }) => {
        const name = turn.names.get(key) ?? `f${turn.names.size + 1}`
        turn.names.set(key, name)
        return `${name} ${object} ${f.text}`
      })
  }
  waive(list: { rule: string; reason: string }[]) {
    const { turn } = this
    const byName = new Map([...turn.names].map(([key, name]) => [name, key]))
    for (const { rule, reason } of list) {
      if (!byName.has(rule))
        throw new Error(
          `No finding ${rule}${byName.size ? `: the findings are ${[...byName.keys()].join(', ')}` : ' in this turn'}.`,
        )
      if (!reason.trim()) throw new Error(`Waiving ${rule} needs a reason.`)
    }
    for (const { rule, reason } of list) turn.waived.set(byName.get(rule) as string, reason.trim())
    return { waived: list.map((w) => w.rule), open: this.findings() }
  }

  // --- what the agent is told ------------------------------------------------------------------
  /** The exact call that does a step, for this client. */
  private howTo(s: FlowStep) {
    return this.turn.hooked
      ? `call the Skill tool with skill "${s.skill}"`
      : `call guide { topic: "flow", step: "${s.id}" } and follow what it returns`
  }

  /** The first step to do and the exact calls for it, then the names of the rest. */
  private nextCall(left: readonly FlowStep[]) {
    const [first, ...rest] = left as [FlowStep, ...FlowStep[]]
    const only = this.skill(first.skill)?.userOnly
    return [
      only
        ? `Next: only the user can run ${first.skill}; call report_skill { step: "${first.id}", status: "user_only", reason } and tell them.`
        : `Next: ${this.howTo(first)}, then report_skill { step: "${first.id}", status: "ran", reason }.`,
      ...(first.note ? [noteRule(first.note)] : []),
      ...(rest.length
        ? [`Then the same for: ${rest.map((s) => `${s.id} ${s.skill}`).join(', ')}.`]
        : []),
    ].join(' ')
  }

  /** The gate every build tool passes, from any client: null to go on, else why not and what to do. */
  gate(kinds: ReadonlySet<TaskKind | 'unknown'>): string | null {
    const { turn } = this
    for (const k of kinds) turn.kinds.add(k)
    const left = this.pending('build')
    if (!left.length) {
      turn.refusals = 0
      return null
    }
    turn.refusals++
    const why = `Nothing was built: the skill flow has ${left.length} step${left.length > 1 ? 's' : ''} to do first.`
    return turn.refusals > MAX_REFUSALS
      ? `${why} This build was refused ${turn.refusals} times. Stop, and tell the user which step you can't do: ${left[0]?.id} ${left[0]?.skill}.`
      : `${why} ${this.nextCall(left)}`
  }

  /** For the Stop hook: the reason to hold Claude back, or null to let it go. */
  hold(exists: (object: string) => boolean = () => true): string | null {
    const { turn } = this
    if (!turn.built || turn.stopBlocks >= MAX_STOP_BLOCKS) return null
    const why = [this.holdSteps(), this.holdFound(exists)].filter((w) => w !== null)
    if (!why.length) return null
    turn.stopBlocks++
    return why.join('\n\n')
  }
  private holdFound(exists: (object: string) => boolean): string | null {
    const { turn } = this
    const open = this.load().steps.length ? this.findings(exists) : []
    if (!open.length || turn.foundBlocks >= MAX_FOUND_BLOCKS) return null
    turn.foundBlocks++
    const more = open.length - MAX_FOUND
    return [
      'The canvas checked what you built. Still open:',
      ...open.slice(0, MAX_FOUND).map((f) => `- ${f}`),
      ...(more > 0 ? [`${more} more after these.`] : []),
      'Fix them. Waive only what is meant to be so: report_skill { waive: [{ rule: "f1", reason }] }, and tell the user what you waived and why.',
    ].join('\n')
  }
  private holdSteps(): string | null {
    const { turn } = this
    const left = this.pending('after')
    // A skip the user still has to answer is theirs: holding Claude here would only loop.
    if (!left.length || left.every((s) => turn.asks.has(s.id) && !turn.asks.get(s.id)?.no))
      return null
    return `Skill flow: you built something, and ${left.length} step${left.length > 1 ? 's' : ''} after building ${left.length > 1 ? 'are' : 'is'} not done. ${this.nextCall(left)} Fix what each one finds.`
  }

  /** A step in one line, the user's note first. */
  private line = (s: FlowStep) => {
    const on = stepKinds(s)
    return (
      `${s.id} [${stage(s)}] ${s.note ? `${noteRule(s.note)} Skill: ` : ''}${s.skill}` +
      `${s.when ? ` — when: ${s.when}` : ''}${on ? ` — on: ${on.join(', ')}` : ''}` +
      `${s.next?.length ? ` — then: ${s.next.join(', ')}` : ''}`
    )
  }

  /** The steps this turn needs, from what it did and what the user asked. */
  private expected() {
    const { turn } = this
    const kinds = new Set<TaskKind | 'unknown'>([...turn.kinds, ...turn.guess])
    const steps = this.load().steps.filter((s) => !isPrompt(s))
    return {
      matched: steps.filter((s) => this.matches(s, kinds)),
      rest: steps.filter((s) => !this.matches(s, kinds)),
    }
  }

  /** What get_workspace shows the agent. */
  forAgent() {
    const { steps, problems } = this.load()
    if (!steps.length) return null
    const { matched, rest } = this.expected()
    const prompts = steps.filter((s) => isPrompt(s) && s.text?.trim())
    return {
      rule: FLOW_RULE,
      matched: matched.map(this.line),
      ...(rest.length ? { not_matched: rest.map((s) => `${s.id} ${s.skill}`) } : {}),
      ...(prompts.length
        ? { follow_always: prompts.map((s) => `${s.id} [${stage(s)}] ${s.text?.trim()}`) }
        : {}),
      ...(problems.length ? { problems } : {}),
    }
  }

  /**
   * The context a hook adds: the user's prompts on every turn, and the steps still to do when the
   * work looks like design (from their words, or because it already started).
   */
  context(): string | null {
    const { turn } = this
    const parts = [this.prompts()]
    if (turn.guess.length || turn.kinds.size) {
      // What not to do is worth knowing before the first line; the rest comes with the build.
      const never = this.designRules().filter((r) => r.kind === 'never' && !r.check)
      if (never.length)
        parts.push(
          [
            "The project's DESIGN.md, before any skill:",
            ...never.slice(0, MAX_RULES).map((r) => r.text),
          ].join('\n- '),
        )
      const left = this.expected().matched.filter((s) => !turn.reported.has(s.id))
      if (left.length)
        parts.push(
          [`Skill flow, \`matched\` for this work. ${FLOW_RULE}`, ...left.map(this.line)].join(
            '\n- ',
          ),
        )
    }
    // Past 10,000 characters Claude Code shows only a preview; the gate names the steps anyway.
    const text = parts.filter(Boolean).join('\n\n')
    return text.length > 9900 ? parts[0] || null : text || null
  }

  /** The prompt steps as one block of context, or null when the flow has none. */
  prompts(): string | null {
    const { steps } = this.load()
    const list = steps.filter((s) => isPrompt(s) && s.text?.trim())
    if (!list.length) return null
    // A prompt under a step applies only when that step ran.
    const parent = parentsOf(steps)
    const at = (s: FlowStep) => {
      const p = parent.get(s.id)
      if (p) return `[when ${isPrompt(p) ? 'the prompt above applies' : `/${p.skill} ran`}] `
      return list.length > 1 ? `[${stage(s)}] ` : ''
    }
    return [
      `Skill flow prompts (the user's standing instructions for this project; follow them on every turn${list.some((s) => s.phase === 'build') && list.some((s) => s.phase === 'after') ? ', each at its stage' : ''}):`,
      ...list.map((s) => `- ${at(s)}${(s.text ?? '').trim().replace(/\n/g, '\n  ')}`),
    ].join('\n')
  }
}

const stage = (s: FlowStep) => (s.phase === 'build' ? 'while building' : 'after building')
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const known = (kinds: ReadonlySet<TaskKind | 'unknown'>) =>
  [...kinds].filter((k): k is TaskKind => k !== 'unknown')
function parentsOf(steps: readonly FlowStep[]) {
  const out = new Map<string, FlowStep>()
  for (const s of steps) for (const n of s.next ?? []) out.set(n, s)
  return out
}

/** One hash for the same tool call, whatever order its arguments come in (scripts/flow-hook.mjs). */
export function callHash(tool: string, args: unknown): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, sorted(x)]),
          )
        : v
  return createHash('sha256')
    .update(`${tool}\n${JSON.stringify(sorted(args ?? {}))}`)
    .digest('hex')
}

/** A saved flow, reusable in any workspace. Kept in the user's folder, not the workspace. */
/** Characters the prompts take up as the agent gets them (text plus a little framing per prompt). */
export function promptChars(steps: readonly FlowStep[]): number {
  return steps.reduce((n, s) => n + (isPrompt(s) ? (s.text?.trim().length ?? 0) + 24 : 0), 0)
}

/** Steps as written to a file: a prompt carries no empty `skill`. */
export function forFile(steps: readonly FlowStep[]) {
  return steps.map((s) => (isPrompt(s) ? (({ skill: _, ...rest }) => rest)(s) : s))
}

export interface FlowTemplate {
  name: string
  steps: FlowStep[]
  savedAt: string
}

export const MAX_TEMPLATE_NAME = 60

/** The user's flow templates: one JSON file, `~/.canvas-studio/flow-templates.json` by default. */
export class Templates {
  readonly file: string
  constructor(file: string) {
    this.file = file
  }

  load(): { templates: FlowTemplate[]; broken?: string } {
    if (!existsSync(this.file)) return { templates: [] }
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { templates?: unknown }
      if (!Array.isArray(raw.templates)) throw new Error('needs a "templates" list')
      const templates = raw.templates.map((t, i) => {
        const o = t as Record<string, unknown>
        if (typeof o.name !== 'string' || !o.name.trim())
          throw new Error(`template ${i + 1} has no name`)
        return {
          name: o.name.trim(),
          steps: parseSteps(o),
          savedAt: typeof o.savedAt === 'string' ? o.savedAt : '',
        }
      })
      return { templates }
    } catch (e) {
      return { templates: [], broken: (e as Error).message }
    }
  }

  /** Saves `raw.steps` as `name`, replacing a template of the same name (any case). */
  save(name: string, raw: unknown): FlowTemplate[] {
    const n = name.trim()
    if (!n) throw new Error('A template needs a name')
    if (n.length > MAX_TEMPLATE_NAME)
      throw new Error(`Keep the name under ${MAX_TEMPLATE_NAME} characters`)
    const steps = parseSteps(raw)
    if (!steps.length) throw new Error('A template needs at least one step')
    if (new Set(steps.map((s) => s.id)).size !== steps.length)
      throw new Error('Two steps share an id')
    const list = this.editable().filter((t) => t.name.toLowerCase() !== n.toLowerCase())
    list.push({ name: n, steps, savedAt: new Date().toISOString() })
    return this.write(list)
  }

  remove(name: string): FlowTemplate[] {
    const n = name.trim().toLowerCase()
    return this.write(this.editable().filter((t) => t.name.toLowerCase() !== n))
  }

  /** A file the user broke by hand is theirs to fix; writing over it would lose their templates. */
  private editable(): FlowTemplate[] {
    const { templates, broken } = this.load()
    if (broken) throw new Error(`${this.file} can't be read, so it wasn't overwritten: ${broken}`)
    return templates
  }

  private write(list: FlowTemplate[]): FlowTemplate[] {
    list.sort((a, b) => a.name.localeCompare(b.name))
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    const out = list.map((t) => ({ ...t, steps: forFile(t.steps) }))
    writeFileSync(tmp, `${JSON.stringify({ version: 1, templates: out }, null, 2)}\n`)
    renameSync(tmp, this.file)
    return list
  }
}
