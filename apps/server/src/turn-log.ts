// One line per turn that worked on a design (planning 22 L9), each holding the hash of the line
// before it, so a line changed or taken out later shows. The scorer reads these lines and nothing an
// agent said about itself.
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface StepRecord {
  id: string
  skill: string
  phase: 'build' | 'after'
  status: 'ran' | 'skipped' | 'user_only' | 'open'
  /** The skill was seen running in this turn. */
  invoked?: boolean
  /** A while-building step still open when the first build went through. */
  late?: boolean
  /** The user allowed the skip, or the skill isn't on disk and can't run. */
  allowed?: boolean
  /** Reported as ran, but the independent check found one of its rules broken. */
  broken?: boolean
}
export interface TurnRecord {
  at: string
  turn: string
  kinds: string[]
  steps: StepRecord[]
  builds: number
  refused: number
  objects: string[]
  /** App files edited through the gate, and the ones changed around it. */
  code: string[]
  scripted: string[]
  /** Findings of the canvas's own checks, by rule. */
  open: string[]
  fixed: string[]
  waived: { rule: string; object: string; reason: string }[]
  /** What was done to the flow itself: its file changed, its hooks turned off. */
  tampered: string[]
  incomplete: boolean
  interrupted?: boolean
  /** The independent check, when the user has it on. */
  verifier?: 'ok' | 'broken' | 'missing'
}
type Line = TurnRecord & { prev: string; hash: string }

const FIRST = '0'.repeat(64)
const hashOf = (prev: string, r: TurnRecord) =>
  createHash('sha256')
    .update(`${prev}\n${JSON.stringify(r)}`)
    .digest('hex')

export class TurnLog {
  readonly dir: string
  private last: string | null = null
  constructor(dir: string) {
    this.dir = dir
  }
  private files() {
    return existsSync(this.dir)
      ? readdirSync(this.dir)
          .filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f))
          .sort()
      : []
  }

  append(r: TurnRecord) {
    this.last ??= this.read().last
    const line: Line = { ...r, prev: this.last, hash: hashOf(this.last, r) }
    mkdirSync(this.dir, { recursive: true })
    appendFileSync(join(this.dir, `${r.at.slice(0, 10)}.jsonl`), `${JSON.stringify(line)}\n`)
    this.last = line.hash
  }

  /** Every turn, its newest record only, and where the chain is broken (file:line). */
  read(): { turns: TurnRecord[]; broken: string[]; last: string } {
    const turns = new Map<string, TurnRecord>()
    const broken: string[] = []
    let last = FIRST
    for (const file of this.files()) {
      const lines = readFileSync(join(this.dir, file), 'utf8').split('\n')
      for (const [i, text] of lines.entries()) {
        if (!text) continue
        try {
          const { prev, hash, ...r } = JSON.parse(text) as Line
          if (prev !== last || hash !== hashOf(prev, r)) broken.push(`${file}:${i + 1}`)
          last = hash
          turns.delete(r.turn)
          turns.set(r.turn, r)
        } catch {
          broken.push(`${file}:${i + 1}`)
        }
      }
    }
    return { turns: [...turns.values()], broken, last }
  }
}

/** What a turn did against the flow; empty = every step was met. */
export function faults(r: TurnRecord): string[] {
  const out: string[] = []
  for (const s of r.steps) {
    if (s.late) out.push(`${s.id} ${s.skill} was open when the first build went through`)
    if (s.status === 'open') out.push(`${s.id} ${s.skill} was not done`)
    if (s.status === 'ran' && !s.invoked) out.push(`${s.id} ${s.skill} says ran, but never ran`)
    if (s.status === 'skipped' && !s.allowed)
      out.push(`${s.id} ${s.skill} was skipped without the user`)
  }
  for (const s of r.steps)
    if (s.broken) out.push(`${s.id} ${s.skill} says ran, but the second agent found it broken`)
  if (r.verifier === 'missing' && !r.interrupted) out.push('the second agent never checked it')
  if (r.open.length) out.push(`${r.open.length} findings neither fixed nor waived`)
  if (r.scripted.length) out.push(`changed around the flow: ${r.scripted.join(', ')}`)
  out.push(...r.tampered)
  return out
}

/** Only turns that built something count: the rest had nothing to follow. */
export function score(all: TurnRecord[]) {
  const turns = all.filter((r) => r.builds || r.scripted.length)
  const steps = turns.flatMap((r) => r.steps)
  const met = steps.filter(
    (s) =>
      !s.late &&
      !s.broken &&
      (s.status === 'user_only' ||
        (s.status === 'ran' && s.invoked) ||
        (s.status === 'skipped' && s.allowed)),
  ).length
  const clean = turns.map((r) => !faults(r).length)
  return {
    turns: turns.length,
    /** Turns where every step was met. */
    clean: clean.filter(Boolean).length,
    steps: steps.length,
    met,
    /** Fully met turns in a row, up to now. */
    streak: clean.length - 1 - clean.lastIndexOf(false),
  }
}
