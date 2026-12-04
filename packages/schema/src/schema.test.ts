import { describe, expect, it } from 'vitest'
import { CanvasNode, FORMAT_VERSION, FormatError, migrate, Op, stableStringify } from './index.ts'

describe('CanvasNode', () => {
  it('accepts a minimal node and rejects unknown or invalid fields', () => {
    const base = { id: 'a1', type: 'frame', name: 'A', parentId: 'p', children: [] }
    expect(CanvasNode.safeParse(base).success).toBe(true)
    expect(CanvasNode.safeParse({ ...base, colour: 'red' }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, id: 'has space' }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, id: 'x'.repeat(65) }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, name: '' }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, x: Number.NaN }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, x: Number.POSITIVE_INFINITY }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, opacity: 2 }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, css: { 'background-color': 'red' } }).success).toBe(true)
    expect(CanvasNode.safeParse({ ...base, css: { 'bad key!': 'x' } }).success).toBe(false)
  })
})

describe('Op', () => {
  it('rejects created nodes that already claim children', () => {
    const op = {
      op: 'create',
      node: { id: 'a', type: 'frame', name: 'A', parentId: 'p', children: ['b'] },
      parentId: 'p',
      beforeId: null,
    }
    expect(Op.safeParse(op).success).toBe(false)
  })
})

describe('migrate', () => {
  it('passes the current version through and refuses others', () => {
    expect(migrate({ formatVersion: FORMAT_VERSION, pages: [] })).toMatchObject({ pages: [] })
    expect(() => migrate({ formatVersion: FORMAT_VERSION + 1 })).toThrow(/update the app/)
    expect(() => migrate({})).toThrow(FormatError)
    expect(() => migrate({ formatVersion: '1' })).toThrow(FormatError)
    expect(() => migrate([])).toThrow(FormatError)
    expect(() => migrate(null)).toThrow(FormatError)
  })
})

describe('stableStringify', () => {
  it('sorts keys deeply, drops undefined, ends with a newline', () => {
    expect(stableStringify({ b: 1, a: { d: undefined, c: [{ z: 1, y: 2 }] } })).toBe(
      '{\n  "a": {\n    "c": [\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n',
    )
  })
})

describe('safe values', () => {
  const base = { id: 'a1', type: 'frame', name: 'A', parentId: 'p', children: [] }
  it('accepts real colors and rejects anything that could load or inject', () => {
    for (const ok of [
      '#fff',
      '#0a0a0aff',
      'rgb(1 2 3 / 50%)',
      'oklch(70% 0.1 200)',
      'white',
      'transparent',
    ]) {
      expect(
        CanvasNode.safeParse({ ...base, fills: [{ type: 'solid', color: ok }] }).success,
        ok,
      ).toBe(true)
    }
    for (const bad of [
      'url(https://x)',
      'red;background:url(x)',
      'var(--x)',
      '',
      'expression(alert(1))',
      'rgb(1,2,3)) url(x',
    ]) {
      expect(
        CanvasNode.safeParse({ ...base, fills: [{ type: 'solid', color: bad }] }).success,
        bad,
      ).toBe(false)
    }
  })
  it('the css escape hatch refuses url(), imports and declaration breakouts', () => {
    expect(CanvasNode.safeParse({ ...base, css: { 'mix-blend-mode': 'multiply' } }).success).toBe(
      true,
    )
    for (const bad of [
      'url(x)',
      'URL ( x )',
      '@import x',
      'red; color: blue',
      '}',
      '<b>',
      'expression (1)',
    ]) {
      expect(CanvasNode.safeParse({ ...base, css: { color: bad } }).success, bad).toBe(false)
    }
  })
  it('accepts a full auto-layout frame', () => {
    const frame = {
      ...base,
      position: 'auto',
      clip: true,
      layout: {
        mode: 'row',
        gap: 8,
        padding: [16, 16, 16, 16],
        justify: 'space-between',
        align: 'center',
        wrap: true,
        rowGap: 4,
      },
      strokes: [{ color: '#000', width: 1, align: 'outside' }],
      effects: [
        { type: 'dropShadow', x: 0, y: 4, blur: 12, color: 'rgb(0 0 0 / 20%)' },
        { type: 'layerBlur', radius: 8 },
      ],
      font: { family: 'Inter, sans-serif', size: 14, weight: 500, lineHeight: 1.5 },
    }
    const parsed = CanvasNode.safeParse(frame)
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
  })
})

