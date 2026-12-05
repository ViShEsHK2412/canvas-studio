import type {
  CanvasNode,
  Effect,
  Font,
  GradientPaint,
  Layout,
  Paint,
  RunStyle,
  Sizing,
  Stroke,
} from '@canvas/schema'
import { featureCss, LIST_RULES } from './text.ts'

/**
 * THE node → CSS mapping (PLAN §2). Rendering on the canvas, HTML export and React export all use
 * this table, so what you see is what exports. Pure: no DOM.
 */
export type Css = Record<string, string>

const px = (v: number) => `${round(v)}px`
const round = (v: number) => Math.round(v * 100) / 100

/** A solid color at an opacity, without needing to parse the color format. */
export function colorWithOpacity(color: string, opacity: number): string {
  if (opacity >= 1) return color
  if (opacity <= 0) return 'transparent'
  return `color-mix(in srgb, ${color} ${round(opacity * 100)}%, transparent)`
}

const visible = <T extends { visible?: boolean }>(items: readonly T[] | undefined) =>
  (items ?? []).filter((i) => i.visible !== false)

const JUSTIFY: Record<NonNullable<Layout['justify']>, string> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  'space-between': 'space-between',
  'space-around': 'space-around',
  'space-evenly': 'space-evenly',
}
const ALIGN: Record<NonNullable<Layout['align']>, string> = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
  baseline: 'baseline',
}

export function isAutoLayout(node: CanvasNode | undefined): boolean {
  const mode = node?.layout?.mode
  return mode === 'row' || mode === 'column' || mode === 'grid'
}

/** Is `node` positioned by its parent's auto layout (vs. absolute x/y)? */
export function inFlow(node: CanvasNode, parent: CanvasNode | undefined): boolean {
  return isAutoLayout(parent) && node.position !== 'absolute'
}

function sizing(
  axis: 'width' | 'height',
  size: Sizing | undefined,
  node: CanvasNode,
  parent: CanvasNode | undefined,
  css: Css,
) {
  const mode = size?.mode ?? (size?.value !== undefined ? 'fixed' : 'hug')
  const flowing = inFlow(node, parent)
  const parentMode = parent?.layout?.mode
  const mainAxis = parentMode === 'row' ? 'width' : parentMode === 'column' ? 'height' : null
  const minKey = axis === 'width' ? 'min-width' : 'min-height'
  if (mode === 'fixed') {
    css[axis] = px(size?.value ?? 0)
    if (flowing) css['flex-shrink'] = '0'
  } else if (mode === 'fill') {
    if (flowing && axis === mainAxis) {
      css.flex = '1 1 0'
      css[minKey] = '0'
    } else if (flowing && parentMode !== 'grid') {
      css['align-self'] = 'stretch'
    } else {
      css[axis] = '100%'
    }
  } else if (node.type === 'text' && axis === 'width') {
    css.width = 'max-content'
  } else {
    css[axis] = 'fit-content'
  }
  if (size?.min !== undefined) css[minKey] = px(size.min)
  if (size?.max !== undefined) css[axis === 'width' ? 'max-width' : 'max-height'] = px(size.max)
}

