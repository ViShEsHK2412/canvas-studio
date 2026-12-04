import { createHash } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { Doc, Engine } from '@canvas/ops'
import {
  Author,
  CanvasFile,
  type CanvasNode,
  describeError,
  dropInvalidRuns,
  FORMAT_VERSION,
  FrameFile,
  migrate,
  Op,
  stableStringify,
  type Transaction,
  upgradeTextRuns,
} from '@canvas/schema'
import writeFileAtomic from 'write-file-atomic'
import { z } from 'zod'
import type { ProjectPaths } from './project.ts'

const CANVAS = ':canvas'

const JournalEntry = z.strictObject({
  rev: z.number().int().positive(),
  id: z.string(),
  author: Author,
  label: z.string(),
  ops: z.array(Op),
  time: z.number(),
})
type JournalEntry = z.infer<typeof JournalEntry>

const Checkpoint = z.strictObject({ rev: z.number().int().min(0) })

export const sha = (text: string) => createHash('sha256').update(text).digest('hex')

export function frameFilePath(paths: ProjectPaths, frameId: string): string {
  return join(paths.framesDir, `${frameId}.json`)
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

export class LoadError extends Error {
  override name = 'LoadError'
}

export interface LoadResult {
  engine: Engine
  warnings: string[]
  replayed: number
  /** Some files were written in an older format; save every file again so disk holds the new one. */
  upgraded: boolean
}

const versionOf = (data: unknown) =>
  typeof data === 'object' && data !== null
    ? (data as { formatVersion?: unknown }).formatVersion
    : 0

/**
 * Journal lines carry no format version, and one written before 2g can hold old-style text run
 * styles in a create or update op. Upgrade them the same way the v1 → v2 file migration does, so
 * replay doesn't stop at the first such entry (which would lose every later entry).
 */
function upgradeJournalLine(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { ops?: unknown }).ops)) {
    return raw
  }
  const entry = raw as { ops: unknown[] }
  const ops = entry.ops.map((op) => {
    if (typeof op !== 'object' || op === null) return op
    const o = op as Record<string, unknown>
    const node = o.node as Record<string, unknown> | undefined
    if (o.op === 'create' && node && typeof node === 'object' && node.text !== undefined) {
      const size = (node.font as { size?: unknown } | undefined)?.size
      const text = upgradeTextRuns(node.text, typeof size === 'number' ? size : undefined)
      return { ...o, node: { ...node, text } }
    }
    const set = o.set as Record<string, unknown> | undefined
    if (o.op === 'update' && set && typeof set === 'object' && set.text !== undefined) {
      return { ...o, set: { ...set, text: upgradeTextRuns(set.text) } }
    }
    return op
  })
  return { ...entry, ops }
}

/**
 * Load the project: files → document, then replay journal entries newer than the checkpoint.
 * Recoverable damage (torn last journal line, orphan frame files) becomes a warning;
 * anything that would require guessing is a LoadError and nothing is modified.
 */
/** Move an unusable file aside (never delete user data) so the project can still open. */
export function quarantine(paths: ProjectPaths, path: string): string {
  mkdirSync(paths.rejectedDir, { recursive: true })
  const target = join(paths.rejectedDir, `${basename(path, '.json')}.${Date.now()}.json`)
  renameSync(path, target)
  return target
}

