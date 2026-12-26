// The skill flow holds for every client and every turn (planning 20 C2, 22 L1–L3, L5): the steps come
// from what a call does, turns don't mix, and nothing builds before its steps are done.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { callHash, FLOW_RULE, Flow, stepKinds } from './flow.ts'
import { guide } from './guides.ts'
import { guessKinds, kindsOfCall, kindsOfChange } from './kinds.ts'
import { INSTRUCTIONS } from './mcp.ts'

const dir = mkdtempSync(join(tmpdir(), 'canvas-enforce-'))
const skills = join(dir, 'skills')
for (const name of ['color', 'type', 'motion', 'copy', 'review']) {
  mkdirSync(join(skills, name), { recursive: true })
  writeFileSync(join(skills, name, 'SKILL.md'), `---\nname: ${name}\n---\n\nRules of ${name}.\n`)
}
afterAll(() => rmSync(dir, { recursive: true, force: true }))

let flow: Flow
/** As the app saves it: a change on disk during a turn is put back. */
const write = (steps: unknown[]) => {
  if (flow) return void flow.save({ steps })
  mkdirSync(join(dir, '.canvas'), { recursive: true })
  writeFileSync(join(dir, '.canvas', 'flow.json'), JSON.stringify({ version: 1, steps }))
}
beforeEach(() => {
  write([
    { id: 's1', skill: 'color', phase: 'build', when: 'Setting up colors' },
    { id: 's2', skill: 'motion', phase: 'build', when: 'For all animations', note: 'No bounce.' },
    { id: 's3', skill: 'copy', phase: 'build', triggers: ['edit-copy'] },
    { id: 's4', skill: 'review', phase: 'after' },
  ])
  flow = new Flow(dir, [skills])
})
const kinds = (...k: string[]) => new Set(k) as Parameters<Flow['gate']>[0]

describe('the kind of work, from what a call does', () => {
  const css = (s: string) => ({ 'styles.css': s })
  const html = (s: string) => ({ 'index.html': s })
  const of = (a: Record<string, string>, b: Record<string, string>) =>
    [...kindsOfChange(a, b)].sort()

  it('reads CSS by property, wherever the rule stands', () => {
    expect(of(css('.a{color:red}'), css('.a{color:blue}'))).toEqual(['edit-style'])
    expect(of(css('.a{width:1px}'), css('.a{width:2px}'))).toEqual(['layout'])
    expect(of(css('.a{}'), css('.a{transition:opacity 1s}'))).toEqual(['motion'])
    expect(of(css('.a{gap:4px;column-gap:1px}'), css('.a{gap:8px;column-gap:2px}'))).toEqual([
      'edit-style',
    ])
    expect(of(css('@keyframes x{to{opacity:0}}'), css('@keyframes x{to{opacity:1}}'))).toEqual([
      'motion',
    ])
    expect(
      of(css('@media (width>1px){.a{display:grid}}'), css('@media (width>2px){.a{display:grid}}')),
    ).toEqual(['layout'])
  })

  it('reads HTML as text, structure, inline styles and style blocks', () => {
    expect(of(html('<p>Hi</p>'), html('<p>Hello</p>'))).toEqual(['edit-copy'])
    expect(of(html('<input placeholder="a">'), html('<input placeholder="b">'))).toEqual([
      'edit-copy',
    ])
    expect(of(html('<p>Hi</p>'), html('<div><p>Hi</p></div>'))).toEqual(['layout'])
    expect(of(html('<p style="color:red">a</p>'), html('<p style="color:blue">a</p>'))).toEqual([
      'edit-style',
    ])
    expect(of(html('<style>.a{top:0}</style>'), html('<style>.a{top:1px}</style>'))).toEqual([
      'layout',
    ])
    expect(of(html('<p>a</p>'), html('<!-- note --><p>a</p>'))).toEqual([])
  })

  it('counts what it cannot read as every kind', () => {
    expect(of({ 'script.js': 'a()' }, { 'script.js': 'b()' })).toEqual(['unknown'])
    expect(of(css('.a{color:red}'), css('.a{color:'))).toContain('unknown')
    expect(of(html('<script>a</script>'), html('<script>b</script>'))).toEqual(['unknown'])
  })

  it('reads the call: new designs, variants, rules, and calls that design nothing', () => {
    const files = () => ({ 'styles.css': '.a{color:red}', 'index.html': '<p>Hi</p>' })
    const call = (tool: string, args: unknown) => {
      const k = kindsOfCall(tool, args, files)
      return k && [...k].sort()
    }
    expect(call('create_objects', { objects: [{ name: 'a' }] })).toEqual(['new-design'])
    expect(call('create_objects', { objects: [{ from: 'object-001' }] })).toEqual(['variants'])
    expect(call('create_objects', { objects: [{}, {}] })).toEqual(['new-design', 'variants'])
    expect(call('set_style', { set: { color: 'red' }, remove: ['transition'] })).toEqual([
      'edit-style',
      'motion',
    ])
    const edit = (u: object) => call('update_objects', { updates: [{ id: 'object-001', ...u }] })
    expect(edit({ edits: [{ file: 'index.html', old_text: 'Hi', new_text: '$& there' }] })).toEqual(
      ['edit-copy'],
    )
    expect(edit({ files: { 'styles.css': '.a{color:blue}' } })).toEqual(['edit-style'])
    expect(edit({ name: 'New name' })).toBeNull()
    expect(edit({ restore_version: 2 })).toBeNull()
    for (const tool of ['delete_objects', 'arrange', 'get_object', 'capture'])
      expect(call(tool, { ids: ['object-001'] })).toBeNull()
  })

  it('a first guess from the words of a message', () => {
    expect(guessKinds('make 3 variants of the pricing card')).toContain('variants')
    expect(guessKinds('build a settings page')).toContain('new-design')
    expect(guessKinds('push it and start the next phase')).toEqual([])
  })
})

