import type { CanvasNode } from '@canvas/schema'
import { describe, expect, it } from 'vitest'
import {
  colorWithOpacity,
  cssFor,
  cssText,
  frameSize,
  paintBackground,
  paintImage,
  runCss,
  strokeOverlayCss,
  TEXT_RULES,
} from './css.ts'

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
    expect(strokeOverlayCss(frame({ strokes: [stroke('inside')], radius: [8, 8, 8, 8] }))).toEqual([
      {
        position: 'absolute',
        inset: '0',
        'pointer-events': 'none',
        'box-shadow': 'inset 0 0 0 4px #000',
        'border-radius': '8px 8px 8px 8px',
      },
    ])
    expect(strokeOverlayCss(frame({ strokes: [stroke('center')] }))[0]?.['box-shadow']).toBe(
      'inset 0 0 0 2px #000, 0 0 0 2px #000',
    )
    expect(strokeOverlayCss(frame({ strokes: [stroke('outside')] }))).toEqual([])
    expect(cssFor(frame({ strokes: [stroke('outside')] }), frame())['box-shadow']).toBe(
      '0 0 0 4px #000',
    )
    expect(strokeOverlayCss(frame())).toEqual([])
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

describe('phase 2e appearance', () => {
  const text = (over: Partial<CanvasNode>): CanvasNode => ({
    id: 't',
    type: 'text',
    name: 'T',
    parentId: 'f',
    children: [],
    ...over,
  })
  const stop = (position: number, color: string, opacity = 1) => ({ position, color, opacity })
  const linear = (angle = 180, opacity = 1) => ({
    type: 'linear' as const,
    stops: [stop(0, 'red'), stop(1, 'blue')],
    angle,
    opacity,
    visible: true,
  })
  const solid = (color: string, opacity = 1) => ({
    type: 'solid' as const,
    color,
    opacity,
    visible: true,
  })

  it('gradients: sorted stops, paint opacity multiplies stop opacity, normalised angles', () => {
    expect(
      paintImage({
        type: 'linear',
        stops: [stop(1, 'blue'), stop(0, 'red', 0.5)],
        angle: 90,
        opacity: 0.5,
        visible: true,
      }),
    ).toBe(
      'linear-gradient(90deg, color-mix(in srgb, red 25%, transparent) 0%, color-mix(in srgb, blue 50%, transparent) 100%)',
    )
    expect(paintImage(linear(-90))).toBe('linear-gradient(270deg, red 0%, blue 100%)')
    expect(paintImage(linear(540))).toBe('linear-gradient(180deg, red 0%, blue 100%)')
    expect(
      paintImage({
        type: 'radial',
        stops: [stop(0, 'red'), stop(0.5, 'lime'), stop(1, 'blue')],
        center: { x: 0.25, y: 0.75 },
        opacity: 1,
        visible: true,
      }),
    ).toBe('radial-gradient(ellipse farthest-corner at 25% 75%, red 0%, lime 50%, blue 100%)')
    expect(
      paintImage({
        type: 'angular',
        stops: [stop(0, 'red'), stop(1, 'blue')],
        angle: 45,
        center: { x: 0.5, y: 0.5 },
        opacity: 1,
        visible: true,
      }),
    ).toBe('conic-gradient(from 45deg at 50% 50%, red 0%, blue 100%)')
    expect(paintBackground(solid('#fff', 0.5))).toBe('color-mix(in srgb, #fff 50%, transparent)')
    expect(paintBackground(linear())).toBe('linear-gradient(180deg, red 0%, blue 100%)')
  })

  it('fills: gradients stack as background layers, top first; a lone gradient has no color', () => {
    const one = cssFor(frame({ fills: [linear()] }), frame())
    expect(one['background-image']).toBe('linear-gradient(180deg, red 0%, blue 100%)')
    expect(one['background-color']).toBeUndefined()
    expect(
      cssFor(
        frame({ fills: [solid('red'), linear(), { ...solid('lime'), visible: false }] }),
        frame(),
      )['background-image'],
    ).toBe('linear-gradient(180deg, red 0%, blue 100%), linear-gradient(red, red)')
  })

  it('text: a gradient on top clips to the glyphs; a solid on top stays a color', () => {
    const css = cssFor(text({ fills: [solid('#111'), linear()] }), frame())
    expect(css).toMatchObject({
      'background-image': 'linear-gradient(180deg, red 0%, blue 100%), linear-gradient(#111, #111)',
      'background-clip': 'text',
      '-webkit-background-clip': 'text',
      color: 'transparent',
    })
    const top = cssFor(text({ fills: [linear(), solid('#111')] }), frame())
    expect(top.color).toBe('#111')
    expect(top['background-image']).toBeUndefined()
  })

  it('strokes: dashed and per-side strokes use border overlays, offset per alignment', () => {
    const base = { color: '#000', opacity: 1, visible: true }
    expect(
      strokeOverlayCss(
        frame({
          radius: [8, 8, 8, 8],
          strokes: [{ ...base, width: 2, align: 'inside', dash: [4, 2] }],
        }),
      ),
    ).toEqual([
      {
        position: 'absolute',
        inset: '0',
        'pointer-events': 'none',
        'box-sizing': 'border-box',
        'border-style': 'dashed',
        'border-width': '2px 2px 2px 2px',
        'border-color': '#000',
        'border-radius': '8px 8px 8px 8px',
      },
    ])
    const center = strokeOverlayCss(
      frame({
        radius: [8, 0, 0, 8],
        strokes: [{ ...base, width: 1, align: 'center', sides: [2, 0, 4, 0] }],
      }),
    )[0]
    expect(center).toMatchObject({
      inset: '-1px 0px -2px 0px',
      'border-style': 'solid',
      'border-width': '2px 0px 4px 0px',
      'border-radius': '8px 0px 0px 8px / 9px 0px 0px 10px',
    })
    const outside = strokeOverlayCss(
      frame({
        radius: [6, 6, 6, 6],
        strokes: [{ ...base, opacity: 0.5, width: 4, align: 'outside', dash: [8, 8] }],
      }),
    )[0]
    expect(outside).toMatchObject({
      inset: '-4px -4px -4px -4px',
      'border-radius': '10px 10px 10px 10px',
      'border-color': 'color-mix(in srgb, #000 50%, transparent)',
    })
    // A non-simple outside stroke is not also drawn as a box-shadow on the element.
    expect(
      cssFor(frame({ strokes: [{ ...base, width: 4, align: 'outside', dash: [8, 8] }] }), frame())[
        'box-shadow'
      ],
    ).toBeUndefined()
  })

  it('strokes: equal sides stay on the cheap box-shadow path; zero widths draw nothing', () => {
    const base = { color: '#000', opacity: 1, visible: true }
    expect(
      strokeOverlayCss(
        frame({ strokes: [{ ...base, width: 1, align: 'inside', sides: [3, 3, 3, 3] }] }),
      )[0]?.['box-shadow'],
    ).toBe('inset 0 0 0 3px #000')
    expect(
      strokeOverlayCss(frame({ strokes: [{ ...base, width: 0, align: 'inside', dash: [1, 1] }] })),
    ).toEqual([])
    expect(
      strokeOverlayCss(
        frame({ strokes: [{ ...base, width: 1, align: 'inside', sides: [0, 0, 0, 0] }] }),
      ),
    ).toEqual([])
    expect(strokeOverlayCss(text({ strokes: [{ ...base, width: 2, align: 'inside' }] }))).toEqual(
      [],
    )
  })

  it('strokes: several layers keep array order (last = top), simple runs share a layer', () => {
    const s = (color: string, width: number, align: 'inside' | 'center' | 'outside') => ({
      color,
      opacity: 1,
      width,
      align,
      visible: true,
    })
    const layers = strokeOverlayCss(
      frame({
        strokes: [
          s('red', 1, 'inside'),
          { ...s('blue', 2, 'inside'), dash: [4, 4] as [number, number] },
          s('green', 3, 'inside'),
          s('black', 2, 'center'),
        ],
      }),
    )
    expect(layers.map((l) => l['box-shadow'] ?? l['border-color'])).toEqual([
      'inset 0 0 0 1px red',
      'blue',
      'inset 0 0 0 1px black, 0 0 0 1px black, inset 0 0 0 3px green',
    ])
    expect(
      cssFor(frame({ strokes: [s('red', 1, 'outside'), s('blue', 2, 'outside')] }), frame())[
        'box-shadow'
      ],
    ).toBe('0 0 0 2px blue, 0 0 0 1px red')
  })

  it('corner smoothing → corner-shape superellipse, also on stroke layers', () => {
    const smooth = (cornerSmoothing: number, radius: [number, number, number, number]) =>
      frame({ cornerSmoothing, radius })
    expect(cssFor(smooth(0.6, [8, 8, 8, 8]), frame())['corner-shape']).toBe('superellipse(1.6)')
    expect(cssFor(smooth(1, [8, 8, 8, 8]), frame())['corner-shape']).toBe('superellipse(2)')
    expect(cssFor(smooth(0, [8, 8, 8, 8]), frame())['corner-shape']).toBeUndefined()
    expect(cssFor(smooth(1, [0, 0, 0, 0]), frame())['corner-shape']).toBeUndefined()
    const base = { color: '#000', opacity: 1, visible: true }
    const layers = strokeOverlayCss(
      frame({
        cornerSmoothing: 0.5,
        radius: [8, 8, 8, 8],
        strokes: [
          { ...base, width: 1, align: 'inside' },
          { ...base, width: 1, align: 'inside', dash: [2, 2] },
        ],
      }),
    )
    expect(layers.map((l) => l['corner-shape'])).toEqual(['superellipse(1.5)', 'superellipse(1.5)'])
  })

  it('blend → mix-blend-mode, omitted for normal; constraints never change CSS', () => {
    expect(cssFor(frame({ blend: 'color-dodge' }), frame())['mix-blend-mode']).toBe('color-dodge')
    expect(cssFor(frame({ blend: 'normal' }), frame())['mix-blend-mode']).toBeUndefined()
    const node = frame({ x: 10, y: 20, width: { mode: 'fixed', value: 50 } })
    expect(cssFor({ ...node, constraints: { h: 'scale', v: 'bottom' } }, frame())).toEqual(
      cssFor(node, frame()),
    )
  })

  it('ruler guides are editor-only and never change CSS (research 20 §2.3)', () => {
    const node = frame({ x: 10, y: 20, width: { mode: 'fixed', value: 50 } })
    const guides = [{ id: 'g1', axis: 'x' as const, offset: 12 }]
    expect(cssFor({ ...node, guides }, frame())).toEqual(cssFor(node, frame()))
    expect(cssFor({ ...node, guides }, undefined, true)).toEqual(cssFor(node, undefined, true))
  })

  it('layout guides are editor-only and never change CSS (research 20 §3.2)', () => {
    const node = frame({ layout: { mode: 'row', gap: 8 } })
    const layoutGrids = [
      {
        pattern: 'columns' as const,
        count: 12,
        alignment: 'stretch' as const,
        gutterSize: 20,
        offset: 0,
        color: '#ff0000',
        opacity: 0.1,
        visible: true,
      },
    ]
    expect(cssFor({ ...node, layoutGrids }, frame())).toEqual(cssFor(node, frame()))
  })

  it('text: case, decoration, vertical trim', () => {
    expect(
      cssFor(text({ font: { case: 'title', decoration: 'strike', trim: true } }), frame()),
    ).toMatchObject({
      'text-transform': 'capitalize',
      'text-decoration-line': 'line-through',
      'text-box': 'trim-both cap alphabetic',
    })
    expect(
      cssFor(text({ font: { case: 'upper', decoration: 'underline' } }), frame()),
    ).toMatchObject({ 'text-transform': 'uppercase', 'text-decoration-line': 'underline' })
    expect(cssFor(text({ font: { case: 'lower' } }), frame())['text-transform']).toBe('lowercase')
    const none = cssFor(text({ font: { case: 'none', decoration: 'none', trim: false } }), frame())
    expect(none['text-transform']).toBeUndefined()
    expect(none['text-decoration-line']).toBeUndefined()
    expect(none['text-box']).toBeUndefined()
  })

  it('text: max lines clamps without breaking position or hidden', () => {
    const clamped = cssFor(text({ x: 5, y: 6, font: { maxLines: 3 } }), frame())
    expect(clamped).toMatchObject({
      position: 'absolute',
      left: '5px',
      top: '6px',
      display: '-webkit-box',
      '-webkit-box-orient': 'vertical',
      '-webkit-line-clamp': '3',
      overflow: 'hidden',
    })
    expect(cssFor(text({ hidden: true, font: { maxLines: 3 } }), frame()).display).toBe('none')
    const flow = frame({ layout: { mode: 'column' } })
    expect(cssFor(text({ font: { maxLines: 1 } }), flow).position).toBe('relative')
  })
})

