import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lintFlow } from './flow-lint.ts'

const dir = mkdtempSync(join(tmpdir(), 'flow-lint-'))
const skill = (name: string, description: string, body: string) => {
  mkdirSync(join(dir, name), { recursive: true })
  const path = join(dir, name, 'SKILL.md')
  writeFileSync(path, `---\nname: ${name}\ndescription: ${description}\n---\n${body}`)
  return { name, description, path }
}
const motion =
  'Easing curves, springs, durations, keyframes and transitions for entrances and exits. Interruptible springs keep velocity; keyframes restart. Stagger children, gate reduced motion, animate transform and opacity only.'
const rules = '\n## Checklist\n- [ ] Durations under 300ms\n- [ ] Reduced motion gated\n'
const skills = [
  skill('motion-a', 'Use when animating UI.', `# A\n${motion}\n${motion}${rules}`),
  skill('motion-b', 'Use when motion feels off.', `# B\n${motion} Debug easing.${rules}`),
  skill('writing', 'Use when writing labels.', '# W\nLabels, errors, empty states and buttons.'),
  skill('colors', 'Color ramps and tokens.', `# C\nOKLCH ramps, hue, chroma, contrast.${rules}`),
  skill('huge', 'Use for everything.', `# H\n${'Long text about grids. '.repeat(1200)}${rules}`),
]
const corpus = [
  ...skills,
  ...['x', 'y', 'z'].map((n) =>
    skill(n, 'Use when.', `# ${n}\nDatabase queries, servers, deploys and logs.`),
  ),
]
const steps = skills.map((s, i) => ({ id: `s${i + 1}`, skill: s.name }))

describe('the skill lint (planning 20 C10)', () => {
  const out = lintFlow(steps, skills, corpus)
  const of = (kind: string) => out.filter((f) => f.kind === kind)

  it('flags two steps whose skills say much the same thing, and only those', () => {
    expect(of('alike').map((f) => f.steps)).toEqual([['s1', 's2']])
    expect(of('alike')[0]?.text).toMatch(/^s1 motion-a and s2 motion-b say much the same thing/)
  })

  it('flags a skill with nothing the canvas can check', () => {
    expect(of('unchecked').map((f) => f.steps[0])).toEqual(['s3'])
  })

  it('flags a skill too big to come back whole after compaction', () => {
    expect(of('big').map((f) => f.steps[0])).toEqual(['s5'])
  })

  it('flags a description that never says when to use it', () => {
    expect(of('vague').map((f) => f.steps[0])).toEqual(['s4'])
  })

  it('says nothing about a step whose skill is missing, and nothing twice for a repeated skill', () => {
    const more = [...steps, { id: 's6', skill: 'gone' }, { id: 's7', skill: 'writing' }]
    const again = lintFlow(more, skills, corpus)
    expect(again.some((f) => f.steps.includes('s6') || f.steps.includes('s7'))).toBe(false)
  })
})