describe('which steps a turn needs', () => {
  it('a step runs on the kinds the user picked, else on what their "when" says, else always', () => {
    const on = (when?: string, triggers?: string[]) =>
      stepKinds({ id: 'a', skill: 'x', phase: 'build', when, triggers } as never)
    expect(on('Setting up colors')).toEqual(['new-design', 'variants', 'edit-style'])
    expect(on('While starting building prototypes and variants')).toEqual([
      'new-design',
      'variants',
    ])
    expect(on('always use this for each animation')).toBeNull()
    expect(on('full check')).toBeNull()
    expect(on()).toBeNull()
    expect(on('Setting up colors', ['motion'])).toEqual(['motion'])
  })

  it('only the matched steps hold a build, and the set grows with the work', () => {
    flow.within('a:1', () => {
      const first = flow.gate(kinds('edit-style'))
      expect(first).toContain('step: "s1"')
      expect(first).not.toMatch(/s2|s3/)
      flow.invoked('color')
      flow.report('s1', 'ran', 'ok')
      expect(flow.gate(kinds('edit-style'))).toBeNull()
      expect(flow.gate(kinds('motion'))).toContain('skill "motion"')
      expect(flow.forAgent()?.not_matched).toEqual(['s3 copy'])
    })
  })

  it('unknown work needs every step', () => {
    flow.within('a:1', () => expect(flow.gate(kinds('unknown'))).toMatch(/3 steps to do first/))
  })

  it('a refusal prints the note as the rule, and stops repeating after three tries', () => {
    flow.within('a:1', () => {
      expect(flow.gate(kinds('motion'))).toContain(
        'Your rule for this step: No bounce. It overrides the skill where they conflict.',
      )
      flow.gate(kinds('motion'))
      flow.gate(kinds('motion'))
      expect(flow.gate(kinds('motion'))).toMatch(/refused 4 times. Stop, and tell the user/)
    })
  })
})

