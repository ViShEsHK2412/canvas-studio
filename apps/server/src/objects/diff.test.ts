import { describe, expect, it } from 'vitest'
import {
  declares,
  diffSnaps,
  PROPS,
  type Probe,
  ruleLocations,
  type Snap,
  type SnapEl,
  styleEffect,
  winner,
} from './diff.ts'

const base = PROPS.map(() => '')
const props = (over: Partial<Record<(typeof PROPS)[number], string>>) =>
  PROPS.map((p, i) => over[p] ?? base[i] ?? '')
const el = (k: string, b: SnapEl['b'], over = {}, extra: Partial<SnapEl> = {}): SnapEl => ({
  k,
  b,
  p: props(over),
  ...extra,
})

const files = {
  'index.html':
    '<!doctype html>\n<style>\n.note { color: red }\n</style>\n<div class="card"></div>',
  'styles.css':
    'body { margin: 0 }\n.card { padding: 16px }\n@media (max-width: 600px) {\n  .card .title { font-size: 20px }\n}\n.card { color: black }',
}
const rules: Snap['rules'] = [
  { file: 'index.html', sel: '.note', at: '', decl: ['color'] },
  {
    file: 'styles.css',
    sel: 'body',
    at: '',
    decl: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  },
  {
    file: 'styles.css',
    sel: '.card',
    at: '',
    decl: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'],
  },
  { file: 'styles.css', sel: '.card .title', at: '@media (max-width:600px) ', decl: ['font-size'] },
  { file: 'styles.css', sel: '.card', at: '', decl: ['color'] },
]

describe('ruleLocations', () => {
  it('finds each rule by selector and @media, counting repeats, and inline <style> lines', () => {
    expect(ruleLocations(rules, files)).toEqual([
      'index.html:3',
      'styles.css:1',
      'styles.css:2',
      'styles.css:4',
      'styles.css:6',
    ])
  })
})

describe('declares and winner', () => {
  it('maps shorthands to longhands', () => {
    expect(declares(['padding-top'], 'padding')).toBe(true)
    expect(declares(['border-top-left-radius'], 'border-radius')).toBe(true)
    expect(declares(['border-left-color'], 'border-color')).toBe(true)
    expect(declares(['border-left-color'], 'border-width')).toBe(false)
    expect(declares(['row-gap'], 'gap')).toBe(true)
    expect(declares(['color'], 'background-color')).toBe(false)
  })
  it('picks specificity, then the later rule', () => {
    const r = [
      { file: 'a.css', sel: '.x', at: '', decl: ['color'] },
      { file: 'a.css', sel: '#y', at: '', decl: ['color'] },
      { file: 'a.css', sel: '.z', at: '', decl: ['color'] },
    ]
    expect(
      winner(
        [
          [0, 100],
          [1, 10000],
          [2, 100],
        ],
        r,
        'color',
      ),
    ).toBe(1)
    expect(
      winner(
        [
          [0, 100],
          [2, 100],
        ],
        r,
        'color',
      ),
    ).toBe(2)
    expect(winner([[0, 100]], r, 'padding')).toBeUndefined()
  })
})

