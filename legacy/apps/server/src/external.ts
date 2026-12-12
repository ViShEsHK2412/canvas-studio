import type { Doc } from '@canvas/ops'
import {
  CanvasFile,
  type CanvasNode,
  FrameFile,
  migrate,
  type Op,
  stableStringify,
  type UpdateOp,
} from '@canvas/schema'

/** Key-order-independent equality (files on disk have sorted keys, memory does not). */
const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b)

/**
 * Turn a file someone else edited (an agent, git, a text editor) into ops against the live
 * document. Throws with a readable message when the file is invalid; never half-applies.
 */

const STRUCTURAL = new Set(['id', 'type', 'parentId', 'children'])

function propsDiff(current: CanvasNode, next: CanvasNode): UpdateOp | null {
  const set: Record<string, unknown> = {}
  const unset: string[] = []
  const keys = new Set([...Object.keys(current), ...Object.keys(next)])
  for (const key of keys) {
    if (STRUCTURAL.has(key)) continue
    const a = (current as Record<string, unknown>)[key]
    const b = (next as Record<string, unknown>)[key]
    if (same(a, b)) continue
    if (b === undefined) unset.push(key)
    else set[key] = b
  }
  if (Object.keys(set).length === 0 && unset.length === 0) return null
  return {
    op: 'update',
    id: current.id,
    set,
    ...(unset.length ? { unset: unset as never } : {}),
  } as UpdateOp
}

function sameSubtree(doc: Doc, nodes: CanvasNode[]): boolean {
  const live = doc.subtree((nodes[0] as CanvasNode).id)
  if (live.length !== nodes.length) return false
  const byId = new Map(live.map((n) => [n.id, n]))
  return nodes.every((n) => same(byId.get(n.id), n))
}

/** Pre-order walk of the file's own child lists; rejects unreachable or duplicated nodes. */
function orderFileNodes(nodes: CanvasNode[]): CanvasNode[] {
  const byId = new Map<string, CanvasNode>()
  for (const n of nodes) {
    if (byId.has(n.id)) throw new Error(`node ${n.id} appears twice`)
    byId.set(n.id, n)
  }
  const out: CanvasNode[] = []
  const stack = [nodes[0] as CanvasNode]
  while (stack.length > 0) {
    const node = stack.pop() as CanvasNode
    out.push(node)
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = byId.get(node.children[i] as string)
      if (!child || child.parentId !== node.id) {
        throw new Error(
          `${node.id} lists child ${node.children[i]} which is missing or has another parent`,
        )
      }
      stack.push(child)
    }
  }
  if (out.length !== nodes.length) throw new Error('some nodes are not reachable from the frame')
  return out
}

export function frameFileOps(doc: Doc, frameId: string, raw: string | null): Op[] {
  if (raw === null) return doc.has(frameId) ? [{ op: 'delete', id: frameId }] : []
  const file = FrameFile.parse(migrate(JSON.parse(raw)))
  const root = file.nodes[0] as CanvasNode
  if (file.frameId !== frameId || root.id !== frameId || root.type !== 'frame') {
    throw new Error('frameId, file name and first node must match')
  }
  const page = root.parentId === null ? undefined : doc.get(root.parentId)
  if (page?.type !== 'page') throw new Error(`frame's page ${root.parentId} does not exist`)
  const ordered = orderFileNodes(file.nodes)
  for (const node of ordered.slice(1)) {
    const live = doc.get(node.id)
    if (live && doc.frameOf(node.id) !== frameId) {
      throw new Error(`node ${node.id} already exists in another frame`)
    }
  }
  if (doc.has(frameId) && sameSubtree(doc, ordered)) return []

  const ops: Op[] = []
  let beforeId: string | null = null
  if (doc.has(frameId)) {
    const live = doc.get(frameId) as CanvasNode
    const siblings = doc.childIds(live.parentId)
    beforeId =
      live.parentId === root.parentId ? (siblings[siblings.indexOf(frameId) + 1] ?? null) : null
    ops.push({ op: 'delete', id: frameId })
  }
  ordered.forEach((node, i) => {
    ops.push({
      op: 'create',
      node: { ...node, children: [] },
      parentId: node.parentId,
      beforeId: i === 0 ? beforeId : null,
    })
  })
  return ops
}