export function loadProject(paths: ProjectPaths): LoadResult {
  const warnings: string[] = []
  let upgraded = false
  let canvas: CanvasFile
  try {
    const raw = readJson(paths.canvasFile)
    if (versionOf(raw) !== FORMAT_VERSION) upgraded = true
    canvas = CanvasFile.parse(migrate(raw))
  } catch (error) {
    throw new LoadError(`${paths.canvasFile}: ${describeError(error)}`)
  }

  const pageChildren = new Map<string, string>()
  for (const page of canvas.pages) for (const id of page.children) pageChildren.set(id, page.id)

  const nodes: CanvasNode[] = []
  const loadedFrames = new Set<string>()
  for (const file of readdirSync(paths.framesDir)) {
    if (!file.endsWith('.json')) continue
    const path = join(paths.framesDir, file)
    let frame: FrameFile
    try {
      const raw = readJson(path)
      if (versionOf(raw) !== FORMAT_VERSION) upgraded = true
      // Drop a run that still fails RunStyle (with a warning) instead of quarantining the frame.
      const { data, dropped } = dropInvalidRuns(migrate(raw))
      if (dropped.length > 0) {
        upgraded = true
        // Keep the original beside the quarantined files: the next save rewrites this one.
        mkdirSync(paths.rejectedDir, { recursive: true })
        const copy = join(paths.rejectedDir, `${basename(file, '.json')}.${Date.now()}.json`)
        copyFileSync(path, copy)
        warnings.push(...dropped.map((d) => `${file}: ${d}; original copied to ${copy}`))
      }
      frame = FrameFile.parse(data)
      const root = frame.nodes[0] as CanvasNode
      if (
        root.id !== frame.frameId ||
        root.type !== 'frame' ||
        basename(file, '.json') !== frame.frameId
      ) {
        throw new Error('frameId, file name and first node must match')
      }
    } catch (error) {
      const moved = quarantine(paths, path)
      warnings.push(`${file} is unreadable (${describeError(error)}); moved to ${moved}`)
      continue
    }
    const root = frame.nodes[0] as CanvasNode
    if (pageChildren.get(frame.frameId) !== root.parentId) {
      warnings.push(`${file}: not listed on its page; skipped (file kept)`)
      continue
    }
    loadedFrames.add(frame.frameId)
    nodes.push(...frame.nodes)
  }

  const pages = canvas.pages.map((page) => {
    const missing = page.children.filter((id) => !loadedFrames.has(id))
    if (missing.length === 0) return page
    warnings.push(`page "${page.name}": frames ${missing.join(', ')} have no file; removed`)
    return { ...page, children: page.children.filter((id) => loadedFrames.has(id)) }
  })

  let doc: Doc
  try {
    doc = Doc.fromNodes([...pages, ...nodes])
  } catch (error) {
    throw new LoadError(`project structure is invalid: ${describeError(error)}`)
  }

  const lines = existsSync(paths.journal) ? readFileSync(paths.journal, 'utf8').split('\n') : []
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()

  let checkpointRev = 0
  const parsedCheckpoint = existsSync(paths.checkpoint)
    ? Checkpoint.safeParse(readJsonSafe(paths.checkpoint))
    : null
  if (parsedCheckpoint?.success) {
    checkpointRev = parsedCheckpoint.data.rev
  } else {
    // No usable checkpoint: the journal only holds entries newer than the files, so start
    // replay at its first entry instead of discarding it.
    const first = JournalEntry.safeParse(upgradeJournalLine(readLineSafe(lines[0])))
    if (first.success) checkpointRev = first.data.rev - 1
    if (parsedCheckpoint) warnings.push('checkpoint.json unreadable; replaying the whole journal')
  }

  const engine = new Engine(doc, checkpointRev)
  let replayed = 0
  for (let i = 0; i < lines.length; i++) {
    let entry: JournalEntry
    try {
      entry = JournalEntry.parse(upgradeJournalLine(JSON.parse(lines[i] as string)))
    } catch {
      warnings.push(
        i === lines.length - 1
          ? 'journal: ignored a partly written last entry (crash during save)'
          : `journal: entry ${i + 1} is corrupt; stopped replay there`,
      )
      break
    }
    if (entry.rev <= engine.rev) continue
    if (entry.rev !== engine.rev + 1) {
      warnings.push(`journal: gap before rev ${entry.rev}; stopped replay`)
      break
    }
    try {
      engine.commit({ ...entry, recordHistory: false })
      replayed++
    } catch (error) {
      warnings.push(
        `journal: rev ${entry.rev} could not be applied (${describeError(error)}); stopped replay`,
      )
      break
    }
  }
  return { engine, warnings, replayed, upgraded }
}

function readJsonSafe(path: string): unknown {
  try {
    return readJson(path)
  } catch {
    return null
  }
}

function readLineSafe(line: string | undefined): unknown {
  try {
    return line === undefined ? null : JSON.parse(line)
  } catch {
    return null
  }
}

export type PersistState = 'clean' | 'dirty' | 'error'

export interface PersistenceOptions {
  flushDelayMs?: number
  onError?: (error: Error) => void
  onState?: (state: PersistState) => void
  /**
   * Called synchronously before a file is overwritten when the disk holds content this process
   * hasn't seen (an agent or editor wrote it and the watcher hasn't caught up). It must merge that
   * content into the document so the write that follows doesn't erase it.
   */
  onUnseenChange?: (path: string, base: string | null, theirs: string | null) => void
}

