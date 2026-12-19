// The design measurements (planning 19 step 3). The judging is tested on plain facts; the fixtures
// below run the whole thing in a real headless Chrome: SLOW_TESTS=1 npx vitest run measure
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'
import { parseDesignMd } from '../objects/design-system.ts'
import { startServer } from '../server.ts'
import {
  contrast,
  type Facts,
  judge,
  type Metric,
  measureScript,
  qualityReport,
  type TextFact,
} from './measure.ts'

const DESIGN = `---
colors:
  ink: "#1a1a1a"
  soft: "#5c5c5c"
  paper: "#ffffff"
  brand: "#0b57d0"
spacing:
  space-2: 8px
  space-4: 16px
  space-6: 24px
typography:
  body: { fontSize: 16px }
  title: { fontSize: 32px }
---
`
const design = parseDesignMd(DESIGN)

const facts = (f: Partial<Facts>): Facts => ({
  viewport: [1280, 800],
  ms: 0,
  texts: [],
  unknownBg: 0,
  layout: [],
  gaps: [],
  paddings: [],
  controls: [],
  headings: [],
  bars: [],
  sums: [],
  paints: [],
  palette: [],
  ...f,
})
const text = (t: Partial<TextFact>): TextFact => ({
  s: 'p',
  t: 'Some text',
  n: 9,
  fs: 16,
  fw: 400,
  ff: 'Arial',
  ...t,
})

