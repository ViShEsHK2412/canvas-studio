import type { CanvasNode, Effect, Layout, Paint, Sizing, Stroke } from '@canvas/schema'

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
  css['flex-direction'] = layout.mode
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

/** Fills are bottom → top in the array; CSS background layers are top → bottom. */
function fillsCss(fills: readonly Paint[] | undefined, isText: boolean, css: Css) {
  const shown = visible(fills)
  if (shown.length === 0) return
  if (isText) {
    const top = shown.at(-1) as Paint
    css.color = colorWithOpacity(top.color, top.opacity ?? 1)
    return
  }
  if (shown.length === 1) {
    const only = shown[0] as Paint
    css['background-color'] = colorWithOpacity(only.color, only.opacity ?? 1)
    return
  }
  css['background-image'] = [...shown]
    .reverse()
    .map((f) => {
      const c = colorWithOpacity(f.color, f.opacity ?? 1)
      return `linear-gradient(${c}, ${c})`
    })
    .join(', ')
}

/** Strokes never change layout (like Figma's default): drawn with box-shadow / outline. */
/**
 * Strokes never change layout (Figma's default). Outside strokes are a box-shadow on the element;
 * inside and center strokes go on a separate top layer (strokeOverlayCss) so the node's own
 * children can never paint over them.
 */
function outsideStrokeShadows(strokes: readonly Stroke[] | undefined): string[] {
  const shadows: string[] = []
  for (const s of visible(strokes)) {
    if (s.width <= 0 || s.align !== 'outside') continue
    shadows.push(`0 0 0 ${px(s.width)} ${colorWithOpacity(s.color, s.opacity ?? 1)}`)
  }
  return shadows
}

/**
 * The stroke layer drawn above a node's content: an absolutely positioned box filling the node
 * (rendered as a child element on the canvas, a ::after rule on export). Null when not needed.
 */
export function strokeOverlayCss(node: CanvasNode): Css | null {
  if (node.type === 'text') return null
  const shadows: string[] = []
  for (const s of visible(node.strokes)) {
    if (s.width <= 0 || s.align === 'outside') continue
    const c = colorWithOpacity(s.color, s.opacity ?? 1)
    if (s.align === 'center') {
      // Half inside, half outside the edge.
      shadows.push(`inset 0 0 0 ${px(s.width / 2)} ${c}`, `0 0 0 ${px(s.width / 2)} ${c}`)
    } else {
      shadows.push(`inset 0 0 0 ${px(s.width)} ${c}`)
    }
  }
  if (shadows.length === 0) return null
  const css: Css = {
    position: 'absolute',
    inset: '0',
    'pointer-events': 'none',
    'box-shadow': shadows.join(', '),
  }
  if (node.radius?.some((r) => r > 0)) css['border-radius'] = node.radius.map(px).join(' ')
  return css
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
  if (!f) return
  if (f.family) css['font-family'] = f.family
  if (f.size !== undefined) css['font-size'] = px(f.size)
  if (f.weight !== undefined) css['font-weight'] = String(f.weight)
  if (f.lineHeight !== undefined)
    css['line-height'] = f.lineHeight > 4 ? px(f.lineHeight) : String(f.lineHeight)
  if (f.letterSpacing !== undefined) css['letter-spacing'] = `${round(f.letterSpacing)}em`
  if (f.align) css['text-align'] = f.align
  if (f.italic) css['font-style'] = 'italic'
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
  fillsCss(node.fills, node.type === 'text', css)
  const shadows = outsideStrokeShadows(node.strokes)
  effectsCss(node.effects, css, shadows)
  if (shadows.length) css['box-shadow'] = shadows.join(', ')
  const radius = node.radius
  if (radius?.some((r) => r > 0)) css['border-radius'] = radius.map(px).join(' ')
  if (node.opacity !== undefined && node.opacity < 1) css.opacity = String(round(node.opacity))
  if (node.rotation && !isRoot) {
    // Figma: positive = counter-clockwise around the node's top-left.
    css['transform-origin'] = '0 0'
    css.transform = `rotate(${round(-node.rotation)}deg)`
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
