// What the flow learns from its own log, and who else can follow it (planning 20 C5, C7–C9, 22 L6):
// waivers that soften a rule, rules sent again after compaction, the second agent's check, what each
// step did in a week, and skills read over MCP by agents without a Skill tool.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { Flow } from './flow.ts'
import { startServer } from './server.ts'
import { TurnLog } from './turn-log.ts'

const dirs: string[] = []
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'canvas-loop-'))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const SKILL = (name: string, rules: string[]) =>
  `---\nname: ${name}\ndescription: Rules of ${name}.\n---\n\n## Checklist\n${rules.map((r) => `- [ ] ${r}`).join('\n')}\n`
const STEPS = [
  { id: 's1', skill: 'color', phase: 'build', note: 'Blue only' },
  { id: 's2', skill: 'review', phase: 'after' },
]
/** A workspace with two skills and a flow. */
function project(over: object = {}) {
  const dir = temp()
  mkdirSync(join(dir, '.canvas'))
  for (const [name, rules] of [
    ['color', ['Body text reaches 4.5:1', 'Colour says one thing']],
    ['review', ['Every colour has a job']],
  ] as const) {
    mkdirSync(join(dir, 'skills', name, 'docs'), { recursive: true })
    writeFileSync(join(dir, 'skills', name, 'SKILL.md'), SKILL(name, [...rules]))
    writeFileSync(join(dir, 'skills', name, 'docs', 'more.md'), `More about ${name}`)
  }
  writeFileSync(
    join(dir, '.canvas', 'flow.json'),
    JSON.stringify({ version: 1, steps: STEPS, ...over }),
  )
  return dir
}

let dir: string
let flow: Flow
const open = (over: object = {}) => {
  dir = project(over)
  flow = new Flow(dir, [join(dir, 'skills')])
}
beforeEach(() => open())

const low = { key: 'contrast|.p', rule: 'contrast', text: '.p: 3.1:1, needs 4.5:1' }
const ran = (id: string, skill: string) => {
  flow.invoked(skill)
  flow.report(id, 'ran', 'ok')
}
/** One whole turn that makes an object with a finding, and what is done about it. */
async function turn(key: string, object: string, then: 'waive' | 'fix' | 'leave') {
  flow.next(key, 'change the colours')
  return flow.within(key, async () => {
    flow.gate(new Set(['new-design']))
    ran('s1', 'color')
    flow.made(object)
    flow.built()
    flow.check(object, Promise.resolve([low]))
    await flow.settled(100)
    ran('s2', 'review')
    if (then === 'leave') return flow.hold(flow.exists)
    if (then === 'waive') {
      flow.hold(flow.exists)
      flow.waive([{ rule: 'f1', reason: `Meant so on ${object}` }])
    } else {
      flow.built()
      flow.check(object, Promise.resolve([]))
      await flow.settled(100)
    }
    return flow.hold(flow.exists)
  })
}

describe('waivers', () => {
  it('a rule waived on three kept objects stops holding, until the user wants it back', async () => {
    const gone = new Set<string>()
    flow.exists = (o) => !gone.has(o)
    for (const n of [1, 2, 3]) expect(await turn(`a:${n}`, `object-${n}`, 'waive')).toBeNull()
    expect(flow.view().softened).toEqual([
      { rule: 'contrast', reasons: [1, 2, 3].map((n) => `Meant so on object-${n}`) },
    ])
    expect(await turn('a:4', 'object-4', 'leave')).toBeNull()
    // A deleted object no longer speaks for it.
    gone.add('object-2')
    expect(flow.view().softened).toEqual([])
    expect(await turn('a:5', 'object-5', 'leave')).toContain('.p: 3.1:1')
    gone.clear()
    flow.holdAgain('contrast')
    expect(flow.view().softened).toEqual([])
    expect(await turn('a:6', 'object-6', 'leave')).toContain('.p: 3.1:1')
    expect(() => flow.holdAgain('contrast')).toThrow(/already/)
    // Saving steps from the app keeps the choice.
    flow.save({ steps: STEPS })
    expect(readFileSync(join(dir, '.canvas', 'flow.json'), 'utf8')).toContain('strictRules')
  })

  it('one object waived again and again counts once', async () => {
    for (const n of [1, 2, 3, 4]) await turn(`a:${n}`, 'object-1', 'waive')
    expect(flow.view().softened).toEqual([])
  })
})

