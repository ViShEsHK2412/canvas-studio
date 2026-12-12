// Version history (planning/03 §5): content-addressed blobs, numbered immutable versions per object,
// an append-only events log. Re-implements Canvi's model (ideas only; Canvi has no licence).
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic, writeJsonAtomic } from './atomic.ts'
import type { Author } from './types.ts'

export interface Version {
  n: number
  revision: number
  time: string
  by: Author
  msg?: string
  files: Record<string, string> // path → sha256
}

export interface EventRecord {
  seq: number
  time: string
  by: Author
  type: 'create' | 'update' | 'delete' | 'restore' | 'move' | 'round'
  id: string
  revision?: number
}

/** User edits to the same object within this window extend the same version. */
export const COALESCE_MS = 2000

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

export class History {
  private seq = 0
  private lastUserVersion = new Map<string, { n: number; at: number }>()

  private readonly dir: string
  constructor(dir: string) {
    this.dir = dir
    mkdirSync(join(dir, 'blobs'), { recursive: true })
    const log = join(dir, '..', 'events.jsonl')
    if (existsSync(log)) {
      const lines = readFileSync(log, 'utf8').trimEnd().split('\n')
      const last = lines.at(-1)
      if (last) {
        try {
          this.seq = (JSON.parse(last) as EventRecord).seq
        } catch {
          this.seq = lines.length
        }
      }
    }
  }

  private blob(data: Uint8Array): string {
    const hash = sha256(data)
    const path = join(this.dir, 'blobs', hash)
    if (!existsSync(path)) writeFileAtomic(path, data)
    return hash
  }

  private versionsDir(id: string) {
    return join(this.dir, 'objects', id)
  }

  latest(id: string): number {
    const dir = this.versionsDir(id)
    if (!existsSync(dir)) return 0
    let max = 0
    for (const f of readdirSync(dir)) {
      const n = Number.parseInt(f, 10)
      if (n > max) max = n
    }
    return max
  }

  /** Record the object's files as a version. Returns the version number. */
  record(
    id: string,
    revision: number,
    files: Record<string, Uint8Array>,
    by: Author,
    now = Date.now(),
  ): number {
    const map: Record<string, string> = {}
    for (const [path, data] of Object.entries(files)) map[path] = this.blob(data)
    const prev = this.lastUserVersion.get(id)
    let n: number
    if (by === 'user' && prev && now - prev.at < COALESCE_MS) n = prev.n
    else n = this.latest(id) + 1
    const version: Version = { n, revision, time: new Date(now).toISOString(), by, files: map }
    writeJsonAtomic(join(this.versionsDir(id), `${n}.json`), version)
    if (by === 'user') this.lastUserVersion.set(id, { n, at: now })
    else this.lastUserVersion.delete(id)
    return n
  }

  list(id: string): Version[] {
    const dir = this.versionsDir(id)
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Version)
      .sort((a, b) => a.n - b.n)
  }

  read(id: string, n: number): Record<string, Buffer> {
    const v = JSON.parse(readFileSync(join(this.versionsDir(id), `${n}.json`), 'utf8')) as Version
    const out: Record<string, Buffer> = {}
    for (const [path, hash] of Object.entries(v.files))
      out[path] = readFileSync(join(this.dir, 'blobs', hash))
    return out
  }

  event(e: Omit<EventRecord, 'seq' | 'time'>): EventRecord {
    const rec: EventRecord = { seq: ++this.seq, time: new Date().toISOString(), ...e }
    appendFileSync(join(this.dir, '..', 'events.jsonl'), `${JSON.stringify(rec)}\n`)
    return rec
  }
}
