import { z } from 'zod'
import { CanvasNode, NodeId, NodeProps, PropKey } from './node.ts'

/** Insert `node` under `parentId` (null = root/page level) before sibling `beforeId` (null = append). */
export const CreateOp = z.strictObject({
  op: z.literal('create'),
  node: CanvasNode.refine((n) => n.children.length === 0, 'created nodes start with no children'),
  parentId: NodeId.nullable(),
  beforeId: NodeId.nullable(),
})

/** Set props; `unset` removes optional props. */
export const UpdateOp = z.strictObject({
  op: z.literal('update'),
  id: NodeId,
  set: NodeProps.partial(),
  unset: z.array(PropKey).max(32).optional(),
})

/** Moves are anchored to a sibling id, never a numeric index. */
export const MoveOp = z.strictObject({
  op: z.literal('move'),
  id: NodeId,
  parentId: NodeId.nullable(),
  beforeId: NodeId.nullable(),
})

/** Deletes the node and its whole subtree. */
export const DeleteOp = z.strictObject({
  op: z.literal('delete'),
  id: NodeId,
})

export const Op = z.discriminatedUnion('op', [CreateOp, UpdateOp, MoveOp, DeleteOp])
export type Op = z.infer<typeof Op>
export type CreateOp = z.infer<typeof CreateOp>
export type UpdateOp = z.infer<typeof UpdateOp>
export type MoveOp = z.infer<typeof MoveOp>
export type DeleteOp = z.infer<typeof DeleteOp>

export const MAX_OPS_PER_TX = 5000
export const OpList = z.array(Op).min(1).max(MAX_OPS_PER_TX)

export const Author = z.enum(['user', 'agent', 'system'])
export type Author = z.infer<typeof Author>

export interface Transaction {
  id: string
  rev: number
  author: Author
  label: string
  ops: Op[]
  /** Ops that undo `ops`, already in apply order. */
  inverse: Op[]
  time: number
}