describe('a build that ended', () => {
  it('is no longer live, finished or stopped, until it builds on', async () => {
    await turn('a:1', 'object-1', 'fix')
    expect(flow.view().run).toMatchObject({ live: false })
    flow.next('a:2', 'change the colours')
    flow.within('a:2', () => {
      flow.gate(new Set(['new-design']))
      ran('s1', 'color')
      flow.built()
    })
    expect(flow.view().run).toMatchObject({ live: true })
    flow.interrupt('a:2')
    expect(flow.view().run).toMatchObject({ live: false, incomplete: ['s2 review'] })
    flow.within('a:2', () => flow.built())
    expect(flow.view().run?.live).toBe(true)
    expect(flow.view().run?.incomplete).toBeUndefined()
  })
})

describe('what a step did', () => {
  it('counts a fix for the step whose rule found it, and what the user kept', async () => {
    flow.exists = (o) => o !== 'object-2'
    await turn('a:1', 'object-1', 'fix')
    await turn('a:2', 'object-2', 'fix')
    await turn('a:3', 'object-3', 'waive')
    expect(flow.week('s1')).toEqual({
      ran: 3,
      skipped: 0,
      fixed: 2,
      waived: 1,
      made: 3,
      kept: 2,
    })
    expect(flow.week('s2')).toMatchObject({ ran: 3, fixed: 0, waived: 0 })
  })
})

describe('after compaction', () => {
  it('says what is still open, and the next build brings its rules again', async () => {
    flow.next('a:1', 'change the colours')
    await flow.within('a:1', async () => {
      flow.gate(new Set(['new-design']))
      ran('s1', 'color')
      expect(flow.handOver()).toContain('Colour says one thing')
      flow.built()
      flow.check('object-1', Promise.resolve([low]))
      await flow.settled(100)
      expect(flow.handOver()).toBeNull()
      expect(flow.resend()).toContain('.p: 3.1:1')
      expect(flow.handOver()).toContain('Colour says one thing')
    })
  })
})

describe('the second agent', () => {
  const build = (key: string) => {
    flow.next(key, 'change the colours')
    flow.within(key, () => {
      flow.gate(new Set(['new-design']))
      ran('s1', 'color')
      flow.made('object-1')
      flow.built()
      flow.invoked('review')
      flow.report('s2', 'ran', 'It looks perfect, trust me')
    })
  }
  const hold = (key: string) => flow.within(key, () => flow.hold())
  const judge = (key: string, says: string) => {
    flow.startAgent(key, `${key}:agent`)
    return flow.within(`${key}:agent`, () => {
      const packet = flow.read('verify')
      flow.report('verify', 'ran', says)
      return packet
    })
  }

  it('is off until the user turns it on', () => {
    build('a:1')
    expect(hold('a:1')).toBeNull()
  })

  it('gets the rules and the objects, never what the builder said', () => {
    open({ verify: true })
    build('a:1')
    expect(hold('a:1')).toMatch(/second agent/)
    const packet = judge('a:1', 'ok')
    expect(packet).toContain('object-1')
    expect(packet).toContain('Blue only')
    expect(packet).toContain('Colour says one thing')
    expect(packet).not.toContain('trust me')
    // What the canvas measures itself isn't asked again.
    expect(packet).not.toContain('4.5:1')
    expect(hold('a:1')).toBeNull()
    expect(flow.view().score).toMatchObject({ turns: 1, clean: 1 })
  })

  it('what it finds holds the turn once, and a later build needs a new look', () => {
    open({ verify: true })
    build('a:1')
    hold('a:1')
    judge('a:1', '- s1 Colour says one thing: red means both error and sale')
    expect(hold('a:1')).toContain('red means both error and sale')
    flow.within('a:1', () => flow.built())
    expect(hold('a:1')).toMatch(/second agent/)
    judge('a:1', 'ok')
    expect(hold('a:1')).toBeNull()
    expect(flow.view().score.clean).toBe(1)
  })

  it('a broken rule left as it is, or no check at all, is not a clean turn', () => {
    open({ verify: true })
    build('a:1')
    hold('a:1')
    judge('a:1', 's1 Colour says one thing: red means two things')
    hold('a:1')
    expect(hold('a:1')).toBeNull()
    expect(flow.view().run?.incomplete).toEqual(['s1 Colour says one thing: red means two things'])
    build('a:2')
    expect([hold('a:2'), hold('a:2'), hold('a:2')].map(Boolean)).toEqual([true, true, false])
    expect(flow.view().score).toMatchObject({ turns: 2, clean: 0 })
  })

  it('the builder can’t judge itself', () => {
    open({ verify: true })
    build('a:1')
    flow.within('a:1', () => {
      expect(() => flow.report('verify', 'ran', 'ok')).toThrow(/separate agent/)
      expect(() => flow.read('verify')).toThrow(/separate agent/)
    })
    flow.startAgent('a:1', 'a:1:b')
    flow.within('a:1:b', () => {
      flow.gate(new Set(['new-design']))
      ran('s1', 'color')
      flow.built()
      expect(() => flow.report('verify', 'ran', 'ok')).toThrow(/separate agent/)
    })
  })
})