function parseFrameFile(raw: string, frameId: string): CanvasNode[] {
  const file = FrameFile.parse(migrate(JSON.parse(raw)))
  const root = file.nodes[0] as CanvasNode
  if (file.frameId !== frameId || root.id !== frameId || root.type !== 'frame') {
    throw new Error('frameId, file name and first node must match')
  }
  return orderFileNodes(file.nodes)
}

/**
 * Three-way merge for a frame file: apply what changed between `base` (the content this server
 * last wrote) and `theirs` (what is on disk now) on top of the live document, so concurrent edits
 * made in the editor survive. On conflicting props, theirs wins.
 */
export function mergeFrameOps(doc: Doc, frameId: string, base: string, theirs: string): Op[] {
  let baseNodes: CanvasNode[]
  try {
    baseNodes = parseFrameFile(base, frameId)
  } catch {
    return frameFileOps(doc, frameId, theirs)
  }
  const theirNodes = parseFrameFile(theirs, frameId)
  if (!doc.has(frameId)) return frameFileOps(doc, frameId, theirs)
  const baseById = new Map(baseNodes.map((n) => [n.id, n]))
  const theirIds = new Set(theirNodes.map((n) => n.id))
  const ops: Op[] = []

  for (const node of theirNodes) {
    const before = baseById.get(node.id)
    const live = doc.get(node.id)
    if (!before) {
      if (live) throw new Error(`node ${node.id} already exists elsewhere`)
      ops.push({
        op: 'create',
        node: { ...node, children: [] },
        parentId: node.parentId,
        beforeId: null,
      })
      continue
    }
    if (!live) continue // deleted in the editor meanwhile; the editor's delete wins
    const update = propsDiff(before, node)
    if (update) ops.push({ ...update, id: node.id })
    if (before.parentId !== node.parentId && node.parentId !== null) {
      ops.push({ op: 'move', id: node.id, parentId: node.parentId, beforeId: null })
    }
  }
  const deleted = baseNodes.filter((n) => !theirIds.has(n.id) && doc.has(n.id))
  for (const node of deleted) {
    // Skip nodes whose ancestor is also being deleted.
    if (!deleted.some((other) => other !== node && doc.isAncestor(other.id, node.id))) {
      ops.push({ op: 'delete', id: node.id })
    }
  }
  return ops
}

export function canvasFileOps(doc: Doc, raw: string): Op[] {
  const file = CanvasFile.parse(migrate(JSON.parse(raw)))
  const ops: Op[] = []
  const filePageIds = new Set(file.pages.map((p) => p.id))

  for (const page of file.pages) {
    if (page.type !== 'page' || page.parentId !== null)
      throw new Error(`${page.id} is not a root page`)
    const live = doc.get(page.id)
    if (!live) {
      ops.push({ op: 'create', node: { ...page, children: [] }, parentId: null, beforeId: null })
    } else {
      if (live.type !== 'page') throw new Error(`${page.id} exists but is not a page`)
      const update = propsDiff(live, page)
      if (update) ops.push(update)
    }
  }

  // Page order after the creates above: surviving pages in live order, then new pages appended.
  const fileOrder = file.pages.map((p) => p.id)
  const afterCreates = [
    ...doc.rootIds.filter((id) => filePageIds.has(id)),
    ...fileOrder.filter((id) => !doc.has(id)),
  ]
  if (afterCreates.join() !== fileOrder.join()) {
    for (const id of fileOrder) ops.push({ op: 'move', id, parentId: null, beforeId: null })
  }

  // Frame order within pages, for frames that exist (new frames arrive with their own file).
  for (const page of file.pages) {
    const existing = page.children.filter((id) => doc.get(id)?.type === 'frame')
    const live = doc.get(page.id)?.children.filter((id) => existing.includes(id)) ?? []
    if (
      existing.join() !== live.join() ||
      existing.some((id) => doc.get(id)?.parentId !== page.id)
    ) {
      for (const id of existing) ops.push({ op: 'move', id, parentId: page.id, beforeId: null })
    }
  }

  for (const id of doc.rootIds) {
    if (!filePageIds.has(id)) ops.push({ op: 'delete', id })
  }
  return ops
}
