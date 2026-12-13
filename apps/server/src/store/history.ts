// Version history (planning/03 §5): content-addressed blobs, numbered immutable versions per object,
// an append-only events log. Re-implements Canvi's model (ideas only; Canvi has no licence).
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic, writeJsonAtomic } from './atomic.ts'
import { type Author, StoreError } from './types.ts'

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

/** A finished version file. Anything else in a versions folder is a crash leftover. */
const VERSION_FILE = /^(\d+)\.json$/

/** Temp files writeFileAtomic leaves behind when the process dies between write and rename. */
export const ATOMIC_TMP = /\.\d+\.\d+\.tmp$/

/** Delete crash leftovers of writeFileAtomic under a folder (only our own temp names). */
export function sweepTemp(dir: string) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    try {
      if (statSync(path).isDirectory()) sweepTemp(path)
      else if (ATOMIC_TMP.test(name)) rmSync(path, { force: true })
    } catch {
      // Gone already, or held by another program: the next start tries again.
    }
  }
}

export class History {
  private seq = 0
  private lastUserVersion = new Map<string, { n: number; at: number }>()

  private readonly dir: string
  constructor(dir: string) {
    this.dir = dir
    mkdirSync(join(dir, 'blobs'), { recursive: true })
    sweepTemp(dir)
    const log = join(dir, '..', 'events.jsonl')
    if (existsSync(log)) {
      // A kill mid-append leaves half a line; drop it so the next event starts on a line of its own.
      const text = readFileSync(log, 'utf8')
      const lines = text.split('\n').filter(Boolean)
      let last: EventRecord | null = null
      while (lines.length && !last) {
        try {
          last = JSON.parse(lines.at(-1) as string) as EventRecord
        } catch {
          lines.pop()
        }
      }
      const clean = lines.length ? `${lines.join('\n')}\n` : ''
      if (clean !== text) writeFileSync(log, clean)
      this.seq = last?.seq ?? 0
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
      const n = Number(VERSION_FILE.exec(f)?.[1] ?? 0)
      if (n > max) max = n
    }
    return max
  }

  /** Whether the latest version holds exactly these files (a kill can land between a write and its version). */
  isLatest(id: string, files: Record<string, Uint8Array>): boolean {
    const n = this.latest(id)
    if (!n) return false
    const v = this.version(id, n)
    if (!v) return false
    const paths = Object.keys(files)
    return (
      paths.length === Object.keys(v.files).length &&
      paths.every((p) => v.files[p] === sha256(files[p] as Uint8Array))
    )
  }

  private version(id: string, n: number): Version | null {
    try {
      return JSON.parse(readFileSync(join(this.versionsDir(id), `${n}.json`), 'utf8')) as Version
    } catch {
      return null
    }
  }

  /** Record the object's files as a version. Returns the version number. */
  record(
    id: string,
    revision: number,
    files: Record<string, Uint8Array>,
    by: Author,
    now = Date.now(),
    /** A version that stands alone (a restore): never merged with the edits before or after it. */
    msg?: string,
  ): number {
    const map: Record<string, string> = {}
    for (const [path, data] of Object.entries(files)) map[path] = this.blob(data)
    const prev = this.lastUserVersion.get(id)
    let n: number
    if (by === 'user' && !msg && prev && now - prev.at < COALESCE_MS) n = prev.n
    else n = this.latest(id) + 1
    const version: Version = { n, revision, time: new Date(now).toISOString(), by, files: map }
    if (msg) version.msg = msg
    writeJsonAtomic(join(this.versionsDir(id), `${n}.json`), version)
    if (by === 'user' && !msg) this.lastUserVersion.set(id, { n, at: now })
    else this.lastUserVersion.delete(id)
    return n
  }

  list(id: string): Version[] {
    const dir = this.versionsDir(id)
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .map((f) => Number(VERSION_FILE.exec(f)?.[1] ?? 0))
      .filter((n) => n > 0)
      .map((n) => this.version(id, n))
      .filter((v): v is Version => v !== null)
      .sort((a, b) => a.n - b.n)
  }

  read(id: string, n: number): Record<string, Buffer> {
    const v = this.version(id, n)
    if (!v) throw new StoreError('not_found', `${id} has no version ${n}`)
    const out: Record<string, Buffer> = {}
    for (const [path, hash] of Object.entries(v.files)) {
      const blob = join(this.dir, 'blobs', hash)
      if (!existsSync(blob))
        throw new StoreError('not_found', `Version ${n} of ${id} is missing ${path} on disk`)
      out[path] = readFileSync(blob)
    }
    return out
  }

  event(e: Omit<EventRecord, 'seq' | 'time'>): EventRecord {
    const rec: EventRecord = { seq: ++this.seq, time: new Date().toISOString(), ...e }
    appendFileSync(join(this.dir, '..', 'events.jsonl'), `${JSON.stringify(rec)}\n`)
    return rec
  }
}
