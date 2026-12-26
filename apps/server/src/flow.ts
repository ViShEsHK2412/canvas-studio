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
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { CODE_PATHS, isCodePath, kindsOfCode } from './code-gate.ts'
import { type LintFinding, lintFlow } from './flow-lint.ts'
import { guessKinds, isKind, type TaskKind } from './kinds.ts'
import type { Finding } from './objects/lint.ts'
import { compileRules, type Rule } from './rules.ts'
import { SkillHide } from './skill-hide.ts'
import { score, TurnLog, type TurnRecord } from './turn-log.ts'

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
  /** Set when the turn ended with work open: the steps and findings that were not done. */
  incomplete?: string[]
  /** What was done to the flow itself in this turn. */
  tampered?: string[]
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
  /** Which app files the flow holds for; absent = CODE_PATHS, empty = none. */
  codePaths?: string[]
  /** Rules that keep holding a turn however often they were waived. */
  strictRules?: string[]
  /** A second agent checks each build against the rules of the steps that ran. */
  verify?: boolean
  /** Skills outside the flow are listed to Claude Code by name only (C11). The user turns it on. */
  hideOthers?: boolean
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
/** How a design's files changed on disk show among a turn's scripted paths. */
const OBJECTS = 'objects/'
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
  /** The check that found it, e.g. `contrast`. */
  rule?: string
  text: string
}
/** Findings named at once, and how often they alone may hold a turn. */
const MAX_FOUND = 5
const MAX_FOUND_BLOCKS = 2
/** A rule waived on this many objects the user kept only warns from then on (planning 20 C5). */
const SOFT_AFTER = 3
/** Independent checks per turn: one, and one more after its findings were fixed. */
const MAX_VERDICTS = 2
const VERIFY = 'verify'
const WEEK_MS = 7 * 24 * 60 * 60_000

