// The design scoreboard (planning 19 step 0): how each round went, from what the canvas already
// records. Nothing here asks a model: kept and deleted variants, the edits and comments a variant
// needed, and the design lint of its first version.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type LintOptions, lintObject } from '../objects/lint.ts'
import type { EventRecord, Version } from '../store/history.ts'
import type { Manifest, Round, WorkspaceFile } from '../store/types.ts'

export interface RoundScore {
  id: string
  name: string
  /** When its first object was made. */
  at: string
  variants: number
  /** Still on the canvas. */
  kept: number
  /** Deleted in the app, or in the folder by hand. */
  deletedByUser: number
  deletedByAgent: number
  /** Agent edits after creation, all variants together. */
  edits: number
  comments: number
  /** Lint findings in the first versions, and how many first versions could be read. */
  lint: number
  linted: number
}

const readJson = <T>(path: string): T | null => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}
const list = (dir: string) => (existsSync(dir) ? readdirSync(dir) : [])

/** Manifest and round of every object, on the canvas or in the trash (the latest copy wins). */
function objectsOf(ws: string) {
  const file = readJson<WorkspaceFile>(join(ws, 'workspace.json'))
  const rounds = new Map<string, Round>((file?.rounds ?? []).map((r) => [r.id, r]))
  const manifests = new Map<string, Manifest>()
  const trash = join(ws, '.canvas', 'trash')
  for (const name of list(trash).sort()) {
    if (name.endsWith('.json')) {
      const round = readJson<{ round?: Round }>(join(trash, name))?.round
      if (round && !rounds.has(round.id)) rounds.set(round.id, round)
      continue
    }
    const m = readJson<Manifest>(join(trash, name, 'manifest.json'))
    if (m) manifests.set(m.id, m)
  }
  const live = new Set<string>()
  for (const id of Object.keys(file?.objects ?? {})) {
    const m = readJson<Manifest>(join(ws, 'objects', id, 'manifest.json'))
    if (!m) continue
    manifests.set(id, m)
    live.add(id)
  }
  return { rounds, manifests, live }
}

/** The source files of an object's first version, or null when history does not have them. */
function firstFiles(ws: string, id: string): Record<string, string> | null {
  const dir = join(ws, '.canvas', 'history')
  const v = readJson<Version>(join(dir, 'objects', id, '1.json'))
  if (v?.revision !== 1) return null
  const out: Record<string, string> = {}
  for (const [path, hash] of Object.entries(v.files)) {
    if (path.startsWith('assets/') || !/\.(html|css|js)$/.test(path)) continue
    const blob = join(dir, 'blobs', hash)
    if (!existsSync(blob)) return null
    out[path] = readFileSync(blob, 'utf8')
  }
  return out
}

/** Every round the agent made objects in, oldest first. */
export function scoreRounds(ws: string, lint: LintOptions = {}): RoundScore[] {
  const { rounds, manifests, live } = objectsOf(ws)
  const log = join(ws, '.canvas', 'events.jsonl')
  const events = (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').flatMap((l) => {
    try {
      return l ? [JSON.parse(l) as EventRecord] : []
    } catch {
      return []
    }
  })
  const scores = new Map<string, RoundScore>()
  const roundOf = new Map<string, RoundScore>()
  const deletedBy = new Map<string, string>()
  for (const e of events) {
    if (e.type === 'create' && e.by === 'agent') {
      const round = manifests.get(e.id)?.round
      if (!round || roundOf.has(e.id)) continue
      const s = scores.get(round) ?? {
        id: round,
        name: rounds.get(round)?.name ?? round,
        at: e.time,
        variants: 0,
        kept: 0,
        deletedByUser: 0,
        deletedByAgent: 0,
        edits: 0,
        comments: 0,
        lint: 0,
        linted: 0,
      }
      scores.set(round, s)
      roundOf.set(e.id, s)
      s.variants++
    } else if (e.type === 'update' && e.by === 'agent') {
      const s = roundOf.get(e.id)
      if (s) s.edits++
    } else if (e.type === 'delete') deletedBy.set(e.id, e.by)
  }
  for (const [id, s] of roundOf) {
    if (live.has(id)) s.kept++
    else if (deletedBy.get(id) === 'agent') s.deletedByAgent++
    else s.deletedByUser++
    const files = firstFiles(ws, id)
    if (!files) continue
    s.linted++
    s.lint += lintObject(files, lint).length
  }
  const saved = readJson<{ comments: { target: { object?: string; objects?: string[] } }[] }>(
    join(ws, '.canvas', 'comments.json'),
  )
  for (const c of saved?.comments ?? []) {
    const ids = c.target.objects ?? [c.target.object ?? '']
    for (const s of new Set(ids.map((id) => roundOf.get(id)))) if (s) s.comments++
  }
  return [...scores.values()].sort((a, b) => a.at.localeCompare(b.at))
}

export function summarize(rounds: RoundScore[]) {
  const sum = (f: (r: RoundScore) => number) => rounds.reduce((a, r) => a + f(r), 0)
  const variants = sum((r) => r.variants)
  const linted = sum((r) => r.linted)
  return {
    rounds: rounds.length,
    variants,
    keptShare: variants ? sum((r) => r.kept) / variants : 0,
    /** Rounds where the user deleted some variants and kept others: the only real choices. */
    choices: rounds.filter((r) => r.kept && r.deletedByUser).length,
    lintPerObject: linted ? sum((r) => r.lint) / linted : null,
    editsPerObject: variants ? sum((r) => r.edits) / variants : 0,
    commentsPerRound: rounds.length ? sum((r) => r.comments) / rounds.length : 0,
  }
}