describe('diffSnaps', () => {
  const snap = (els: SnapEl[], issues: Snap['issues'] = []): Snap => ({
    vw: 400,
    vh: 300,
    rules,
    els,
    issues,
  })

  it('reports a style change with its rule, folds inherited values, and lists what moved', () => {
    const a = snap([
      el('body', [0, 0, 400, 300]),
      el(
        'body>div.card',
        [0, 0, 200, 100],
        { padding: '16px', color: 'rgb(0, 0, 0)' },
        {
          m: [
            [2, 100],
            [4, 100],
          ],
        },
      ),
      el(
        'body>div.card>h2.title',
        [16, 16, 168, 30],
        { color: 'rgb(0, 0, 0)' },
        { t: 'Hi', m: [] },
      ),
      el('body>p.desc', [0, 100, 200, 20], {}, { m: [] }),
      el('body>p.desc>span', [0, 100, 50, 20], {}, { m: [] }),
    ])
    const b = snap(
      [
        el('body', [0, 0, 400, 300]),
        el(
          'body>div.card',
          [0, 0, 200, 116],
          { padding: '24px', color: 'rgb(0, 0, 0)' },
          {
            m: [
              [2, 100],
              [4, 100],
            ],
          },
        ),
        el(
          'body>div.card>h2.title',
          [24, 24, 152, 30],
          { color: 'rgb(0, 0, 0)' },
          { t: 'Hello', m: [] },
        ),
        el('body>p.desc', [0, 116, 200, 20], {}, { m: [] }),
        el('body>p.desc>span', [0, 116, 50, 20], {}, { m: [] }),
      ],
      [{ s: 'h2.title', f: ['overflows-x'] }],
    )
    const d = diffSnaps(a, b, files)
    expect(d.changed).toEqual([
      { s: 'div.card', at: 'styles.css:2', padding: '16px → 24px', size: '200×100 → 200×116' },
      { s: 'h2.title', text: '"Hi" → "Hello"', size: '168×30 → 152×30', moved: '→8 ↓8' },
    ])
    // The span moved with its parent: only the parent is listed.
    expect(d.moved).toEqual(['p.desc ↓16'])
    expect(d.new_issues).toEqual([{ s: 'h2.title', f: 'overflows-x' }])
  })

  it('counts values that came down from a parent instead of listing them', () => {
    const a = snap([
      el('body', [0, 0, 400, 300], { color: 'rgb(0, 0, 0)' }, { m: [[4, 100]] }),
      el('body>p', [0, 0, 100, 20], { color: 'rgb(0, 0, 0)' }, { m: [] }),
      el('body>p:1', [0, 20, 100, 20], { color: 'rgb(0, 0, 0)' }, { m: [] }),
    ])
    const b = snap([
      el('body', [0, 0, 400, 300], { color: 'rgb(255, 0, 0)' }, { m: [[4, 100]] }),
      el('body>p', [0, 0, 100, 20], { color: 'rgb(255, 0, 0)' }, { m: [] }),
      el('body>p:1', [0, 20, 100, 20], { color: 'rgb(255, 0, 0)' }, { m: [] }),
    ])
    const d = diffSnaps(a, b, files)
    expect(d.changed).toEqual([
      { s: 'body', at: 'styles.css:6', color: 'rgb(0, 0, 0) → rgb(255, 0, 0)' },
    ])
    expect(d.inherited).toBe(2)
  })

  it('groups identical changes and reports added, removed, fixed and no change', () => {
    const li = (i: number, c: string) =>
      el(`body>ul>li${i ? `:${i}` : ''}`, [0, i * 20, 100, 20], { color: c }, { m: [[0, 10]] })
    const a = snap(
      [
        el('body', [0, 0, 400, 300]),
        el('body>ul', [0, 0, 100, 60]),
        li(0, 'a'),
        li(1, 'a'),
        el('body>em', [0, 0, 1, 1]),
      ],
      [{ s: 'ul', f: ['overflows-y'] }],
    )
    const b = snap([
      el('body', [0, 0, 400, 300]),
      el('body>ul', [0, 0, 100, 60]),
      li(0, 'b'),
      li(1, 'b'),
      el('body>b', [0, 0, 1, 1]),
    ])
    const d = diffSnaps(a, b, files)
    expect(d.changed).toEqual([{ s: 'li', at: 'index.html:3', color: 'a → b', count: 2 }])
    expect(d.added).toEqual(['b'])
    expect(d.removed).toEqual(['em'])
    expect(d.fixed_issues).toEqual([{ s: 'ul', f: 'overflows-y' }])
    expect(diffSnaps(a, a, files)).toEqual({ no_change: true })
  })
})

describe('styleEffect', () => {
  const after = (probe: Probe, r = rules): Snap => ({
    vw: 400,
    vh: 300,
    rules: r,
    els: [],
    probe,
  })
  it('says when the selector matches nothing or its media does not apply', () => {
    expect(
      styleEffect(after({ count: 0, values: [], m: [] }), files, {
        selector: '.nope',
        props: ['color'],
      }),
    ).toEqual({
      matches: 0,
      note: '.nope matches no element on the page',
    })
    expect(
      styleEffect(after({ count: 1, mediaMatches: false, values: [], m: [] }), files, {
        selector: '.card',
        media: '(min-width: 900px)',
        props: ['color'],
      })?.note,
    ).toContain('does not match')
  })
  it('names the stronger rule, or says the browser dropped the value', () => {
    const r = [...rules, { file: 'styles.css', sel: '.card .title', at: '', decl: [] as string[] }]
    // set_style wrote ".card .title { padding: 24 }": the browser dropped the unitless value.
    expect(
      styleEffect(after({ count: 1, values: [{ padding: '0px' }], m: [[5, 200]] }, r), files, {
        selector: '.card .title',
        props: ['padding'],
      }),
    ).toEqual({
      matches: 1,
      no_effect: [
        {
          prop: 'padding',
          why: 'the browser dropped it: invalid value or property name',
          value: '0px',
        },
      ],
    })
    // ".card { color: blue }" loses to ".card .title" (in @media, more specific).
    const r2 = rules.map((x, i) => (i === 3 ? { ...x, decl: ['font-size', 'color'] } : x))
    expect(
      styleEffect(
        after(
          {
            count: 1,
            values: [{ color: 'red' }],
            m: [
              [4, 100],
              [3, 200],
            ],
          },
          r2,
        ),
        files,
        {
          selector: '.card',
          props: ['color'],
        },
      )?.no_effect?.[0],
    ).toMatchObject({
      prop: 'color',
      why: 'a stronger rule wins',
      by: 'styles.css:4 (.card .title)',
    })
  })
})
