import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import { colorWithOpacity, cssFor, cssText, frameSize, strokeOverlayCss } from './css.ts'

const frame = (over: Partial<CanvasNode> = {}): CanvasNode => ({
  id: 'f',
  type: 'frame',
  name: 'F',
  parentId: 'p',
  children: [],
  ...over,
})

describe('node → CSS', () => {
  it('absolute children use x/y; flow children do not', () => {
    const parent = frame({ layout: { mode: 'row', gap: 8 } })
    const child = frame({
      id: 'c',
      x: 10,
      y: 20,
      width: { mode: 'fixed', value: 100 },
      height: { mode: 'fixed', value: 40 },
    })
    expect(cssFor(child, frame())).toMatchObject({
      position: 'absolute',
      left: '10px',
      top: '20px',
      width: '100px',
    })
    const flow = cssFor(child, parent)
    expect(flow.position).toBe('relative')
    expect(flow.left).toBeUndefined()
    expect(flow['flex-shrink']).toBe('0')
    expect(cssFor({ ...child, position: 'absolute' }, parent).position).toBe('absolute')
  })

  it('fixed / hug / fill map like Figma, per axis', () => {
    const row = frame({ layout: { mode: 'row' } })
    const col = frame({ layout: { mode: 'column' } })
    const fill = frame({ id: 'c', width: { mode: 'fill' }, height: { mode: 'fill' } })
    expect(cssFor(fill, row)).toMatchObject({
      flex: '1 1 0',
      'min-width': '0',
      'align-self': 'stretch',
    })
    expect(cssFor(fill, col)).toMatchObject({
      flex: '1 1 0',
      'min-height': '0',
      'align-self': 'stretch',
    })
    expect(cssFor(fill, frame())).toMatchObject({ width: '100%', height: '100%' })
    const hug = cssFor(frame({ id: 'c', width: { mode: 'hug', min: 40, max: 400 } }), row)
    expect(hug).toMatchObject({ width: 'fit-content', 'min-width': '40px', 'max-width': '400px' })
  })

  it('auto layout: direction, gaps on the right axis, padding, alignment, wrap, grid', () => {
    expect(
      cssFor(
        frame({
          layout: {
            mode: 'row',
            gap: 12,
            padding: [1, 2, 3, 4],
            justify: 'space-between',
            align: 'center',
          },
        }),
        undefined,
        true,
      ),
    ).toMatchObject({
      display: 'flex',
      'flex-direction': 'row',
      'column-gap': '12px',
      padding: '1px 2px 3px 4px',
      'justify-content': 'space-between',
      'align-items': 'center',
    })
    expect(cssFor(frame({ layout: { mode: 'column', gap: 6 } }), undefined, true)['row-gap']).toBe(
      '6px',
    )
    expect(
      cssFor(frame({ layout: { mode: 'row', gap: 8, wrap: true, rowGap: 4 } }), undefined, true),
    ).toMatchObject({ 'flex-wrap': 'wrap', 'column-gap': '8px', 'row-gap': '4px' })
    expect(
      cssFor(frame({ layout: { mode: 'grid', columns: 3, gap: 10 } }), undefined, true),
    ).toMatchObject({ display: 'grid', 'grid-template-columns': 'repeat(3, minmax(0, 1fr))' })
  })

  it('fills stack top-first, carry opacity, and color text', () => {
    expect(
      cssFor(
        frame({ fills: [{ type: 'solid', color: '#fff', opacity: 1, visible: true }] }),
        frame(),
      )['background-color'],
    ).toBe('#fff')
    const layered = cssFor(
      frame({
        fills: [
          { type: 'solid', color: 'red', opacity: 1, visible: true },
          { type: 'solid', color: 'blue', opacity: 0.5, visible: true },
        ],
      }),
      frame(),
    )
    expect(layered['background-image']).toBe(
      'linear-gradient(color-mix(in srgb, blue 50%, transparent), color-mix(in srgb, blue 50%, transparent)), linear-gradient(red, red)',
    )
    const text: CanvasNode = {
      id: 't',
      type: 'text',
      name: 'T',
      parentId: 'f',
      children: [],
      fills: [{ type: 'solid', color: '#111', opacity: 1, visible: true }],
    }
    expect(cssFor(text, frame()).color).toBe('#111')
    expect(
      cssFor(
        frame({ fills: [{ type: 'solid', color: 'red', opacity: 1, visible: false }] }),
        frame(),
      )['background-color'],
    ).toBeUndefined()
  })

  it('strokes and shadows share box-shadow; blur halves; center stroke uses outline', () => {
    const css = cssFor(
      frame({
        strokes: [{ color: '#000', opacity: 1, width: 2, align: 'inside', visible: true }],
        effects: [
          { type: 'dropShadow', x: 0, y: 4, blur: 12, spread: 0, color: 'black', visible: true },
          { type: 'layerBlur', radius: 10, visible: true },
          { type: 'backgroundBlur', radius: 20, visible: true },
        ],
      }),
      frame(),
    )
    // Inside strokes live on the overlay layer; the element keeps only its shadows.
    expect(css['box-shadow']).toBe('0px 4px 12px 0px black')
    expect(css.filter).toBe('blur(5px)')
    expect(css['backdrop-filter']).toBe('blur(10px)')
    const center = cssFor(
      frame({ strokes: [{ color: '#000', opacity: 1, width: 4, align: 'center', visible: true }] }),
      frame(),
    )
    expect(center.outline).toBeUndefined()
  })

  it('stroke overlay: inside and center strokes draw above content; outside stays on the element', () => {
    const stroke = (align: 'inside' | 'center' | 'outside', width = 4) => ({
      color: '#000',
      opacity: 1,
      width,
      align,
      visible: true,
    })
    expect(strokeOverlayCss(frame({ strokes: [stroke('inside')], radius: [8, 8, 8, 8] }))).toEqual({
      position: 'absolute',
      inset: '0',
      'pointer-events': 'none',
      'box-shadow': 'inset 0 0 0 4px #000',
      'border-radius': '8px 8px 8px 8px',
    })
    expect(strokeOverlayCss(frame({ strokes: [stroke('center')] }))?.['box-shadow']).toBe(
      'inset 0 0 0 2px #000, 0 0 0 2px #000',
    )
    expect(strokeOverlayCss(frame({ strokes: [stroke('outside')] }))).toBeNull()
    expect(cssFor(frame({ strokes: [stroke('outside')] }), frame())['box-shadow']).toBe(
      '0 0 0 4px #000',
    )
    expect(strokeOverlayCss(frame())).toBeNull()
  })

  it('a hidden top-level frame still renders; hidden children do not', () => {
    expect(cssFor(frame({ hidden: true }), undefined, true).display).toBe('block')
    expect(cssFor(frame({ hidden: true }), frame()).display).toBe('none')
  })

  it('radius, opacity, rotation, hidden, clip default and the css escape hatch', () => {
    const css = cssFor(
      frame({
        radius: [8, 8, 0, 0],
        opacity: 0.5,
        rotation: 15,
        css: { 'mix-blend-mode': 'multiply' },
      }),
      frame(),
    )
    expect(css).toMatchObject({
      'border-radius': '8px 8px 0px 0px',
      opacity: '0.5',
      transform: 'rotate(-15deg)',
      overflow: 'clip',
      'mix-blend-mode': 'multiply',
    })
    expect(cssFor(frame({ clip: false }), frame()).overflow).toBeUndefined()
    expect(cssFor(frame({ hidden: true, layout: { mode: 'row' } }), frame()).display).toBe('none')
  })

  it('text: wrapping follows width mode; font maps', () => {
    const text = (over: Partial<CanvasNode>): CanvasNode => ({
      id: 't',
      type: 'text',
      name: 'T',
      parentId: 'f',
      children: [],
      ...over,
    })
    expect(cssFor(text({}), frame())['white-space']).toBe('pre')
    expect(cssFor(text({ width: { mode: 'fixed', value: 200 } }), frame())['white-space']).toBe(
      'pre-wrap',
    )
    expect(
      cssFor(
        text({ font: { size: 14, lineHeight: 1.5, letterSpacing: -0.01, weight: 600 } }),
        frame(),
      ),
    ).toMatchObject({
      'font-size': '14px',
      'line-height': '1.5',
      'letter-spacing': '-0.01em',
      'font-weight': '600',
    })
    expect(cssFor(text({ font: { lineHeight: 22 } }), frame())['line-height']).toBe('22px')
  })

  it('helpers', () => {
    expect(colorWithOpacity('#fff', 0)).toBe('transparent')
    expect(frameSize(frame())).toEqual({ width: 100, height: 100 })
    expect(
      frameSize(
        frame({ width: { mode: 'fixed', value: 1440 }, height: { mode: 'fixed', value: 0 } }),
      ),
    ).toEqual({ width: 1440, height: 1 })
    expect(cssText({ a: '1', b: '2px' })).toBe('a: 1; b: 2px')
  })
})