describe('skills over MCP', () => {
  it('an agent without a Skill tool reads the flow’s skills, and only those', async () => {
    const root = project()
    mkdirSync(join(root, 'skills', 'private'))
    writeFileSync(join(root, 'skills', 'private', 'SKILL.md'), SKILL('private', ['Keep out']))
    const port = 4970 + Math.floor(Math.random() * 20)
    const srv = await startServer({
      workspaceDir: root,
      port,
      thumbnails: false,
      skillDirs: [join(root, 'skills')],
      transcriptsDir: root,
      templatesFile: join(root, 'templates.json'),
      log: () => {},
    })
    const rpc = async (method: string, params: object) => {
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      const raw = await res.text()
      return raw.includes('data:') ? raw.replace(/^[\s\S]*?data: ?/, '') : raw
    }
    const ranStep = (reason: string) =>
      rpc('tools/call', {
        name: 'report_skill',
        arguments: { step: 's1', status: 'ran', reason },
      })
    try {
      const list = await rpc('skills/list', {})
      expect(list).toContain('skill://color/SKILL.md')
      expect(list).toContain('skill://review/SKILL.md')
      expect(list).not.toContain('private')
      expect(await ranStep('before reading')).toContain('"isError":true')
      for (const uri of [
        'skill://private/SKILL.md',
        'skill://color/../private/SKILL.md',
        'skill://color/..%2Fprivate%2FSKILL.md',
      ])
        expect(await rpc('resources/read', { uri })).not.toContain('Keep out')
      expect(await rpc('resources/read', { uri: 'skill://color/docs/more.md' })).toContain(
        'More about color',
      )
      // Only SKILL.md counts as the step.
      expect(await ranStep('a side file only')).toContain('"isError":true')
      expect(await rpc('resources/read', { uri: 'skill://color/SKILL.md' })).toContain(
        'Colour says one thing',
      )
      expect(await ranStep('read it')).not.toContain('"isError":true')

      // Only the app makes a rule hold again: an agent has no key.
      const made = await rpc('tools/call', {
        name: 'create_objects',
        arguments: {
          round: { name: 'Cards' },
          objects: [1, 2, 3].map((n) => ({
            name: `Card ${n}`,
            files: { 'index.html': `<!doctype html><title>c</title><p>Card ${n}</p>` },
          })),
        },
      })
      const log = new TurnLog(join(root, '.canvas', 'flow-log'))
      for (const object of new Set(made.match(/object-\d+/g)))
        log.append({
          at: new Date().toISOString(),
          turn: object,
          kinds: [],
          steps: [],
          builds: 1,
          refused: 0,
          objects: [object],
          code: [],
          scripted: [],
          open: [],
          fixed: [],
          waived: [{ rule: 'contrast', object, reason: 'Meant so' }],
          tampered: [],
          incomplete: false,
        })
      const hold = (cookie = '') =>
        fetch(`http://127.0.0.1:${port}/api/flow/hold`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ rule: 'contrast' }),
        })
      expect((await hold()).status).toBe(403)
      const held = await hold(srv.appCookie())
      expect(held.status).toBe(200)
      expect(await held.json()).toMatchObject({ softened: [], strictRules: ['contrast'] })
      expect((await hold(srv.appCookie())).status).toBe(409)
    } finally {
      await srv.stop()
    }
  })
})