function layoutCss(layout: Layout | undefined, css: Css) {
  if (!layout || layout.mode === 'none') return
  const [t, r, b, l] = layout.padding ?? [0, 0, 0, 0]
  if (t || r || b || l) css.padding = `${px(t)} ${px(r)} ${px(b)} ${px(l)}`
  if (layout.mode === 'grid') {
    css.display = 'grid'
    css['grid-template-columns'] = `repeat(${layout.columns ?? 2}, minmax(0, 1fr))`
    if (layout.gap !== undefined) css['column-gap'] = px(layout.gap)
    css['row-gap'] = px(layout.rowGap ?? layout.gap ?? 0)
    if (layout.align) css['align-items'] = ALIGN[layout.align]
    return
  }
  css.display = 'flex'
  css['flex-direction'] = layout.reverse ? `${layout.mode}-reverse` : layout.mode
  if (layout.wrap) css['flex-wrap'] = 'wrap'
  // Main-axis gap is the column gap in a row and the row gap in a column.
  const main = layout.gap ?? 0
  const cross = layout.rowGap ?? (layout.wrap ? main : 0)
  if (layout.mode === 'row') {
    if (main) css['column-gap'] = px(main)
    if (cross) css['row-gap'] = px(cross)
  } else {
    if (main) css['row-gap'] = px(main)
    if (cross) css['column-gap'] = px(cross)
  }
  if (layout.justify) css['justify-content'] = JUSTIFY[layout.justify]
  if (layout.align) css['align-items'] = ALIGN[layout.align]
  if (layout.wrap && layout.align) css['align-content'] = ALIGN[layout.align]
}

const pct = (v: number) => `${round(v * 100)}%`
/** Any angle in degrees, normalised to 0–360. */
const deg = (a: number) => `${round(((a % 360) + 360) % 360)}deg`
const CENTER = { x: 0.5, y: 0.5 }

/** Stops sorted by position; each stop's opacity is multiplied by the paint's. */
function stopsCss(paint: GradientPaint): string {
  const opacity = paint.opacity ?? 1
  return [...paint.stops]
    .sort((a, b) => a.position - b.position)
    .map((s) => `${colorWithOpacity(s.color, (s.opacity ?? 1) * opacity)} ${pct(s.position)}`)
    .join(', ')
}

/**
 * One paint as a CSS <image>, so paints can stack as background layers. A solid becomes a flat
 * gradient. Linear uses CSS angles (180 = top → bottom); radial is an ellipse reaching the
 * farthest corner from its centre; angular is a conic gradient (0 = up, clockwise).
 */
export function paintImage(paint: Paint): string {
  switch (paint.type) {
    case 'solid': {
      const c = colorWithOpacity(paint.color, paint.opacity ?? 1)
      return `linear-gradient(${c}, ${c})`
    }
    case 'linear':
      return `linear-gradient(${deg(paint.angle ?? 180)}, ${stopsCss(paint)})`
    case 'radial': {
      const c = paint.center ?? CENTER
      return `radial-gradient(ellipse farthest-corner at ${pct(c.x)} ${pct(c.y)}, ${stopsCss(paint)})`
    }
    case 'angular': {
      const c = paint.center ?? CENTER
      return `conic-gradient(from ${deg(paint.angle ?? 0)} at ${pct(c.x)} ${pct(c.y)}, ${stopsCss(paint)})`
    }
  }
}

/** One paint as a CSS `background` value: a plain color for solids. For swatches and previews. */
export function paintBackground(paint: Paint): string {
  return paint.type === 'solid'
    ? colorWithOpacity(paint.color, paint.opacity ?? 1)
    : paintImage(paint)
}

/** Fills are bottom → top in the array; CSS background layers are top → bottom. */
const paintLayers = (paints: readonly Paint[]) => [...paints].reverse().map(paintImage).join(', ')

function fillsCss(fills: readonly Paint[] | undefined, isText: boolean, css: Css) {
  const shown = visible(fills)
  const top = shown.at(-1)
  if (!top) return
  if (isText) {
    if (top.type === 'solid') {
      css.color = colorWithOpacity(top.color, top.opacity ?? 1)
      return
    }
    // Gradient text: paint the fills behind the text and clip them to the glyphs.
    css['background-image'] = paintLayers(shown)
    css['-webkit-background-clip'] = 'text'
    css['background-clip'] = 'text'
    css.color = 'transparent'
    return
  }
  if (shown.length === 1 && top.type === 'solid') {
    css['background-color'] = colorWithOpacity(top.color, top.opacity ?? 1)
    return
  }
  css['background-image'] = paintLayers(shown)
}

