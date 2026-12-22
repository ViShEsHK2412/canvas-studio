// The repo's design system (plan 17 B4): its DESIGN.md and DTCG token files from the repo root,
// read again when they change. Each re-read is compared with the last one (kept in the canvas
// folder, so a change made while the app was closed still counts): a token whose value changed
// retires the old value, and objects still using it are marked stale.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type DesignSystem, isColor, normColor, parseDesignMd } from './objects/design-system.ts'
import { mergeDesign, parseDtcg } from './objects/dtcg.ts'

export interface DesignChange {
  token: string
  was: string
  /** Absent when the token was removed. */
  now?: string
  at: string
}

interface State {
  tokens: Record<string, string>
  changes: DesignChange[]
}

const TOKEN_DIRS = [
  '',
  'tokens',
  'design-tokens',
  'design',
  'src/tokens',
  'src/design-tokens',
  'styles/tokens',
  'src/styles/tokens',
]
const MAX_FILES = 50
const MAX_BYTES = 1_000_000
const MAX_CHANGES = 50

const valueKey = (v: string) => (isColor(v) ? normColor(v) : v.trim())

export interface DesignOptions {
  root: string
  /** Shown in reports, e.g. the repo's name. */
  label: string
  /** Where the last read tokens and the changes are kept. */
  stateFile: string
  /** How often the files are looked at, at most. */
  throttleMs?: number
}

export class ProjectDesign {
  private readonly o: DesignOptions
  private checked = 0
  private stamp = ''
  private design: DesignSystem | undefined
  private files: string[] = []
  private state: State

  constructor(o: DesignOptions) {
    this.o = o
    this.state = { tokens: {}, changes: [] }
    try {
      const s = JSON.parse(readFileSync(o.stateFile, 'utf8')) as Partial<State>
      if (s.tokens && typeof s.tokens === 'object') this.state.tokens = s.tokens
      if (Array.isArray(s.changes)) this.state.changes = s.changes.slice(-MAX_CHANGES)
    } catch {}
  }

  /** DESIGN.md, then every token file, relative to the root. */
  private sources(): string[] {
    const out: string[] = []
    if (existsSync(join(this.o.root, 'DESIGN.md'))) out.push('DESIGN.md')
    const tokenDir = (d: string) => /(?:^|\/)(?:design-)?tokens$/.test(d)
    const look = (dir: string, depth: number) => {
      let names: string[]
      try {
        names = readdirSync(join(this.o.root, dir))
      } catch {
        return
      }
      for (const n of names.sort()) {
        if (out.length > MAX_FILES || n.startsWith('.') || n === 'node_modules') continue
        const rel = dir ? `${dir}/${n}` : n
        if (
          n.endsWith('.tokens.json') ||
          n.endsWith('.tokens') ||
          n === 'tokens.json' ||
          n === 'design-tokens.json' ||
          (tokenDir(dir) && n.endsWith('.json'))
        )
          out.push(rel)
        else if (depth > 0 && tokenDir(dir))
          try {
            if (statSync(join(this.o.root, rel)).isDirectory()) look(rel, depth - 1)
          } catch {}
      }
    }
    for (const d of TOKEN_DIRS) look(d, 1)
    return [...new Set(out)]
  }

  private stampOf(files: string[]) {
    const parts = [
      ...TOKEN_DIRS.map((d) => join(this.o.root, d)),
      ...files.map((f) => join(this.o.root, f)),
    ]
    return parts
      .map((p) => {
        try {
          const s = statSync(p)
          return `${p}:${s.mtimeMs}:${s.size}`
        } catch {
          return `${p}:-`
        }
      })
      .join('|')
  }

  private read(files: string[]): DesignSystem | undefined {
    const parts = files.map((f) => {
      const path = join(this.o.root, f)
      try {
        if (statSync(path).size > MAX_BYTES) return undefined
        const text = readFileSync(path, 'utf8')
        return f === 'DESIGN.md' ? parseDesignMd(text, f) : parseDtcg(JSON.parse(text), f)
      } catch {
        return undefined
      }
    })
    const used = files.filter((_, i) => parts[i])
    this.files = used
    return mergeDesign(parts, `${used.join(' + ')} (${this.o.label})`)
  }

  /** What changed since the last read, recorded and saved. */
  private compare(next: DesignSystem) {
    const now = Object.fromEntries(next.tokens)
    const before = this.state.tokens
    const at = new Date().toISOString()
    let changed = Object.keys(before).length !== Object.keys(now).length
    for (const [token, was] of Object.entries(before)) {
      const v = now[token]
      if (v === was) continue
      changed = true
      if (!was.trim()) continue
      this.state.changes.push({ token, was, ...(v !== undefined ? { now: v } : {}), at })
    }
    if (!changed && Object.keys(before).length) return
    this.state = { tokens: now, changes: this.state.changes.slice(-MAX_CHANGES) }
    try {
      writeFileSync(this.o.stateFile, JSON.stringify(this.state, null, 2))
    } catch {}
  }

  /** The design system now, read again only when its files changed. */
  current(): DesignSystem | undefined {
    const t = Date.now()
    if (this.checked && t - this.checked < (this.o.throttleMs ?? 300)) return this.design
    this.checked = t
    const files = this.sources()
    const stamp = `${files.join(',')}#${this.stampOf(files)}`
    if (stamp === this.stamp) return this.design
    this.stamp = stamp
    const next = this.read(files)
    // A design that disappeared isn't a change of every token: the record waits for it to return.
    if (next) this.compare(next)
    this.design = next && this.withRetired(next)
    return this.design
  }

  private withRetired(d: DesignSystem): DesignSystem {
    const live = new Set([...d.tokens.values()].map(valueKey))
    const retired = new Map<string, { token: string; now?: string }>()
    for (const c of this.state.changes) {
      const k = valueKey(c.was)
      if (live.has(k)) retired.delete(k)
      else retired.set(k, { token: c.token, ...(c.now !== undefined ? { now: c.now } : {}) })
    }
    return retired.size ? { ...d, retired } : d
  }

  /** The files the design was read from, relative to the root. */
  sourceFiles() {
    this.current()
    return this.files
  }

  /** Recorded changes whose old value isn't in the tokens any more, newest first. */
  changes(): DesignChange[] {
    const r = this.current()?.retired
    if (!r) return []
    return this.state.changes.filter((c) => r.has(valueKey(c.was))).reverse()
  }

  /** The retired values an object still uses: colours anywhere, other values as a token's copy. */
  stale(files: Record<string, string>): DesignChange[] {
    const list = this.changes()
    if (!list.length) return []
    const text = Object.entries(files)
      .filter(([f]) => /\.(?:css|html?)$/.test(f))
      .map(([, s]) => s)
      .join('\n')
    const colors = new Set(
      [
        ...text.matchAll(
          /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi,
        ),
      ].map((m) => normColor(m[0])),
    )
    // One mark per old value, under the token the lint suggests (the role, when an alias had it).
    const retired = this.design?.retired
    const seen = new Set<string>()
    return list.filter((c) => {
      const k = valueKey(c.was)
      if (seen.has(k) || retired?.get(k)?.token !== c.token) return false
      const esc = c.was.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const hit = isColor(c.was)
        ? colors.has(normColor(c.was))
        : new RegExp(`${c.token}\\s*:\\s*${esc}\\s*[;}]`).test(text)
      if (hit) seen.add(k)
      return hit
    })
  }
}