describe('whose turn a call is', () => {
  const args = { objects: [{ name: 'Card' }], round: { name: 'R' } }

  it('the same arguments hash the same in any order', () => {
    expect(callHash('t', { a: 1, b: { c: 2, d: [3] } })).toBe(
      callHash('t', { b: { d: [3], c: 2 }, a: 1 }),
    )
    expect(callHash('t', { a: 1 })).not.toBe(callHash('t', { a: 2 }))
  })

  it('two sessions calling at once each get their own turn', async () => {
    const hash = { a: callHash('set_style', { id: 'a' }), b: callHash('set_style', { id: 'b' }) }
    flow.within('a:1', () => {
      flow.invoked('color')
      flow.report('s1', 'ran', 'ok')
    })
    flow.ticket('a:1', 'set_style', hash.a)
    flow.ticket('b:1', 'set_style', hash.b)
    const gate = (h: string) =>
      flow.receive('set_style', h, 'x', async () => {
        await new Promise((ok) => setTimeout(ok, 5))
        return flow.gate(kinds('edit-style'))
      })
    const [b, a] = await Promise.all([gate(hash.b), gate(hash.a)])
    expect(a).toBeNull()
    expect(b).toContain('step: "s1"')
  })

  it('a call no hook announced gets nothing from a hooked turn, and is told its own next call', () => {
    flow.within('a:1', () => flow.invoked('color'))
    const raw = <T>(fn: () => T) => flow.receive('create_objects', callHash('x', args), 'curl', fn)
    // While Claude Code works here, another connection builds nothing (red-team A).
    expect(raw(() => flow.gate(kinds('edit-style')))).toMatch(/Claude Code is working/)
    flow.interrupt('a:1')
    expect(raw(() => flow.gate(kinds('edit-style')))).toContain(
      'Next: call guide { topic: "flow", step: "s1" } and follow what it returns',
    )
    expect(() => raw(() => flow.report('s1', 'ran', 'ok'))).toThrow(/wasn't invoked/)
    // Without a Skill tool, reading the step's skill here is the proof.
    expect(raw(() => flow.read('s1'))).toContain('Rules of color.')
    raw(() => flow.report('s1', 'ran', 'ok'))
    expect(raw(() => flow.gate(kinds('edit-style')))).toBeNull()
  })

  it('Claude Code has to use the Skill tool: reading the skill through the guide is no proof', () => {
    flow.within('a:1', () => {
      expect(flow.read('s2')).toMatch(/^Your rule for this step: No bounce\./)
      expect(() => flow.report('s2', 'ran', 'ok')).toThrow(/call the Skill tool/)
    })
  })

  it('a subagent starts with its parent’s guess but not its skills', () => {
    flow.next('a:1', 'change the colours')
    flow.within('a:1', () => {
      flow.invoked('color')
      flow.report('s1', 'ran', 'ok')
    })
    flow.startAgent('a:1', 'a:1:agent')
    flow.within('a:1:agent', () => {
      expect(flow.context()).toContain('s1 [while building] color')
      expect(flow.gate(kinds('edit-style'))).toContain('step: "s1"')
    })
    flow.within('a:1', () => expect(flow.gate(kinds('edit-style'))).toBeNull())
  })

  it('the steps come with a message about design, and only then', () => {
    flow.next('a:1', 'animate the menu')
    expect(flow.within('a:1', () => flow.context())).toContain('s2 [while building]')
    flow.next('a:2', 'push it')
    expect(flow.within('a:2', () => flow.context())).toBeNull()
  })
})

describe('only the user skips a matched step', () => {
  const ask = () =>
    flow.within('a:1', () => {
      flow.gate(kinds('edit-style'))
      expect(() => flow.report('s1', 'skipped', 'tiny change')).toThrow(/only the user can skip/)
    })

  it('waits for the answer; allowed, it counts as skipped', () => {
    ask()
    expect(flow.asks()).toEqual([{ turn: 'a:1', step: 's1', reason: 'tiny change' }])
    flow.answer('a:1', 's1', true)
    flow.within('a:1', () => expect(flow.gate(kinds('edit-style'))).toBeNull())
    expect(flow.asks()).toEqual([])
    expect(() => flow.answer('a:1', 's1', true)).toThrow(/no longer open/)
  })

  it('refused, the step has to run', () => {
    ask()
    flow.answer('a:1', 's1', false)
    flow.within('a:1', () => {
      expect(() => flow.report('s1', 'skipped', 'again')).toThrow(/The user wants s1 color to run/)
      expect(flow.gate(kinds('edit-style'))).toContain('step: "s1"')
    })
    expect(flow.asks()).toEqual([])
  })

  it('holds into the next message when nothing was built yet, and no further', () => {
    ask()
    flow.next('a:2', 'go on')
    expect(flow.asks()).toEqual([{ turn: 'a:2', step: 's1', reason: 'tiny change' }])
    flow.answer('a:2', 's1', true)
    flow.next('a:3', 'go on')
    flow.within('a:3', () => {
      expect(flow.gate(kinds('edit-style'))).toBeNull()
      flow.built()
    })
    flow.next('a:4', 'another one')
    flow.within('a:4', () => expect(flow.gate(kinds('edit-style'))).toContain('step: "s1"'))
  })

  it('an allowed skip does not travel on from message to message', () => {
    ask()
    flow.answer('a:1', 's1', true)
    flow.next('a:2', 'what does this do?')
    flow.next('a:3', 'change the colour')
    flow.within('a:3', () => expect(flow.gate(kinds('edit-style'))).toContain('step: "s1"'))
  })

  it('a step that does not match needs no skip', () => {
    flow.within('a:1', () => {
      flow.gate(kinds('edit-style'))
      expect(flow.report('s3', 'skipped', 'no text').status).toBe('not_matched')
    })
    expect(flow.asks()).toEqual([])
  })

  it('a skill that is not on disk can be skipped: it cannot run', () => {
    write([{ id: 's9', skill: 'gone', phase: 'build' }])
    flow.within('a:1', () => {
      expect(flow.gate(kinds('edit-style'))).toContain('step: "s9"')
      expect(flow.report('s9', 'skipped', 'not installed').status).toBe('skipped')
      expect(flow.gate(kinds('edit-style'))).toBeNull()
    })
  })

  it('Stop waits for after-building steps, but not for the user’s own answer', () => {
    flow.within('a:1', () => {
      expect(flow.hold()).toBeNull()
      flow.built()
      expect(flow.hold()).toContain('step: "s4"')
      expect(() => flow.report('s4', 'skipped', 'no time')).toThrow(/only the user/)
      expect(flow.hold()).toBeNull()
    })
  })
})

describe('the rules that come with a build', () => {
  const skill = (name: string, rules: string[]) =>
    writeFileSync(
      join(skills, name, 'SKILL.md'),
      `---\nname: ${name}\n---\n\n## Checklist\n${rules.map((r) => `- [ ] ${r}`).join('\n')}\n`,
    )
  const ran = (id: string, name: string) => {
    flow.invoked(name)
    flow.report(id, 'ran', 'ok')
  }
  beforeEach(() => {
    skill('color', ['Colour rule one', 'Colour rule two', 'Colour rule three', 'transition: all'])
    skill('motion', ['Animation rule one', 'Animation rule two', 'Animation rule three'])
  })

  it('at most five, one step after the other, without what the canvas checks itself', () => {
    flow.within('a:1', () => {
      flow.gate(kinds('new-design'))
      ran('s1', 'color')
      ran('s2', 'motion')
      expect(flow.handOver()?.split('\n')).toEqual([
        'Check what you built against these, and fix what fails:',
        '- Colour rule one (color)',
        '- Animation rule one (motion)',
        '- Colour rule two (color)',
        '- Animation rule two (motion)',
        '- Colour rule three (color)',
      ])
      // The same work again says nothing; a new kind of work brings its own.
      expect(flow.handOver()).toBeNull()
      flow.gate(kinds('motion'))
      expect(flow.handOver()).toContain('- Animation rule three (motion)')
    })
  })

  it('a rule two skills share is said once', () => {
    skill('motion', ['Colour rule one', 'Animation rule two'])
    flow.within('a:1', () => {
      flow.gate(kinds('new-design'))
      ran('s1', 'color')
      ran('s2', 'motion')
      expect(flow.handOver()?.match(/Colour rule one/g)).toHaveLength(1)
      expect(flow.handOver()).toBeNull()
    })
  })

  it('a colour change gets colour rules only, the project’s own first', () => {
    const file = join(dir, 'DESIGN.md')
    writeFileSync(file, "## Do's and Don'ts\n- Don't use a second accent colour\n- Don't bounce\n")
    flow.within('a:1', () => {
      flow.gate(kinds('edit-style'))
      ran('s1', 'color')
      ran('s2', 'motion')
      const text = flow.handOver()
      expect(text).toMatch(/second accent colour \(DESIGN.md\)\n- Colour rule one/)
      expect(text).not.toMatch(/Animation|bounce/)
    })
    flow.next('a:2', 'change the colours')
    expect(flow.within('a:2', () => flow.context())).toContain("- Don't bounce")
    rmSync(file)
  })
})

describe('what the canvas checked passes, or is waived', () => {
  const low = { key: 'contrast|.price', text: '.price: 3.1:1, needs 4.5:1. Darken it.' }
  const built = () => {
    write([{ id: 's4', skill: 'review', phase: 'after', triggers: ['motion'] }])
    flow.gate(kinds('edit-style'))
    flow.built()
  }

  it('holds the turn until it is fixed', async () => {
    await flow.within('a:1', async () => {
      built()
      flow.check('object-1', Promise.resolve([low]))
      await flow.settled(100)
      expect(flow.hold()).toContain('- f1 object-1 .price: 3.1:1')
      flow.check('object-1', Promise.resolve([]))
      await flow.settled(100)
      expect(flow.hold()).toBeNull()
    })
  })

  it('or until it is waived by name, with a reason', async () => {
    await flow.within('a:1', async () => {
      built()
      flow.check('object-1', Promise.resolve([low, { key: 'type|h1', text: 'h1: 13px' }]))
      await flow.settled(100)
      flow.hold()
      expect(() => flow.waive([{ rule: 'f9', reason: 'x' }])).toThrow(/f1, f2/)
      expect(() => flow.waive([{ rule: 'f1', reason: ' ' }])).toThrow(/reason/)
      expect(flow.waive([{ rule: 'f1', reason: 'A disabled price' }]).open).toEqual([
        'f2 object-1 h1: 13px',
      ])
      // The same finding after another edit stays waived.
      flow.check('object-1', Promise.resolve([{ ...low, text: '.price: 3.4:1' }]))
      await flow.settled(100)
      expect(flow.hold()).toBeNull()
    })
  })

  it('says nothing for an old check, a late one, a failed one or a deleted object', async () => {
    await flow.within('a:1', async () => {
      built()
      let late: (f: (typeof low)[]) => void = () => {}
      flow.check('object-1', new Promise((ok) => (late = ok)))
      flow.check('object-1', Promise.resolve([]))
      late([low])
      flow.check('object-2', new Promise(() => {}))
      flow.check('object-3', Promise.reject(new Error('gone')))
      flow.check('object-4', Promise.resolve([low]))
      await flow.settled(30)
      expect(flow.hold((id) => id !== 'object-4')).toBeNull()
    })
  })

  it('never holds a turn for it more than twice', async () => {
    await flow.within('a:1', async () => {
      built()
      flow.check('object-1', Promise.resolve([low]))
      await flow.settled(100)
      expect([flow.hold(), flow.hold(), flow.hold()].map(Boolean)).toEqual([true, true, false])
    })
  })
})

describe('one rule', () => {
  it('is the same sentence everywhere an agent reads about the flow', () => {
    const told = [
      INSTRUCTIONS,
      guide('flow', () => ({ choices: [], asked: [] })),
      flow.within('a:1', () => flow.forAgent()?.rule) ?? '',
    ]
    for (const t of told) {
      expect(t).toContain(FLOW_RULE)
      expect(t).not.toMatch(/that appl(?:y|ies)|which apply/i)
    }
    const refusal = flow.within('a:1', () => flow.gate(kinds('unknown')))
    expect(refusal).not.toMatch(/that appl(?:y|ies)/i)
  })
})
