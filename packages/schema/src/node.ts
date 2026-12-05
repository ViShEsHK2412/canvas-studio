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

export const NodeType = z.enum(['page', 'frame', 'rect', 'ellipse', 'text', 'image'])
export type NodeType = z.infer<typeof NodeType>

const finite = z.number().finite()
/** Canvas coordinates: ±1,000,000 px keeps every frame inside Chrome's layout limits at max zoom. */
export const COORD_LIMIT = 1_000_000
const coord = finite.min(-COORD_LIMIT).max(COORD_LIMIT)
const length = finite.min(0).max(COORD_LIMIT)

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
  value: length.optional(),
  min: finite.min(0).optional(),
  max: finite.min(0).optional(),
})
export type Sizing = z.infer<typeof Sizing>

/**
 * Colors are CSS color strings: hex, a color function (rgb(), oklch(), …) or a named color.
 * Never url(), var() or anything that could load a resource or escape the declaration.
 */
const NAMED_COLORS = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor'.split(
    ' ',
  ),
)

export const Color = z
  .string()
  .max(64)
  .regex(
    /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\([0-9a-zA-Z.%,/\s+-]*\))$/,
    'not a supported CSS color',
  )
  .or(z.string().refine((v) => NAMED_COLORS.has(v.toLowerCase()), 'not a supported CSS color'))

const unit = z.number().min(0).max(1)
/** Degrees. Bounded only to keep values sane; CSS output is normalised to 0–360. */
const angle = finite.min(-3600).max(3600)

export const SolidPaint = z.strictObject({
  type: z.literal('solid'),
  color: Color,
  opacity: unit.default(1),
  visible: z.boolean().default(true),
})

export const GradientStop = z.strictObject({
  /** 0..1 along the gradient. Stops may be stored in any order; CSS output sorts them. */
  position: unit,
  color: Color,
  opacity: unit.default(1),
})
export type GradientStop = z.infer<typeof GradientStop>
const Stops = z.array(GradientStop).min(2, 'gradients need at least 2 stops').max(16)

/** A point in the node's box, 0..1 on each axis. */
export const UnitPoint = z.strictObject({ x: unit, y: unit })
export type UnitPoint = z.infer<typeof UnitPoint>

export const LinearPaint = z.strictObject({
  type: z.literal('linear'),
  stops: Stops,
  /** CSS convention: 180 = top → bottom, 90 = left → right. */
  angle: angle.default(180),
  opacity: unit.default(1),
  visible: z.boolean().default(true),
})
export const RadialPaint = z.strictObject({
  type: z.literal('radial'),
  stops: Stops,
  center: UnitPoint.default({ x: 0.5, y: 0.5 }),
  opacity: unit.default(1),
  visible: z.boolean().default(true),
})
export const AngularPaint = z.strictObject({
  type: z.literal('angular'),
  stops: Stops,
  /** Start angle, CSS conic convention: 0 = up, clockwise. */
  angle: angle.default(0),
  center: UnitPoint.default({ x: 0.5, y: 0.5 }),
  opacity: unit.default(1),
  visible: z.boolean().default(true),
})
export const Paint = z.discriminatedUnion('type', [
  SolidPaint,
  LinearPaint,
  RadialPaint,
  AngularPaint,
])
export type Paint = z.infer<typeof Paint>
export type SolidPaint = z.infer<typeof SolidPaint>
export type LinearPaint = z.infer<typeof LinearPaint>
export type RadialPaint = z.infer<typeof RadialPaint>
export type AngularPaint = z.infer<typeof AngularPaint>
export type GradientPaint = LinearPaint | RadialPaint | AngularPaint

export const BlendMode = z.enum([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
])
export type BlendMode = z.infer<typeof BlendMode>

/** Figma constraints: how a child follows its parent when the parent is resized. */
export const Constraints = z.strictObject({
  h: z.enum(['left', 'right', 'leftRight', 'center', 'scale']),
  v: z.enum(['top', 'bottom', 'topBottom', 'center', 'scale']),
})
export type Constraints = z.infer<typeof Constraints>

export const LayoutMode = z.enum(['none', 'row', 'column', 'grid'])
export type LayoutMode = z.infer<typeof LayoutMode>

