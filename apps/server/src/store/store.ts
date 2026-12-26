// The workspace store (planning/03): one place that reads and writes workspace.json and objects/.
// All writes are synchronous and run on the server's single thread, so they are naturally serialised.
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { renameWithRetry, writeFileAtomic, writeJsonAtomic } from './atomic.ts'
import { ATOMIC_TMP, History, sha256, sweepTemp } from './history.ts'
import {
  type Author,
  type Camera,
  checkObjectPath,
  checkRoute,
  clampViewport,
  DEFAULT_VIEWPORT,
  type Guide,
  type Layout,
  LIMITS,
  type Live,
  type Manifest,
  type ObjectView,
  type Round,
  StoreError,
  type Viewport,
  type WorkspaceFile,
  type WorkspaceView,
} from './types.ts'

export const ROW_GAP = 400
export const COL_GAP = 160
export const LABEL_SPACE = 80

const TEXT_EXT = new Set([
  ...['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md'],
  // Modules the repo's Vite renders (planning 17 D2).
  ...['.ts', '.tsx', '.jsx', '.mts'],
])

/**
 * Files that are never part of an object: our own crash leftovers and what editors and the OS drop
 * next to a file while saving (Vim's swap files and 4913 probe, JetBrains safe-write, Emacs locks,
 * Chrome's .crswap, backup~ files, Finder and Explorer metadata).
 */
export function isJunkFile(name: string): boolean {
  return (
    ATOMIC_TMP.test(name) ||
    name.endsWith('~') ||
    name === '4913' ||
    /^\..*\.sw[a-p]$/.test(name) ||
    name.startsWith('.#') ||
    name.includes('___jb_tmp___') ||
    name.includes('___jb_old___') ||
    name.endsWith('.crswap') ||
    name === '.DS_Store' ||
    name === 'Thumbs.db' ||
    name === 'desktop.ini'
  )
}

export interface Edit {
  file: string
  oldText: string
  newText: string
}

export interface NewObject {
  name: string
  /** Whole files. With `from`, they replace or add to the copied ones (null drops a copied file). */
  files?: Record<string, string | null> | undefined
  /** Copy every file of this object (assets included) on the server, then apply edits and files. */
  from?: string | undefined
  edits?: Edit[] | undefined
  viewport?: Partial<Viewport> | undefined
  /** A live screen of the repo's dev server; index.html is then only a fallback page. */
  live?: Live | undefined
  /** With `from` a live screen: its page frozen into files (planning 17 C5), copied instead. */
  base?: Record<string, string | Uint8Array> | undefined
}

export interface UpdateInput {
  baseRevision: number
  files?: Record<string, string | null> | undefined
  edits?: Edit[] | undefined
  name?: string | undefined
  viewport?: Partial<Viewport> | undefined
}

/** Applies exact-text edits on top of `current` (+ pending `next`); throws on a missing or repeated old_text. */
function applyEdits(
  current: Record<string, string>,
  next: Record<string, string | null>,
  edits: Edit[],
) {
  for (const e of edits) {
    checkObjectPath(e.file)
    const text = next[e.file] ?? current[e.file]
    if (typeof text !== 'string') throw new StoreError('edit_not_found', `No text file ${e.file}`)
    const count = e.oldText === '' ? 0 : text.split(e.oldText).length - 1
    if (count === 0)
      throw new StoreError('edit_not_found', `old_text not found in ${e.file}`, {
        file: e.file,
        count,
      })
    if (count > 1)
      throw new StoreError('edit_ambiguous', `old_text occurs ${count} times in ${e.file}`, {
        file: e.file,
        count,
      })
    next[e.file] = text.replace(e.oldText, () => e.newText)
  }
}

/** A stored live field, kept only when its route is still a valid path. */
function liveOf(v: unknown): Live | null {
  try {
    return v && typeof v === 'object' ? { route: checkRoute((v as Live).route) } : null
  } catch {
    return null
  }
}