/**
 * Journal-first persistence.
 *
 *   clean ──commit──▶ dirty ──flush ok──▶ clean
 *                       │  ▲
 *                 flush fails│ retry with backoff
 *                       ▼  │
 *                      error
 *
 * Every transaction is appended to journal.jsonl and fsynced before anyone is told about it.
 * Frame files are rewritten atomically on a debounce; then a checkpoint records the revision
 * they reflect and the journal is compacted.
 */
export class Persistence {
  state: PersistState = 'clean'
  private readonly dirty = new Set<string>()
  private readonly frameIndex = new Map<string, string>()
  /** Last content this process wrote or accepted for each path; `null` = known to be absent. */
  private readonly known = new Map<string, string | null>()
  private pending = 0
  private journalFd: number | null
  private timer: NodeJS.Timeout | null = null
  private failures = 0
  private closed = false
  private flushing = false
  private readonly paths: ProjectPaths
  private readonly engine: Engine
  private readonly options: Required<PersistenceOptions>

  constructor(paths: ProjectPaths, engine: Engine, options: PersistenceOptions = {}) {
    this.paths = paths
    this.engine = engine
    this.options = {
      flushDelayMs: options.flushDelayMs ?? 250,
      onError: options.onError ?? (() => {}),
      onState: options.onState ?? (() => {}),
      onUnseenChange: options.onUnseenChange ?? (() => {}),
    }
    for (const page of engine.doc.pages()) {
      this.frameIndex.set(page.id, CANVAS)
      for (const frameId of page.children) this.indexSubtree(frameId)
    }
    this.remember(paths.canvasFile)
    for (const frameId of new Set(this.frameIndex.values())) {
      if (frameId !== CANVAS) this.remember(frameFilePath(paths, frameId))
    }
    this.journalFd = openSync(paths.journal, 'a')
    engine.setDurability((tx, touched) => this.record(tx, touched))
  }

  /** Runs inside every commit, before it is published. Throwing aborts the commit. */
  private record(tx: Transaction, touched: Set<string>): void {
    if (this.closed || this.journalFd === null) throw new Error('saving is closed')
    const entry: JournalEntry = {
      rev: tx.rev,
      id: tx.id,
      author: tx.author,
      label: tx.label,
      ops: tx.ops,
      time: tx.time,
    }
    writeSync(this.journalFd, `${JSON.stringify(entry)}\n`)
    fsyncSync(this.journalFd)
    this.pending++
    this.markDirty(touched)
    this.setState(this.state === 'error' ? 'error' : 'dirty')
    this.schedule(this.options.flushDelayMs)
  }

  /** After journal replay: rewrite every file so recovered changes reach disk. */
  markAllDirty(): void {
    this.dirty.add(CANVAS)
    for (const frameId of new Set(this.frameIndex.values())) this.dirty.add(frameId)
    this.pending++
    this.setState('dirty')
  }

  /** Force one file to be rewritten from the live document (e.g. it was deleted externally). */
  rewrite(path: string): void {
    this.known.delete(path)
    if (path === this.paths.canvasFile) this.dirty.add(CANVAS)
    else this.dirty.add(basename(path, '.json'))
    this.pending++
    this.flushNow()
  }

  private markDirty(touched: Set<string>): void {
    const doc = this.engine.doc
    for (const id of touched) {
      const before = this.frameIndex.get(id)
      if (before) this.dirty.add(before)
      const node = doc.get(id)
      if (!node) {
        this.frameIndex.delete(id)
        continue
      }
      if (node.type === 'page') {
        this.frameIndex.set(id, CANVAS)
        this.dirty.add(CANVAS)
        continue
      }
      this.indexSubtree(id)
      const after = this.frameIndex.get(id)
      if (after) this.dirty.add(after)
      if (doc.frameOf(id) === id) this.dirty.add(CANVAS)
    }
  }

  private indexSubtree(id: string): void {
    const frameId = this.engine.doc.frameOf(id)
    if (!frameId) return
    for (const node of this.engine.doc.subtree(id)) {
      const previous = this.frameIndex.get(node.id)
      if (previous && previous !== frameId) this.dirty.add(previous)
      this.frameIndex.set(node.id, frameId)
    }
  }