/** Auto layout (Figma vocabulary; rendered as flexbox / grid). */
export const Layout = z.strictObject({
  mode: LayoutMode,
  gap: finite.min(0).optional(),
  /** Cross-axis gap when wrapping, or row gap in grid. */
  rowGap: finite.min(0).optional(),
  /** top, right, bottom, left */
  padding: z.tuple([finite.min(0), finite.min(0), finite.min(0), finite.min(0)]).optional(),
  /**
   * Main-axis distribution (CSS justify-content: `start` is main-start, so the right edge of a
   * reversed row). Around / evenly are Penpot's (layout_container.cljs); Figma has only between.
   */
  justify: z
    .enum(['start', 'center', 'end', 'space-between', 'space-around', 'space-evenly'])
    .optional(),
  /** Cross-axis alignment. */
  align: z.enum(['start', 'center', 'end', 'stretch', 'baseline']).optional(),
  wrap: z.boolean().optional(),
  /** Grid: number of equal columns. */
  columns: z.number().int().min(1).max(48).optional(),
  /** Children run last-to-first along the main axis (Penpot row-reverse / column-reverse). */
  reverse: z.boolean().optional(),
})
export type Layout = z.infer<typeof Layout>

/**
 * A ruler guide (research 20 §2.3; Figma plugin API `Guide {axis, offset}`, open-pencil
 * `CanvasGuide`). On a page `offset` is world px; on a top-level frame it is px from the frame's
 * top-left, so the guide moves, copies and deletes with the frame. The id keeps hover, selection
 * and a transfer between owners stable across undo. Editor-only: never CSS.
 */
export const RulerGuide = z.strictObject({
  id: z.string().regex(/^[a-z0-9]{1,16}$/, 'guide ids use lowercase letters and digits (max 16)'),
  /** 'x' = a vertical line at x = offset; 'y' = a horizontal line (open-pencil / Penpot axis). */
  axis: z.enum(['x', 'y']),
  offset: coord,
})
export type RulerGuide = z.infer<typeof RulerGuide>
/** Most guides one page or frame can hold. */
export const MAX_GUIDES = 256
export const Guides = z
  .array(RulerGuide)
  .max(MAX_GUIDES)
  .refine((g) => new Set(g.map((x) => x.id)).size === g.length, 'guide ids must be unique')

/**
 * Layout guides (Figma "Layout guide", research 20 §3.2): a uniform grid, columns or rows drawn
 * over a frame and snapped to. Names follow the Figma plugin API (`pattern`, `alignment`, `count`,
 * `sectionSize`, `gutterSize`, `offset`), as open-pencil does; colour and opacity split like a
 * paint. Defaults are Figma's new guide: a 10px grid in #FF0000 at 10% (open-pencil
 * LayoutGridSection.vue `defaultGrid`). Editor-only: never CSS.
 */
const GridPaint = {
  color: Color.default('#ff0000'),
  opacity: unit.default(0.1),
  /** A hidden guide is not drawn but still snaps (Figma: "Hidden guides still function"). */
  visible: z.boolean().default(true),
}
export const UniformGrid = z.strictObject({
  pattern: z.literal('grid'),
  sectionSize: finite.min(1).max(10_000).default(10),
  ...GridPaint,
})
const Stripes = {
  /** null = Auto (as many as fit); only with a fixed alignment. */
  count: z.number().int().min(1).max(1000).nullable().default(5),
  alignment: z.enum(['stretch', 'start', 'center', 'end']).default('stretch'),
  /** Column width / row height; required unless alignment is 'stretch'. */
  sectionSize: finite.min(1).max(COORD_LIMIT).optional(),
  gutterSize: finite.min(0).max(COORD_LIMIT).default(20),
  /** Margin when stretched, offset from the aligned edge when fixed (Figma `offset`). */
  offset: finite.min(0).max(COORD_LIMIT).default(0),
  ...GridPaint,
}
export const ColumnsGrid = z.strictObject({ pattern: z.literal('columns'), ...Stripes })
export const RowsGrid = z.strictObject({ pattern: z.literal('rows'), ...Stripes })
export const LayoutGrid = z
  .discriminatedUnion('pattern', [UniformGrid, ColumnsGrid, RowsGrid])
  .refine(
    (g) =>
      g.pattern === 'grid' ||
      (g.alignment === 'stretch' ? g.count !== null : g.sectionSize !== undefined),
    'stretched layout guides need a count; fixed ones need a section size',
  )
