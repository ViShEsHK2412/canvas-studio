import { describe, expect, it } from 'vitest'
import {
  CanvasNode,
  dropInvalidRuns,
  FORMAT_VERSION,
  FormatError,
  FrameFile,
  migrate,
  Op,
  stableStringify,
  TextContent,
} from './index.ts'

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

describe('migrate v1 → v2 (text run styles)', () => {
  const page = 'p1'
  const frame = { id: 'f1', type: 'frame', name: 'F', parentId: page, children: ['t1'] }
  const textNode = (runs: unknown[]) => ({
    id: 't1',
    type: 'text',
    name: 'T',
    parentId: 'f1',
    children: [],
    font: { size: 20 },
    text: { characters: 'Bold italic red spaced', runs },
  })
  const v1 = (runs: unknown[]) => ({
    formatVersion: 1,
    frameId: 'f1',
    nodes: [frame, textNode(runs)],
  })

  it('maps the pre-2g CSS-style keys to RunStyle and loads the frame intact', () => {
    const file = FrameFile.parse(
      migrate(
        v1([
          { start: 0, length: 4, style: { fontWeight: 700 } },
          { start: 5, length: 6, style: { fontStyle: 'italic', fontFamily: 'Inter' } },
          { start: 12, length: 3, style: { color: '#ff0000', textDecoration: 'line-through' } },
          { start: 16, length: 6, style: { letterSpacing: '2px', fontSize: '24px' } },
          { start: 0, length: 4, style: { fontWeight: 'bold', textDecoration: 'underline' } },
        ]),
      ),
    )
    expect(file.formatVersion).toBe(FORMAT_VERSION)
    expect(file.nodes).toHaveLength(2)
    expect(file.nodes[1]?.text?.runs).toEqual([
      { start: 0, length: 4, style: { weight: 700 } },
      { start: 5, length: 6, style: { italic: true, family: 'Inter' } },
      { start: 12, length: 3, style: { color: '#ff0000', decoration: 'strike' } },
      // px letter spacing becomes em of the run's size
      { start: 16, length: 6, style: { letterSpacing: 2 / 24, size: 24 } },
      { start: 0, length: 4, style: { weight: 700, decoration: 'underline' } },
    ])
  })

  it('drops unknown keys and invalid values, and runs left with no style', () => {
    const file = FrameFile.parse(
      migrate(
        v1([
          { start: 0, length: 4, style: { fontWeight: 700, lineHeight: 2, textCase: 'upper' } },
          { start: 5, length: 6, style: { lineHeight: 1.5 } },
          { start: 12, length: 3, style: { color: 'url(x)', fontWeight: 5000 } },
          { start: 16, length: 6, style: { weight: 300 } },
        ]),
      ),
    )
    expect(file.nodes[1]?.text?.runs).toEqual([
      { start: 0, length: 4, style: { weight: 700 } },
      { start: 16, length: 6, style: { weight: 300 } },
    ])
  })

  it('leaves canvas files (pages only) unchanged apart from the version', () => {
    const pageNode = { id: 'p1', type: 'page', name: 'P', parentId: null, children: [] }
    expect(migrate({ formatVersion: 1, pages: [pageNode] })).toEqual({
      formatVersion: FORMAT_VERSION,
      pages: [pageNode],
    })
  })

  it('dropInvalidRuns removes only the bad run of a current-version file', () => {
    const data = {
      formatVersion: FORMAT_VERSION,
      frameId: 'f1',
      nodes: [
        frame,
        textNode([
          { start: 0, length: 4, style: { weight: 700 } },
          { start: 5, length: 6, style: { fontWeight: 700 } },
        ]),
      ],
    }
    const { data: repaired, dropped } = dropInvalidRuns(data)
    expect(dropped).toEqual(['node t1: dropped text run 1 (invalid style)'])
    expect(FrameFile.parse(repaired).nodes[1]?.text?.runs).toEqual([
      { start: 0, length: 4, style: { weight: 700 } },
    ])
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

  it('flip H / V are booleans (open-pencil flipX / flipY)', () => {
    ok({ flipX: true, flipY: false })
    bad({ flipX: 1 })
    bad({ flipY: 'yes' })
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

  it('font: vertical align and paragraph spacing (Figma / open-pencil)', () => {
    ok({ font: { verticalAlign: 'middle', paragraphSpacing: 12 } })
    ok({ font: { verticalAlign: 'bottom', paragraphSpacing: 0 } })
    bad({ font: { verticalAlign: 'center' } })
    bad({ font: { paragraphSpacing: -1 } })
    bad({ font: { paragraphSpacing: 1001 } })
  })

  it('text runs: a strict, CSS-safe style per range', () => {
    const run = (style: object) => ({
      text: { characters: 'abcd', runs: [{ start: 0, length: 2, style }] },
    })
    ok(run({ weight: 700, italic: true, size: 24, family: 'Inter', color: '#f00' }))
    ok(run({ letterSpacing: 0.1, decoration: 'underline' }))
    bad(run({ fontWeight: 700 }))
    bad(run({ color: 'url(x)' }))
    bad(run({ family: 'Inter; color: red' }))
    bad(run({ italic: 'yes' }))
    bad(run({ size: 0 }))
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

describe('ruler guides (research 20 §2.3)', () => {
  const base = { id: 'p1', type: 'page', name: 'Page', parentId: null, children: [] }
  it('accepts guides with unique ids and refuses bad or duplicate ones', () => {
    const guides = [
      { id: 'g1', axis: 'x', offset: 120 },
      { id: 'g2', axis: 'y', offset: -40.5 },
    ]
    expect(CanvasNode.safeParse({ ...base, guides }).success).toBe(true)
    expect(CanvasNode.safeParse({ ...base, guides: [guides[0], guides[0]] }).success).toBe(false)
    expect(
      CanvasNode.safeParse({ ...base, guides: [{ id: 'G 1', axis: 'x', offset: 0 }] }).success,
    ).toBe(false)
    expect(
      CanvasNode.safeParse({ ...base, guides: [{ id: 'g', axis: 'z', offset: 0 }] }).success,
    ).toBe(false)
    expect(
      CanvasNode.safeParse({ ...base, guides: [{ id: 'g', axis: 'x', offset: 2e6 }] }).success,
    ).toBe(false)
  })
  it('is an addition to file format v3 (no new version)', () => {
    expect(FORMAT_VERSION).toBe(3)
  })
})

describe('layout guides (research 20 §3.2)', () => {
  const base = { id: 'f1', type: 'frame', name: 'F', parentId: 'p', children: [] }
  const ok = (layoutGrids: unknown[]) => CanvasNode.safeParse({ ...base, layoutGrids }).success
  it('fills in Figma defaults: a 10px red grid at 10%', () => {
    const parsed = CanvasNode.parse({ ...base, layoutGrids: [{ pattern: 'grid' }] })
    expect(parsed.layoutGrids?.[0]).toEqual({
      pattern: 'grid',
      sectionSize: 10,
      color: '#ff0000',
      opacity: 0.1,
      visible: true,
    })
    const cols = CanvasNode.parse({ ...base, layoutGrids: [{ pattern: 'columns' }] })
    expect(cols.layoutGrids?.[0]).toMatchObject({
      count: 5,
      alignment: 'stretch',
      gutterSize: 20,
      offset: 0,
    })
  })
  it('needs a count when stretched and a section size when fixed', () => {
    expect(ok([{ pattern: 'columns', alignment: 'stretch', count: null }])).toBe(false)
    expect(ok([{ pattern: 'rows', alignment: 'start' }])).toBe(false)
    expect(ok([{ pattern: 'rows', alignment: 'start', sectionSize: 40, count: null }])).toBe(true)
    expect(ok([{ pattern: 'grid', sectionSize: 0 }])).toBe(false)
    expect(ok([{ pattern: 'columns', gutterSize: -1 }])).toBe(false)
    expect(ok([{ pattern: 'grid', extra: 1 }])).toBe(false)
  })
})

describe('text lists, links and OpenType features (research 21 S1–S4)', () => {
  const text = { id: 't1', type: 'text', name: 'T', parentId: 'p', children: [] }
  const node = (extra: Record<string, unknown>) => CanvasNode.safeParse({ ...text, ...extra })
  const content = (characters: string, paragraphs?: unknown) =>
    TextContent.safeParse({ characters, runs: [], ...(paragraphs ? { paragraphs } : {}) })
  const link = (url: string) =>
    node({ text: { characters: 'go', runs: [{ start: 0, length: 2, style: { link: url } }] } })
      .success

  it('takes one paragraph style per paragraph at most', () => {
    expect(content('a\nb', [{ list: 'bullet' }, { list: 'number', level: 2 }]).success).toBe(true)
    expect(content('a\nb', [{}, { list: 'bullet' }]).success).toBe(true)
    expect(content('a', [{ list: 'bullet' }, { list: 'bullet' }]).success).toBe(false)
    expect(content('', [{ list: 'bullet' }]).success).toBe(true)
  })

  it('gives levels 1..5 to list items only', () => {
    expect(content('a', [{ level: 2 }]).success).toBe(false)
    expect(content('a', [{ list: 'bullet', level: 0 }]).success).toBe(false)
    expect(content('a', [{ list: 'bullet', level: 6 }]).success).toBe(false)
    expect(content('a', [{ list: 'bullet', level: 5 }]).success).toBe(true)
    expect(content('a', [{ list: 'check' }]).success).toBe(false)
    expect(content('a', [{ list: 'bullet', indent: 1 }]).success).toBe(false)
  })

  it('takes list spacing and hanging lists on the font', () => {
    expect(node({ font: { listSpacing: 8, hangingList: true } }).success).toBe(true)
    expect(node({ font: { listSpacing: -1 } }).success).toBe(false)
    expect(node({ font: { listSpacing: 1001 } }).success).toBe(false)
  })

  it('accepts http, https and mailto links only', () => {
    expect(link('https://example.com/a?b=1#c')).toBe(true)
    expect(link('http://example.com')).toBe(true)
    expect(link('mailto:a@b.co')).toBe(true)
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'ftp://example.com',
      'tel:+123',
      'example.com',
      'https://',
      'https://exa mple.com',
      ' https://example.com',
      'https://example.com/‮',
      'https://example.com/\u0000',
      `https://example.com/${'a'.repeat(2048)}`,
    ])
      expect(link(bad), bad).toBe(false)
  })

  it('keeps OpenType features to the known tags, on the font and on runs', () => {
    expect(node({ font: { features: { tnum: true, liga: false } } }).success).toBe(true)
    expect(node({ font: { features: {} } }).success).toBe(true)
    expect(node({ font: { features: { ss07: true } } }).success).toBe(true)
    expect(node({ font: { features: { foo: true } } }).success).toBe(false)
    expect(node({ font: { features: { tnum: 1 } } }).success).toBe(false)
    const run = (features: unknown) =>
      node({ text: { characters: 'ab', runs: [{ start: 0, length: 2, style: { features } }] } })
        .success
    expect(run({ frac: true })).toBe(true)
    expect(run({ ccmp: false })).toBe(false)
  })
})

describe('old files load unchanged (data safety)', () => {
  const frame = { id: 'f1', type: 'frame', name: 'F', parentId: 'p1', children: ['t1'] }
  const textNode = {
    id: 't1',
    type: 'text',
    name: 'T',
    parentId: 'f1',
    children: [],
    font: { size: 20, paragraphSpacing: 4 },
    text: {
      characters: 'Bold\nplain',
      runs: [{ start: 0, length: 4, style: { weight: 700, color: '#ff0000' } }],
    },
  }

  it('a v2 frame file with runs migrates to v3 with its runs and no new keys', () => {
    const v2 = { formatVersion: 2, frameId: 'f1', nodes: [frame, textNode] }
    const file = FrameFile.parse(migrate(structuredClone(v2)))
    expect(file.formatVersion).toBe(FORMAT_VERSION)
    expect(file.nodes[1]).toEqual(textNode)
    expect(file.nodes[1]?.text).not.toHaveProperty('paragraphs')
  })

  it('a v1 frame file with runs keeps them through two migrations', () => {
    const v1 = { formatVersion: 1, frameId: 'f1', nodes: [frame, textNode] }
    expect(FrameFile.parse(migrate(structuredClone(v1))).nodes[1]?.text?.runs).toEqual(
      textNode.text.runs,
    )
  })

  it('a v3 file without the new fields is valid as it is', () => {
    const v3 = { formatVersion: 3, frameId: 'f1', nodes: [frame, textNode] }
    expect(FrameFile.parse(structuredClone(v3))).toEqual(v3)
  })

  it('dropInvalidRuns drops bad list styles but keeps the text and its runs', () => {
    const bad = {
      ...textNode,
      text: { ...textNode.text, paragraphs: [{}, {}, { list: 'bullet' }] },
    }
    const { data, dropped } = dropInvalidRuns({
      formatVersion: FORMAT_VERSION,
      frameId: 'f1',
      nodes: [frame, bad],
    })
    expect(dropped).toEqual(['node t1: dropped list styles (invalid paragraphs)'])
    expect(FrameFile.parse(data).nodes[1]?.text).toEqual(textNode.text)
  })
})