/** Figma corner smoothing → `corner-shape` (Chrome 139+), or undefined when not needed. */
function cornerShape(node: CanvasNode): string | undefined {
  const s = node.cornerSmoothing ?? 0
  if (s <= 0 || !node.radius?.some((r) => r > 0)) return undefined
  // superellipse(k): k = 1 is a plain round corner, k = 2 is the CSS `squircle` keyword.
  // Linear in k: 0 → omitted (round), 0.6 (iOS) → 1.6, 1 → 2 (squircle). An approximation: CSS
  // superellipse stays inside the radius box while Figma's curve extends past it (research 05 §3.2).
  return `superellipse(${round(1 + Math.min(1, s))})`
}

/**
 * The width of a stroke drawn the cheap way (box-shadow): a solid stroke with the same width on
 * every side. Null when the stroke needs a border overlay (dashed, or per-side widths).
 */
function uniformWidth(s: Stroke): number | null {
  if (s.dash) return null
  if (!s.sides) return s.width
  const [t, r, b, l] = s.sides
  return t === r && r === b && b === l ? t : null
}

/**
 * Strokes never change layout (Figma's default). Simple outside strokes are a box-shadow on the
 * element; everything else goes on overlay layers (strokeOverlayCss) above the node's children.
 * Strokes, like fills, are bottom → top in the array; box-shadow lists are top → bottom.
 */
function outsideStrokeShadows(strokes: readonly Stroke[] | undefined): string[] {
  const shadows: string[] = []
  for (const s of visible(strokes)) {
    const w = uniformWidth(s)
    if (w === null || w <= 0 || s.align !== 'outside') continue
    shadows.unshift(`0 0 0 ${px(w)} ${colorWithOpacity(s.color, s.opacity ?? 1)}`)
  }
  return shadows
}

const overlayBase = (): Css => ({ position: 'absolute', inset: '0', 'pointer-events': 'none' })

function shadowLayer(node: CanvasNode, shadows: string[]): Css {
  const css = overlayBase()
  css['box-shadow'] = shadows.join(', ')
  if (node.type === 'ellipse') css['border-radius'] = '50%'
  else if (node.radius?.some((r) => r > 0)) css['border-radius'] = node.radius.map(px).join(' ')
  const shape = cornerShape(node)
  if (shape) css['corner-shape'] = shape
  return css
}

/**
 * A dashed and/or per-side stroke: a box with a real border, pushed out by 0 (inside), half the
 * width (center) or the full width (outside) on each side, with its radius grown to match.
 * `dash` maps to `border-style: dashed`; CSS has no dash length, so it is approximate.
 */
function borderLayer(node: CanvasNode, s: Stroke): Css {
  const [t, r, b, l] = s.sides ?? [s.width, s.width, s.width, s.width]
  const k = s.align === 'inside' ? 0 : s.align === 'center' ? 0.5 : 1
  const css = overlayBase()
  if (k) css.inset = [t, r, b, l].map((w) => px(-w * k)).join(' ')
  css['box-sizing'] = 'border-box'
  css['border-style'] = s.dash ? 'dashed' : 'solid'
  css['border-width'] = [t, r, b, l].map(px).join(' ')
  css['border-color'] = colorWithOpacity(s.color, s.opacity ?? 1)
  if (node.type === 'ellipse') css['border-radius'] = '50%'
  else if (node.radius?.some((v) => v > 0)) {
    const [tl, tr, br, bl] = node.radius
    // Sharp corners stay sharp; rounded ones grow by the offset on each axis (elliptical when the
    // two sides meeting at a corner differ).
    const grow = (rad: number, d: number) => (rad > 0 ? Math.max(0, rad + d * k) : 0)
    const h = [grow(tl, l), grow(tr, r), grow(br, r), grow(bl, l)].map(px).join(' ')
    const v = [grow(tl, t), grow(tr, t), grow(br, b), grow(bl, b)].map(px).join(' ')
    css['border-radius'] = h === v ? h : `${h} / ${v}`
  }
  const shape = cornerShape(node)
  if (shape) css['corner-shape'] = shape
  return css
}

