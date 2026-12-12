// Whether a property can do anything on the picked element: the hints' quiet "no effect" tag.
// From each property's "Applies to" line in the CSS specs (@webref/css), narrowed to what Chrome does.
// Inherited properties are never flagged: on this element they still reach its children.
// Pure. The element's facts come from the object page (runtime inspect.js factsOf).

/** The picked element's computed layout (structurally the runtime's ElementFacts). */
export interface HintElement {
  display: string
  position: string
  float: string
  overflowX: string
  overflowY: string
  parentDisplay: string
  columns: boolean
  svg: boolean
  hasSvg: boolean
  replaced: boolean
}

const isFlex = (d: string) => /\bflex\b|inline-flex/.test(d)
const isGrid = (d: string) => /\bgrid\b|inline-grid/.test(d)

type Rule = (e: HintElement) => string | null

const flexContainer: Rule = (e) =>
  isFlex(e.display) ? null : `not a flex container (display: ${e.display})`
const gridContainer: Rule = (e) =>
  isGrid(e.display) ? null : `not a grid container (display: ${e.display})`
const flexOrGridContainer: Rule = (e) =>
  isFlex(e.display) || isGrid(e.display)
    ? null
    : `not a flex or grid container (display: ${e.display})`
const abspos = (e: HintElement) => e.position === 'absolute' || e.position === 'fixed'
const flexItem = (e: HintElement) => isFlex(e.parentDisplay) && !abspos(e)
const gridItem = (e: HintElement) => isGrid(e.parentDisplay) && !abspos(e)
const inlineBox = (e: HintElement) => e.display === 'inline' && !e.replaced
const scrolls = (e: HintElement) =>
  [e.overflowX, e.overflowY].some((o) => o === 'auto' || o === 'scroll' || o === 'hidden')

const notInline: Rule = (e) => (inlineBox(e) ? 'inline box (display: inline)' : null)
const positioned: Rule = (e) => (e.position === 'static' ? 'position: static' : null)
const scrollContainer: Rule = (e) =>
  scrolls(e) ? null : `not a scroll container (overflow: ${e.overflowY})`
const svgOnly: Rule = (e) => (e.svg || e.hasSvg ? null : 'SVG only')

const RULES: Record<string, Rule> = {}
const set = (props: string[], rule: Rule) => {
  for (const p of props) RULES[p] = rule
}

set(['flex-direction', 'flex-wrap', 'flex-flow'], flexContainer)
set(
  [
    'grid',
    'grid-template',
    'grid-template-columns',
    'grid-template-rows',
    'grid-template-areas',
    'grid-auto-columns',
    'grid-auto-rows',
    'grid-auto-flow',
    'justify-items',
  ],
  gridContainer,
)
// align-content also works on block containers in Chrome, so it is never flagged.
set(['align-items', 'justify-content', 'place-items'], flexOrGridContainer)
set(['gap', 'row-gap', 'column-gap'], (e) =>
  isFlex(e.display) || isGrid(e.display) || e.columns
    ? null
    : `not a flex, grid or multi-column container (display: ${e.display})`,
)
set(['flex', 'flex-grow', 'flex-shrink', 'flex-basis'], (e) =>
  flexItem(e) ? null : `parent isn't a flex container (display: ${e.parentDisplay})`,
)
set(['order'], (e) =>
  flexItem(e) || gridItem(e) ? null : `parent isn't flex or grid (display: ${e.parentDisplay})`,
)
set(['align-self', 'place-self'], (e) =>
  flexItem(e) || gridItem(e) || abspos(e)
    ? null
    : `parent isn't flex or grid (display: ${e.parentDisplay})`,
)
set(['justify-self'], (e) =>
  gridItem(e) || abspos(e) ? null : `parent isn't a grid container (display: ${e.parentDisplay})`,
)
set(
  [
    'grid-area',
    'grid-row',
    'grid-row-start',
    'grid-row-end',
    'grid-column',
    'grid-column-start',
    'grid-column-end',
  ],
  (e) =>
    gridItem(e) || (abspos(e) && isGrid(e.parentDisplay))
      ? null
      : `parent isn't a grid container (display: ${e.parentDisplay})`,
)
set(
  [
    'top',
    'right',
    'bottom',
    'left',
    'inset',
    'inset-block',
    'inset-block-start',
    'inset-block-end',
    'inset-inline',
    'inset-inline-start',
    'inset-inline-end',
  ],
  positioned,
)
set(['z-index'], (e) =>
  e.position !== 'static' || flexItem(e) || gridItem(e) ? null : 'position: static',
)
set(
  [
    'position-anchor',
    'position-area',
    'position-try',
    'position-try-fallbacks',
    'position-try-order',
    'position-visibility',
  ],
  (e) => (abspos(e) ? null : `not absolutely positioned (position: ${e.position})`),
)
set(
  [
    'width',
    'height',
    'min-width',
    'min-height',
    'max-width',
    'max-height',
    'inline-size',
    'block-size',
    'min-inline-size',
    'min-block-size',
    'max-inline-size',
    'max-block-size',
    'aspect-ratio',
    'margin-top',
    'margin-bottom',
    'margin-block',
    'margin-block-start',
    'margin-block-end',
    'overflow',
    'overflow-x',
    'overflow-y',
    'overflow-block',
    'overflow-inline',
    'transform',
    'translate',
    'rotate',
    'scale',
    'transform-origin',
    'transform-style',
    'transform-box',
    'backface-visibility',
    'perspective',
    'perspective-origin',
    'contain-intrinsic-size',
    'resize',
  ],
  notInline,
)
// resize also needs overflow other than visible.
RULES.resize = (e) =>
  inlineBox(e) ? 'inline box (display: inline)' : scrolls(e) ? null : 'overflow: visible'