describe('judging facts', () => {
  it('computes WCAG contrast', () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21)
    expect(contrast([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2)
  })

  it('offers a project colour that passes, else the nearest shade that does', () => {
    const low = text({
      pairs: [
        [
          [170, 170, 170],
          [255, 255, 255],
        ],
      ],
    })
    const withTokens = facts({
      texts: [low],
      palette: [
        ['--ink', [26, 26, 26, 1]],
        ['--soft', [92, 92, 92, 1]],
        ['--faint', [160, 160, 160, 1]],
      ],
    })
    expect(judge(withTokens)[0]?.fix).toBe('color: var(--soft)')
    const fix = judge(facts({ texts: [low] }))[0]?.fix ?? ''
    const shade = fix.match(/[0-9a-f]{2}/g)?.map((h) => Number.parseInt(h, 16)) as [
      number,
      number,
      number,
    ]
    expect(contrast(shade, [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
  })

  it('over a gradient reports only text that fails everywhere', () => {
    const white: [number, number, number] = [255, 255, 255]
    const some = text({
      pairs: [
        [white, [230, 230, 230]],
        [white, [20, 20, 20]],
      ],
    })
    expect(judge(facts({ texts: [some] }))).toEqual([])
    const all = text({
      pairs: [
        [white, [230, 230, 230]],
        [white, [200, 200, 200]],
      ],
    })
    expect(judge(facts({ texts: [all] }))).toHaveLength(1)
  })

  it('takes the scales from DESIGN.md, and the rules the user switched off', () => {
    const f = facts({ gaps: [{ v: 13, s: '.row' }], texts: [text({ fs: 17 })] })
    expect(judge(f, design).map((x) => x.fix)).toEqual([
      'var(--space-4) (16px)',
      'font: var(--body) (16px)',
    ])
    // Without a scale there is nothing to hold them against.
    expect(judge(f)).toEqual([])
    const off = parseDesignMd(DESIGN.replace('colors:', 'lint: { off: [spacing, type] }\ncolors:'))
    expect(judge(f, off)).toEqual([])
  })

  it('reports gates apart from hints, names what it could not check, and stays short', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      text({
        s: `p.n${i}`,
        pairs: [
          [
            [200, 200, 200 - i],
            [255, 255, 255],
          ],
        ],
      }),
    )
    const f = facts({ texts: many, gaps: [{ v: 13, s: '.row' }], unknownBg: 2 })
    const r = qualityReport(judge(f, design), f)
    expect(r.gates).toHaveLength(20)
    expect(r.more_gates).toBe(20)
    expect(r.contrast_unknown).toBe(2)
    // One failing colour pair is one finding, however many elements use it.
    const same = many.map((t) => ({ ...t, pairs: many[0]?.pairs ?? [] }))
    expect(judge(facts({ texts: same }))).toMatchObject([{ count: 40 }])
    expect(qualityReport([], facts({}))).toEqual({ gates: [], hints: [] })
  })
})

/** [metric, what is wrong, the sound version, the broken version, uses DESIGN.md] */
type Case = [Metric, string, string, string, boolean?]
const box = 'width:160px;padding:8px;background:#eee'
const btn = (css: string, label = 'Save') =>
  `<button style="padding:8px 16px;border:0;border-radius:6px;font:14px Arial;color:#fff;background:#0b57d0;${css}">${label}</button>`
const bar = (fill: string, extra = '') =>
  `<div ${extra} style="width:200px;height:8px;background:#ddd"><div style="width:${fill};height:8px;background:#0b57d0"></div></div>`
const table = (total: string, rows = ['$1,200.50', '$300.25', '$99.25']) =>
  `<table><thead><tr><th>Item<th>Cost</thead><tbody>${rows.map((r, i) => `<tr><td>Row ${i}<td>${r}`).join('')}</tbody><tfoot><tr><td>Total<td>${total}</tfoot></table>`
const page = (title: number) =>
  `<h1 style="font-size:${title}px;margin:0">Pricing</h1><p>${'A paragraph of running text that says something useful. '.repeat(6)}</p>`
const stack = (gaps: number[]) =>
  gaps.map((g) => `<div style="height:20px;margin-bottom:${g}px"></div>`).join('')

const CASES: Case[] = [
  [
    'layout',
    'a label cut inside a zoomed preview',
    '<div style="transform:scale(.5);transform-origin:0 0"><h2 style="width:300px;overflow:hidden">Title</h2></div>',
    '<div style="transform:scale(.5);transform-origin:0 0"><h2 style="width:100px;overflow:hidden;white-space:nowrap">A title that is much too long</h2></div>',
  ],
  [
    'layout',
    'a long word runs out of its box',
    `<div style="${box}">Short</div>`,
    `<div style="${box}">Benachrichtigungseinstellungen2026</div>`,
  ],
  [
    'layout',
    'a no-wrap label leaves its button',
    btn('width:120px'),
    btn('width:120px;white-space:nowrap', 'Move this to another workspace'),
  ],
  [
    'layout',
    'text taller than a fixed-height card',
    `<div style="${box};height:80px">Two lines of text here</div>`,
    `<div style="${box};height:40px">Far more text than this small card was ever made to hold inside it</div>`,
  ],
  [
    'layout',
    'a child pushed out by negative margin',
    `<div style="${box}"><span style="display:block">Label</span></div>`,
    `<div style="${box}"><span style="display:block;margin-left:-40px">Label</span></div>`,
  ],
  [
    'layout',
    'a title cut by overflow hidden',
    '<h2 style="width:200px;overflow:hidden">Title</h2>',
    '<h2 style="width:200px;overflow:hidden;white-space:nowrap">A title that is much too long</h2>',
  ],
  [
    'layout',
    'cut in half by its parent',
    '<div style="height:24px;overflow:hidden"><p style="margin:0">One line</p></div>',
    '<div style="height:12px;overflow:hidden"><p style="margin:0">One line</p></div>',
  ],
  [
    'layout',
    'cut where an ellipsis would be meant',
    '<div style="width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A long file name.pdf</div>',
    '<div style="width:120px;overflow:hidden;white-space:nowrap">A long file name.pdf</div>',
  ],
  [
    'layout',
    'cut at the page edge',
    '<style>body{overflow:hidden}</style><p>Fits</p>',
    '<style>body{overflow:hidden}</style><p style="margin-left:1180px;white-space:nowrap">Goes past the edge of the page</p>',
  ],
  [
    'layout',
    'two texts in the same place',
    '<p>First</p><p>Second</p>',
    '<p style="margin:0">First line</p><p style="margin:0;position:relative;top:-24px">Second line</p>',
  ],
  [
    'layout',
    'a heading over its subtitle',
    '<h1 style="margin:0">Title</h1><p style="margin:0">Subtitle</p>',
    '<h1 style="margin:0">Title words</h1><p style="margin:-30px 0 0">Subtitle words</p>',
  ],
  [
    'layout',
    'an absolute badge over a label',
    '<div style="position:relative;width:200px">Inbox<span style="position:absolute;right:0">12</span></div>',
    '<div style="position:relative;width:200px">Inbox messages<span style="position:absolute;left:20px">12 new</span></div>',
  ],
  [
    'layout',
    'an overlap far below the fold',
    '<div style="height:3000px"></div><p>A</p><p>B</p>',
    '<div style="height:3000px"></div><p style="margin:0">First line</p><p style="margin:-24px 0 0">Second line</p>',
  ],
  [
    'layout',
    'grid cells that collide',
    '<div style="display:grid;grid-template-columns:100px 100px"><b>One</b><b>Two</b></div>',
    '<div style="display:grid;grid-template-columns:60px 60px"><b>Administrator</b><b>Two</b></div>',
  ],
  [
    'layout',
    'a row wider than the page',
    '<div style="width:100%">Row</div>',
    '<div style="width:1500px">Row</div>',
  ],
  [
    'layout',
    'a fixed table wider than the page',
    '<div style="overflow:auto"><div style="width:1600px">Wide</div></div>',
    '<div><div style="width:1600px">Wide</div></div>',
  ],
  [
    'contrast',
    'light grey on white',
    '<p style="color:#666">Read me</p>',
    '<p style="color:#aaa">Read me</p>',
  ],
  [
    'contrast',
    'just under 4.5',
    '<p style="color:#757575">Read me</p>',
    '<p style="color:#7d7d7d">Read me</p>',
  ],
  [
    'contrast',
    'large text under 3',
    '<p style="color:#8c8c8c;font-size:28px">Read me</p>',
    '<p style="color:#a8a8a8;font-size:28px">Read me</p>',
  ],
  ['contrast', 'white on a pale button', btn(''), btn('background:#8ab4f8')],
  [
    'contrast',
    'dark on dark',
    '<div style="background:#111"><p style="color:#bbb">Read</p></div>',
    '<div style="background:#111"><p style="color:#444">Read</p></div>',
  ],
  [
    'contrast',
    'faded by a parent',
    '<div style="opacity:.9"><p>Read me</p></div>',
    '<div style="opacity:.4"><p>Read me</p></div>',
  ],
  [
    'contrast',
    'a see-through colour',
    '<p style="color:rgb(0 0 0/.7)">Read me</p>',
    '<p style="color:rgb(0 0 0/.35)">Read me</p>',
  ],
  [
    'contrast',
    'a see-through layer over dark',
    '<div style="background:#000"><div style="background:rgb(255 255 255/.9)"><p>Read</p></div></div>',
    '<div style="background:#000"><div style="background:rgb(255 255 255/.2)"><p>Read</p></div></div>',
  ],
  [
    'contrast',
    'an oklch colour',
    '<p style="color:oklch(.45 .1 260)">Read me</p>',
    '<p style="color:oklch(.8 .1 260)">Read me</p>',
  ],
  [
    'contrast',
    'over a background that is not an ancestor',
    '<div style="position:relative;height:40px"><div style="position:absolute;inset:0;background:#fff"></div><p style="position:relative;margin:0">Read</p></div>',
    '<div style="position:relative;height:40px"><div style="position:absolute;inset:0;background:#222"></div><p style="position:relative;margin:0">Read</p></div>',
  ],
  [
    'contrast',
    'every stop of a gradient fails',
    '<div style="background:linear-gradient(#111,#333)"><p style="color:#fff">Read</p></div>',
    '<div style="background:linear-gradient(#ddd,#eee)"><p style="color:#fff">Read</p></div>',
  ],
  [
    'spacing',
    'one gap just off the others',
    stack([16, 16, 16, 16, 16, 24]),
    stack([16, 16, 16, 16, 17, 24]),
  ],
  ['spacing', 'a gap off the project scale', stack([16, 16, 8]), stack([16, 13, 8]), true],
  [
    'spacing',
    'a padding off the project scale',
    '<div style="padding:16px">x</div>',
    '<div style="padding:15px">x</div>',
    true,
  ],
  [
    'spacing',
    'a flex gap off the project scale',
    '<div style="display:flex;gap:8px"><i>a</i><i>b</i></div>',
    '<div style="display:flex;gap:11px"><i>a</i><i>b</i></div>',
    true,
  ],
  [
    'spacing',
    'a grid gap off the project scale',
    '<div style="display:grid;gap:8px"><i>a</i><i>b</i></div>',
    '<div style="display:grid;gap:10px"><i>a</i><i>b</i></div>',
    true,
  ],
  [
    'spacing',
    'a margin that adds up to an odd gap',
    '<div style="display:flex;gap:8px"><i>a</i><i style="margin-left:8px">b</i></div>',
    '<div style="display:flex;gap:8px"><i>a</i><i style="margin-left:5px">b</i></div>',
    true,
  ],
  [
    'type',
    'two sizes half a pixel apart',
    '<p>One</p><p>Two</p>',
    '<p>One</p><p style="font-size:16.5px">Two</p>',
  ],
  [
    'type',
    'text too small to read',
    '<p style="font-size:12px">Caption</p>',
    '<p style="font-size:9px">Caption</p>',
  ],
  [
    'type',
    'a size off the project scale',
    '<p>Body</p>',
    '<p style="font-size:18px">Body</p>',
    true,
  ],
  [
    'type',
    'three typefaces',
    '<p>One</p><p style="font-family:Georgia">Two</p><p style="font-family:Courier New">x=1</p>',
    '<p>One</p><p style="font-family:Georgia">Two</p><p style="font-family:Verdana">Three</p>',
  ],
  [
    'type',
    'nine sizes',
    [12, 14, 16, 20, 28].map((s) => `<p style="font-size:${s}px">Text</p>`).join(''),
    [12, 13, 14, 16, 18, 20, 24, 28, 36]
      .map((s) => `<p style="font-size:${s}px">Text</p>`)
      .join(''),
  ],
  [
    'hierarchy',
    'a subheading bigger than its heading',
    '<h1>Plans</h1><h2>Team</h2>',
    '<h1 style="font-size:20px">Plans</h1><h2 style="font-size:28px">Team</h2>',
  ],
  [
    'hierarchy',
    'the same, sized on an inner span',
    '<h2>Plans</h2><h3>Team</h3>',
    '<h2>Plans</h2><h3><span style="font-size:40px">Team</span></h3>',
  ],
  ['hierarchy', 'a title barely above body text', page(40), page(20)],
  [
    'components',
    'three filled button colours',
    btn('') + btn('background:#fff;color:#0b57d0', 'Cancel') + btn('background:#b3261e', 'Delete'),
    btn('') + btn('background:#146c2e', 'Approve') + btn('background:#b3261e', 'Delete'),
  ],
  [
    'components',
    'one radius off',
    btn('') + btn('', 'Edit') + btn('', 'Copy'),
    btn('') + btn('', 'Edit') + btn('border-radius:8px', 'Copy'),
  ],
  [
    'components',
    'one padding a pixel off',
    btn('') + btn('', 'Edit') + btn('', 'Copy'),
    btn('') + btn('', 'Edit') + btn('padding:8px 15px', 'Copy'),
  ],
  [
    'data',
    'a bar that disagrees with its label',
    `<div><span>72%</span>${bar('72%')}</div>`,
    `<div><span>72%</span>${bar('40%')}</div>`,
  ],
  [
    'data',
    'a progress bar that disagrees with its value',
    bar('30%', 'role="progressbar" aria-valuenow="3" aria-valuemax="10"'),
    bar('60%', 'role="progressbar" aria-valuenow="3" aria-valuemax="10"'),
  ],
  ['data', 'a total that does not add up', table('$1,600.00'), table('$1,750.00')],
  [
    'data',
    'a whole-number total off by one',
    table('60', ['10', '20', '30']),
    table('61', ['10', '20', '30']),
  ],
  [
    'palette',
    'a colour set by script',
    '<p id="a">Text</p><script>a.style.color="#5c5c5c"</script>',
    '<p id="a">Text</p><script>a.style.color="#7a2048"</script>',
    true,
  ],
  [
    'target-size',
    'two tiny buttons side by side',
    '<button style="width:28px;height:28px"></button><button style="width:28px;height:28px"></button>',
    '<button style="width:12px;height:12px;padding:0"></button><button style="width:12px;height:12px;padding:0"></button>',
  ],
]

/** Sound pages that once looked broken, or could: none may have a finding. */
const SOUND: [string, string][] = [
  [
    'the edge of a zoomed stage',
    '<div style="width:200px;height:60px;overflow:hidden"><div style="transform:scale(.5);transform-origin:0 0;width:900px;white-space:nowrap">A long line of text that carries on well past the edge of the stage it is shown on</div></div>',
  ],
  [
    'nested CSS zoom',
    `<div style="zoom:.5"><div><div>${stack([16, 16, 16, 16, 16])}</div></div></div>`,
  ],
  [
    'an open menu over text',
    '<p style="margin:0">Text under the menu goes here</p><div style="position:absolute;top:0;left:0;background:#fff;padding:8px">Menu item</div>',
  ],
  [
    'a zoomed-out preview',
    `<div style="transform:scale(.4);transform-origin:0 0">${btn('')}${btn('', 'Edit')}<div style="display:flex;gap:8px"><i>a</i><i>b</i></div></div>`,
  ],
  [
    'a scrolling list',
    '<div style="height:60px;overflow:auto"><p>One</p><p>Two</p><p>Three</p><p>Four</p></div>',
  ],
  [
    'text hidden for screen readers',
    '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Skip to content</span>',
  ],
  ['a collapsed panel', '<div style="height:0;overflow:hidden"><p>Later</p></div>'],
  [
    'a disabled button',
    btn('background:#eee;color:#aaa', 'Save').replace('<button', '<button disabled'),
  ],
  [
    'hover and pressed shades of one button',
    btn('') + btn('background:#0a4cb8', 'Hover') + btn('background:#083f99', 'Pressed'),
  ],
  [
    'text over a picture',
    '<div style="background:url(data:image/gif;base64,R0lGODlhAQABAAAAACw=) #fff"><p style="color:#fff">Caption</p></div>',
  ],
  [
    'space the layout hands out',
    '<div style="display:flex;justify-content:space-between;width:333px"><i>a</i><i>b</i><i>c</i></div>',
  ],
  ['a table with rows left out', table('$9,000.00', ['$1.00', '$2.00', '$3 more'])],
  [
    'tight display type',
    '<h1 style="font-size:64px;line-height:.95;margin:0;width:400px">Ship it on Friday</h1>',
  ],
]

describe.skipIf(!process.env.SLOW_TESTS)('measuring real pages', () => {
  it(`catches ${CASES.length} seeded defects and leaves the sound versions alone`, async () => {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
      const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      const measure = async (html: string, d?: typeof design) => {
        await p.setContent(
          `<!doctype html><style>body{margin:8px;font:16px/1.5 Arial;color:${d ? '#1a1a1a' : '#222'}}</style>${html}`,
        )
        return judge((await p.evaluate(measureScript(d))) as Facts, d)
      }
      const wrong: string[] = []
      for (const [metric, name, sound, broken, usesDesign] of CASES) {
        const d = usesDesign ? design : undefined
        const on = (l: Awaited<ReturnType<typeof measure>>) => l.filter((f) => f.metric === metric)
        const ok = on(await measure(sound, d))
        if (ok.length) wrong.push(`${name}: the sound version reports ${JSON.stringify(ok)}`)
        if (!on(await measure(broken, d)).length) wrong.push(`${name}: missed`)
      }
      for (const [name, html] of SOUND) {
        const found = await measure(html)
        if (found.length) wrong.push(`${name}: ${JSON.stringify(found)}`)
      }
      expect(wrong).toEqual([])
    } finally {
      await browser.close()
    }
  }, 120_000)

  it('answers through inspect, with the problems only a narrow screen has', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-measure-'))
    writeFileSync(join(dir, 'DESIGN.md'), DESIGN)
    const port = 7000 + Math.floor(Math.random() * 90)
    const srv = await startServer({ workspaceDir: dir, port, log: () => {} })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args })
        return JSON.parse((r.content as { text: string }[])[0]?.text ?? 'null')
      }
      const html =
        '<!doctype html><style>body{margin:0;font:16px Arial;color:#1a1a1a}</style><p style="color:#aaa">Pale</p><div style="width:600px">Row</div>'
      const { ids } = srv.store.createObjects(
        {
          round: { name: 'R' },
          objects: [
            { name: 'A', files: { 'index.html': html }, viewport: { width: 1000, height: 600 } },
          ],
        },
        'agent',
      )
      const id = ids[0] as string
      expect((await call('inspect', { id })).quality).toBeUndefined()
      const { quality } = await call('inspect', { id, quality: true, widths: [375] })
      const gates = quality.gates as { metric: string; widths?: number[]; fix: string }[]
      expect(gates.find((g) => g.metric === 'contrast')?.fix).toBe('color: var(--soft)')
      expect(gates.filter((g) => g.metric === 'layout')).toMatchObject([{ widths: [375] }])
    } finally {
      await client.close()
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
