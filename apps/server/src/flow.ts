// Skill flows (planning 14): the skills the user wants run every time an agent builds. The flow is
// `.canvas/flow.json` in the workspace; this module reads it, checks it against the skills on disk,
// and keeps one record per Claude turn of what was built, which skills were invoked and which steps
// were reported, so the hooks (scripts/flow-hook.mjs) can hold Claude to it.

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
  /** Plain-language condition, checked on every build; none = always. */
  when?: string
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

/** Turns kept at once: one per open session, with room for the ones just finished. */
const MAX_TURNS = 50

interface Turn {
  built: boolean
  invoked: Set<string>
  reported: Map<string, { status: StepStatus; reason: string }>
  stopBlocks: number
  /** What the app shows for this turn, once it built something. */
  run?: FlowRun
}
const freshTurn = (): Turn => ({
  built: false,
  invoked: new Set(),
  reported: new Map(),
  stopBlocks: 0,
})

export class Flow {
  readonly file: string
  /** One record per prompt of each session, so nobody can clear another turn's by starting one. */
  private readonly turns = new Map<string, Turn>()
  /** The turn the next tool call belongs to: the hook before each canvas tool names it. */
  private turn = freshTurn()

  readonly skillDirs: readonly string[]
  private lastRun: FlowRun | null = null
  /** Called whenever what the app shows changes: the file was saved, a build started, a step was reported. */
  onChange: () => void = () => {}

  constructor(workspaceDir: string, skillDirs: readonly string[]) {
    this.skillDirs = skillDirs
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
  run(): FlowRun | null {
    if (!this.lastRun) return null
    return { ...this.lastRun, reports: { ...this.lastRun.reports } }
  }

  skills(): SkillInfo[] {
    return listSkills(this.skillDirs)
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

  /** Work on this turn from here on. A key not seen before is a new turn: nothing reported yet. */
  use(key: string) {
    const known = this.turns.get(key)
    if (known) {
      this.turn = known
      return
    }
    this.turn = freshTurn()
    this.turns.set(key, this.turn)
    for (const old of this.turns.keys()) {
      if (this.turns.size <= MAX_TURNS) break
      this.turns.delete(old)
    }
    if (this.lastRun?.live) {
      this.lastRun.live = false
      this.onChange()
    }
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

  /** Steps of `phase` still waiting for a report: a child waits only once its parent ran. */
  pending(phase: 'build' | 'after'): FlowStep[] {
    const { steps } = this.load()
    const parent = new Map<string, string>()
    for (const s of steps) for (const n of s.next ?? []) parent.set(n, s.id)
    return steps.filter((s) => {
      if (isPrompt(s) || s.phase !== phase || this.turn.reported.has(s.id)) return false
      const p = parent.get(s.id)
      return !p || this.turn.reported.get(p)?.status === 'ran'
    })
  }

  /** Claude reports a step. `ran` only counts once the skill was really invoked this turn. */
  report(stepId: string, status: StepStatus, reason: string) {
    const { steps } = this.load()
    const step = steps.find((s) => s.id === stepId)
    if (!step)
      throw new Error(`No step ${stepId} in the flow (steps: ${steps.map((s) => s.id).join(', ')})`)
    if (isPrompt(step))
      throw new Error(`${stepId} is a prompt: follow it, there is nothing to report.`)
    if (status === 'ran' && !this.turn.invoked.has(step.skill))
      throw new Error(
        `${step.skill} wasn't invoked this turn: invoke it with the Skill tool, then report it.`,
      )
    if (status === 'user_only' && !this.skills().find((s) => s.name === step.skill)?.userOnly)
      throw new Error(
        `${step.skill} isn't user-only: invoke it, or report it skipped with the reason.`,
      )
    if (status === 'skipped' && !reason.trim())
      throw new Error('Say in one line why the step does not apply.')
    this.turn.reported.set(stepId, { status, reason: reason.trim() })
    if (this.turn.run) {
      this.turn.run.reports[stepId] = { status, reason: reason.trim() }
      this.onChange()
    }
    return {
      step: stepId,
      status,
      left: [...this.pending('build'), ...this.pending('after')].map((s) => `${s.id} ${s.skill}`),
    }
  }

  /** What get_workspace shows Claude: the steps in order, exact skill names. */
  forAgent() {
    const { steps, problems } = this.load()
    if (!steps.length) return null
    const line = (s: FlowStep) =>
      isPrompt(s)
        ? `${s.id} [${s.phase === 'build' ? 'while building' : 'after building'}] prompt — follow it, nothing to report: ${s.text?.trim() ?? ''}`
        : `${s.id} [${s.phase === 'build' ? 'while building' : 'after building'}] ${s.skill}` +
          `${s.when ? ` — when: ${s.when}` : ' — always'}${s.note ? ` — note: ${s.note}` : ''}` +
          `${s.next?.length ? ` — then: ${s.next.join(', ')}` : ''}` +
          `${s.beside ? ` — beside: ${s.beside}` : ''}`
    return {
      steps: steps.map(line),
      rule: 'Prompt steps are the user\'s standing instructions: follow them on every turn, never report them. Check every skill step on every build. Before the first create_objects/update_object of a turn, invoke each "while building" step that applies (Skill tool, exact name); after building, each "after building" step that applies, in order, fixing what it reports. A "then" step is checked only if its parent ran; "beside" steps sit at the same level, in either order. Report every step with report_skill.',
      ...(problems.length ? { problems } : {}),
    }
  }

  /** The prompt steps as one block of context for every turn (the UserPromptSubmit and SessionStart
   * hooks), or null when the flow has none. */
  prompts(): string | null {
    const { steps } = this.load()
    const list = steps.filter((s) => isPrompt(s) && s.text?.trim())
    if (!list.length) return null
    // A prompt under a step applies only when that step ran.
    const parent = new Map<string, FlowStep>()
    for (const s of steps)
      for (const n of s.next ?? []) {
        parent.set(n, s)
      }
    const at = (s: FlowStep) => {
      const p = parent.get(s.id)
      if (p) return `[when ${isPrompt(p) ? 'the prompt above applies' : `/${p.skill} ran`}] `
      return list.length > 1
        ? `[${s.phase === 'build' ? 'while building' : 'after building'}] `
        : ''
    }
    return [
      `Skill flow prompts (the user's standing instructions for this project; follow them on every turn${list.some((s) => s.phase === 'build') && list.some((s) => s.phase === 'after') ? ', each at its stage' : ''}):`,
      ...list.map((s) => `- ${at(s)}${(s.text ?? '').trim().replace(/\n/g, '\n  ')}`),
    ].join('\n')
  }

  /** For the hooks: the reason to hold Claude back, or null to let it go. */
  hold(phase: 'build' | 'after'): string | null {
    if (phase === 'after') {
      if (!this.turn.built || this.turn.stopBlocks >= MAX_STOP_BLOCKS) return null
    }
    const left = this.pending(phase)
    if (!left.length) return null
    if (phase === 'after') this.turn.stopBlocks++
    const list = left
      .map((s) => `${s.id} ${s.skill}${s.when ? ` (when: ${s.when})` : ''}`)
      .join('; ')
    return phase === 'build'
      ? `Skill flow: before building, check these steps: ${list}. Invoke the ones that apply with the Skill tool, then report_skill each (ran, skipped with the reason, or user_only).`
      : `Skill flow: you built something this turn; these steps are not reported yet: ${list}. Invoke the ones that apply, fix what they report, and report_skill each.`
  }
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
