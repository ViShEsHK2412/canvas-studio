import {
  ALLOWED_CHILDREN,
  type CanvasNode,
  type CreateOp,
  type DeleteOp,
  type MoveOp,
  type NodeType,
  type Op,
  type PropKey,
  type UpdateOp,
} from '@canvas/schema'
import type { Doc } from './doc.ts'

export type OpErrorCode = 'not_found' | 'exists' | 'bad_parent' | 'bad_anchor' | 'cycle' | 'invalid'

export class OpError extends Error {
  override name = 'OpError'
  readonly code: OpErrorCode
  readonly opIndex: number | undefined
  constructor(code: OpErrorCode, message: string, opIndex?: number) {
    super(message)
    this.code = code
    this.opIndex = opIndex
  }
}

export interface ApplyResult {
  /** Ops that undo the applied ops, in apply order. */
  inverse: Op[]
  /** Every node id created, changed, moved or deleted (including affected parents). */
  touched: Set<string>
}

/**
 * Apply ops atomically: either all succeed or the document is left untouched.
 */
export function applyOps(doc: Doc, ops: readonly Op[]): ApplyResult {
  const inverses: Op[][] = []
  const touched = new Set<string>()
  for (let i = 0; i < ops.length; i++) {
    try {
      inverses.push(applyOne(doc, ops[i] as Op, touched))
    } catch (error) {
      for (let j = inverses.length - 1; j >= 0; j--) {
        for (const inv of inverses[j] as Op[]) applyOne(doc, inv, new Set())
      }
      if (error instanceof OpError) throw new OpError(error.code, `op ${i}: ${error.message}`, i)
      throw error
    }
  }
  const inverse: Op[] = []
  for (let j = inverses.length - 1; j >= 0; j--) inverse.push(...(inverses[j] as Op[]))
  return { inverse, touched }
}

function applyOne(doc: Doc, op: Op, touched: Set<string>): Op[] {
  switch (op.op) {
    case 'create':
      return create(doc, op, touched)
    case 'update':
      return update(doc, op, touched)
    case 'move':
      return move(doc, op, touched)
    case 'delete':
      return remove(doc, op, touched)
  }
}

function checkParent(doc: Doc, type: NodeType, parentId: string | null): void {
  if (parentId === null) {
    if (type !== 'page') throw new OpError('bad_parent', `a ${type} cannot be at the root`)
    return
  }
  const parent = doc.get(parentId)
  if (!parent) throw new OpError('not_found', `parent ${parentId} does not exist`)
  if (!ALLOWED_CHILDREN[parent.type].includes(type)) {
    throw new OpError('bad_parent', `a ${parent.type} cannot contain a ${type}`)
  }
}

/**
 * Guides belong to a page or a top-level frame (research 20 §2.3, Penpot guides.cljs root-frame?).
 * Checked when guides are set; a frame moved into another frame keeps its guides in data, and
 * undo may recreate it there, so creates only check the type.
 */
function checkGuides(doc: Doc, type: NodeType, parentId: string | null, nested: boolean): void {
  if (type === 'page') return
  if (type !== 'frame') throw new OpError('invalid', `a ${type} cannot have guides`)
  if (nested && parentId !== null && doc.get(parentId)?.type !== 'page')
    throw new OpError('invalid', 'only top-level frames can have guides')
}

function insertIndex(siblings: readonly string[], beforeId: string | null): number {
  if (beforeId === null) return siblings.length
  const index = siblings.indexOf(beforeId)
  if (index === -1) throw new OpError('bad_anchor', `${beforeId} is not a sibling at the target`)
  return index
}

function setChildren(doc: Doc, parentId: string | null, children: string[], touched: Set<string>) {
  if (parentId === null) {
    doc.rootIds = children
    return
  }
  const parent = doc.get(parentId) as CanvasNode
  doc.nodes.set(parentId, { ...parent, children })
  touched.add(parentId)
}

function nextSibling(doc: Doc, id: string, parentId: string | null): string | null {
  const siblings = doc.childIds(parentId)
  return siblings[siblings.indexOf(id) + 1] ?? null
}