RULES['text-overflow'] = (e) =>
  e.overflowX === 'visible' ? 'overflow: visible (it only shows when text is clipped)' : null
set(
  [
    'scroll-padding',
    'scroll-padding-top',
    'scroll-padding-right',
    'scroll-padding-bottom',
    'scroll-padding-left',
    'scroll-padding-block',
    'scroll-padding-block-start',
    'scroll-padding-block-end',
    'scroll-padding-inline',
    'scroll-padding-inline-start',
    'scroll-padding-inline-end',
    'scroll-snap-type',
    'overscroll-behavior',
    'overscroll-behavior-x',
    'overscroll-behavior-y',
    'overscroll-behavior-block',
    'overscroll-behavior-inline',
    'scroll-behavior',
    'scrollbar-gutter',
    'scroll-timeline',
    'scroll-timeline-name',
    'scroll-timeline-axis',
  ],
  scrollContainer,
)
set(['object-fit', 'object-position', 'object-view-box'], (e) =>
  e.replaced ? null : 'not an image, video or other replaced element',
)
set(['shape-outside', 'shape-margin', 'shape-image-threshold'], (e) =>
  e.float === 'none' ? 'not floated (float: none)' : null,
)
set(['table-layout'], (e) =>
  /table/.test(e.display) && !/table-/.test(e.display)
    ? null
    : `not a table (display: ${e.display})`,
)
RULES['vertical-align'] = (e) =>
  /inline|table-cell/.test(e.display)
    ? null
    : `only inline boxes and table cells (display: ${e.display})`
RULES.float = (e) =>
  abspos(e)
    ? `ignored when position: ${e.position}`
    : flexItem(e) || gridItem(e)
      ? `ignored in a ${isFlex(e.parentDisplay) ? 'flex' : 'grid'} container`
      : null
set(['columns', 'column-count', 'column-width'], (e) =>
  /^(block|inline-block|flow-root|list-item|table-cell)$/.test(e.display)
    ? null
    : `not a block container (display: ${e.display})`,
)
set(
  ['column-rule', 'column-rule-color', 'column-rule-style', 'column-rule-width', 'column-fill'],
  (e) => (e.columns ? null : 'not a multi-column container'),
)
// Inherited SVG paint properties pass for anything holding an <svg>; geometry needs the SVG element.
set(
  [
    'fill',
    'fill-opacity',
    'fill-rule',
    'stroke',
    'stroke-width',
    'stroke-opacity',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-miterlimit',
    'stroke-dasharray',
    'stroke-dashoffset',
    'marker',
    'marker-start',
    'marker-mid',
    'marker-end',
    'paint-order',
    'text-anchor',
    'dominant-baseline',
    'shape-rendering',
    'color-interpolation',
    'color-interpolation-filters',
    'clip-rule',
  ],
  svgOnly,
)
set(
  [
    'cx',
    'cy',
    'r',
    'rx',
    'ry',
    'x',
    'y',
    'd',
    'vector-effect',
    'stop-color',
    'stop-opacity',
    'flood-color',
    'flood-opacity',
    'lighting-color',
  ],
  (e) => (e.svg ? null : 'SVG elements only'),
)

/** Why `prop` can't do anything on this element, or null when it can (or we can't tell). */
export function noEffect(prop: string, el: HintElement | null | undefined): string | null {
  if (!el) return null
  return RULES[prop]?.(el) ?? null
}