describe('image layers (2f)', () => {
  it('clip their picture to the box and radius', () => {
    const css = cssFor(
      {
        id: 'i',
        type: 'image',
        name: 'Photo',
        parentId: 'f',
        children: [],
        radius: [8, 8, 8, 8],
        image: { src: `${'a'.repeat(64)}.png`, fit: 'fill' },
      },
      undefined,
    )
    expect(css.overflow).toBe('clip')
    expect(css['border-radius']).toBe('8px 8px 8px 8px')
  })
})

describe('flip', () => {
  it('mirrors inside the box, after the rotation, from the top-left', () => {
    expect(cssFor(frame({ flipX: true }), frame())).toMatchObject({
      'transform-origin': '0 0',
      transform: 'translate(100%, 0) scale(-1, 1)',
    })
    expect(cssFor(frame({ flipY: true }), frame()).transform).toBe(
      'translate(0, 100%) scale(1, -1)',
    )
    expect(cssFor(frame({ rotation: 30, flipX: true, flipY: true }), frame()).transform).toBe(
      'rotate(-30deg) translate(100%, 100%) scale(-1, -1)',
    )
    expect(cssFor(frame({ flipX: false }), frame()).transform).toBeUndefined()
  })

  it('a top-level frame flips but never rotates', () => {
    expect(cssFor(frame({ rotation: 30, flipX: true }), undefined, true).transform).toBe(
      'translate(100%, 0) scale(-1, 1)',
    )
  })
})

