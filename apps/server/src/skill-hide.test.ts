import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { SkillHide } from './skill-hide.ts'

let root: string
let hide: SkillHide
const file = () => join(root, '.claude', 'settings.local.json')
const settings = () => JSON.parse(readFileSync(file(), 'utf8'))
const ALL = ['color', 'type', 'git', 'deploy', 'mine']
const FLOW = ['color', 'type']

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skill-hide-'))
  mkdirSync(join(root, '.claude'))
  writeFileSync(
    file(),
    JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, skillOverrides: { mine: 'off' } }),
  )
  hide = new SkillHide(root, join(root, 'ws'))
})

describe('hiding skills outside the flow (planning 20 C11)', () => {
  it('is off until turned on: nothing is written', () => {
    const before = readFileSync(file(), 'utf8')
    expect(hide.sync(false, FLOW, ALL)).toBe(0)
    expect(readFileSync(file(), 'utf8')).toBe(before)
    expect(existsSync(join(root, 'ws'))).toBe(false)
  })

  it('on: every skill outside the flow is listed by name only, and the user’s own entry stays', () => {
    expect(hide.sync(true, FLOW, ALL)).toBe(2)
    const s = settings()
    expect(s.skillOverrides).toEqual({ mine: 'off', git: 'name-only', deploy: 'name-only' })
    expect(s.permissions).toEqual({ allow: ['Bash(ls)'] })
  })

  it('a step added to the flow gets its description back', () => {
    hide.sync(true, FLOW, ALL)
    hide.sync(true, [...FLOW, 'git'], ALL)
    expect(settings().skillOverrides).toEqual({ mine: 'off', deploy: 'name-only' })
  })

  it('off, or no flow at all, takes back exactly what the canvas wrote', () => {
    hide.sync(true, FLOW, ALL)
    expect(hide.sync(false, FLOW, ALL)).toBe(0)
    expect(settings().skillOverrides).toEqual({ mine: 'off' })
    hide.sync(true, FLOW, ALL)
    hide.sync(true, [], ALL)
    expect(settings().skillOverrides).toEqual({ mine: 'off' })
  })

  it('an entry the user changed or took out while it was on is theirs from then on', () => {
    hide.sync(true, FLOW, ALL)
    const s = settings()
    s.skillOverrides.git = 'off'
    delete s.skillOverrides.deploy
    writeFileSync(file(), JSON.stringify(s))
    hide.sync(true, FLOW, ALL)
    expect(settings().skillOverrides).toEqual({ mine: 'off', git: 'off' })
    hide.sync(false, FLOW, ALL)
    expect(settings().skillOverrides).toEqual({ mine: 'off', git: 'off' })
  })

  it('a settings file broken by hand is left alone and the reason said', () => {
    writeFileSync(file(), '{ broken')
    expect(() => hide.sync(true, FLOW, ALL)).toThrow(/can't be read/)
    expect(readFileSync(file(), 'utf8')).toBe('{ broken')
  })
})

describe('the switch in the flow file', () => {
  it('saving the flow with it on hides the others; off restores them', async () => {
    const { Flow } = await import('./flow.ts')
    const skills = join(root, 'skills')
    for (const n of ['color', 'git']) {
      mkdirSync(join(skills, n), { recursive: true })
      writeFileSync(join(skills, n, 'SKILL.md'), `---\nname: ${n}\ndescription: Use when.\n---\n`)
    }
    const flow = new Flow(join(root, 'ws'), [skills], root)
    const steps = [{ id: 's1', skill: 'color', phase: 'build' }]
    expect(flow.save({ steps, hideOthers: true }).hideOthers).toBe(true)
    expect(settings().skillOverrides).toEqual({ mine: 'off', git: 'name-only' })
    expect(flow.view().hidden).toBe(1)
    flow.save({ steps, hideOthers: false })
    expect(settings().skillOverrides).toEqual({ mine: 'off' })
    expect(flow.view().hidden).toBe(0)
  })
})