/**
 * The stroke layers drawn above a node's content, bottom → top: absolutely positioned boxes over
 * the node (child elements on the canvas, ::after-style rules on export). Runs of simple
 * inside/center strokes share one box-shadow layer; each dashed or per-side stroke gets its own
 * border layer. Empty when not needed (and always for text).
 */
export function strokeOverlayCss(node: CanvasNode): Css[] {
  if (node.type === 'text') return []
  const layers: Css[] = []
  let shadows: string[] = []
  const flush = () => {
    if (shadows.length) layers.push(shadowLayer(node, shadows))
    shadows = []
  }
  for (const s of visible(node.strokes)) {
    const w = uniformWidth(s)
    if (w === null) {
      const [t, r, b, l] = s.sides ?? [s.width, s.width, s.width, s.width]
      if (t <= 0 && r <= 0 && b <= 0 && l <= 0) continue
      flush()
      layers.push(borderLayer(node, s))
      continue
    }
    if (w <= 0 || s.align === 'outside') continue
    const c = colorWithOpacity(s.color, s.opacity ?? 1)
    // Later strokes paint on top, and box-shadow lists start with the top one.
    shadows.unshift(
      ...(s.align === 'center'
        ? [`inset 0 0 0 ${px(w / 2)} ${c}`, `0 0 0 ${px(w / 2)} ${c}`]
        : [`inset 0 0 0 ${px(w)} ${c}`]),
    )
  }
  flush()
  return layers
}

function effectsCss(effects: readonly Effect[] | undefined, css: Css, shadows: string[]) {
  const filters: string[] = []
  for (const e of visible(effects)) {
    if (e.type === 'dropShadow' || e.type === 'innerShadow') {
      const inset = e.type === 'innerShadow' ? 'inset ' : ''
      shadows.push(`${inset}${px(e.x)} ${px(e.y)} ${px(e.blur)} ${px(e.spread ?? 0)} ${e.color}`)
    } else if (e.type === 'layerBlur') {
      // Figma's blur value is about twice CSS's (research 05).
      filters.push(`blur(${px(e.radius / 2)})`)
    } else {
      css['backdrop-filter'] = `blur(${px(e.radius / 2)})`
    }
  }
  if (filters.length) css.filter = filters.join(' ')
}

