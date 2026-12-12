import { describe, expect, it } from 'vitest'
import { type HintElement, noEffect } from './cssEffect.ts'
import { findHint, hintTag } from './cssHints.ts'
import { namesFor, namesFrom } from './cssNames.ts'

const el = (over: Partial<HintElement> = {}): HintElement => ({
  display: 'block',
  position: 'static',
  float: 'none',
  overflowX: 'visible',
  overflowY: 'visible',
  parentDisplay: 'block',
  columns: false,
  svg: false,
  hasSvg: false,
  replaced: false,
  ...over,
})

describe('noEffect', () => {
  it('flags container properties on a box that is not that container', () => {
    expect(noEffect('flex-direction', el())).toMatch(/not a flex container \(display: block\)/)
    expect(noEffect('flex-direction', el({ display: 'inline-flex' }))).toBeNull()
    expect(noEffect('grid-template-columns', el({ display: 'flex' }))).toMatch(
      /not a grid container/,
    )
    expect(noEffect('align-items', el({ display: 'grid' }))).toBeNull()
    expect(noEffect('gap', el())).toMatch(/flex, grid or multi-column/)
    expect(noEffect('gap', el({ columns: true }))).toBeNull()
  })

  it('flags item properties by the parent', () => {
    expect(noEffect('flex-grow', el())).toMatch(/parent isn't a flex container/)
    expect(noEffect('flex-grow', el({ parentDisplay: 'flex' }))).toBeNull()
    expect(
      noEffect('flex-grow', el({ parentDisplay: 'flex', position: 'absolute' })),
    ).not.toBeNull()
    expect(noEffect('grid-area', el({ parentDisplay: 'grid' }))).toBeNull()
    expect(noEffect('order', el({ parentDisplay: 'grid' }))).toBeNull()
  })

  it('knows positioning, inline boxes, scroll containers, replaced and SVG', () => {
    expect(noEffect('top', el())).toBe('position: static')
    expect(noEffect('top', el({ position: 'relative' }))).toBeNull()
    expect(noEffect('z-index', el({ parentDisplay: 'flex' }))).toBeNull()
    expect(noEffect('width', el({ display: 'inline' }))).toMatch(/inline box/)
    expect(noEffect('width', el({ display: 'inline', replaced: true }))).toBeNull()
    expect(noEffect('scroll-snap-type', el())).toMatch(/not a scroll container/)
    expect(noEffect('scroll-snap-type', el({ overflowX: 'auto' }))).toBeNull()
    expect(noEffect('object-fit', el())).toMatch(/replaced/)
    expect(noEffect('stroke-width', el())).toBe('SVG only')
    expect(noEffect('stroke-width', el({ hasSvg: true }))).toBeNull()
    expect(noEffect('cx', el({ hasSvg: true }))).toBe('SVG elements only')
  })

  it('never flags inherited properties or unknown elements', () => {
    expect(noEffect('color', el())).toBeNull()
    expect(noEffect('list-style-type', el())).toBeNull()
    expect(noEffect('text-align', el({ display: 'inline' }))).toBeNull()
    expect(noEffect('flex-direction', null)).toBeNull()
  })

  it('tags property rows in the hint list, only when an element is known', () => {
    const h = findHint('flex-dir', 8, { element: el() })
    expect(h?.kind).toBe('prop')
    if (!h) throw new Error('no hint')
    expect(hintTag(h, 'flex-direction')).toBe('no effect')
    const none = findHint('flex-dir', 8)
    if (!none) throw new Error('no hint')
    expect(hintTag(none, 'flex-direction')).toBeNull()
  })
})

describe('names from the object', () => {
  const css = `
    :root { --accent: red; --space: 8px }
    @keyframes drift { to { rotate: 1turn } }
    @keyframes spin { to { rotate: 1turn } }
    .panel { container: cards / inline-size }
    .side { container-name: sidebar }
    .shell { grid-template-areas: "side top" "side main" ". foot" }
    .list { counter-reset: slide 0 }
    @font-face { font-family: "Brand Sans"; src: url(x.woff2) }
    .a { anchor-name: --tip } .b { view-transition-name: hero }
    @counter-style thumbs { system: cyclic; symbols: "👍" }
    /* @keyframes commented { } */`
  const n = namesFrom([css])

  it('reads every kind of name, ignoring comments', () => {
    expect(n.keyframes).toEqual(['drift', 'spin'])
    expect(n.customProps).toEqual(['--accent', '--space'])
    expect(n.containers).toEqual(['sidebar', 'cards'])
    expect(n.areas).toEqual(['side', 'top', 'main', 'foot'])
    expect(n.counters).toEqual(['slide'])
    expect(n.fontFaces).toEqual(['Brand Sans'])
    expect(n.anchors).toEqual(['--tip'])
    expect(n.viewTransitions).toEqual(['hero'])
    expect(n.counterStyles).toEqual(['thumbs'])
  })

  it('offers them where a property takes them, first, and custom properties as var()', () => {
    expect(namesFor('animation-name', n)).toEqual(['drift', 'spin'])
    expect(namesFor('font-family', n)).toEqual(['"Brand Sans"'])
    const h = findHint('animation-name: ', 16, { names: n, explicit: true })
    expect(h?.items.slice(0, 2)).toEqual(['drift', 'spin'])
    expect(h?.items).toContain('var(--accent)')
  })
})