/** What a step did over the last week, read from the log. */
export interface StepWeek {
  ran: number
  skipped: number
  /** Findings of its rules that were there after one build and gone after a later one. */
  fixed: number
  waived: number
  made: number
  kept: number
}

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
  /** Builds let through, builds refused, and the steps still open at the first one let through. */
  builds: number
  refused: number
  late: Set<string>
  /** Rules whose finding was there after one build and gone after a later one. */
  fixed: string[]
  /** App files edited through the gate, and the ones that changed without passing it. */
  code: Set<string>
  scripted: Set<string>
  /** The app code when the turn began, as the hook read it; given back to it at the end. */
  start?: unknown
  tampered: Set<string>
  /** The independent check: its last answer, and the build it looked at. */
  verdict?: { builds: number; broken: string[]; told: boolean }
  verdicts: number
  verifyAsks: number
  /** What the turn before this one left open. */
  carried: string[]
  /** Claude ended it, or the user stopped it. */
  ended: boolean
  interrupted: boolean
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
  builds: 0,
  refused: 0,
  late: new Set(),
  fixed: [],
  code: new Set(),
  scripted: new Set(),
  tampered: new Set(),
  verdicts: 0,
  verifyAsks: 0,
  carried: [],
  ended: false,
  interrupted: false,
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
  private linted: { key: string; out: LintFinding[] } | null = null
  private readonly hide: SkillHide
  /** How many skills the canvas lists by name only right now (C11). */
  private hiddenCount = 0
  /** Why the C11 switch couldn't apply, shown under the switch rather than with the flow's problems. */
  private hideError: string | null = null
  private readonly compiled = new Map<string, { at: number; rules: Rule[] }>()
  private readonly designFile: string
  readonly log: TurnLog
  /** flow.json as the user last left it: what it goes back to when a turn changes it. */
  private trusted: string | null
  private notice: string | null = null
  /** The log of past turns, read again only after a turn was added. */
  private past: ReturnType<TurnLog['read']> | null = null
  /** Called whenever what the app shows changes: the file was saved, a build started, a step was reported. */
  onChange: () => void = () => {}
  /** Whether an object is still on the canvas: the user kept it. */
  exists: (object: string) => boolean = () => true

  /** designDir: where the project's DESIGN.md is, the repo root for a project (plan 17 B4). */
  constructor(workspaceDir: string, skillDirs: readonly string[], designDir = workspaceDir) {
    this.skillDirs = skillDirs
    this.designFile = join(designDir, 'DESIGN.md')
    this.file = join(workspaceDir, '.canvas', 'flow.json')
    this.log = new TurnLog(join(workspaceDir, '.canvas', 'flow-log'))
    this.hide = new SkillHide(designDir, join(workspaceDir, '.canvas'))
    this.trusted = this.onDisk()
    this.syncHidden()
  }

  /** C11: settings follow the switch and the flow's skills; a failure is shown, never thrown. */
  private syncHidden() {
    const { steps, hideOthers } = this.load()
    const keep = steps.filter((s) => !isPrompt(s)).map((s) => s.skill)
    try {
      this.hiddenCount = this.hide.sync(
        hideOthers === true,
        keep,
        this.skills().map((s) => s.name),
      )
      this.hideError = null
    } catch (e) {
      this.hideError = (e as Error).message
    }
  }

  // --- the flow itself (planning 22 L4) ----------------------------------------------------------
  private onDisk() {
    return existsSync(this.file) ? readFileSync(this.file, 'utf8') : null
  }
  /**
   * The flow file is the user's: they edit it here or by hand. While an agent's turn is running, a
   * change that didn't come from the app is put back, and kept beside the file in case it was the
   * user after all.
   */
  private guarded(): string | null {
    const now = this.onDisk()
    if (now === this.trusted) return now
    const running = this.running()
    if (!running.length) {
      this.trusted = now
      return now
    }
    const kept = `flow.changed-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    if (now !== null) writeFileSync(join(dirname(this.file), kept), now)
    if (this.trusted === null) rmSync(this.file, { force: true })
    else this.write(this.trusted)
    this.notice = `flow.json was changed outside the app while Claude was working, so it was put back.${now === null ? '' : ` The changed file is .canvas/${kept}.`}`
    for (const t of running) this.tamper(t, 'the flow file was changed during the turn')
    this.onChange()
    return this.trusted
  }
  private write(text: string) {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, text)
    renameSync(tmp, this.file)
    this.trusted = text
  }
  private tamper(turn: Turn, what: string) {
    turn.tampered.add(what)
    if (turn.run) turn.run.tampered = [...turn.tampered]
  }
  /** A session's flow hooks were taken out of its settings. */
  hooksOff(session: string) {
    for (const t of this.turns.values())
      if (t.key.startsWith(`${session}:`) && !t.ended)
        this.tamper(t, 'the flow hooks were turned off during the turn')
    this.onChange()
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
    const given = raw as { verify?: unknown; strictRules?: unknown; hideOthers?: unknown }
    const { codePaths } = now
    const strictRules = Array.isArray(given.strictRules) ? given.strictRules : now.strictRules
    const verify = typeof given.verify === 'boolean' ? given.verify : now.verify
    const hideOthers = typeof given.hideOthers === 'boolean' ? given.hideOthers : now.hideOthers
    const file = {
      version: 1,
      ...(codePaths ? { codePaths } : {}),
      ...(strictRules?.length ? { strictRules } : {}),
      ...(verify ? { verify } : {}),
      ...(hideOthers ? { hideOthers } : {}),
      steps: forFile(steps),
    }
    this.write(`${JSON.stringify(file, null, 2)}\n`)
    this.notice = null
    this.syncHidden()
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
    const { turns, broken } = this.history()
    return {
      ...flow,
      problems: [...(this.notice ? [this.notice] : []), ...flow.problems],
      run: this.run(),
      asks: this.asks(),
      runsOn,
      softened: [...this.softened()].map(([rule, reasons]) => ({ rule, reasons })),
      score: { ...score(turns), ...(broken.length ? { edited: broken } : {}) },
      lint: this.lint(flow.steps),
      hidden: this.hiddenCount,
      ...(this.hideError ? { hideError: this.hideError } : {}),
    }
  }
  /** Rerun only when a step or a step's skill file changed: one run over 474 skills takes about half a second. */
  private lint(steps: readonly FlowStep[]): LintFinding[] {
    const all = this.skills()
    const stamp = (name: string) => {
      const path = all.find((s) => s.name === name)?.path
      try {
        return path ? statSync(path).mtimeMs : 0
      } catch {
        return 0
      }
    }
    const key = `${all.length}|${steps.map((s) => `${s.id}=${s.skill}@${stamp(s.skill)}`).join(',')}`
    if (this.linted?.key === key) return this.linted.out
    const out = lintFlow(
      steps.filter((s) => !isPrompt(s)),
      all,
    )
    this.linted = { key, out }
    return out
  }
  private history() {
    this.past ??= this.log.read()
    return this.past
  }

  /** Rules the user keeps living with: waived on objects still on the canvas, with the reasons. */
  private softened(): Map<string, string[]> {
    const by = new Map<string, Map<string, string>>()
    for (const { waived } of this.history().turns)
      for (const { rule, object, reason } of waived)
        if (this.exists(object)) by.set(rule, (by.get(rule) ?? new Map()).set(object, reason))
    const strict = new Set(this.load().strictRules)
    return new Map(
      [...by]
        .filter(([rule, on]) => on.size >= SOFT_AFTER && !strict.has(rule))
        .map(([rule, on]) => [rule, [...new Set(on.values())]]),
    )
  }
  /** The user wants a softened rule to hold again. */
  holdAgain(rule: unknown) {
    const { steps, strictRules = [] } = this.load()
    if (typeof rule !== 'string' || !this.softened().has(rule))
      throw new Error('That rule already holds')
    this.save({ steps, strictRules: [...strictRules, rule] })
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
    const text = this.guarded()
    if (text === null) return { steps: [], problems: [] }
    try {
      const raw = JSON.parse(text)
      const steps = parseSteps(raw)
      return {
        steps,
        problems: checkFlow(steps, this.skills()),
        ...(Array.isArray(raw.codePaths)
          ? { codePaths: raw.codePaths.filter((p: unknown) => typeof p === 'string') }
          : {}),
        ...(Array.isArray(raw.strictRules)
          ? { strictRules: raw.strictRules.filter((r: unknown) => typeof r === 'string') }
          : {}),
        ...(raw.verify === true ? { verify: true } : {}),
        ...(raw.hideOthers === true ? { hideOthers: true } : {}),
      }
    } catch (e) {
      const broken = (e as Error).message
      return { steps: [], problems: [`.canvas/flow.json can't be read: ${broken}`], broken }
    }
  }

  // --- turns (planning 22 L1, L3) --------------------------------------------------------------
  /** Claude Code turns still working: hooked, not ended, not idle. */
  private running() {
    return [...this.turns.values()].filter(
      (t) => t.hooked && !t.ended && Date.now() - t.at < IDLE_MS,
    )
  }

  private get turn(): Turn {
    return this.scope.getStore() ?? this.outside
  }

  private open(key: string, hooked: boolean): Turn {
    const known = this.turns.get(key)
    if (known && (hooked || Date.now() - known.at < IDLE_MS)) {
      known.at = Date.now()
      return known
    }
    // A client without hooks never says it is done: its next turn closes the last one.
    if (known) this.finish(known)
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
    if (before) {
      this.finish(before)
      turn.carried = before.run?.incomplete ?? []
    }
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
    const { turn } = this
    turn.ended = false
    turn.builds++
    if (turn.builds === 1) for (const s of this.pending('build')) turn.late.add(s.id)
    if (turn.run) {
      delete turn.run.incomplete
      turn.run.live = true
    }
    if (turn.built) return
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
    if (stepId === VERIFY) return this.packet()
    const step = this.step(stepId)
    const skill = this.skill(step.skill)
    if (!skill) throw new Error(`${step.skill} isn't in the skills folders. Tell the user.`)
    if (skill.userOnly) throw new Error(`Only the user can run ${step.skill}: report it user_only.`)
    if (!this.turn.hooked) this.invoked(step.skill)
    const text = readFileSync(skill.path, 'utf8')
    return step.note ? `${noteRule(step.note)}\n\n${text}` : text
  }

  /** The skills a client can read over MCP (planning 20 C7): the flow's own, as files. */
  served(): { name: string; dir: string }[] {
    const names = new Set(this.load().steps.map((s) => s.skill))
    return this.skills()
      .filter((s) => names.has(s.name) && !s.userOnly)
      .map((s) => ({ name: s.name, dir: dirname(s.path) }))
  }
  /** A client read a skill's SKILL.md. Claude Code has the Skill tool, and its transcript. */
  servedTo(name: string) {
    if (!this.turn.hooked) this.invoked(name)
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
    if (stepId === VERIFY) return this.judged(reason)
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
  /**
   * What a step did in the last week (planning 20 C9). A fix is the step's only when the canvas saw
   * a finding of one of its rules and saw it gone later in the same turn, with the skill run.
   */
  week(stepId: string): StepWeek {
    const { skill } = this.step(stepId)
    const mine = new Set(this.rules(stepId).rules.flatMap((r) => r.check?.split(':')[1] ?? []))
    const out: StepWeek = { ran: 0, skipped: 0, fixed: 0, waived: 0, made: 0, kept: 0 }
    for (const t of this.history().turns) {
      if (Date.now() - Date.parse(t.at) > WEEK_MS) continue
      const did = t.steps.find((s) => s.id === stepId && s.skill === skill)
      if (did?.status === 'skipped') out.skipped++
      if (did?.status !== 'ran' || !did.invoked) continue
      out.ran++
      out.fixed += t.fixed.filter((r) => mine.has(r)).length
      out.waived += t.waived.filter((w) => mine.has(w.rule)).length
      out.made += t.objects.length
      out.kept += t.objects.filter((o) => this.exists(o)).length
    }
    return out
  }
  /** The project's DESIGN.md comes before every skill: its Do's and Don'ts. */
  private designRules(): Rule[] {
    return this.rulesIn(this.designFile, 'DESIGN.md')
  }

  /** Whether a rule says something about this kind of work. */
  private about(kinds: ReadonlySet<TaskKind | 'unknown'>) {
    const wide = kinds.has('unknown') || START.some((k) => kinds.has(k))
    return (r: Rule) => wide || WHEN.some(([k, re]) => kinds.has(k) && re.test(r.text))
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
    const about = this.about(turn.kinds)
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
    const last = turn.found.get(object)
    const check = (last?.check ?? 0) + 1
    const seen = last?.list ?? []
    turn.found.set(object, { check, list: [] })
    // A page that can't be checked (deleted, no renderer) says nothing.
    const done = work
      .catch((): Found[] => [])
      .then((list) => {
        turn.checking.delete(done)
        if (turn.found.get(object)?.check !== check) return
        turn.found.set(object, { check, list })
        // Fixed = seen after one build, gone after a later one, whatever the agent says it did.
        const left = new Set(list.map((f) => f.key))
        for (const f of seen) if (f.rule && !left.has(f.key)) turn.fixed.push(f.rule)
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
    const soft = this.softened()
    return [...turn.found]
      .filter(([object]) => exists(object))
      .flatMap(([object, { list }]) => list.map((f) => ({ key: `${object}|${f.key}`, object, f })))
      .filter(({ key, f }) => !turn.waived.has(key) && !soft.has(f.rule ?? ''))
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

  // --- the independent check (planning 22 L6) ------------------------------------------------------
  /** What a second agent judges: the steps that ran, the user's notes and the rules nothing measures. */
  private judgeable(turn: Turn) {
    const about = this.about(turn.kinds)
    return this.load()
      .steps.filter((s) => !isPrompt(s) && turn.reported.get(s.id)?.status === 'ran')
      .map((s) => ({
        s,
        rules: this.rules(s.id)
          .rules.filter((r) => !r.check && about(r))
          .sort((a, b) => Number(b.kind === 'end-check') - Number(a.kind === 'end-check'))
          .slice(0, MAX_RULES),
      }))
      .filter(({ s, rules }) => s.note || rules.length)
  }
  /** The turn a subagent works for; itself it must not have built what it judges. */
  private checked(): Turn {
    const [session, prompt, agent] = this.turn.key.split(':')
    const main = this.turns.get(`${session}:${prompt}`)
    if (!this.turn.hooked || !agent || this.turn.built)
      throw new Error(
        'A separate agent does this check: start one with the Agent tool. It must not have built anything here.',
      )
    if (!main?.built) throw new Error('Nothing was built in this turn.')
    return main
  }
  /** Written by the server. What the builder said about its own work is left out: it sways a judge. */
  private packet(): string {
    const turn = this.checked()
    const around = [...turn.scripted]
    const ids = around.filter((p) => p.startsWith(OBJECTS)).map((p) => p.slice(OBJECTS.length))
    const objects = new Set([...turn.made, ...turn.found.keys(), ...ids])
    const code = [...turn.code, ...around.filter((p) => !p.startsWith(OBJECTS))]
    return [
      'Check work another agent just did, against the rules below. Change nothing, run no skill, and judge only what you see yourself.',
      ...(objects.size
        ? [
            `Objects: ${[...objects].join(', ')}. Use get_object, inspect { quality: true } and capture.`,
          ]
        : []),
      ...(code.length ? [`App files: ${code.join(', ')}. Read them, and their git diff.`] : []),
      ...this.judgeable(turn).map(({ s, rules }) =>
        [
          `${s.id} ${s.skill}${s.note ? `. ${noteRule(s.note)}` : ''}`,
          ...rules.map((r) => r.text),
        ].join('\n- '),
      ),
      `Then report_skill { step: "${VERIFY}", status: "ran", reason }. reason is "ok", or one line for each rule that is clearly broken: the step id, the rule, and where you saw it. Leave out anything you are not sure of.`,
    ].join('\n\n')
  }
  private judged(reason: string) {
    const turn = this.checked()
    const broken = /^\s*ok\b/i.test(reason)
      ? []
      : reason
          .split('\n')
          .map((l) => l.replace(/^[\s*-]+/, '').trim())
          .filter(Boolean)
    if (turn.verdicts >= MAX_VERDICTS) throw new Error('This turn was already checked twice.')
    turn.verdicts++
    turn.verdict = { builds: turn.builds, broken, told: false }
    return { step: VERIFY, status: 'ran' as const, left: [], broken: broken.length }
  }
  private holdVerify(): string | null {
    const { turn } = this
    const { verdict } = turn
    const due = this.load().verify && turn.hooked && turn.key.split(':').length === 2
    if (!due || !this.judgeable(turn).length) return null
    if (verdict?.builds === turn.builds) {
      if (!verdict.broken.length || verdict.told) return null
      verdict.told = true
      return [
        'An independent check of what you built found:',
        ...verdict.broken.slice(0, MAX_FOUND * 2),
      ]
        .join('\n- ')
        .concat('\nFix what is right. Tell the user about anything you leave, and why.')
    }
    if (turn.verdicts >= MAX_VERDICTS || turn.verifyAsks >= MAX_VERDICTS) return null
    turn.verifyAsks++
    return `The user wants a second agent to check this build. Start one subagent with the Agent tool and exactly this prompt: "Call guide { topic: "flow", step: "${VERIFY}" } on the canvas MCP server and do what it says." Don't tell it what you did or think. Stop again when it is done.`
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
  gate(kinds: ReadonlySet<TaskKind | 'unknown'>, what = 'Nothing was built'): string | null {
    const { turn } = this
    // A second connection while Claude Code works here is a way around its hooks (red-team A).
    if (!turn.hooked && this.running().length) {
      turn.refused++
      return `${what}: Claude Code is working on this canvas, so designs go through its own canvas tools, where the skill flow is checked. Use those, not another connection.`
    }
    for (const k of kinds) turn.kinds.add(k)
    const left = this.pending('build')
    if (!left.length) {
      turn.refusals = 0
      return null
    }
    turn.refusals++
    turn.refused++
    const why = `${what}: the skill flow has ${left.length} step${left.length > 1 ? 's' : ''} to do first.`
    return turn.refusals > MAX_REFUSALS
      ? `${why} This build was refused ${turn.refusals} times. Stop, and tell the user which step you can't do: ${left[0]?.id} ${left[0]?.skill}.`
      : `${why} ${this.nextCall(left)}`
  }

  // --- app code (planning 22 L12) ----------------------------------------------------------------
  private codeKinds(path: string, before: string, after: string) {
    const { steps, codePaths } = this.load()
    return steps.length && isCodePath(path, codePaths ?? CODE_PATHS)
      ? kindsOfCode(path, before, after)
      : null
  }
  /** Before an agent edits an app file: null to go on, else what has to happen first. */
  gateCode(path: string, before: string, after: string): string | null {
    const kinds = this.codeKinds(path, before, after)
    if (!kinds) return null
    const refused = this.gate(kinds, `${path} was not changed`)
    if (refused) return refused
    this.turn.code.add(path)
    this.built()
    return null
  }
  /** The app code as the turn found it. The hook reads it: only it knows the project's folder. */
  startCode(start: unknown) {
    this.turn.start = start
  }
  codeAtStart() {
    return this.turn.start ?? null
  }
  /** App files that differ from the start of the turn without having passed the gate (T25). */
  codeChanged(files: { path: string; before: string; after: string }[]) {
    const { turn } = this
    const gated = new Set(
      [...this.turns.values()]
        .filter((t) => t === turn || t.key.startsWith(`${turn.key}:`))
        .flatMap((t) => [...t.code]),
    )
    for (const p of turn.scripted) if (!p.startsWith(OBJECTS)) turn.scripted.delete(p)
    for (const { path, before, after } of files) {
      const kinds = gated.has(path) ? null : this.codeKinds(path, before, after)
      if (!kinds) continue
      for (const k of kinds) turn.kinds.add(k)
      turn.scripted.add(path)
    }
    if (turn.scripted.size && !turn.built) this.built()
  }

  /** A design's files written on disk, around the canvas tools, while Claude Code works (red-team C). */
  changedOutside(id: string) {
    const turn = this.running()
      .filter((t) => t.key.split(':').length === 2)
      .at(-1)
    if (!turn) return
    turn.kinds.add('unknown')
    turn.scripted.add(`${OBJECTS}${id}`)
    if (!turn.built) this.scope.run(turn, () => this.built())
  }

  // --- the end of a turn (planning 22 L7, L9) ------------------------------------------------------
  /** For the Stop hook: the reason to hold Claude back, or null to let it go. */
  hold(exists: (object: string) => boolean = () => true): string | null {
    const { turn } = this
    if (turn.built && turn.stopBlocks < MAX_STOP_BLOCKS) {
      const why = [this.holdSteps(), this.holdFound(exists)].filter((w) => w !== null)
      // Last, so it looks at the finished work.
      const check = why.length ? null : this.holdVerify()
      if (check) why.push(check)
      if (why.length) {
        turn.stopBlocks++
        return why.join('\n\n')
      }
    }
    this.finish(turn, exists)
    return null
  }

  /** Steps a turn still owes. App code changed by a script never waited for its build steps. */
  private dueSteps() {
    return [...(this.turn.scripted.size ? this.pending('build') : []), ...this.pending('after')]
  }

  /** A turn is over, by whatever way: what it left open is said, and the turn goes in the log. */
  private finish(turn: Turn, exists: (object: string) => boolean = () => true) {
    if (turn.ended) return
    turn.ended = true
    this.scope.run(turn, () => {
      const owed = turn.built
        ? [
            // A skip the user hasn't answered is not the agent's to finish.
            ...this.dueSteps()
              .filter((s) => !turn.asks.has(s.id) || turn.asks.get(s.id)?.no)
              .map((s) => `${s.id} ${s.skill}`),
            ...(this.load().steps.length ? this.findings(exists) : []),
            ...(turn.verdict?.builds === turn.builds ? turn.verdict.broken : []),
          ]
        : []
      if (turn.run) {
        turn.run.live = false
        if (owed.length) turn.run.incomplete = owed
      }
      // A turn that only read or talked has nothing to show.
      if (!turn.built && !turn.refused && !turn.tampered.size) return
      try {
        this.log.append(this.record(owed.length > 0, exists))
        this.past = null
      } catch {
        // The log is for looking back; a full disk must not hold a turn.
      }
      this.onChange()
    })
  }
  /** The user stopped Claude: the turn is over, whatever it still had to do. */
  interrupt(key: string) {
    for (const turn of this.turns.values()) {
      if (turn.ended || (turn.key !== key && !turn.key.startsWith(`${key}:`))) continue
      turn.interrupted = true
      this.finish(turn)
    }
  }

  private record(incomplete: boolean, exists: (object: string) => boolean): TurnRecord {
    const { turn } = this
    const found = [...turn.found].flatMap(([object, { list }]) =>
      list.map((f) => ({ key: `${object}|${f.key}`, object, rule: f.rule ?? f.key })),
    )
    const ruleOf = new Map(found.map((f) => [f.key, f.rule]))
    const soft = this.softened()
    const { steps, verify } = this.load()
    const parent = parentsOf(steps)
    return {
      at: new Date().toISOString(),
      turn: turn.key,
      kinds: [...turn.kinds],
      steps: steps
        .filter((s) => {
          // A step under one that didn't run was never due.
          const p = parent.get(s.id)
          return (
            !isPrompt(s) &&
            this.matches(s, turn.kinds) &&
            (!p || turn.reported.get(p.id)?.status === 'ran')
          )
        })
        .map((s) => {
          const status = turn.reported.get(s.id)?.status ?? ('open' as const)
          return {
            id: s.id,
            skill: s.skill,
            phase: s.phase,
            status,
            ...(turn.invoked.has(s.skill) ? { invoked: true } : {}),
            ...(turn.late.has(s.id) ? { late: true } : {}),
            ...(turn.verdict?.broken.some((b) => b.split(/[^\w-]/)[0] === s.id)
              ? { broken: true }
              : {}),
            ...(status === 'skipped' && (turn.allowed.has(s.id) || !this.skill(s.skill))
              ? { allowed: true }
              : {}),
          }
        }),
      builds: turn.builds,
      refused: turn.refused,
      objects: [...turn.made],
      code: [...turn.code],
      scripted: [...turn.scripted],
      open: found
        .filter((f) => !turn.waived.has(f.key) && exists(f.object) && !soft.has(f.rule))
        .map((f) => f.rule),
      fixed: turn.fixed,
      waived: [...turn.waived].map(([key, reason]) => {
        const [object = '', rule = ''] = key.split('|')
        return { rule: ruleOf.get(key) ?? rule, object, reason }
      }),
      tampered: [...turn.tampered],
      incomplete,
      ...(verify && turn.built
        ? {
            verifier:
              turn.verdict?.builds !== turn.builds
                ? ('missing' as const)
                : turn.verdict.broken.length
                  ? ('broken' as const)
                  : ('ok' as const),
          }
        : {}),
      ...(turn.interrupted ? { interrupted: true } : {}),
    }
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
    const left = this.dueSteps()
    const around = turn.scripted.size
      ? `These files were changed without passing the flow, so do the steps now and fix what they find: ${[...turn.scripted].slice(0, 5).join(', ')}. `
      : ''
    // A skip the user still has to answer is theirs: holding Claude here would only loop.
    if (!left.length || left.every((s) => turn.asks.has(s.id) && !turn.asks.get(s.id)?.no))
      return null
    return `Skill flow: ${around}you built something, and ${left.length} step${left.length > 1 ? 's' : ''}${around ? '' : ' after building'} ${left.length > 1 ? 'are' : 'is'} not done. ${this.nextCall(left)} Fix what each one finds.`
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
    const open = turn.built ? this.findings(this.exists) : []
    if (open.length)
      parts.push(
        ['The canvas checked what you built. Still open:', ...open.slice(0, MAX_FOUND)].join(
          '\n- ',
        ),
      )
    if (turn.carried.length)
      parts.push(
        [
          'Your last turn ended with these not done. If this message goes on with that work, do them first; if not, tell the user they are open:',
          ...turn.carried.slice(0, MAX_FOUND),
        ].join('\n- '),
      )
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

  /** After compaction: what is still to do, and the next build brings its rules again. */
  resend(): string | null {
    this.turn.handed.clear()
    this.turn.handedFor.clear()
    return this.context()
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