  private schedule(delay: number): void {
    if (this.closed || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flushNow()
    }, delay)
    this.timer.unref?.()
  }

  /**
   * Write every dirty file, then checkpoint and compact the journal — but only if every write
   * succeeded. Synchronous, so no commit interleaves with the file writes.
   */
  flushNow(): boolean {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.flushing) return false
    if (this.dirty.size === 0 && this.pending === 0) return true
    this.flushing = true
    try {
      // Merging unseen external content commits new transactions, which can dirty more files;
      // loop until a pass makes no new changes (bounded, to be safe).
      for (let pass = 0; pass < 5 && this.dirty.size > 0; pass++) {
        for (const key of [...this.dirty]) {
          this.flushKey(key)
          this.dirty.delete(key)
        }
      }
      if (this.dirty.size > 0) throw new Error('files kept changing during save; will retry')
      writeFileAtomic.sync(this.paths.checkpoint, `${JSON.stringify({ rev: this.engine.rev })}\n`)
      if (this.journalFd !== null) closeSync(this.journalFd)
      this.journalFd = null
      writeFileAtomic.sync(this.paths.journal, '')
      this.journalFd = openSync(this.paths.journal, 'a')
      this.pending = 0
      this.failures = 0
      this.setState('clean')
      return true
    } catch (error) {
      if (this.journalFd === null) {
        try {
          this.journalFd = openSync(this.paths.journal, 'a')
        } catch {}
      }
      this.failures++
      this.setState('error')
      this.options.onError(error as Error)
      this.schedule(Math.min(30_000, 500 * 2 ** this.failures))
      return false
    } finally {
      this.flushing = false
    }
  }

  private flushKey(key: string): void {
    const doc = this.engine.doc
    const path = key === CANVAS ? this.paths.canvasFile : frameFilePath(this.paths, key)
    this.mergeUnseen(path)
    if (key === CANVAS) {
      this.write(path, stableStringify({ formatVersion: FORMAT_VERSION, pages: doc.pages() }))
      return
    }
    const node = doc.get(key)
    if (node?.type === 'frame' && doc.frameOf(key) === key) {
      this.write(
        path,
        stableStringify({ formatVersion: FORMAT_VERSION, frameId: key, nodes: doc.subtree(key) }),
      )
    } else if (existsSync(path)) {
      unlinkSync(path)
      this.known.set(path, null)
    } else {
      this.known.set(path, null)
    }
  }

  /** If the disk holds content we haven't seen, let the owner merge it before we overwrite. */
  private mergeUnseen(path: string): void {
    const disk = readOrNull(path)
    if (!this.known.has(path)) {
      if (disk === null) return
    } else if (this.known.get(path) === disk) {
      return
    }
    const base = this.known.get(path) ?? null
    this.options.onUnseenChange(path, base, disk)
    this.known.set(path, disk)
  }

  private write(path: string, content: string): void {
    if (this.known.get(path) === content && existsSync(path)) return
    writeFileAtomic.sync(path, content)
    // Record only after the write succeeded, so a failed write is retried (not skipped).
    this.known.set(path, content)
  }

  private remember(path: string): void {
    this.known.set(path, readOrNull(path))
  }

  /** Content this process last wrote/accepted at `path` (null = absent, undefined = never seen). */
  lastKnown(path: string): string | null | undefined {
    return this.known.get(path)
  }

  /** True when `content` (null = file missing) is exactly what this process last wrote there. */
  isOwnWrite(path: string, content: string | null): boolean {
    return this.known.has(path) && this.known.get(path) === content
  }

  /** Record content that has been merged into the document. */
  acknowledge(path: string, content: string | null): void {
    this.known.set(path, content)
  }

  private setState(state: PersistState): void {
    if (state === this.state) return
    this.state = state
    this.options.onState(state)
  }

  /** Tests: simulate a crash. Releases file handles without saving anything. */
  abandon(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.engine.setDurability(null)
    if (this.journalFd !== null) closeSync(this.journalFd)
    this.journalFd = null
  }

  close(): void {
    if (this.closed) return
    this.flushNow()
    this.closed = true
    this.engine.setDurability(null)
    if (this.journalFd !== null) closeSync(this.journalFd)
    this.journalFd = null
  }
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}