export type LayoutGrid = z.infer<typeof LayoutGrid>
/** Most layout guides one frame can hold. */
export const MAX_LAYOUT_GRIDS = 32

/** Justify values that spread children out (the gap field then shows the mode, not a number). */
export const isSpread = (justify: Layout['justify']): boolean =>
  justify === 'space-between' || justify === 'space-around' || justify === 'space-evenly'

export const Stroke = z.strictObject({
  color: Color,
  opacity: z.number().min(0).max(1).default(1),
  width: finite.min(0).max(1000),
  align: z.enum(['inside', 'center', 'outside']).default('inside'),
  visible: z.boolean().default(true),
  /** Per-side widths [top, right, bottom, left]; when present it replaces `width` on each side. */
  sides: z
    .tuple([
      finite.min(0).max(1000),
      finite.min(0).max(1000),
      finite.min(0).max(1000),
      finite.min(0).max(1000),
    ])
    .optional(),
  /**
   * [dash, gap] in px. Rendered as `border-style: dashed`, so the browser picks the actual dash
   * length: approximate, not exact.
   */
  dash: z.tuple([finite.gt(0).max(1000), finite.gt(0).max(1000)]).optional(),
})
export type Stroke = z.infer<typeof Stroke>

const Shadow = {
  x: coord,
  y: coord,
  blur: length,
  spread: coord.default(0),
  color: Color,
  visible: z.boolean().default(true),
}
export const Effect = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('dropShadow'), ...Shadow }),
  z.strictObject({ type: z.literal('innerShadow'), ...Shadow }),
  z.strictObject({
    type: z.literal('layerBlur'),
    radius: finite.min(0).max(1000),
    visible: z.boolean().default(true),
  }),
  z.strictObject({
    type: z.literal('backgroundBlur'),
    radius: finite.min(0).max(1000),
    visible: z.boolean().default(true),
  }),
])
export type Effect = z.infer<typeof Effect>

