import { describe, expect, it } from 'vitest'
import { applyStyle } from './style.ts'

const css = `:root {
  --gap: 16px;
}

.card {
  padding: 32px;
  color: #111;
}

.card .title { font-size: 24px; }

@media (max-width: 600px) {
  .card {
    padding: 16px;
  }
}
`

describe('applyStyle', () => {
  it('changes a declaration in place and keeps every other byte', () => {
    const r = applyStyle(css, { selector: '.card', set: { padding: '24px' } })
    expect(r.created).toBe(false)
    expect(r.line).toBe(5)
    expect(r.css).toBe(css.replace('padding: 32px', 'padding: 24px'))
  })

  it("adds a missing declaration with the rule's own indentation", () => {
    const r = applyStyle(css, { selector: '.card', set: { 'border-radius': '0' } })
    expect(r.css).toContain('  color: #111;\n  border-radius: 0;\n}')
  })

  it('targets the rule inside a @media block, matching selectors loosely', () => {
    const r = applyStyle(css, {
      selector: '.card',
      media: '(max-width:600px)',
      set: { padding: '8px' },
    })
    expect(r.css).toContain('    padding: 8px;')
    expect(r.css).toContain('padding: 32px')
    expect(r.line).toBe(13)
    expect(r.css.match(/@media/g)).toHaveLength(1)
    const t = applyStyle(css, { selector: '.card  .title', set: { 'font-size': '28px' } })
    expect(t.css).toContain('.card .title { font-size: 28px; }')
  })

  it('appends a new rule (and @media block) when none matches', () => {
    const r = applyStyle(css, { selector: '.btn', set: { height: '40px' } })
    expect(r.created).toBe(true)
    expect(r.css).toContain('}\n\n.btn {\n  height: 40px;\n}')
    const m = applyStyle(css, { selector: '.btn', media: '(hover: hover)', set: { color: 'red' } })
    expect(m.css).toMatch(/@media \(hover: hover\) \{\s*\.btn \{\s*color: red;?\s*\}\s*\}/)
  })

  it('removes declarations, an emptied rule, and handles !important and custom properties', () => {
    const r = applyStyle(css, { selector: '.card .title', remove: ['font-size'] })
    expect(r.css).not.toContain('.title')
    const i = applyStyle(css, {
      selector: ':root',
      set: { '--gap': '24px', color: 'red !important' },
    })
    expect(i.css).toContain('--gap: 24px;')
    expect(i.css).toContain('color: red !important')
  })

  it('refuses input that could break the file', () => {
    expect(() => applyStyle(css, { selector: '.a', set: { color: 'red; } body { x: y' } })).toThrow(
      /Bad value/,
    )
    expect(() => applyStyle(css, { selector: '.a }', set: { color: 'red' } })).toThrow(
      /cannot contain/,
    )
    expect(() => applyStyle(css, { selector: '.a', set: { 'Col or': 'red' } })).toThrow(
      /Not a CSS property/,
    )
    expect(() => applyStyle(css, { selector: '.a' })).toThrow(/set or remove/)
    expect(() => applyStyle('.a { color: red', { selector: '.a', set: { color: 'x' } })).toThrow(
      /does not parse/,
    )
  })
})