describe('text: typography (vertical align, paragraph spacing, runs)', () => {
  const text = (over: Partial<CanvasNode>): CanvasNode => ({
    id: 't',
    type: 'text',
    name: 'T',
    parentId: 'f',
    children: [],
    ...over,
  })

  it('text: vertical align centres or bottoms a box taller than its text', () => {
    const fixed = {
      width: { mode: 'fixed' as const, value: 100 },
      height: { mode: 'fixed' as const, value: 80 },
    }
    expect(cssFor(text({ ...fixed, font: { verticalAlign: 'middle' } }), frame())).toMatchObject({
      display: 'flex',
      'flex-direction': 'column',
      'justify-content': 'center',
    })
    expect(
      cssFor(text({ ...fixed, font: { verticalAlign: 'bottom' } }), frame())['justify-content'],
    ).toBe('flex-end')
    // Top is the default; a hug height has no room to move in; max lines keeps its -webkit-box.
    expect(
      cssFor(text({ ...fixed, font: { verticalAlign: 'top' } }), frame()).display,
    ).toBeUndefined()
    expect(cssFor(text({ font: { verticalAlign: 'middle' } }), frame()).display).toBeUndefined()
    expect(
      cssFor(text({ ...fixed, font: { verticalAlign: 'bottom', maxLines: 2 } }), frame()).display,
    ).toBe('-webkit-box')
    expect(
      cssFor(text({ ...fixed, hidden: true, font: { verticalAlign: 'middle' } }), frame()).display,
    ).toBe('none')
  })

  it('text: paragraph spacing is a custom property the shared text rules read', () => {
    expect(
      cssFor(text({ font: { paragraphSpacing: 12 } }), frame())['--cs-paragraph-spacing'],
    ).toBe('12px')
    expect(
      cssFor(text({ font: { paragraphSpacing: 0 } }), frame())['--cs-paragraph-spacing'],
    ).toBeUndefined()
    expect(TEXT_RULES).toContain('p + p { margin-top: var(--cs-paragraph-spacing, 0px); }')
  })

  it('text runs: each styled range maps like the node font', () => {
    expect(runCss(undefined)).toEqual({})
    expect(
      runCss({
        family: 'Inter',
        size: 24,
        weight: 700,
        italic: true,
        letterSpacing: 0.05,
        decoration: 'strike',
        color: '#f00',
      }),
    ).toEqual({
      'font-family': 'Inter',
      'font-size': '24px',
      'font-weight': '700',
      'font-style': 'italic',
      'letter-spacing': '0.05em',
      'text-decoration-line': 'line-through',
      color: '#f00',
    })
    // A range can switch off what the node turns on.
    expect(runCss({ italic: false, decoration: 'none' })).toEqual({
      'font-style': 'normal',
      'text-decoration-line': 'none',
    })
  })
})
