import { z } from 'zod'

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/

/**
 * Stable ids: lowercase so frame file names never collide on case-insensitive disks (Windows,
 * macOS), and never a reserved Windows device name. Stamped as data-id in HTML later.
 */
export const NodeId = z
  .string()
  .regex(/^[a-z0-9_-]{1,64}$/, 'ids use lowercase letters, digits, - and _ (max 64)')
  .refine((id) => !WINDOWS_RESERVED.test(id), 'this id is reserved on Windows')
export type NodeId = z.infer<typeof NodeId>

export const NodeType = z.enum(['page', 'frame', 'rect', 'text', 'image'])
export type NodeType = z.infer<typeof NodeType>

const finite = z.number().finite()

// Control characters and bidi overrides/isolates can make a name display as something else.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/

export const Name = z
  .string()
  .max(200, 'names can be at most 200 characters')
  .refine((v) => v.trim().length > 0, 'names cannot be blank')
  .refine((v) => !UNSAFE_TEXT.test(v), 'names cannot contain control or text-direction characters')

export const Sizing = z.strictObject({
  mode: z.enum(['fixed', 'hug', 'fill']),
  value: finite.min(0).optional(),
  min: finite.min(0).optional(),
  max: finite.min(0).optional(),
})
export type Sizing = z.infer<typeof Sizing>

/** Colors are stored as CSS color strings (hex, oklch(), rgb()). Validated loosely here. */
const Color = z.string().min(1).max(64)

export const SolidPaint = z.strictObject({
  type: z.literal('solid'),
  color: Color,
  opacity: z.number().min(0).max(1).default(1),
  visible: z.boolean().default(true),
})
export const Paint = z.discriminatedUnion('type', [SolidPaint])
export type Paint = z.infer<typeof Paint>

export const TextRun = z.strictObject({
  /** Offsets are UTF-16 code units. */
  start: z.number().int().min(0),
  length: z.number().int().min(0),
  style: z.record(z.string(), z.union([z.string(), z.number()])),
})

export const TextContent = z.strictObject({
  characters: z.string().max(100_000),
  runs: z.array(TextRun).max(10_000).default([]),
})

/** Props that ops may set. Structural fields (id, type, parentId, children) are excluded. */
export const NodeProps = z.strictObject({
  name: Name,
  x: finite,
  y: finite,
  rotation: finite,
  width: Sizing,
  height: Sizing,
  fills: z.array(Paint).max(32),
  radius: z.tuple([finite.min(0), finite.min(0), finite.min(0), finite.min(0)]),
  opacity: z.number().min(0).max(1),
  hidden: z.boolean(),
  locked: z.boolean(),
  tag: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  text: TextContent,
  attrs: z.record(z.string().regex(/^[a-zA-Z_:][\w:.-]{0,63}$/), z.string().max(2000)),
  css: z.record(z.string().regex(/^-?[a-z][a-z0-9-]{0,63}$/), z.string().max(2000)),
})
export type NodeProps = z.infer<typeof NodeProps>
export const PropKey = NodeProps.keyof()
export type PropKey = z.infer<typeof PropKey>

export const CanvasNode = NodeProps.partial().extend({
  id: NodeId,
  type: NodeType,
  name: NodeProps.shape.name,
  parentId: NodeId.nullable(),
  children: z.array(NodeId),
})
export type CanvasNode = z.infer<typeof CanvasNode>

/** Which node types may contain which. Pages live at the root. */
export const ALLOWED_CHILDREN: Readonly<Record<NodeType, readonly NodeType[]>> = {
  page: ['frame'],
  frame: ['frame', 'rect', 'text', 'image'],
  rect: [],
  text: [],
  image: [],
}