function fontCss(node: CanvasNode, css: Css) {
  const f = node.font
  css['white-space'] =
    node.width?.mode === 'fixed' || node.width?.mode === 'fill' ? 'pre-wrap' : 'pre'
  css['overflow-wrap'] = 'break-word'
  // Gradient text has a transparent colour: list markers take the gradient's first stop instead.
  const top = node.text?.paragraphs?.length ? visible(node.fills).at(-1) : undefined
  if (top && top.type !== 'solid') {
    const first = [...top.stops].sort((a, b) => a.position - b.position)[0]
    if (first)
      css['--cs-marker-color'] = colorWithOpacity(
        first.color,
        (first.opacity ?? 1) * (top.opacity ?? 1),
      )
  }
  if (!f) return
  if (f.family) css['font-family'] = f.family
  if (f.size !== undefined) css['font-size'] = px(f.size)
  if (f.weight !== undefined) css['font-weight'] = String(f.weight)
  if (f.lineHeight !== undefined)
    css['line-height'] = f.lineHeight > 4 ? px(f.lineHeight) : String(f.lineHeight)
  if (f.letterSpacing !== undefined) css['letter-spacing'] = `${round(f.letterSpacing)}em`
  if (f.align) css['text-align'] = f.align
  if (f.italic) css['font-style'] = 'italic'
  if (f.case && f.case !== 'none') css['text-transform'] = CASE[f.case]
  if (f.decoration && f.decoration !== 'none')
    css['text-decoration-line'] = f.decoration === 'strike' ? 'line-through' : 'underline'
  // Vertical trim (Chrome 133+, Safari 18.2+): cut the line box to cap height and baseline.
  if (f.trim) css['text-box'] = 'trim-both cap alphabetic'
  if (f.paragraphSpacing) css['--cs-paragraph-spacing'] = px(f.paragraphSpacing)
  // Lists (research 21 §1.4): list spacing between two items, hanging markers, and a marker
  // colour that stays visible on gradient text (whose own colour is transparent).
  if (f.listSpacing) css['--cs-list-spacing'] = px(f.listSpacing)
  if (f.hangingList) css['--cs-list-hang'] = '0px'
  Object.assign(css, featureCss(f.features))
  // Max lines clips with overflow: hidden, which also clips hanging list markers (a known limit).
  if (f.maxLines !== undefined) {
    // Truncate with an ellipsis. Set before `hidden` in cssFor, which still wins with display:none.
    css.display = '-webkit-box'
    css['-webkit-box-orient'] = 'vertical'
    css['-webkit-line-clamp'] = String(f.maxLines)
    css.overflow = 'hidden'
  } else if (f.verticalAlign && f.verticalAlign !== 'top' && heightMode(node) !== 'hug') {
    // Figma "Align middle / bottom" (open-pencil `textAlignVertical`, Penpot vertical-align: a
    // flex column on the text box). Only a box taller than its text shows it; a hug height is
    // always exactly the text. Max lines needs `-webkit-box`, so it wins over this.
    css.display = 'flex'
    css['flex-direction'] = 'column'
    css['justify-content'] = f.verticalAlign === 'middle' ? 'center' : 'flex-end'
  }
}

/**
 * Rules every text node needs, for the canvas frame page and for exports: one `<p>` per paragraph
 * (the DOM Lexical edits, research 02 §6.1, so entering edit mode moves nothing), no margins, and
 * Figma's paragraph spacing between paragraphs (`--cs-paragraph-spacing`, set by cssFor), and
 * list paragraphs (text.ts LIST_RULES).
 */
export const TEXT_RULES = `[data-text] > p { margin: 0; } [data-text] > p + p { margin-top: var(--cs-paragraph-spacing, 0px); } ${LIST_RULES}`

/**
 * CSS for one styled range of a text node (a `<span>` inside its paragraph). Keys the run leaves
 * out inherit from the node. Same mapping as the node's own font (fontCss). `base` is the node's
 * font: a span's `font-feature-settings` replaces the paragraph's list instead of adding to it, so
 * a range with features of its own emits the node's merged with its own. A link draws as the text's
 * own colour and decoration (open-pencil dom-css `linkElement`), so it adds no CSS.
 */
export function runCss(style: RunStyle | undefined, base?: Font): Css {
  const css: Css = {}
  if (!style) return css
  if (style.features) Object.assign(css, featureCss({ ...base?.features, ...style.features }, true))
  if (style.family) css['font-family'] = style.family
  if (style.size !== undefined) css['font-size'] = px(style.size)
  if (style.weight !== undefined) css['font-weight'] = String(style.weight)
  if (style.italic !== undefined) css['font-style'] = style.italic ? 'italic' : 'normal'
  if (style.letterSpacing !== undefined) css['letter-spacing'] = `${round(style.letterSpacing)}em`
  if (style.decoration !== undefined)
    css['text-decoration-line'] =
      style.decoration === 'strike'
        ? 'line-through'
        : style.decoration === 'underline'
          ? 'underline'
          : 'none'
  // Over gradient text (transparent colour, fills clipped to the glyphs) a coloured range paints
  // its own glyphs on top.
  if (style.color) css.color = style.color
  return css
}

/** The height mode as `sizing` reads it: no mode with a value is fixed, nothing at all is hug. */
const heightMode = (node: CanvasNode) =>
  node.height?.mode ?? (node.height?.value !== undefined ? 'fixed' : 'hug')