describe('break report (phase 1) hardening', () => {
  const base = { id: 'a1', type: 'frame', name: 'A', parentId: 'p', children: [] }
  it('coordinates and sizes stay within ±1,000,000', () => {
    expect(CanvasNode.safeParse({ ...base, x: 1_000_000 }).success).toBe(true)
    expect(CanvasNode.safeParse({ ...base, x: 5_000_000 }).success).toBe(false)
    expect(CanvasNode.safeParse({ ...base, y: -2_000_000 }).success).toBe(false)
    expect(
      CanvasNode.safeParse({ ...base, width: { mode: 'fixed', value: 2_000_000 } }).success,
    ).toBe(false)
  })
  it('shadow blur and spread stay within the coordinate limit', () => {
    const shadow = { type: 'dropShadow', x: 0, y: 4, blur: 8, spread: 0, color: '#000' }
    const ok = (e: object) => CanvasNode.safeParse({ ...base, effects: [e] }).success
    expect(ok({ ...shadow, blur: 1_000_000, spread: -1_000_000 })).toBe(true)
    expect(ok({ ...shadow, blur: 1_000_001 })).toBe(false)
    expect(ok({ ...shadow, blur: -1 })).toBe(false)
    expect(ok({ ...shadow, spread: 1_000_001 })).toBe(false)
    expect(ok({ ...shadow, spread: -1_000_001 })).toBe(false)
  })
  it('only real colour names pass', () => {
    for (const ok of ['red', 'Transparent', 'rebeccapurple', 'currentColor']) {
      expect(
        CanvasNode.safeParse({ ...base, fills: [{ type: 'solid', color: ok }] }).success,
        ok,
      ).toBe(true)
    }
    for (const bad of ['banana', 'inherit', 'initial', 'abc']) {
      expect(
        CanvasNode.safeParse({ ...base, fills: [{ type: 'solid', color: bad }] }).success,
        bad,
      ).toBe(false)
    }
  })
  it('raw CSS refuses every resource-loading function, escapes and comments', () => {
    for (const bad of [
      'image-set("x.png" 1x)',
      '-webkit-image-set(x)',
      '\\75 rl(x)',
      'cross-fade(a, b)',
      'element(#x)',
      'attr(data-x)',
      'red /* x */',
      'paint(worklet)',
    ]) {
      expect(CanvasNode.safeParse({ ...base, css: { background: bad } }).success, bad).toBe(false)
    }
    expect(
      CanvasNode.safeParse({
        ...base,
        css: { 'mix-blend-mode': 'multiply', 'text-shadow': '0 1px 2px black' },
      }).success,
    ).toBe(true)
  })
})

