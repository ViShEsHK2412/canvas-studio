import type { MatchedRule } from '@canvas/runtime'
import { describe, expect, it } from 'vitest'
import {
  appendRule,
  blockRules,
  findRule,
  linkStylesheet,
  parseRules,
  replaces,
  syntaxError,
  writeRule,
} from './cssMap.ts'

const css = `a { color: red }
.card {
  padding: 8px 16px;
  margin: 0;
  &:hover { color: blue }
}
@media (min-width:600px) {
  .card { padding-left: 24px !important; }
}
@keyframes spin { from { rotate: 0deg } to { rotate: 360deg } }
.empty {}
.one{color:red;margin:0}
`

const m = (over: Partial<MatchedRule>): MatchedRule => ({
  file: 'styles.css',
  index: 0,
  selector: '',
  at: [],
  matched: '',
  specificity: [0, 1, 0],
  state: null,
  others: 0,
  layer: null,
  order: 0,
  important: [],
  ...over,
})

describe('parseRules', () => {
  it('lists style rules in the browser order, nested and inside @media, never @keyframes', () => {
    const rules = parseRules(css) ?? []
    expect(rules.map((r) => r.selector)).toEqual([
      'a',
      '.card',
      '&:hover',
      '.card',
      '.empty',
      '.one',
    ])
    expect(rules[3]?.at).toEqual(['@media (min-width:600px)'])
    expect(rules[1]?.line).toBe(2)
    expect(rules[1]?.decls.map((d) => [d.property, d.line])).toEqual([
      ['padding', 3],
      ['margin', 4],
    ])
  })
})

describe('findRule', () => {
  it('matches by selector and conditions, the index only breaking ties', () => {
    const rules = parseRules(css) ?? []
    // The browser serialises the media query with a space; its index drifted by one.
    const r = findRule(rules, m({ selector: '.card', index: 2, at: ['@media (min-width: 600px)'] }))
    expect(r?.index).toBe(3)
    expect(findRule(rules, m({ selector: '.card', index: 1 }))?.index).toBe(1)
    expect(findRule(rules, m({ selector: '.nope', index: 1 }))).toBeNull()
  })
})

describe('blockRules', () => {
  it('strikes what a later rule replaces, keeps !important, and never lets a state rule beat anything', () => {
    const rules = blockRules(
      [
        m({ selector: 'a', index: 0 }),
        m({ selector: '.card', index: 1, others: 2 }),
        m({ selector: '.card', index: 3, at: ['@media (min-width: 600px)'] }),
        m({ selector: '&:hover', index: 2, state: 'hover' }),
      ],
      { 'styles.css': css },
    )
    expect(rules[0]?.declarations[0]?.overridden).toBeUndefined() // color: red; hover never beats it
    expect(rules[1]?.others).toBe(2)
    expect(rules[1]?.declarations.map((d) => !!d.overridden)).toEqual([false, false])
    expect(rules[2]?.declarations[0]?.value).toBe('24px !important')
    expect(rules[3]?.state).toBe(true)
  })

  it('knows shorthands from longhands', () => {
    expect(replaces('padding', 'padding-left')).toBe(true)
    expect(replaces('padding-left', 'padding')).toBe(false)
    expect(replaces('border', 'border-top-color')).toBe(true)
    expect(replaces('border', 'border-radius')).toBe(false)
    expect(replaces('font', 'line-height')).toBe(true)
  })
})

describe('writeRule', () => {
  it('replaces the declarations and keeps nested rules, indent and the rest of the file', () => {
    const rules = parseRules(css) ?? []
    const card = rules[1]
    if (!card) throw new Error('no rule')
    const out = writeRule(css, card, 'padding: 12px;\nmargin: 0 auto;\ngap: 4px;')
    expect(out).toContain(
      '.card {\n  padding: 12px;\n  margin: 0 auto;\n  gap: 4px;\n  &:hover { color: blue }',
    )
    expect(out.startsWith('a { color: red }\n')).toBe(true)
    expect(out.endsWith('.one{color:red;margin:0}\n')).toBe(true)
  })

  it('keeps a one-line rule on one line, and fills an empty rule', () => {
    const rules = parseRules(css) ?? []
    const one = rules[5]
    const empty = rules[4]
    if (!one || !empty) throw new Error('no rule')
    expect(writeRule(css, one, 'color: blue;\nmargin: 0;')).toContain(
      '.one{color: blue; margin: 0;}',
    )
    expect(writeRule(css, empty, 'display: grid;')).toContain('.empty {\n  display: grid;\n}')
  })
})

