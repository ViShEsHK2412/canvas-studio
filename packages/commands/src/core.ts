import { OpError } from '@canvas/ops'
import { NodeId, NodeProps, OpList, PropKey } from '@canvas/schema'
import { z } from 'zod'
import { CommandRegistry, defineCommand } from './registry.ts'

const docGet = defineCommand({
  id: 'document.get',
  title: 'Get document',
  description: 'Return every page and node with the current revision.',
  input: z.strictObject({}),
  readOnly: true,
  run: ({ engine }) => ({
    rev: engine.rev,
    rootIds: [...engine.doc.rootIds],
    nodes: [...engine.doc.nodes.values()],
  }),
})

const applyTx = defineCommand({
  id: 'document.apply',
  title: 'Apply operations',
  description: 'Apply a list of create/update/move/delete ops as one undoable step.',
  input: z.strictObject({ ops: OpList, label: z.string().min(1).max(120).default('Edit') }),
  run: ({ engine, author, baseRev }, { ops, label }) => {
    const { tx } = engine.commit({
      ops,
      author,
      label,
      ...(baseRev === undefined ? {} : { baseRev }),
    })
    return { rev: tx.rev, txId: tx.id }
  },
})

const pageCreate = defineCommand({
  id: 'page.create',
  title: 'New page',
  description: 'Add a page after the last page.',
  input: z.strictObject({ name: NodeProps.shape.name.optional() }),
  run: ({ engine, author, newId }, { name }) => {
    const id = newId()
    const { tx } = engine.commit({
      author,
      label: 'New page',
      ops: [
        {
          op: 'create',
          node: {
            id,
            type: 'page',
            name: name ?? `Page ${engine.doc.rootIds.length + 1}`,
            parentId: null,
            children: [],
          },
          parentId: null,
          beforeId: null,
        },
      ],
    })
    return { id, rev: tx.rev }
  },
})

const frameCreate = defineCommand({
  id: 'frame.create',
  title: 'New frame',
  description: 'Add a frame to a page.',
  input: z.strictObject({
    pageId: NodeId,
    name: NodeProps.shape.name.optional(),
    x: z.number().finite().default(0),
    y: z.number().finite().default(0),
    width: z.number().finite().min(1).max(100_000).default(1440),
    height: z.number().finite().min(1).max(100_000).default(900),
  }),
  run: ({ engine, author, newId }, input) => {
    const page = engine.doc.get(input.pageId)
    if (page?.type !== 'page') throw new OpError('not_found', `page ${input.pageId} not found`)
    const id = newId()
    const { tx } = engine.commit({
      author,
      label: 'New frame',
      ops: [
        {
          op: 'create',
          node: {
            id,
            type: 'frame',
            name: input.name ?? `Frame ${page.children.length + 1}`,
            parentId: page.id,
            children: [],
            x: input.x,
            y: input.y,
            width: { mode: 'fixed', value: input.width },
            height: { mode: 'fixed', value: input.height },
            fills: [{ type: 'solid', color: '#ffffff', opacity: 1, visible: true }],
          },
          parentId: page.id,
          beforeId: null,
        },
      ],
    })
    return { id, rev: tx.rev }
  },
})

const nodeUpdate = defineCommand({
  id: 'node.update',
  title: 'Update node',
  description: 'Set or remove properties on one node.',
  input: z.strictObject({
    id: NodeId,
    set: NodeProps.partial().default({}),
    unset: z.array(PropKey).max(32).optional(),
    label: z.string().min(1).max(120).optional(),
  }),
  run: ({ engine, author, baseRev }, { id, set, unset, label }) => {
    const { tx } = engine.commit({
      author,
      label: label ?? `Edit ${engine.doc.get(id)?.name ?? id}`,
      ops: [{ op: 'update', id, set, ...(unset ? { unset } : {}) }],
      ...(baseRev === undefined ? {} : { baseRev }),
    })
    return { rev: tx.rev }
  },
})

const nodeDelete = defineCommand({
  id: 'node.delete',
  title: 'Delete',
  description: 'Delete nodes and everything inside them. Undoable.',
  input: z.strictObject({ ids: z.array(NodeId).min(1).max(1000) }),
  destructive: true,
  run: ({ engine, author, baseRev }, { ids }) => {
    // Skip ids already inside another deleted id, so the op list stays valid.
    const unique = [...new Set(ids)].filter(
      (id) => !ids.some((other) => other !== id && engine.doc.isAncestor(other, id)),
    )
    const { tx } = engine.commit({
      author,
      label:
        unique.length === 1
          ? `Delete ${engine.doc.get(unique[0] as string)?.name}`
          : `Delete ${unique.length} layers`,
      ops: unique.map((id) => ({ op: 'delete' as const, id })),
      ...(baseRev === undefined ? {} : { baseRev }),
    })
    return { rev: tx.rev }
  },
})

const nodeMove = defineCommand({
  id: 'node.move',
  title: 'Move in layers',
  description: 'Move a node to a new parent, before a sibling (or to the end).',
  input: z.strictObject({ id: NodeId, parentId: NodeId.nullable(), beforeId: NodeId.nullable() }),
  run: ({ engine, author, baseRev }, input) => {
    const { tx } = engine.commit({
      author,
      label: `Move ${engine.doc.get(input.id)?.name ?? input.id}`,
      ops: [{ op: 'move', ...input }],
      ...(baseRev === undefined ? {} : { baseRev }),
    })
    return { rev: tx.rev }
  },
})

const undo = defineCommand({
  id: 'history.undo',
  title: 'Undo',
  description: 'Undo the last change, by anyone.',
  input: z.strictObject({}),
  run: ({ engine, author }) => {
    const result = engine.undo(author)
    return { rev: engine.rev, undone: result !== null }
  },
})

const redo = defineCommand({
  id: 'history.redo',
  title: 'Redo',
  description: 'Redo the last undone change.',
  input: z.strictObject({}),
  run: ({ engine, author }) => {
    const result = engine.redo(author)
    return { rev: engine.rev, redone: result !== null }
  },
})

export const coreCommands = [
  docGet,
  applyTx,
  pageCreate,
  frameCreate,
  nodeUpdate,
  nodeDelete,
  nodeMove,
  undo,
  redo,
]

export function createRegistry(): CommandRegistry {
  return new CommandRegistry().register(...coreCommands)
}
