import type { CanvasNode } from '@canvas/schema'

/**
 * In-memory document. Node objects are replaced (never mutated) when they change,
 * so subscribers can compare by identity.
 */
export class Doc {
  rootIds: string[] = []
  readonly nodes = new Map<string, CanvasNode>()

  get(id: string): CanvasNode | undefined {
    return this.nodes.get(id)
  }

  has(id: string): boolean {
    return this.nodes.has(id)
  }

  childIds(parentId: string | null): readonly string[] {
    if (parentId === null) return this.rootIds
    return this.nodes.get(parentId)?.children ?? []
  }

  /** Pre-order: node first, then descendants in child order. */
  subtree(id: string): CanvasNode[] {
    const out: CanvasNode[] = []
    const stack = [id]
    while (stack.length > 0) {
      const current = stack.pop() as string
      const node = this.nodes.get(current)
      if (!node) continue
      out.push(node)
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i] as string)
    }
    return out
  }

  isAncestor(ancestorId: string, id: string): boolean {
    let cursor = this.nodes.get(id)?.parentId ?? null
    let guard = 0
    while (cursor !== null) {
      if (cursor === ancestorId) return true
      cursor = this.nodes.get(cursor)?.parentId ?? null
      if (++guard > 100_000) throw new Error('cycle in document')
    }
    return false
  }

  /** The top-level frame containing `id` (a frame whose parent is a page), or null. */
  frameOf(id: string): string | null {
    let node = this.nodes.get(id)
    let guard = 0
    while (node) {
      if (node.type === 'page') return null
      const parent = node.parentId === null ? undefined : this.nodes.get(node.parentId)
      if (parent?.type === 'page') return node.id
      node = parent
      if (++guard > 100_000) throw new Error('cycle in document')
    }
    return null
  }

  pages(): CanvasNode[] {
    return this.rootIds.map((id) => this.nodes.get(id)).filter((n): n is CanvasNode => !!n)
  }

  /** Load from flat node lists; validates structure (parents, children, cycles). */
  static fromNodes(nodes: Iterable<CanvasNode>): Doc {
    const doc = new Doc()
    for (const node of nodes) {
      if (doc.nodes.has(node.id)) throw new Error(`duplicate node id ${node.id}`)
      doc.nodes.set(node.id, node)
    }
    for (const node of doc.nodes.values()) {
      if (node.parentId === null) {
        if (node.type !== 'page') throw new Error(`${node.id}: only pages can be at the root`)
        doc.rootIds.push(node.id)
        continue
      }
      const parent = doc.nodes.get(node.parentId)
      if (!parent) throw new Error(`${node.id}: missing parent ${node.parentId}`)
      if (!parent.children.includes(node.id)) {
        throw new Error(`${node.id}: parent ${parent.id} does not list it as a child`)
      }
    }
    for (const node of doc.nodes.values()) {
      const seen = new Set<string>()
      for (const childId of node.children) {
        if (seen.has(childId)) throw new Error(`${node.id}: child ${childId} listed twice`)
        seen.add(childId)
        const child = doc.nodes.get(childId)
        if (!child || child.parentId !== node.id) {
          throw new Error(`${node.id}: child ${childId} missing or has another parent`)
        }
      }
      doc.isAncestor(node.id, node.id) // throws on cycles
    }
    return doc
  }
}