describe('blockRules cascade edge cases', () => {
  const sheet = `.a { color: red !important; padding: 4px }\n.b { color: blue; padding: 8px }\n.b:hover { color: green }\n`
  const rules = (inline: string | null = null) =>
    blockRules(
      [
        m({ selector: '.a', index: 0 }),
        m({ selector: '.b:hover', index: 2, state: 'hover' }),
        m({ selector: '.b', index: 1 }),
      ],
      { 'styles.css': sheet },
      inline,
    )

  it('lets an earlier !important beat a later normal value, and puts state rules after the own rule', () => {
    const r = rules()
    expect(r.map((x) => x.selector)).toEqual(['.a', '.b', '.b:hover'])
    expect(r[1]?.declarations.find((d) => d.property === 'color')?.overridden).toBe(true)
    expect(r[0]?.declarations.find((d) => d.property === 'color')?.overridden).toBeUndefined()
    expect(r[0]?.declarations.find((d) => d.property === 'padding')?.overridden).toBe(true)
  })

  it('shows style="" last, read-only, beating normal values but not !important', () => {
    const r = rules('padding: 12px; color: black')
    expect(r.at(-1)?.selector).toBe('style=""')
    expect(r.at(-1)?.source).toBeNull()
    expect(r[1]?.declarations.find((d) => d.property === 'padding')?.overridden).toBe(true)
    expect(r.at(-1)?.declarations.find((d) => d.property === 'color')?.overridden).toBe(true)
  })

  it('finds rules in an index.html <style> block with their HTML line numbers', () => {
    const html = '<!doctype html>\n<head>\n<style>\n  .x { color: red }\n</style>\n'
    const [r] = blockRules([m({ file: 'index.html', selector: '.x', index: 0 })], {
      'index.html': html,
    })
    expect(r?.line).toBe(4)
    expect(r?.source).toBeNull()
    expect(r?.declarations[0]?.value).toBe('red')
  })
})

describe('syntaxError', () => {
  it('names the line that stops a stylesheet parsing', () => {
    expect(syntaxError('.a { color: red }')).toBeNull()
    expect(syntaxError('.a { background: ##353c53 animation: x 1s; }\n.b {')).toMatch(/^line \d/)
  })
})

describe('new rules and line endings', () => {
  it("appends an empty rule last, in the file's line endings, and says its line", () => {
    expect(appendRule('a {\r\n}\r\n', '#n')).toEqual({
      text: 'a {\r\n}\r\n\r\n#n {\r\n}\r\n',
      line: 4,
    })
    expect(appendRule('', 'h1.t')).toEqual({ text: 'h1.t {\n}\n', line: 1 })
  })
  it('links a new stylesheet from index.html', () => {
    expect(linkStylesheet('<html><head></head></html>', 'styles.css')).toBe(
      '<html><head><link rel="stylesheet" href="styles.css">\n</head></html>',
    )
    expect(linkStylesheet('<p>hi</p>', 'styles.css')).toBe(
      '<link rel="stylesheet" href="styles.css">\n<p>hi</p>',
    )
  })
  it('writes declarations into a Windows file with \\r\\n', () => {
    const file = '#n {\r\n}\r\n'
    const rule = parseRules(file)?.[0]
    if (!rule) throw new Error('no rule')
    expect(writeRule(file, rule, 'color: red;\ngap: 1px;')).toBe(
      '#n {\r\n  color: red;\r\n  gap: 1px;\r\n}\r\n',
    )
  })
})