const CASE: Record<Exclude<NonNullable<Font['case']>, 'none'>, string> = {
  upper: 'uppercase',
  lower: 'lowercase',
  title: 'capitalize',
}

/**
 * Rotation then flip, both from the box's top-left (origin `0 0`). A flip mirrors the layer inside
 * its own box: `translate(100%) scale(-1, 1)` (open-pencil `svg/export.ts`: translate by the width,
 * then scale -1; percentages are the element's own size, so Hug and Fill sizes work too). Composed
 * after the rotation, so the rotated box stays where it is and its content is mirrored in it.
 * Top-level frames never rotate, but they can flip.
 */
export function transformCss(node: CanvasNode, isRoot = false): string | undefined {
  const parts: string[] = []
  if (node.rotation && !isRoot) parts.push(`rotate(${round(-node.rotation)}deg)`)
  if (node.flipX || node.flipY) {
    parts.push(`translate(${node.flipX ? '100%' : '0'}, ${node.flipY ? '100%' : '0'})`)
    parts.push(`scale(${node.flipX ? -1 : 1}, ${node.flipY ? -1 : 1})`)
  }
  return parts.length ? parts.join(' ') : undefined
}

/**
 * CSS for one node. `isRoot` is the top-level frame, which fills its iframe exactly.
 */
export function cssFor(node: CanvasNode, parent: CanvasNode | undefined, isRoot = false): Css {
  const css: Css = { 'box-sizing': 'border-box' }
  if (isRoot) {
    css.position = 'relative'
    css.width = '100%'
    css.height = '100%'
  } else {
    if (inFlow(node, parent)) css.position = 'relative'
    else {
      css.position = 'absolute'
      css.left = px(node.x ?? 0)
      css.top = px(node.y ?? 0)
    }
    sizing('width', node.width, node, parent, css)
    sizing('height', node.height, node, parent, css)
  }
  if (node.type === 'frame' || node.type === 'page') {
    if (!css.display) css.display = 'block'
    layoutCss(node.layout, css)
    if (node.clip ?? node.type === 'frame') css.overflow = 'clip'
  }
  // An ellipse is a box with fully round corners (its own radius doesn't apply).
  if (node.type === 'ellipse') css['border-radius'] = '50%'
  // The picture (an <img> child) is cut to the layer's box and corner radius.
  if (node.type === 'image') css.overflow = 'clip'
  fillsCss(node.fills, node.type === 'text', css)
  const shadows = outsideStrokeShadows(node.strokes)
  effectsCss(node.effects, css, shadows)
  if (shadows.length) css['box-shadow'] = shadows.join(', ')
  const radius = node.radius
  if (node.type !== 'ellipse' && radius?.some((r) => r > 0))
    css['border-radius'] = radius.map(px).join(' ')
  const shape = cornerShape(node)
  if (shape) css['corner-shape'] = shape
  if (node.blend && node.blend !== 'normal') css['mix-blend-mode'] = node.blend
  if (node.opacity !== undefined && node.opacity < 1) css.opacity = String(round(node.opacity))
  const transform = transformCss(node, isRoot)
  if (transform) {
    // Figma: positive rotation = counter-clockwise around the node's top-left.
    css['transform-origin'] = '0 0'
    css.transform = transform
  }
  if (node.type === 'text') fontCss(node, css)
  // A hidden top-level frame still shows on the canvas (dimmed by the editor), like Figma.
  if (node.hidden && !isRoot) css.display = 'none'
  for (const [key, value] of Object.entries(node.css ?? {})) css[key] = value
  return css
}

/** Size of a top-level frame's iframe. Unset sizes fall back to 100px so nothing is invisible. */
export function frameSize(node: CanvasNode): { width: number; height: number } {
  return {
    width: Math.max(1, node.width?.value ?? 100),
    height: Math.max(1, node.height?.value ?? 100),
  }
}

/** Declarations as a style attribute string (export, tests, server-side rendering). */
export function cssText(css: Css): string {
  return Object.entries(css)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ')
}