// Letters and digits in any script (CSS identifiers allow them); no brackets, colons or ;.
const FontFamily = z.string().regex(/^[\p{L}\p{M}\p{N}_\s,'"-]{1,120}$/u)
const FontSize = finite.min(1).max(1000)
const FontWeight = z.number().int().min(1).max(1000)
const LetterSpacing = finite.min(-1).max(5)
const Decoration = z.enum(['none', 'underline', 'strike'])

const SS = Array.from({ length: 20 }, (_, i) => `ss${String(i + 1).padStart(2, '0')}` as const)
/**
 * OpenType feature tags the panel can switch (Figma Type settings → Details; open-pencil
 * `packages/vue/src/controls/typography/features.ts`, MIT). Features a font applies by itself
 * (ccmp, locl, mark…) are never offered, so they are not here.
 */
export const FeatureTag = z.enum([
  'liga',
  'calt',
  'kern',
  'dlig',
  'hlig',
  'case',
  'cpsp',
  'pnum',
  'tnum',
  'lnum',
  'onum',
  'frac',
  'zero',
  'sups',
  'subs',
  'ordn',
  'salt',
  'swsh',
  'titl',
  ...SS,
])
export type FeatureTag = z.infer<typeof FeatureTag>
/**
 * OpenType switches (Figma Type details, open-pencil `fontFeatures`). Only stored when they differ
 * from the font's default: `liga` / `calt` / `kern` are stored as false, the rest as true.
 * A partial record: a record with an enum key would require every tag.
 */
export const FontFeatures = z.partialRecord(FeatureTag, z.boolean())
export type FontFeatures = z.infer<typeof FontFeatures>

/** Figma nests list items at most this deep (open-pencil MAX_LIST_INDENTATION). */
export const MAX_LIST_LEVEL = 5

/** The type style of a whole text node; `text.runs` override parts of it per range. */
export const Font = z.strictObject({
  family: FontFamily.optional(),
  size: FontSize.optional(),
  weight: FontWeight.optional(),
  /** px when > 4, otherwise a multiplier. */
  lineHeight: finite.min(0).max(1000).optional(),
  /** em */
  letterSpacing: LetterSpacing.optional(),
  align: z.enum(['left', 'center', 'right', 'justify']).optional(),
  /**
   * Where the text sits in a box taller than it (fixed height): Figma "Align top / middle /
   * bottom", open-pencil `textAlignVertical`, Penpot vertical-align. Default top.
   */
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  /** px between paragraphs (lines split by a newline): Figma / open-pencil `paragraphSpacing`. */
  paragraphSpacing: finite.min(0).max(1000).optional(),
  italic: z.boolean().optional(),
  case: z.enum(['none', 'upper', 'lower', 'title']).optional(),
  decoration: Decoration.optional(),
  /** Truncate after this many lines (with an ellipsis). */
  maxLines: z.number().int().min(1).max(1000).optional(),
  /** Vertical trim: cut the box to cap height / baseline (`text-box`). */
  trim: z.boolean().optional(),
  /** px between two list items (Figma / open-pencil `listSpacing`). Paragraph spacing applies elsewhere. */
  listSpacing: finite.min(0).max(1000).optional(),
  /** List markers hang outside the text box (Figma / open-pencil `hangingList`). */
  hangingList: z.boolean().optional(),
  /** OpenType switches for the whole layer (CSS `font-feature-settings`, `font-kerning`). */
  features: FontFeatures.optional(),
})
export type Font = z.infer<typeof Font>

/** Links Figma accepts (open-pencil `packages/core/src/text/links.ts` LINK_URL), without tel:. */
const LINK_URL = /^(?:https?:\/\/[^\s/?#]+\S*|mailto:\S+)$/
const FOLLOWABLE = new Set(['http:', 'https:', 'mailto:'])
// The WHATWG URL parser (browsers and Node have it; this package is typed without DOM or Node).
const ParseUrl = (globalThis as unknown as { URL: new (v: string) => { protocol: string } }).URL
/** A link target: http, https or mailto only, at most 2048 characters, nothing that hides text. */
export const LinkUrl = z
  .string()
  .max(2048, 'links can be at most 2048 characters')
  .regex(LINK_URL, 'links are http(s):// or mailto: addresses')
  .refine((v) => !UNSAFE_TEXT.test(v), 'links cannot contain control or text-direction characters')
  .refine((v) => {
    try {
      return FOLLOWABLE.has(new ParseUrl(v).protocol)
    } catch {
      return false
    }
  }, 'not a valid link')

/**
 * The style of a range of characters: what Figma, open-pencil (`StyleRun`) and Penpot style per
 * range from the panel. Keys left out use the node's `font` (and its fills for `color`).
 */
export const RunStyle = z.strictObject({
  family: FontFamily.optional(),
  size: FontSize.optional(),
  weight: FontWeight.optional(),
  italic: z.boolean().optional(),
  /** em */
  letterSpacing: LetterSpacing.optional(),
  decoration: Decoration.optional(),
  /** A solid text colour for the range (the node's fills paint the rest). */
  color: Color.optional(),
  /**
   * Where the range links to (Figma `hyperlink` of type URL, open-pencil `hyperlink`). The canvas
   * draws it as plain styled text; only export renders an <a>.
   */
  link: LinkUrl.optional(),
  /** OpenType switches for the range, merged over the node's (`runCss` emits the merged list). */
  features: FontFeatures.optional(),
})
export type RunStyle = z.infer<typeof RunStyle>

export const TextRun = z.strictObject({
  /** Offsets are UTF-16 code units. */
  start: z.number().int().min(0),
  length: z.number().int().min(0),
  style: RunStyle,
})

/** Largest image the asset store accepts (bytes). */
export const ASSET_MAX_BYTES = 20 * 1024 * 1024

/**
 * A stored image: `<sha256>.<ext>` in the project's `assets` folder, served at `/assets/<name>`.
 * Raster formats only (SVG can carry script).
 */
export const AssetRef = z
  .string()
  .regex(/^[a-f0-9]{64}\.(png|jpg|gif|webp|avif)$/, 'not an asset name')

/** An image layer's picture. `fill` covers the box (cropping), `fit` shows it whole, `stretch` distorts. */
export const ImageContent = z.strictObject({
  src: AssetRef,
  fit: z.enum(['fill', 'fit', 'stretch']).default('fill'),
  alt: z.string().max(500).optional(),
})
export type ImageContent = z.infer<typeof ImageContent>

/** Most style runs one text layer can hold. */
export const MAX_TEXT_RUNS = 10_000

/**
 * One paragraph's list state (Figma `textData.lines[i]`, open-pencil `TextParagraphStyle`, Penpot
 * paragraph `:list-style-type`). `{}` is a plain paragraph.
 */
export const ParagraphStyle = z
  .strictObject({
    list: z.enum(['bullet', 'number']).optional(),
    /** Nesting, 1..5. Only list items have one; when it is left out, a list item is level 1. */
    level: z.number().int().min(1).max(MAX_LIST_LEVEL).optional(),
  })
  .refine((p) => p.level === undefined || p.list !== undefined, 'only list items have a level')
export type ParagraphStyle = z.infer<typeof ParagraphStyle>

export const TextContent = z
  .strictObject({
    characters: z.string().max(100_000),
    runs: z.array(TextRun).max(MAX_TEXT_RUNS).default([]),
    /**
     * Per paragraph (characters split at newlines), by index. Missing entries are plain, and a
     * trailing run of `{}` is trimmed, so text without lists has no `paragraphs` at all. Setting
     * `characters` without `paragraphs` drops the list state.
     */
    paragraphs: z.array(ParagraphStyle).max(100_001).optional(),
  })
  .superRefine((t, ctx) => {
    if (!t.paragraphs) return
    let count = 1
    for (const ch of t.characters) if (ch === '\n') count++
    if (t.paragraphs.length > count)
      ctx.addIssue({
        code: 'custom',
        message: 'more paragraph styles than paragraphs',
        path: ['paragraphs'],
      })
  })
export type TextContent = z.infer<typeof TextContent>

/** Props that ops may set. Structural fields (id, type, parentId, children) are excluded. */
export const NodeProps = z.strictObject({
  name: Name,
  /** 'absolute' ignores the parent's auto layout and uses x/y. */
  position: z.enum(['auto', 'absolute']),
  x: coord,
  y: coord,
  rotation: finite,
  /**
   * Mirror the layer inside its own box (Figma Flip horizontal / vertical, Shift+H / Shift+V;
   * open-pencil `flipX`/`flipY`). The box keeps its place; rotation turns the mirrored box.
   */
  flipX: z.boolean(),
  flipY: z.boolean(),
  width: Sizing,
  height: Sizing,
  layout: Layout,
  /** Clip content to the node bounds (frames default to true when unset). */
  clip: z.boolean(),
  fills: z.array(Paint).max(32),
  strokes: z.array(Stroke).max(16),
  effects: z.array(Effect).max(16),
  font: Font,
  radius: z.tuple([finite.min(0), finite.min(0), finite.min(0), finite.min(0)]),
  /** Figma corner smoothing, 0..1 (0.6 = iOS). Approximated with `corner-shape: superellipse()`. */
  cornerSmoothing: unit,
  blend: BlendMode,
  /** Used by the editor when a parent is resized (geometry applyConstraints); not CSS. */
  constraints: Constraints,
  /** Ruler guides of a page or a top-level frame (editor-only, not CSS). */
  guides: Guides,
  /** Layout guides of a frame (editor-only, not CSS). */
  layoutGrids: z.array(LayoutGrid).max(MAX_LAYOUT_GRIDS),
  opacity: z.number().min(0).max(1),
  hidden: z.boolean(),
  locked: z.boolean(),
  tag: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  text: TextContent,
  image: ImageContent,
  attrs: z.record(z.string().regex(/^[a-zA-Z_:][\w:.-]{0,63}$/), z.string().max(2000)),
  /** Escape hatch for CSS the panel doesn't model. No url(), imports or expressions. */
  css: z.record(
    z.string().regex(/^-?[a-z][a-z0-9-]{0,63}$/),
    z
      .string()
      .max(2000)
      .refine(
        (v) =>
          !/(url|image-set|image|cross-fade|element|src|expression|attr|paint|env)\s*\(|@import|[{};<>\\]|\/\*/i.test(
            v,
          ),
        'unsafe CSS value',
      ),
  ),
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
  frame: ['frame', 'rect', 'ellipse', 'text', 'image'],
  rect: [],
  text: [],
  image: [],
  ellipse: [],
}
