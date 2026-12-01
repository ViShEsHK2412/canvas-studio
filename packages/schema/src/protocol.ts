import { z } from 'zod'
import { CanvasNode } from './node.ts'
import { Author, Op } from './op.ts'

/** Bump on any breaking change to the messages below. */
export const PROTOCOL_VERSION = 1
/** WebSocket subprotocol; the auth token travels as a second subprotocol `auth.<token>`. */
export const WS_SUBPROTOCOL = 'canvas.v1'
export const MAX_MESSAGE_BYTES = 2 * 1024 * 1024

const ReqId = z.string().min(1).max(64)

export const ClientMessage = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('hello'), v: z.number().int() }),
  z.strictObject({
    t: z.literal('cmd'),
    id: ReqId,
    command: z.string().min(1).max(100),
    input: z.unknown(),
    baseRev: z.number().int().min(0).optional(),
  }),
  z.strictObject({ t: z.literal('resync') }),
  z.strictObject({ t: z.literal('ping') }),
])
export type ClientMessage = z.infer<typeof ClientMessage>

export const HistoryState = z.strictObject({
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  undoLabel: z.string().nullable(),
  redoLabel: z.string().nullable(),
})
export type HistoryState = z.infer<typeof HistoryState>

export const ServerMessage = z.discriminatedUnion('t', [
  z.strictObject({
    t: z.literal('welcome'),
    v: z.number().int(),
    sessionId: z.string(),
    project: z.strictObject({ name: z.string(), path: z.string() }),
    rev: z.number().int(),
    rootIds: z.array(z.string()),
    nodes: z.array(CanvasNode),
    history: HistoryState,
  }),
  // One variant per `t` (a discriminated union rejects duplicate keys); `ok` says which field is set.
  z
    .strictObject({
      t: z.literal('result'),
      id: ReqId,
      ok: z.boolean(),
      value: z.unknown().optional(),
      error: z.strictObject({ code: z.string(), message: z.string() }).optional(),
    })
    .refine(
      (m) => (m.ok ? m.error === undefined : m.error !== undefined),
      'error must be set exactly when ok is false',
    ),
  z.strictObject({
    t: z.literal('patch'),
    rev: z.number().int(),
    txId: z.string(),
    author: Author,
    label: z.string(),
    ops: z.array(Op),
    history: HistoryState,
  }),
  z.strictObject({
    t: z.literal('notice'),
    level: z.enum(['info', 'warning', 'error']),
    message: z.string(),
  }),
  z.strictObject({ t: z.literal('pong') }),
])
export type ServerMessage = z.infer<typeof ServerMessage>