describe('phase 2e props', () => {
  const base = { id: 'a1', type: 'frame', name: 'A', parentId: 'p', children: [] }
  const ok = (over: object) => {
    const r = CanvasNode.safeParse({ ...base, ...over })
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true)
    return r.data
  }
  const bad = (over: object) =>
    expect(CanvasNode.safeParse({ ...base, ...over }).success).toBe(false)
  const stops = [
    { position: 1, color: 'blue' },
    { position: 0, color: '#f00', opacity: 0.5 },
  ]

  it('gradient paints parse with defaults', () => {
    const node = ok({
      fills: [
        { type: 'linear', stops },
        { type: 'radial', stops },
        { type: 'angular', stops, angle: 30, center: { x: 0, y: 1 } },
        { type: 'solid', color: 'red' },
      ],
    })
    expect(node?.fills?.[0]).toEqual({
      type: 'linear',
      stops: [
        { position: 1, color: 'blue', opacity: 1 },
        { position: 0, color: '#f00', opacity: 0.5 },
      ],
      angle: 180,
      opacity: 1,
      visible: true,
    })
    expect(node?.fills?.[1]).toMatchObject({ center: { x: 0.5, y: 0.5 }, opacity: 1 })
    expect(node?.fills?.[2]).toMatchObject({ angle: 30, center: { x: 0, y: 1 } })
  })

  it('gradient paints reject bad stops, colors, centers and unknown types', () => {
    bad({ fills: [{ type: 'linear', stops: [{ position: 0, color: 'red' }] }] })
    bad({ fills: [{ type: 'linear', stops: [] }] })
    bad({
      fills: [
        {
          type: 'linear',
          stops: Array.from({ length: 17 }, (_, i) => ({ position: i / 16, color: 'red' })),
        },
      ],
    })
    bad({ fills: [{ type: 'linear', stops: [stops[0], { position: 1.5, color: 'red' }] }] })
    bad({ fills: [{ type: 'linear', stops: [stops[0], { position: 0, color: 'url(x)' }] }] })
    bad({ fills: [{ type: 'linear', stops: [stops[0], { position: 0, color: 'var(--x)' }] }] })
    bad({
      fills: [{ type: 'linear', stops: [stops[0], { position: 0, color: 'red', opacity: 2 }] }],
    })
    bad({ fills: [{ type: 'linear', stops, angle: Number.NaN }] })
    bad({ fills: [{ type: 'linear', stops, angle: 1e9 }] })
    bad({ fills: [{ type: 'linear', stops, center: { x: 0.5, y: 0.5 } }] })
    bad({ fills: [{ type: 'radial', stops, center: { x: 2, y: 0 } }] })
    bad({ fills: [{ type: 'radial', stops, angle: 10 }] })
    bad({ fills: [{ type: 'diamond', stops }] })
    bad({ fills: [{ type: 'solid', color: 'red', stops }] })
  })

  it('strokes: per-side widths and dashes', () => {
    ok({ strokes: [{ color: '#000', width: 1, sides: [1, 0, 2, 0], dash: [4, 2] }] })
    bad({ strokes: [{ color: '#000', width: 1, sides: [1, 0, 2] }] })
    bad({ strokes: [{ color: '#000', width: 1, sides: [1, -1, 2, 0] }] })
    bad({ strokes: [{ color: '#000', width: 1, dash: [0, 2] }] })
    bad({ strokes: [{ color: '#000', width: 1, dash: [4, -2] }] })
    bad({ strokes: [{ color: '#000', width: 1, dash: [4] }] })
  })

  it('corner smoothing, blend, constraints', () => {
    ok({ cornerSmoothing: 0.6, blend: 'color-dodge', constraints: { h: 'leftRight', v: 'center' } })
    bad({ cornerSmoothing: 1.2 })
    bad({ cornerSmoothing: -0.1 })
    bad({ blend: 'plus-darker' })
    bad({ blend: 'multiply; color: red' })
    bad({ constraints: { h: 'top', v: 'top' } })
    bad({ constraints: { h: 'left' } })
    bad({ constraints: { h: 'left', v: 'top', z: 'x' } })
  })

  it('font: case, decoration, max lines, trim', () => {
    ok({ font: { case: 'title', decoration: 'strike', maxLines: 3, trim: true } })
    bad({ font: { case: 'small-caps' } })
    bad({ font: { decoration: 'overline' } })
    bad({ font: { maxLines: 0 } })
    bad({ font: { maxLines: 1.5 } })
    bad({ font: { maxLines: 1001 } })
    bad({ font: { trim: 'yes' } })
  })

  it('documents without any of the new props are still valid', () => {
    ok({
      fills: [{ type: 'solid', color: '#fff', opacity: 1, visible: true }],
      strokes: [{ color: '#000', opacity: 1, width: 1, align: 'inside', visible: true }],
      font: { size: 12 },
    })
  })
})

describe('font family', () => {
  const text = { id: 't1', type: 'text', name: 'T', parentId: 'p', children: [] }
  const ok = (family: string) => CanvasNode.safeParse({ ...text, font: { family } }).success
  it('takes names in any script', () => {
    for (const family of [
      'Inter, sans-serif',
      '"Noto Sans"',
      '游ゴシック',
      'नोटो सैन्स',
      'Ubuntu_Mono-2',
    ])
      expect(ok(family), family).toBe(true)
  })
  it('refuses characters that would break out of a CSS value', () => {
    for (const family of ['Inter; color: red', 'a{}', 'Ubuntu Mono (Nerd Font)', 'a/b', ''])
      expect(ok(family), family).toBe(false)
  })
})