/** A live screen's own page: what its origin serves when the dev server can't be reached. */
function livePage(route: string): string {
  const esc = route.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${esc}</title>\n</head>\n<body>\n<p>Live screen of ${esc}. It shows once the dev server runs.</p>\n</body>\n</html>\n`
}

/** The same error with a prefix saying which item of a batch it came from. */
function within(prefix: string, e: unknown): unknown {
  if (!(e instanceof StoreError) || e.message.startsWith(prefix)) return e
  return new StoreError(e.code, `${prefix}: ${e.message}`, e.detail)
}

interface UpdatePlan {
  id: string
  m: Manifest
  next: Record<string, string | null>
  changed: string[]
  name?: string
  viewport?: Partial<Viewport>
}

export type StoreEvent =
  | { type: 'objects.created'; ids: string[]; round: string; by?: 'external' }
  | { type: 'object.changed'; id: string; revision: number; files: string[]; by: Author }
  | { type: 'object.renamed'; id: string }
  | { type: 'objects.deleted'; ids: string[] }
  | { type: 'layout.changed'; ids: string[] }
  | { type: 'rounds.changed' }

const now = () => new Date().toISOString()

export class Store extends EventEmitter<{ change: [StoreEvent] }> {
  readonly objectsDir: string
  readonly canvasDir: string
  private readonly hist: History
  /** Objects whose history must still record what is on disk (found at startup). Recorded in the
   * background so a new workspace opens at once: 1,000 objects took 30 s of crash-safe writes, most
   * of it Windows closing each file. Any write to an object, and any outside read of the history,
   * records its catch-up first, so no version is ever lost. */
  private historyDue = new Map<string, { revision: number; by: Author }>()
  private historyTimer: NodeJS.Immediate | null = null
  private ws!: WorkspaceFile
  private manifests = new Map<string, Manifest>()
  /** Where objects removed outside the app sat, so a folder that comes back (git checkout) keeps its place. */
  private removedOutside = new Map<string, { layout: Layout; round: Round | undefined }>()
  readonly warnings: string[] = []

  readonly root: string
  constructor(root: string) {
    super()
    this.root = root
    this.objectsDir = join(root, 'objects')
    this.canvasDir = join(root, '.canvas')
    mkdirSync(this.objectsDir, { recursive: true })
    mkdirSync(join(this.canvasDir, 'trash'), { recursive: true })
    this.hist = new History(join(this.canvasDir, 'history'))
    this.load()
    this.drainHistory()
  }

  /** The version history, complete: anything still due is recorded first. */
  get history(): History {
    this.syncHistory()
    return this.hist
  }

  /** Record every catch-up now. */
  syncHistory() {
    for (const id of [...this.historyDue.keys()]) this.catchUp(id)
  }

  /** Record one object's catch-up if it is still due. */
  private catchUp(id: string) {
    const due = this.historyDue.get(id)
    if (!due) return
    this.historyDue.delete(id)
    if (!existsSync(join(this.objectsDir, id, 'index.html'))) return
    const files = this.readAll(id)
    if (!this.hist.isLatest(id, files)) this.hist.record(id, due.revision, files, due.by)
  }

  /** One catch-up per turn of the event loop, so requests are served in between. */
  private drainHistory() {
    if (this.historyTimer || !this.historyDue.size) return
    const step = () => {
      this.historyTimer = null
      const id = this.historyDue.keys().next().value
      if (id === undefined) return
      try {
        this.catchUp(id)
      } catch {
        // Unreadable right now (a file held open elsewhere); the next write or read retries it.
        this.historyDue.delete(id)
      }
      if (this.historyDue.size) this.historyTimer = setImmediate(step)
    }
    this.historyTimer = setImmediate(step)
  }

  /** Stop the background catch-up (tests, shutdown). What is left is recorded on the next start. */
  close() {
    if (this.historyTimer) clearImmediate(this.historyTimer)
    this.historyTimer = null
  }

  // --- loading -----------------------------------------------------------------------------

  private get wsPath() {
    return join(this.root, 'workspace.json')
  }

  private get lastGoodPath() {
    return join(this.canvasDir, 'workspace.last-good.json')
  }

  /** Parse a workspace file, or null when it is missing or not a workspace. */
  private static parseWorkspace(path: string): WorkspaceFile {
    const ws = JSON.parse(readFileSync(path, 'utf8')) as WorkspaceFile
    if (
      !ws ||
      typeof ws !== 'object' ||
      !Array.isArray(ws.rounds) ||
      typeof ws.objects !== 'object'
    )
      throw new Error('bad shape')
    return ws
  }

  /**
   * Finish what a killed process left half done: temp files from interrupted writes, and creates that
   * were staged but not moved in. A create whose commit marker was written rolls forward (every
   * folder was complete by then); one without it rolls back. Returns the round each rolled-forward
   * object belongs to.
   */
  private recover(): Map<string, Round> {
    sweepTemp(this.objectsDir)
    sweepTemp(join(this.canvasDir, 'trash'))
    for (const name of readdirSync(this.root))
      if (ATOMIC_TMP.test(name)) rmSync(join(this.root, name), { force: true })
    for (const name of existsSync(this.canvasDir) ? readdirSync(this.canvasDir) : [])
      if (ATOMIC_TMP.test(name)) rmSync(join(this.canvasDir, name), { force: true })
    const rounds = new Map<string, Round>()
    const staging = join(this.canvasDir, 'staging')
    if (!existsSync(staging)) return rounds
    for (const batch of readdirSync(staging)) {
      const dir = join(staging, batch)
      const commit = join(dir, 'commit.json')
      if (existsSync(commit)) {
        try {
          const plan = JSON.parse(readFileSync(commit, 'utf8')) as { round: Round; ids: string[] }
          for (const id of plan.ids) {
            if (existsSync(join(dir, id)) && !existsSync(join(this.objectsDir, id)))
              renameWithRetry(join(dir, id), join(this.objectsDir, id))
            rounds.set(id, plan.round)
          }
          this.warnings.push(`finished creating ${plan.ids.join(', ')} after a crash`)
        } catch (error) {
          this.warnings.push(`staging ${batch} could not be finished: ${(error as Error).message}`)
        }
      }
      rmSync(dir, { recursive: true, force: true })
    }
    return rounds
  }

  private load() {
    const recovered = this.recover()
    let ws: WorkspaceFile | null = null
    if (existsSync(this.wsPath)) {
      try {
        ws = Store.parseWorkspace(this.wsPath)
        writeJsonAtomic(this.lastGoodPath, ws)
      } catch (error) {
        const backup = `${this.wsPath}.broken-${Date.now()}`
        renameSync(this.wsPath, backup)
        try {
          ws = Store.parseWorkspace(this.lastGoodPath)
          this.warnings.push(
            `workspace.json could not be read (${(error as Error).message}); kept as ${backup} and opened the last good copy from the previous start`,
          )
        } catch {
          this.warnings.push(
            `workspace.json could not be read (${(error as Error).message}); kept as ${backup}`,
          )
          ws = null
        }
      }
    }
    this.ws = ws ?? {
      schema: 1,
      nextObject: 1,
      nextRound: 1,
      camera: { x: 80, y: 80, zoom: 0.3 },
      rounds: [],
      objects: {},
    }
    this.ws.camera ??= { x: 80, y: 80, zoom: 0.3 }

    const folders = readdirSync(this.objectsDir).filter((f) => {
      try {
        return (
          statSync(join(this.objectsDir, f)).isDirectory() &&
          /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(f)
        )
      } catch {
        return false
      }
    })
    for (const id of folders) {
      if (!existsSync(join(this.objectsDir, id, 'index.html'))) {
        this.warnings.push(`objects/${id} has no index.html; ignored`)
        continue
      }
      this.manifests.set(id, this.readManifest(id))
    }
    let changed = false
    for (const id of Object.keys(this.ws.objects)) {
      if (!this.manifests.has(id)) {
        delete this.ws.objects[id]
        this.warnings.push(`layout entry ${id} has no folder; dropped`)
        changed = true
      }
    }
    const orphans = [...this.manifests.keys()].filter((id) => !this.ws.objects[id]).sort()
    for (const id of orphans.filter((o) => recovered.has(o))) {
      // A create finished by recover(): back into the round it was made for.
      const planned = recovered.get(id) as Round
      let round = this.ws.rounds.find((r) => r.id === planned.id)
      if (!round) {
        round = planned
        this.ws.rounds.push(round)
      }
      const m = this.manifests.get(id) as Manifest
      if (m.round !== round.id) {
        m.round = round.id
        this.writeManifest(m)
      }
      this.placeInRound(id, round)
      changed = true
    }
    const lost = orphans.filter((o) => !recovered.has(o))
    if (lost.length) {
      const round = this.newRound('Found on disk')
      for (const id of lost) {
        const m = this.manifests.get(id) as Manifest
        m.round = round.id
        this.writeManifest(m)
        this.placeInRound(id, round)
      }
      changed = true
    }
    // Counters must stay ahead of every id on disk.
    for (const id of this.manifests.keys()) {
      const n = Number(/^object-(\d+)$/.exec(id)?.[1] ?? 0)
      if (n >= this.ws.nextObject) {
        this.ws.nextObject = n + 1
        changed = true
      }
    }
    for (const r of this.ws.rounds) {
      const n = Number(/^round-(\d+)$/.exec(r.id)?.[1] ?? 0)
      if (n >= this.ws.nextRound) this.ws.nextRound = n + 1
    }
    // Rounds with no objects left (after counters, so their ids are never reused).
    const used = new Set([...this.manifests.values()].map((m) => m.round))
    const kept = this.ws.rounds.filter((r) => used.has(r.id))
    if (kept.length !== this.ws.rounds.length) {
      this.ws.rounds = kept
      changed = true
    }
    if (changed || !existsSync(this.wsPath)) this.saveWorkspace()
  }

  /** Read a manifest, rebuilding it from the folder if it is missing or broken (Onlook: salvage). */
  private readManifest(id: string): Manifest {
    const path = join(this.objectsDir, id, 'manifest.json')
    const hash = this.computeHash(id)
    let m: Partial<Manifest> = {}
    try {
      m = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      this.warnings.push(`objects/${id}/manifest.json missing or unreadable; rebuilt`)
    }
    const layout = this.ws.objects[id]
    const created = typeof m.createdAt === 'string' ? m.createdAt : now()
    const fixed: Manifest = {
      schema: 1,
      id,
      name: typeof m.name === 'string' && m.name ? m.name.slice(0, LIMITS.nameLength) : id,
      round: typeof m.round === 'string' ? m.round : '',
      revision:
        Number.isInteger(m.revision) && (m.revision as number) > 0 ? (m.revision as number) : 1,
      contentHash: hash,
      viewport: clampViewport(
        m.viewport,
        layout ? { width: layout.width, height: layout.height } : DEFAULT_VIEWPORT,
      ),
      entry: 'index.html',
      createdAt: created,
      updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : created,
      createdBy: m.createdBy ?? 'external',
      lastEditBy: m.lastEditBy ?? m.createdBy ?? 'external',
      ...(liveOf(m.live) ? { live: liveOf(m.live) as Live } : {}),
    }
    // Files changed while the server was off: count it as an external edit. An empty hash is a create
    // that a crash interrupted before its hash was written, not an edit.
    if (typeof m.contentHash === 'string' && m.contentHash !== '' && m.contentHash !== hash) {
      fixed.revision += 1
      fixed.lastEditBy = 'external'
      fixed.updatedAt = now()
    }
    if (JSON.stringify(m) !== JSON.stringify(fixed)) this.writeManifest(fixed)
    // A kill can land between writing the files and recording their version: the history must always
    // end with what is on disk, or restoring "the latest version" would lose that last edit.
    this.historyDue.set(id, { revision: fixed.revision, by: fixed.lastEditBy })
    return fixed
  }

  private writeManifest(m: Manifest) {
    writeJsonAtomic(join(this.objectsDir, m.id, 'manifest.json'), m)
  }

  private saveWorkspace() {
    writeJsonAtomic(this.wsPath, this.ws)
  }

  /** Every file of an object except the manifest, by forward-slash relative path. */
  private listFiles(id: string): string[] {
    const root = join(this.objectsDir, id)
    const out: string[] = []
    const walk = (dir: string) => {
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        return // Removed while we looked (git checkout, a delete in Explorer): nothing to list.
      }
      for (const name of names) {
        if (isJunkFile(name)) continue
        const full = join(dir, name)
        let st: ReturnType<typeof statSync>
        try {
          st = statSync(full)
        } catch {
          continue
        }
        if (st.isDirectory()) walk(full)
        else if (st.isFile()) {
          const rel = relative(root, full).split(sep).join('/')
          if (rel !== 'manifest.json') out.push(rel)
        }
      }
    }
    walk(root)
    return out.sort()
  }

  private readAll(id: string): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {}
    for (const p of this.listFiles(id)) {
      try {
        out[p] = readFileSync(join(this.objectsDir, id, ...p.split('/')))
      } catch {
        // Deleted between the listing and the read; the watcher reports the delete next.
      }
    }
    return out
  }

  computeHash(id: string): string {
    const parts = Object.entries(this.readAll(id)).map(([p, d]) => `${p}\0${sha256(d)}`)
    return sha256(parts.sort().join('\n'))
  }

  // --- reading -----------------------------------------------------------------------------

  has(id: string) {
    return this.manifests.has(id)
  }

  manifest(id: string): Manifest {
    const m = this.manifests.get(id)
    if (!m) throw new StoreError('not_found', `No object ${id}`, { nearest: this.nearest(id) })
    return m
  }

  private nearest(q: string): string[] {
    const ql = q.toLowerCase()
    return [...this.manifests.values()]
      .filter((m) => m.id.includes(ql) || m.name.toLowerCase().includes(ql))
      .slice(0, 5)
      .map((m) => m.id)
  }

  view(): WorkspaceView {
    const objects: ObjectView[] = []
    for (const [id, layout] of Object.entries(this.ws.objects)) {
      const m = this.manifests.get(id)
      if (!m) continue
      objects.push({
        id,
        ...layout,
        name: m.name,
        round: m.round,
        revision: m.revision,
        contentHash: m.contentHash,
        viewport: m.viewport,
        updatedAt: m.updatedAt,
        lastEditBy: m.lastEditBy,
        ...(m.live ? { live: m.live } : {}),
      })
    }
    return { camera: this.ws.camera, guides: this.ws.guides ?? [], rounds: this.ws.rounds, objects }
  }

  objectView(id: string): ObjectView {
    const v = this.view().objects.find((o) => o.id === id)
    if (!v) throw new StoreError('not_found', `No object ${id}`)
    return v
  }

  /** Text files with content, other files listed by path only. */
  readObject(id: string): { manifest: Manifest; files: Record<string, string>; assets: string[] } {
    const manifest = this.manifest(id)
    const files: Record<string, string> = {}
    const assets: string[] = []
    for (const p of this.listFiles(id)) {
      if (!TEXT_EXT.has(extname(p).toLowerCase())) assets.push(p)
      else {
        try {
          files[p] = readFileSync(join(this.objectsDir, id, ...p.split('/')), 'utf8')
        } catch {
          // Deleted between the listing and the read.
        }
      }
    }
    return { manifest, files, assets }
  }

  // --- placement ---------------------------------------------------------------------------

  private bottom(): number {
    let b = -Infinity
    for (const l of Object.values(this.ws.objects)) b = Math.max(b, l.y + l.height)
    for (const r of this.ws.rounds) b = Math.max(b, r.origin.y + LABEL_SPACE)
    return b
  }

  private newRound(
    name: string,
    prompt?: string,
    must: string[] = [],
    place?: { branch?: string; worktree?: string },
  ): Round {
    const id = `round-${String(this.ws.nextRound++).padStart(3, '0')}`
    const b = this.bottom()
    const round: Round = {
      id,
      name: name.slice(0, LIMITS.nameLength) || id,
      createdAt: now(),
      origin: { x: 0, y: b === -Infinity ? 0 : b + ROW_GAP },
      collapsed: false,
    }
    if (prompt) round.prompt = prompt.slice(0, 2000)
    if (must.length) round.brief = { must }
    if (place?.branch) round.branch = place.branch
    if (place?.worktree) round.worktree = place.worktree
    this.ws.rounds.push(round)
    return round
  }

  private nextZ(): number {
    let z = 0
    for (const l of Object.values(this.ws.objects)) z = Math.max(z, l.z)
    return z + 1
  }

  private placeInRound(id: string, round: Round) {
    const m = this.manifests.get(id) as Manifest
    const rowY = round.origin.y + LABEL_SPACE
    let x = round.origin.x
    for (const [oid, l] of Object.entries(this.ws.objects)) {
      if (this.manifests.get(oid)?.round === round.id && l.y === rowY)
        x = Math.max(x, l.x + l.width + COL_GAP)
    }
    this.ws.objects[id] = {
      x,
      y: rowY,
      width: m.viewport.width,
      height: m.viewport.height,
      z: this.nextZ(),
      hidden: false,
    }
  }

  // --- writing -----------------------------------------------------------------------------

  private validateFiles(files: Record<string, string>, requireIndex: boolean) {
    const entries = Object.entries(files)
    if (entries.length > LIMITS.files)
      throw new StoreError('invalid', `Too many files (max ${LIMITS.files})`)
    for (const [p, text] of entries) {
      checkObjectPath(p)
      if (typeof text !== 'string') throw new StoreError('invalid', `File ${p} must be text`)
      if (Buffer.byteLength(text) > LIMITS.fileBytes)
        throw new StoreError('invalid', `File ${p} is larger than 2 MB`)
    }
    if (requireIndex && typeof files['index.html'] !== 'string')
      throw new StoreError('invalid', 'Every object needs index.html')
  }

  /** One new object's files: written out, or copied from `from` with edits and overrides on top. */
  private buildNew(o: NewObject): {
    files: Record<string, string | Uint8Array>
    viewport?: Viewport
    live?: Live
  } {
    if (typeof o.name !== 'string' || !o.name.trim())
      throw new StoreError('invalid', 'Every object needs a name')
    const live = o.live ? { route: checkRoute(o.live.route) } : undefined
    if (!o.from) {
      if (o.edits?.length) throw new StoreError('invalid', 'edits need from: <object id> to copy')
      const files = Object.fromEntries(
        Object.entries(o.files ?? {}).filter(([, t]) => t !== null),
      ) as Record<string, string>
      if (live && files['index.html'] === undefined) files['index.html'] = livePage(live.route)
      this.validateFiles(files, true)
      return { files, ...(live ? { live } : {}) }
    }
    this.catchUp(o.from)
    const source = this.manifest(o.from)
    const text = o.base
      ? (Object.fromEntries(
          Object.entries(o.base).filter(([p, d]) => typeof d === 'string' && p),
        ) as Record<string, string>)
      : this.readObject(o.from).files
    const next: Record<string, string | null> = {}
    applyEdits(text, next, o.edits ?? [])
    for (const [p, t] of Object.entries(o.files ?? {})) {
      checkObjectPath(p)
      next[p] = t
    }
    const files: Record<string, string | Uint8Array> = { ...(o.base ?? this.readAll(o.from)) }
    for (const [p, t] of Object.entries(next)) {
      if (t === null) delete files[p]
      else files[p] = t
    }
    const texts = Object.fromEntries(Object.entries(next).filter(([, t]) => t !== null)) as Record<
      string,
      string
    >
    this.validateFiles(texts, false)
    if (!(files['index.html'] !== undefined))
      throw new StoreError('invalid', 'Every object needs index.html')
    if (Object.keys(files).length > LIMITS.files)
      throw new StoreError('invalid', `Too many files (max ${LIMITS.files})`)
    // A frozen copy is a normal object: it never asks the dev server again.
    const kept = live ?? (o.base ? undefined : source.live)
    return { files, viewport: source.viewport, ...(kept ? { live: kept } : {}) }
  }

  /** Create one or more objects, all or nothing (planning/04 create_objects). */
  createObjects(
    input: {
      round:
        | {
            name: string
            prompt?: string | undefined
            brief?: { must: string[] } | undefined
            /** Set by the server from the session's folder, never by the agent. */
            place?: { branch?: string; worktree?: string } | undefined
          }
        | { id: string }
      objects: NewObject[]
    },
    by: Author,
  ) {
    if (!Array.isArray(input.objects) || input.objects.length === 0)
      throw new StoreError('invalid', 'objects must be a non-empty array')
    if (input.objects.length > 50) throw new StoreError('invalid', 'At most 50 objects per call')
    // Each object's full content (text and binary), built and checked before anything is written.
    const contents = input.objects.map((o, i) => {
      try {
        return this.buildNew(o)
      } catch (e) {
        throw within(`objects[${i}]`, e)
      }
    })
    let round: Round
    if ('id' in input.round) {
      const found = this.ws.rounds.find((r) => r.id === (input.round as { id: string }).id)
      if (!found)
        throw new StoreError('not_found', `No round ${(input.round as { id: string }).id}`)
      round = found
    } else {
      if (typeof input.round.name !== 'string' || !input.round.name.trim())
        throw new StoreError('invalid', 'round.name is required')
      round = this.newRound(
        input.round.name.trim(),
        input.round.prompt,
        input.round.brief?.must.map((m) => m.trim()).filter(Boolean),
        input.round.place,
      )
    }
    // Stage every folder first, then move them in, so a failure leaves nothing behind.
    const staging = join(this.canvasDir, 'staging', String(Date.now()))
    const ids: string[] = []
    const t = now()
    try {
      for (const [i, o] of input.objects.entries()) {
        const id = `object-${String(this.ws.nextObject++).padStart(3, '0')}`
        ids.push(id)
        const dir = join(staging, id)
        for (const [p, data] of Object.entries(contents[i]?.files ?? {}))
          writeFileAtomic(join(dir, ...p.split('/')), data)
        const manifest: Manifest = {
          schema: 1,
          id,
          name: o.name.trim().slice(0, LIMITS.nameLength),
          round: round.id,
          revision: 1,
          contentHash: '',
          viewport: clampViewport(o.viewport, contents[i]?.viewport ?? DEFAULT_VIEWPORT),
          entry: 'index.html',
          createdAt: t,
          updatedAt: t,
          createdBy: by,
          lastEditBy: by,
          ...(contents[i]?.live ? { live: contents[i]?.live as Live } : {}),
        }
        writeJsonAtomic(join(dir, 'manifest.json'), manifest)
      }
      // Commit point: every folder is complete. A kill after this rolls forward on the next start.
      writeJsonAtomic(join(staging, 'commit.json'), { round, ids })
      for (const id of ids) renameWithRetry(join(staging, id), join(this.objectsDir, id))
    } catch (error) {
      for (const id of ids) rmSync(join(this.objectsDir, id), { recursive: true, force: true })
      rmSync(staging, { recursive: true, force: true })
      throw error
    }
    rmSync(staging, { recursive: true, force: true })
    for (const id of ids) {
      const m = JSON.parse(
        readFileSync(join(this.objectsDir, id, 'manifest.json'), 'utf8'),
      ) as Manifest
      m.contentHash = this.computeHash(id)
      this.writeManifest(m)
      this.manifests.set(id, m)
      this.placeInRound(id, round)
      this.hist.record(id, 1, this.readAll(id), by)
      this.hist.event({ by, type: 'create', id, revision: 1 })
    }
    this.saveWorkspace()
    this.emit('change', { type: 'objects.created', ids, round: round.id })
    return { round: round.id, ids }
  }

  /** Revision-checked update (planning/04 §3). Edits are exact replacements; all apply or none. */
  updateObject(id: string, input: UpdateInput, by: Author) {
    return this.commitUpdate(this.prepareUpdate(id, input), by)
  }

  /**
   * Up to 25 objects in one change, all or nothing: every object is checked (revision, edits,
   * limits) before any file is written.
   */
  updateObjects(items: (UpdateInput & { id: string })[], by: Author) {
    if (!Array.isArray(items) || items.length === 0)
      throw new StoreError('invalid', 'updates must be a non-empty array')
    if (items.length > 25) throw new StoreError('invalid', 'At most 25 objects per call')
    const ids = items.map((u) => u.id)
    const twice = ids.find((id, i) => ids.indexOf(id) !== i)
    if (twice)
      throw new StoreError('invalid', `${twice} appears twice; merge its changes into one item`)
    const plans = items.map((u) => {
      try {
        return this.prepareUpdate(u.id, u)
      } catch (e) {
        throw within(u.id, e)
      }
    })
    return plans.map((p) => ({ id: p.id, ...this.commitUpdate(p, by) }))
  }

  private prepareUpdate(id: string, input: UpdateInput): UpdatePlan {
    this.catchUp(id)
    const m = this.manifest(id)
    if (input.baseRevision !== m.revision) {
      throw new StoreError(
        'conflict',
        `${id} is at revision ${m.revision}, not ${input.baseRevision}`,
        { revision: m.revision, files: this.readObject(id).files },
      )
    }
    const current = this.readObject(id).files
    const next: Record<string, string | null> = {}
    applyEdits(current, next, input.edits ?? [])
    for (const [p, text] of Object.entries(input.files ?? {})) {
      checkObjectPath(p)
      if (text === null && p === 'index.html')
        throw new StoreError('invalid', 'index.html cannot be deleted')
      next[p] = text
    }
    const writes = Object.fromEntries(Object.entries(next).filter(([, t]) => t !== null)) as Record<
      string,
      string
    >
    this.validateFiles(writes, false)
    const changed = Object.keys(next).filter((p) => next[p] !== (current[p] ?? null))
    const plan: UpdatePlan = { id, m, next, changed }
    if (typeof input.name === 'string') plan.name = input.name
    if (input.viewport) plan.viewport = input.viewport
    return plan
  }

  private commitUpdate({ id, m, next, changed, name, viewport }: UpdatePlan, by: Author) {
    let renamed = false
    if (typeof name === 'string' && name.trim() && name.trim() !== m.name) {
      m.name = name.trim().slice(0, LIMITS.nameLength)
      renamed = true
    }
    if (viewport) {
      m.viewport = clampViewport(viewport, m.viewport)
      const l = this.ws.objects[id]
      if (l) {
        l.width = m.viewport.width
        l.height = m.viewport.height
      }
    }
    for (const p of changed) {
      const path = join(this.objectsDir, id, ...p.split('/'))
      const t = next[p]
      if (t === null) rmSync(path, { force: true })
      else writeFileAtomic(path, t as string)
    }
    if (changed.length) {
      m.revision += 1
      m.contentHash = this.computeHash(id)
      m.updatedAt = now()
      m.lastEditBy = by
      this.hist.record(id, m.revision, this.readAll(id), by)
      this.hist.event({ by, type: 'update', id, revision: m.revision })
    }
    this.writeManifest(m)
    if (viewport) this.saveWorkspace()
    if (changed.length)
      this.emit('change', { type: 'object.changed', id, revision: m.revision, files: changed, by })
    else if (renamed || viewport) this.emit('change', { type: 'object.renamed', id })
    return { revision: m.revision, changed }
  }

  /**
   * Bring back version `n` of an object as a new revision (planning/03 §5: history only grows).
   * Revision-checked like any edit, so it never silently overwrites a newer one.
   */
  restoreVersion(id: string, n: number, baseRevision: number, by: Author) {
    this.catchUp(id)
    const m = this.manifest(id)
    if (baseRevision !== m.revision)
      throw new StoreError('conflict', `${id} is at revision ${m.revision}, not ${baseRevision}`, {
        revision: m.revision,
        files: this.readObject(id).files,
      })
    const target = this.hist.read(id, n)
    const current = this.readAll(id)
    const changed = [
      ...Object.keys(current).filter((p) => !(p in target)),
      ...Object.keys(target).filter(
        (p) =>
          !(p in current) || !Buffer.from(current[p] as Uint8Array).equals(target[p] as Buffer),
      ),
    ]
    if (!changed.length) return { revision: m.revision, changed, version: this.hist.latest(id) }
    for (const p of changed) {
      const path = join(this.objectsDir, id, ...p.split('/'))
      const data = target[p]
      if (data) writeFileAtomic(path, data)
      else rmSync(path, { force: true })
    }
    m.revision += 1
    m.contentHash = this.computeHash(id)
    m.updatedAt = now()
    m.lastEditBy = by
    this.writeManifest(m)
    const version = this.hist.record(
      id,
      m.revision,
      this.readAll(id),
      by,
      Date.now(),
      `Restored from version ${n}`,
    )
    this.hist.event({ by, type: 'update', id, revision: m.revision })
    this.emit('change', { type: 'object.changed', id, revision: m.revision, files: changed, by })
    return { revision: m.revision, changed, version }
  }

  /** The watcher saw files change on disk. Returns the change if the content really differs. */
  /** `files`: changed paths relative to the object folder, when known (the app hot-swaps CSS-only changes). */
  externalChange(id: string, files: string[] = []) {
    // The files on disk already changed: the old state is gone, and the edit below records the new one.
    this.historyDue.delete(id)
    if (!existsSync(join(this.objectsDir, id, 'index.html'))) {
      // Folder (or its index.html) removed outside the app: forget it; history keeps its versions.
      if (!existsSync(join(this.objectsDir, id)) && this.manifests.has(id)) {
        const layout = this.ws.objects[id]
        if (layout)
          this.removedOutside.set(id, {
            layout,
            round: this.ws.rounds.find((r) => r.id === this.manifests.get(id)?.round),
          })
        this.manifests.delete(id)
        delete this.ws.objects[id]
        this.saveWorkspace()
        this.hist.event({ by: 'external', type: 'delete', id })
        this.emit('change', { type: 'objects.deleted', ids: [id] })
      }
      return null
    }
    if (!this.manifests.has(id)) {
      // A new folder appeared (copied in by hand or by an agent writing files directly).
      this.manifests.set(id, this.readManifest(id))
      const m = this.manifests.get(id) as Manifest
      const before = this.removedOutside.get(id)
      this.removedOutside.delete(id)
      let round = before?.round
      if (round && !this.ws.rounds.some((r) => r.id === (round as Round).id))
        this.ws.rounds.push(round)
      round ??=
        this.ws.rounds.find((r) => r.name === 'Found on disk') ?? this.newRound('Found on disk')
      if (m.round !== round.id) {
        m.round = round.id
        this.writeManifest(m)
      }
      if (before) this.ws.objects[id] = before.layout
      else this.placeInRound(id, round)
      this.saveWorkspace()
      if (before) this.emit('change', { type: 'rounds.changed' })
      this.emit('change', { type: 'objects.created', ids: [id], round: round.id, by: 'external' })
      return { id, revision: m.revision }
    }
    const m = this.manifest(id)
    const hash = this.computeHash(id)
    if (hash === m.contentHash) return null
    m.contentHash = hash
    m.revision += 1
    m.updatedAt = now()
    m.lastEditBy = 'external'
    this.writeManifest(m)
    this.hist.record(id, m.revision, this.readAll(id), 'external')
    this.hist.event({ by: 'external', type: 'update', id, revision: m.revision })
    this.emit('change', {
      type: 'object.changed',
      id,
      revision: m.revision,
      files: files.filter((f) => f !== 'manifest.json'),
      by: 'external',
    })
    return { id, revision: m.revision }
  }

  setLayout(
    moves: {
      id: string
      x?: number | undefined
      y?: number | undefined
      width?: number | undefined
      height?: number | undefined
    }[],
    by: Author,
  ) {
    const ids: string[] = []
    for (const mv of moves) {
      const l = this.ws.objects[mv.id]
      if (!l) throw new StoreError('not_found', `No object ${mv.id}`)
      const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
      if (num(mv.x)) l.x = Math.round(mv.x as number)
      if (num(mv.y)) l.y = Math.round(mv.y as number)
      if (num(mv.width) || num(mv.height)) {
        const m = this.manifest(mv.id)
        m.viewport = clampViewport(
          { width: mv.width ?? l.width, height: mv.height ?? l.height },
          m.viewport,
        )
        l.width = m.viewport.width
        l.height = m.viewport.height
        this.writeManifest(m)
      }
      ids.push(mv.id)
    }
    this.saveWorkspace()
    for (const id of ids) this.hist.event({ by, type: 'move', id })
    this.emit('change', { type: 'layout.changed', ids })
  }

  reflowRound(roundId: string, by: Author) {
    const round = this.ws.rounds.find((r) => r.id === roundId)
    if (!round) throw new StoreError('not_found', `No round ${roundId}`)
    const members = Object.keys(this.ws.objects)
      .filter((id) => this.manifests.get(id)?.round === roundId)
      .sort()
    let x = round.origin.x
    for (const id of members) {
      const l = this.ws.objects[id] as Layout
      l.x = x
      l.y = round.origin.y + LABEL_SPACE
      x += l.width + COL_GAP
    }
    this.saveWorkspace()
    this.hist.event({ by, type: 'round', id: roundId })
    this.emit('change', { type: 'layout.changed', ids: members })
  }

  updateRound(roundId: string, patch: { name?: string; collapsed?: boolean }) {
    const round = this.ws.rounds.find((r) => r.id === roundId)
    if (!round) throw new StoreError('not_found', `No round ${roundId}`)
    if (typeof patch.name === 'string' && patch.name.trim())
      round.name = patch.name.trim().slice(0, LIMITS.nameLength)
    if (typeof patch.collapsed === 'boolean') round.collapsed = patch.collapsed
    this.saveWorkspace()
    this.emit('change', { type: 'rounds.changed' })
  }

  setCamera(c: Camera) {
    if (
      ![c.x, c.y, c.zoom].every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      c.zoom <= 0
    )
      throw new StoreError('invalid', 'Bad camera')
    this.ws.camera = { x: c.x, y: c.y, zoom: c.zoom }
    this.saveWorkspace()
  }

  /** Replace the canvas's ruler guides (the app sends the whole list after each gesture). */
  setGuides(list: unknown) {
    if (!Array.isArray(list) || list.length > LIMITS.guides)
      throw new StoreError('invalid', 'Bad guides')
    const seen = new Set<string>()
    const guides: Guide[] = []
    for (const g of list as Record<string, unknown>[]) {
      if (
        !g ||
        typeof g.id !== 'string' ||
        !/^[a-z0-9]{1,16}$/i.test(g.id) ||
        seen.has(g.id) ||
        (g.axis !== 'x' && g.axis !== 'y') ||
        typeof g.pos !== 'number' ||
        !Number.isFinite(g.pos) ||
        Math.abs(g.pos) > 1e7
      )
        throw new StoreError('invalid', 'Bad guide')
      seen.add(g.id)
      guides.push({
        id: g.id,
        axis: g.axis,
        pos: g.pos,
        ...(g.pinned === true ? { pinned: true } : {}),
        ...(g.locked === true ? { locked: true } : {}),
      })
    }
    if (guides.length) this.ws.guides = guides
    else delete this.ws.guides
    this.saveWorkspace()
  }

  /** Move objects to .canvas/trash (restorable); nothing is destroyed. */
  deleteObjects(ids: string[], by: Author) {
    for (const id of ids) this.manifest(id)
    const at = Date.now()
    mkdirSync(join(this.canvasDir, 'trash'), { recursive: true })
    for (const id of ids) {
      this.catchUp(id)
      const layout = this.ws.objects[id]
      const round = this.ws.rounds.find((r) => r.id === this.manifests.get(id)?.round)
      renameWithRetry(join(this.objectsDir, id), join(this.canvasDir, 'trash', `${id}-${at}`))
      // Where it was, so restoreObjects can put it back exactly.
      writeJsonAtomic(join(this.canvasDir, 'trash', `${id}-${at}.json`), { layout, round })
      this.manifests.delete(id)
      delete this.ws.objects[id]
      this.hist.event({ by, type: 'delete', id })
    }
    // A round left with no objects would be a stray label on the canvas.
    const used = new Set([...this.manifests.values()].map((m) => m.round))
    const before = this.ws.rounds.length
    this.ws.rounds = this.ws.rounds.filter((r) => used.has(r.id))
    this.saveWorkspace()
    this.emit('change', { type: 'objects.deleted', ids })
    if (this.ws.rounds.length !== before) this.emit('change', { type: 'rounds.changed' })
    return { trashed: ids }
  }

  /** Put the most recently trashed copy of each object back where it was. */
  restoreObjects(ids: string[], by: Author) {
    const trash = join(this.canvasDir, 'trash')
    const names = existsSync(trash) ? readdirSync(trash) : []
    const restored: string[] = []
    for (const id of ids) {
      if (this.manifests.has(id) || existsSync(join(this.objectsDir, id))) continue
      const latest = names
        .filter((n) => n.startsWith(`${id}-`) && !n.endsWith('.json'))
        .sort((a, b) => Number(b.slice(id.length + 1)) - Number(a.slice(id.length + 1)))[0]
      if (!latest) continue
      const metaFile = join(trash, `${latest}.json`)
      const meta = existsSync(metaFile)
        ? (JSON.parse(readFileSync(metaFile, 'utf8')) as {
            layout?: Layout
            round?: Round
          })
        : {}
      renameWithRetry(join(trash, latest), join(this.objectsDir, id))
      rmSync(metaFile, { force: true })
      this.manifests.set(id, this.readManifest(id))
      const m = this.manifests.get(id) as Manifest
      let round = this.ws.rounds.find((r) => r.id === m.round)
      if (!round && meta.round?.id === m.round) {
        round = meta.round
        this.ws.rounds.push(round)
      }
      if (!round) {
        round = this.newRound('Restored')
        m.round = round.id
        this.writeManifest(m)
      }
      if (meta.layout) this.ws.objects[id] = meta.layout
      else this.placeInRound(id, round)
      this.hist.event({ by, type: 'restore', id })
      restored.push(id)
    }
    if (!restored.length) return { restored }
    this.saveWorkspace()
    const round = this.manifests.get(restored[0] as string)?.round as string
    this.emit('change', { type: 'objects.created', ids: restored, round })
    this.emit('change', { type: 'rounds.changed' })
    return { restored }
  }
}
