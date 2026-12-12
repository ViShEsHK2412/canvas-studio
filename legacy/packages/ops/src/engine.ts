import type { Author, Op, Transaction } from '@canvas/schema'
import { applyOps, OpError } from './apply.ts'
import { Doc } from './doc.ts'

export interface CommitInput {
  ops: Op[]
  author: Author
  label: string
  /** Revision the author's view was based on. Writes touching nodes changed since are rejected. */
  baseRev?: number
  id?: string
  /** False for undo/redo and system writes that must not reset the redo stack. */
  recordHistory?: boolean
  /** Runs after the commit is durable but before listeners hear about it (history bookkeeping). */
  beforePublish?: (tx: Transaction) => void
}

export class ConflictError extends Error {
  override name = 'ConflictError'
  readonly conflictingIds: string[]
  readonly currentRev: number
  constructor(conflictingIds: string[], currentRev: number) {
    super(`conflict: ${conflictingIds.slice(0, 5).join(', ')} changed since your base revision`)
    this.conflictingIds = conflictingIds
    this.currentRev = currentRev
  }
}

export interface CommitResult {
  tx: Transaction
  touched: Set<string>
}

type Listener = (result: CommitResult) => void

const LOG_LIMIT = 2000
const HISTORY_LIMIT = 500

/**
 * Owns a Doc, its revision counter, a linear undo history shared by all authors,
 * and a bounded log of recent transactions for conflict checks.
 */
export class Engine {
  rev: number
  private readonly undoStack: Transaction[] = []
  private readonly redoStack: Transaction[] = []
  private readonly log: { rev: number; touched: Set<string> }[] = []
  private readonly listeners = new Set<Listener>()

  readonly doc: Doc
  /**
   * Runs inside every commit after the ops apply but before the revision is published.
   * If it throws (e.g. the journal can't be written) the ops are rolled back and the commit fails,
   * so nobody ever sees a change that isn't durable.
   */
  private durable: ((tx: Transaction, touched: Set<string>) => void) | null = null

  constructor(doc: Doc = new Doc(), rev = 0) {
    this.doc = doc
    this.rev = rev
  }

  setDurability(hook: ((tx: Transaction, touched: Set<string>) => void) | null): void {
    this.durable = hook
  }

  onCommit(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  commit(input: CommitInput): CommitResult {
    if (input.ops.length === 0) throw new OpError('invalid', 'a transaction needs at least one op')
    if (input.baseRev !== undefined) this.checkConflicts(input.baseRev, input.ops)
    const { inverse, touched } = applyOps(this.doc, input.ops)
    const tx: Transaction = {
      id: input.id ?? crypto.randomUUID(),
      rev: this.rev + 1,
      author: input.author,
      label: input.label,
      ops: input.ops,
      inverse,
      time: Date.now(),
    }
    if (this.durable) {
      try {
        this.durable(tx, touched)
      } catch (error) {
        applyOps(this.doc, inverse)
        throw error
      }
    }
    this.rev = tx.rev
    this.log.push({ rev: this.rev, touched })
    if (this.log.length > LOG_LIMIT) this.log.shift()
    if (input.recordHistory !== false) {
      this.undoStack.push(tx)
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
      this.redoStack.length = 0
    }
    input.beforePublish?.(tx)
    const result = { tx, touched }
    for (const listener of this.listeners) listener(result)
    return result
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null
  }

  redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null
  }

  undo(author: Author): CommitResult | null {
    const target = this.undoStack.pop()
    if (!target) return null
    try {
      // The redo step must exist before listeners publish the history state.
      return this.commit({
        ops: target.inverse,
        author,
        label: `Undo ${target.label}`,
        recordHistory: false,
        beforePublish: () => this.redoStack.push(target),
      })
    } catch (error) {
      this.undoStack.push(target)
      throw error
    }
  }

  redo(author: Author): CommitResult | null {
    const target = this.redoStack.pop()
    if (!target) return null
    try {
      return this.commit({
        ops: target.ops,
        author,
        label: target.label,
        recordHistory: false,
        beforePublish: (tx) => this.undoStack.push({ ...target, inverse: tx.inverse }),
      })
    } catch (error) {
      this.redoStack.push(target)
      throw error
    }
  }

  private checkConflicts(baseRev: number, ops: readonly Op[]): void {
    if (baseRev > this.rev || baseRev < 0) {
      throw new OpError('invalid', `baseRev ${baseRev} is outside 0..${this.rev}`)
    }
    if (baseRev === this.rev) return
    const oldest = this.log[0]?.rev ?? this.rev + 1
    if (baseRev + 1 < oldest) throw new ConflictError(['(history too old)'], this.rev)
    const targets = new Set<string>()
    for (const op of ops) {
      if (op.op === 'create') {
        if (op.parentId) targets.add(op.parentId)
      } else {
        targets.add(op.id)
        if (op.op === 'move' && op.parentId) targets.add(op.parentId)
      }
    }
    const conflicts: string[] = []
    for (const entry of this.log) {
      if (entry.rev <= baseRev) continue
      for (const id of entry.touched) if (targets.has(id)) conflicts.push(id)
    }
    if (conflicts.length > 0) throw new ConflictError([...new Set(conflicts)], this.rev)
  }
}