function create(doc: Doc, op: CreateOp, touched: Set<string>): Op[] {
  const { node, parentId, beforeId } = op
  if (doc.has(node.id)) throw new OpError('exists', `node ${node.id} already exists`)
  checkParent(doc, node.type, parentId)
  if (node.guides?.length) checkGuides(doc, node.type, parentId, false)
  if (node.layoutGrids?.length && node.type !== 'frame')
    throw new OpError('invalid', `a ${node.type} cannot have layout guides`)
  const siblings = [...doc.childIds(parentId)]
  siblings.splice(insertIndex(siblings, beforeId), 0, node.id)
  doc.nodes.set(node.id, { ...node, parentId, children: [] })
  setChildren(doc, parentId, siblings, touched)
  touched.add(node.id)
  return [{ op: 'delete', id: node.id }]
}

const REQUIRED: ReadonlySet<PropKey> = new Set(['name'])

function update(doc: Doc, op: UpdateOp, touched: Set<string>): Op[] {
  const node = doc.get(op.id)
  if (!node) throw new OpError('not_found', `node ${op.id} does not exist`)
  if (op.set.guides?.length) checkGuides(doc, node.type, node.parentId, true)
  // Layout guides belong to frames at any depth (research 20 §3.1, open-pencil layout-grids.ts).
  if (op.set.layoutGrids?.length && node.type !== 'frame')
    throw new OpError('invalid', `a ${node.type} cannot have layout guides`)
  const next: Record<string, unknown> = { ...node }
  const restoreSet: Record<string, unknown> = {}
  const restoreUnset: PropKey[] = []
  const record = (key: PropKey) => {
    if (key in restoreSet || restoreUnset.includes(key)) return
    if (node[key] === undefined) restoreUnset.push(key)
    else restoreSet[key] = node[key]
  }
  for (const [key, value] of Object.entries(op.set) as [PropKey, unknown][]) {
    if (value === undefined) continue
    record(key)
    next[key] = value
  }
  for (const key of op.unset ?? []) {
    if (REQUIRED.has(key)) throw new OpError('invalid', `${key} cannot be removed`)
    if (key in op.set) throw new OpError('invalid', `${key} is both set and unset`)
    record(key)
    delete next[key]
  }
  doc.nodes.set(op.id, next as CanvasNode)
  touched.add(op.id)
  const inverse: UpdateOp = { op: 'update', id: op.id, set: restoreSet }
  if (restoreUnset.length > 0) inverse.unset = restoreUnset
  return [inverse]
}

function move(doc: Doc, op: MoveOp, touched: Set<string>): Op[] {
  const node = doc.get(op.id)
  if (!node) throw new OpError('not_found', `node ${op.id} does not exist`)
  if (op.beforeId === op.id)
    throw new OpError('bad_anchor', 'a node cannot be placed before itself')
  checkParent(doc, node.type, op.parentId)
  if (op.parentId !== null && (op.parentId === op.id || doc.isAncestor(op.id, op.parentId))) {
    throw new OpError('cycle', 'a node cannot move into itself')
  }
  const oldParent = node.parentId
  const oldBefore = nextSibling(doc, op.id, oldParent)

  const oldSiblings = doc.childIds(oldParent).filter((id) => id !== op.id)
  setChildren(doc, oldParent, oldSiblings, touched)
  const newSiblings = [...doc.childIds(op.parentId)]
  try {
    newSiblings.splice(insertIndex(newSiblings, op.beforeId), 0, op.id)
  } catch (error) {
    const restored = [...doc.childIds(oldParent)]
    restored.splice(insertIndex(restored, oldBefore), 0, op.id)
    setChildren(doc, oldParent, restored, new Set())
    throw error
  }
  setChildren(doc, op.parentId, newSiblings, touched)
  doc.nodes.set(op.id, { ...node, parentId: op.parentId })
  touched.add(op.id)
  return [{ op: 'move', id: op.id, parentId: oldParent, beforeId: oldBefore }]
}

function remove(doc: Doc, op: DeleteOp, touched: Set<string>): Op[] {
  const node = doc.get(op.id)
  if (!node) throw new OpError('not_found', `node ${op.id} does not exist`)
  if (node.type === 'page' && doc.rootIds.length === 1) {
    throw new OpError('invalid', 'the last page cannot be deleted')
  }
  const subtree = doc.subtree(op.id)
  const before = nextSibling(doc, op.id, node.parentId)
  setChildren(
    doc,
    node.parentId,
    doc.childIds(node.parentId).filter((id) => id !== op.id),
    touched,
  )
  for (const n of subtree) {
    doc.nodes.delete(n.id)
    touched.add(n.id)
  }
  return subtree.map(
    (n, i): CreateOp => ({
      op: 'create',
      node: { ...n, children: [] },
      parentId: n.parentId,
      beforeId: i === 0 ? before : null,
    }),
  )
}
