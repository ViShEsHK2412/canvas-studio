// Skills compiled to rules (planning 20 C3): what counts as a rule, and which rules a check covers.
import { describe, expect, it } from 'vitest'
import { lintObject } from './objects/lint.ts'
import { DEFECTS } from './quality/defects.ts'
import { CHECKS, compileRules } from './rules.ts'

const SKILL = `---
name: demo
---
# Demo

- A plain bullet outside a rule section

## Rules
1. **Name things by their job.** A role survives a redesign.
   - nested detail of the rule above
2. Never set body text under 14px.

\`\`\`md
- not a rule, only an example
\`\`\`

### Deeper
- Keep one accent colour per view

## Why
- Just an explanation

## Common mistakes
Avoid animating:

- \`width\` and height

| Smell | Fix | Severity |
| --- | --- | --- |
| \`transition: all\` | List [exact](x.md) properties | HIGH |

## The pair
| Rule | Broken | Replacement | Severity |
| --- | --- | --- | --- |
| \`no-badge\` | A badge on every row | No badge | LOW |

## Anything
- [ ] Headings use \`text-wrap: balance\`
`

describe('compiling a skill', () => {
  const rules = compileRules(SKILL, 'demo')

  it('keeps the rules, their kind and their line, and nothing else', () => {
    expect(rules.map((r) => [r.line, r.kind, r.text])).toEqual([
      [9, 'must', 'Name things by their job.'],
      [11, 'never', 'Never set body text under 14px.'],
      [18, 'must', 'Keep one accent colour per view'],
      [26, 'never', 'Avoid animating: width and height'],
      [30, 'never', 'transition: all → List exact properties'],
      [35, 'never', 'A badge on every row → No badge'],
      [38, 'end-check', 'Headings use text-wrap: balance'],
    ])
    expect(rules[5]?.id).toBe('no-badge')
    expect(rules[4]?.check).toBe('lint:transition-all')
  })

  it('an id stays when the rule only moves', () => {
    const moved = compileRules(SKILL.replace('# Demo', '# Demo\n\nMore text.'), 'demo')
    expect(moved.map((r) => r.id)).toEqual(rules.map((r) => r.id))
  })

  it('reads a DESIGN.md’s Do’s and Don’ts', () => {
    const md = "## Do's and Don'ts\n- Do use one accent\n- Don't round corners\n"
    expect(compileRules(md, 'DESIGN.md').map((r) => r.kind)).toEqual(['must', 'never'])
  })
})

describe('which rules the canvas checks itself', () => {
  const check = (text: string) => compileRules(`## Rules\n- ${text}`, 'x')[0]?.check

  it('only when one check covers all of it', () => {
    expect(check('Missing prefers-reduced-motion handling on anything that moves')).toBe(
      'lint:reduced-motion',
    )
    expect(check('Respect prefers-reduced-motion and keep durations short')).toBeUndefined()
    expect(check('transition: all 400ms ease-in → name the properties')).toBeUndefined()
    expect(check('Hex values inside a Tailwind v4 @theme block → convert them')).toBeUndefined()
    expect(check('Borders need 3:1 contrast')).toBeUndefined()
  })

  // A check that lets its own violation through would hide the rule from everyone.
  const PLANTED: Record<string, Record<string, string>> = {
    'transition-all': { 'styles.css': '.a{transition:all 1s}' },
    'reduced-motion': {
      'styles.css': '.a{animation:x 1s infinite}@keyframes x{to{translate:9px}}',
    },
    'no-raw-colors': { 'styles.css': ':root{--ink:#111111}.a{color:#123456}' },
  }
  it.each(CHECKS.map(([, c]) => c))('%s catches a planted violation', (c) => {
    const [kind, name] = c.split(':') as [string, string]
    // The measured ones are proved on real pages in measure.test.ts, from this same list.
    if (kind === 'measure') return expect(DEFECTS.map((d) => d.metric)).toContain(name)
    const files = { 'index.html': '<p class="a">a</p>', ...PLANTED[name] }
    expect(lintObject(files).map((f) => f.rule)).toContain(name)
  })
})
