// Skill flows (planning 14): the flow file, the per-turn record and the hooks that hold Claude to it,
// end to end through the real MCP tools and scripts/flow-hook.mjs.
import { spawn } from 'node:child_process'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkFlow, listSkills, parseFrontmatter } from './flow.ts'
import { startServer } from './server.ts'

// Every hook call starts a real node process, which a full parallel run slows down.
vi.setConfig({ testTimeout: 30_000 })

let srv: Awaited<ReturnType<typeof startServer>>
let dir: string
let skillsDir: string
let client: Client
const port = 6200 + Math.floor(Math.random() * 300)
const base = `http://127.0.0.1:${port}`
const hookScript = resolve(import.meta.dirname, '../../../scripts/flow-hook.mjs')

// biome-ignore lint/suspicious/noExplicitAny: JSON bodies
const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const r = await client.callTool({ name, arguments: args })
  const first = (r.content as { type: string; text: string }[])[0]
  return {
    isError: !!r.isError,
    body: first?.text.startsWith('{') ? JSON.parse(first.text) : first?.text,
  }
}
/** The app window's cookie: what opening the launch address gives it. */
const cookie = () => srv.appCookie()
// What Claude Code does: one transcript per session, a new prompt id for every prompt.
const SESSION = 'session-a'
let transcripts: string
let prompt = 0
const transcript = (session = SESSION) => join(transcripts, 'repo', `${session}.jsonl`)
const log = (entry: unknown, file = transcript()) => {
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify(entry)}\n`)
}
const said = (id: string, file?: string) =>
  log({ type: 'user', promptId: id, message: { role: 'user', content: 'go' } }, file)
const ranSkill = (name: string, file?: string) =>
  log(
    {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: name } }] },
    },
    file,
  )
const sessions = new Set([SESSION])
const hookInput = (over: { session_id?: string } = {}) => ({
  session_id: SESSION,
  prompt_id: `prompt-${prompt}`,
  transcript_path: transcript(),
  ...over,
})
const hook = (mode: string, over: object = {}, env: object = {}) => {
  if (mode === 'prompt') said(`prompt-${++prompt}`)
  return new Promise<string>((ok) => {
    const p = spawn(process.execPath, [hookScript, mode], {
      env: { ...process.env, CANVAS_PORT: String(port), ...env },
    })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    const input = hookInput(over)
    sessions.add(input.session_id)
    p.stdin.end(JSON.stringify(input))
    p.on('close', () => ok(out))
  })
}
const pre = (tool: string, over: object = {}, env?: object) =>
  hook('pre', { tool_name: `mcp__canvas__${tool}`, ...over }, env)
/** A canvas tool as Claude Code calls it: the PreToolUse hook first, then the tool. */
const claude = async (tool: string, args: Record<string, unknown> = {}, over: object = {}) => {
  await pre(tool, { tool_input: args, ...over })
  return call(tool, args)
}
const report = (step: string, status: string, reason: string, over: object = {}) =>
  claude('report_skill', { step, status, reason }, over)
const CARDS = {
  round: { name: 'Cards' },
  objects: [{ name: 'Card', files: { 'index.html': '<h1>Hi</h1>' } }],
}
const make = (over: object = {}) => claude('create_objects', CARDS, over)
/** The user's answer in the Skill flow panel to the skip that is waiting. */
const answer = async (step: string, allow: boolean) => {
  const { asks } = await fetch(`${base}/api/flow`).then(
    (r) => r.json() as Promise<{ asks: { turn: string; step: string }[] }>,
  )
  const ask = asks.find((a) => a.step === step)
  return fetch(`${base}/api/flow/skip`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookie() },
    body: JSON.stringify({ turn: ask?.turn, step, allow }),
  }).then((r) => r.status)
}
const skip = async (step: string, reason: string) => {
  await report(step, 'skipped', reason)
  expect(await answer(step, true)).toBe(200)
}
const skill = (name: string, front: string) => {
  mkdirSync(join(skillsDir, name), { recursive: true })
  writeFileSync(join(skillsDir, name, 'SKILL.md'), `---\n${front}\n---\n\n# ${name}\n`)
}
/** The user changes a file between turns: Claude is stopped first, or the change is put back. */
const byHand = async (change: () => void) => {
  for (const session_id of sessions)
    await fetch(`${base}/api/flow/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hook_event_name: 'Interrupt', session_id }),
    })
  change()
  await fetch(`${base}/api/flow`)
}
const writeFlow = (steps: unknown[]) =>
  byHand(() =>
    writeFileSync(join(dir, '.canvas', 'flow.json'), JSON.stringify({ version: 1, steps })),
  )

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-flow-'))
  skillsDir = mkdtempSync(join(tmpdir(), 'canvas-skills-'))
  transcripts = mkdtempSync(join(tmpdir(), 'canvas-transcripts-'))
  skill('emil-typography', 'name: emil-typography\ndescription: Type rules.')
  skill('emil-color', 'name: emil-color\ndescription: >\n  Color in oklch,\n  contrast by L.')
  skill('break-ui', "name: break-ui\ndescription: 'Worst-case data.'")
  skill('verify', 'name: verify\ndescription: Check it running.')
  skill('emil-product-thinking', 'name: emil-product-thinking\ndisable-model-invocation: true')
  srv = await startServer({
    workspaceDir: dir,
    port,
    thumbnails: false,
    skillDirs: [skillsDir],
    transcriptsDir: transcripts,
    templatesFile: join(dir, 'home', 'flow-templates.json'),
  })
  client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
})
afterAll(async () => {
  await client?.close()
  await srv?.stop()
  rmSync(dir, { recursive: true, force: true })
  rmSync(skillsDir, { recursive: true, force: true })
  rmSync(transcripts, { recursive: true, force: true })
})
beforeEach(async () => {
  await writeFlow([
    { id: 's1', skill: 'emil-typography', phase: 'build', when: 'the build touches text styles' },
    { id: 's2', skill: 'emil-color', phase: 'build', when: 'the build sets colors' },
    { id: 's3', skill: 'break-ui', phase: 'after', note: 'then fix what it reports', next: ['s4'] },
    { id: 's4', skill: 'verify', phase: 'after' },
  ])
  await hook('prompt')
})

describe('skills on disk', () => {
  it('reads names, folded descriptions and user-only skills', () => {
    const list = listSkills([skillsDir])
    expect(list.map((s) => s.name)).toEqual([
      'break-ui',
      'emil-color',
      'emil-product-thinking',
      'emil-typography',
      'verify',
    ])
    expect(list.find((s) => s.name === 'emil-color')?.description).toBe(
      'Color in oklch, contrast by L.',
    )
    expect(list.find((s) => s.name === 'break-ui')?.description).toBe('Worst-case data.')
    expect(list.find((s) => s.name === 'emil-product-thinking')?.userOnly).toBe(true)
    expect(parseFrontmatter('no frontmatter')).toEqual({})
  })

  it('names every problem with a flow', () => {
    const problems = checkFlow(
      [
        { id: 'a', skill: 'nope', phase: 'after', next: ['b', 'zz'] },
        { id: 'b', skill: 'emil-product-thinking', phase: 'after', next: ['a'] },
      ],
      listSkills([skillsDir]),
    )
    expect(problems.join('\n')).toMatch(/no skill called "nope"/)
    expect(problems.join('\n')).toMatch(/can only be run by you/)
    expect(problems.join('\n')).toMatch(/leads to zz/)
    expect(problems.join('\n')).toMatch(/loops back/)
  })
})

describe('a turn that follows the flow', () => {
  it('get_workspace shows the flow with exact skill names', async () => {
    const { flow } = (await claude('get_workspace')).body
    expect(flow.matched[0]).toBe(
      's1 [while building] emil-typography — when: the build touches text styles — on: new-design, variants, edit-style, edit-copy',
    )
    // The user's note comes before the skill it overrides.
    expect(flow.matched[2]).toBe(
      's3 [after building] Your rule for this step: then fix what it reports. It overrides the skill where they conflict. Skill: break-ui — then: s4',
    )
  })

  it('refuses to build until the while-building steps are reported, and names the next call', async () => {
    const r = await make()
    expect(r.isError).toBe(true)
    expect(r.body.message).toContain(
      'Next: call the Skill tool with skill "emil-typography", then report_skill { step: "s1", status: "ran", reason }. Then the same for: s2 emil-color.',
    )
  })

  it('refuses "ran" for a skill that was never invoked, then accepts it once it was', async () => {
    const no = await report('s1', 'ran', 'checked type')
    expect(no.isError).toBe(true)
    expect(no.body.message).toMatch(/wasn't invoked this turn/)
    expect(no.body.fix).toBeTruthy()
    ranSkill('emil-typography')
    const yes = await report('s1', 'ran', 'scale ok')
    expect(yes.isError).toBe(false)
    expect(yes.body.left).toEqual(['s2 emil-color', 's3 break-ui'])
  })

  it('a skip needs a reason and the user; then building is allowed', async () => {
    ranSkill('emil-typography')
    await report('s1', 'ran', 'scale ok')
    expect((await report('s2', 'skipped', ' ')).isError).toBe(true)
    const asked = await report('s2', 'skipped', 'no colors in this change')
    expect(asked.isError).toBe(true)
    expect(asked.body.message).toMatch(/only the user can skip it/)
    expect((await make()).isError).toBe(true)
    expect(await answer('s2', true)).toBe(200)
    expect((await make()).isError).toBe(false)
  })

  it('stop is free when nothing was built; held once something was, until every step is reported', async () => {
    expect(await hook('stop', { stop_hook_active: false })).toBe('')
    ranSkill('emil-typography')
    await report('s1', 'ran', 'ok')
    await skip('s2', 'no colors')
    expect((await make()).isError).toBe(false)
    const held = JSON.parse(await hook('stop'))
    expect(held.decision).toBe('block')
    expect(held.reason).toMatch(/step: "s3"/)
    expect(held.reason).not.toMatch(/s4/) // a child waits for its parent
    ranSkill('break-ui')
    await report('s3', 'ran', 'fixed 2 overflows')
    expect(JSON.parse(await hook('stop')).reason).toMatch(/step: "s4"/)
    ranSkill('/verify')
    await report('s4', 'ran', 'checked in the app')
    expect(await hook('stop')).toBe('')
  })

  it('a skipped parent drops its children, and the stop hold gives up after a few tries', async () => {
    ranSkill('emil-typography')
    await report('s1', 'ran', 'ok')
    await skip('s2', 'no colors')
    await make()
    const blocks = []
    for (let i = 0; i < 6; i++) blocks.push(await hook('stop'))
    expect(blocks.filter(Boolean)).toHaveLength(4)
    await skip('s3', 'nothing visual changed')
    ranSkill('emil-typography')
    expect((await report('s1', 'ran', 'again')).body.left).toEqual([])
  })

  it('a user-only skill is reported as user_only, never as ran', async () => {
    await writeFlow([{ id: 'p1', skill: 'emil-product-thinking', phase: 'after' }])
    expect((await call('get_workspace')).body.flow.problems[0]).toMatch(/can only be run by you/)
    expect((await report('p1', 'user_only', 'asked the user')).isError).toBe(false)
    await writeFlow([{ id: 'b1', skill: 'break-ui', phase: 'after' }])
    expect((await report('b1', 'user_only', 'x')).isError).toBe(true)
  })

  it('no flow file: nothing in get_workspace and the hooks stay out of the way', async () => {
    await byHand(() => rmSync(join(dir, '.canvas', 'flow.json')))
    expect((await call('get_workspace')).body.flow).toBeUndefined()
    expect((await make()).isError).toBe(false)
    expect(await hook('stop')).toBe('')
  })
})

describe('what an agent cannot do around the flow', () => {
  const buildSteps = async () => {
    ranSkill('emil-typography')
    await report('s1', 'ran', 'ok')
    await skip('s2', 'no colors')
  }
  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}${path}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.status)

  it('the old routes that forged a skill, reset the turn or used up the stop gate are gone', async () => {
    expect(await post('/api/flow/invoked', { skill: 'emil-typography' })).toBe(403)
    expect(await post('/api/flow/turn')).toBe(403)
    expect((await fetch(`${base}/api/flow/hold?phase=after`)).status).toBe(404)
    expect((await report('s1', 'ran', 'trust me')).isError).toBe(true)
  })

  it('"ran" needs the skill in this turn of this transcript, under the projects folder', async () => {
    ranSkill('emil-typography')
    await hook('prompt') // a new turn: the skill above was the last one's
    expect((await report('s1', 'ran', 'ok')).isError).toBe(true)
    const fake = join(dir, `${SESSION}.jsonl`)
    said(`prompt-${prompt}`, fake)
    ranSkill('emil-typography', fake)
    expect((await report('s1', 'ran', 'ok', { transcript_path: fake })).isError).toBe(true)
    // Text that mentions the Skill tool is not a call to it.
    log({ type: 'user', message: { content: '{"type":"tool_use","name":"Skill"}' } })
    expect((await report('s1', 'ran', 'ok')).isError).toBe(true)
    ranSkill('emil-typography')
    expect((await report('s1', 'ran', 'ok')).isError).toBe(false)
  })

  it('a subagent needs its own skill runs', async () => {
    ranSkill('emil-typography')
    const agent = join(transcripts, 'repo', SESSION, 'subagents', 'agent-a1.jsonl')
    said(`prompt-${prompt}`, agent)
    expect((await report('s1', 'ran', 'ok', { agent_id: 'a1' })).isError).toBe(true)
    ranSkill('emil-typography', agent)
    expect((await report('s1', 'ran', 'ok', { agent_id: 'a1' })).isError).toBe(false)
  })

  it("a second session neither clears the first one's turn nor borrows its reports", async () => {
    await buildSteps()
    expect((await make()).isError).toBe(false)
    const other = { session_id: 'session-b', prompt_id: 'other' }
    await hook('stop', other)
    expect((await make(other)).body.message).toMatch(/step: "s1"/)
    expect(await hook('stop', other)).toBe('')
    expect(JSON.parse(await hook('stop')).reason).toMatch(/step: "s3"/)
  })

  it('a client without the hooks is refused with its next call, and can do the steps itself', async () => {
    // Not while Claude Code works here: that would be a way around its hooks (red-team A).
    expect((await call('create_objects', CARDS)).body.message).toMatch(/Claude Code is working/)
    await hook('interrupted')
    const raw = await call('create_objects', CARDS)
    expect(raw.isError).toBe(true)
    expect(raw.body.message).toContain('Next: call guide { topic: "flow", step: "s1" }')
    for (const step of ['s1', 's2']) {
      expect((await call('report_skill', { step, status: 'ran', reason: 'ok' })).isError).toBe(true)
      expect((await call('guide', { topic: 'flow', step })).body).toMatch(/^---|# emil-/)
      expect((await call('report_skill', { step, status: 'ran', reason: 'ok' })).isError).toBe(
        false,
      )
    }
    expect((await call('create_objects', CARDS)).isError).toBe(false)
    // What it did counts for nobody else.
    await hook('prompt')
    expect((await make()).isError).toBe(true)
  })

  it("the Claude Code plugin's tool names count the same as connect's", async () => {
    const as = (tool: string) => ({ tool_name: `mcp__plugin_canvas_canvas__${tool}` })
    ranSkill('emil-typography')
    expect((await report('s1', 'ran', 'ok', as('report_skill'))).isError).toBe(false)
    await report('s2', 'skipped', 'no colors', as('report_skill'))
    expect(await answer('s2', true)).toBe(200)
    expect((await make(as('create_objects'))).isError).toBe(false)
  })

  it('a subagent gets the steps, does them itself, and is held like its parent', async () => {
    const sub = { agent_id: 'a2' }
    await hook('prompt', { prompt: 'change the colors of the card' })
    await buildSteps()
    const started = JSON.parse(await hook('subagent', sub)).hookSpecificOutput
    expect(started.hookEventName).toBe('SubagentStart')
    expect(started.additionalContext).toMatch(/s2 \[while building\] emil-color/)
    expect((await make(sub)).isError).toBe(true)
    const own = join(transcripts, 'repo', SESSION, 'subagents', 'agent-a2.jsonl')
    said(`prompt-${prompt}`, own)
    for (const [id, name] of [
      ['s1', 'emil-typography'],
      ['s2', 'emil-color'],
    ] as const) {
      ranSkill(name, own)
      await report(id, 'ran', 'ok', sub)
    }
    expect((await make(sub)).isError).toBe(false)
    expect(JSON.parse(await hook('stop', sub)).reason).toMatch(/step: "s3"/)
    expect(await hook('stop')).toBe('') // the parent itself built nothing
  })

  it('only the app can answer a skip', async () => {
    await report('s1', 'skipped', 'tiny change')
    const turn = `${SESSION}:prompt-${prompt}`
    expect(await post('/api/flow/skip', { turn, step: 's1', allow: true })).toBe(403)
    expect((await make()).isError).toBe(true)
  })

  it('a build is refused when the canvas cannot be asked; the other hooks let Claude go', async () => {
    const off = { CANVAS_PORT: '1' }
    expect(await pre('create_objects', {}, off)).toMatch(/deny.*can't be checked/)
    expect(await hook('stop', {}, off)).toBe('')
    expect(await hook('guard', { tool_name: 'Bash', tool_input: { command: 'ls' } }, off)).toBe('')
  })

  it('canvas files and the server are reached through the canvas tools only', async () => {
    const repo = 'C:\\work\\canvas-studio'
    const url = `http://127.0.0.1:${port}`
    const file = (file_path: string) => ({ tool_name: 'Write', tool_input: { file_path } })
    const sh = (command: string) => ({ tool_name: 'Bash', tool_input: { command } })
    const denied = [
      file(`${repo}\\workspace\\objects\\object-001\\styles.css`),
      file(`${repo}\\workspace\\.canvas\\flow.json`),
      file('/home/me/My Work/workspace/workspace.json'),
      sh(`curl -s -X POST ${url}/mcp -d '{}'`),
      sh(`node -e "fetch('${url}/api/flow/hook',{method:'POST'})"`),
      sh('echo "{}" > workspace/.canvas/flow.json'),
      sh('cat a.css >> "C:/work/canvas-studio/workspace/objects/object-001/styles.css"'),
      sh("sed -i 's/a/b/' workspace/objects/object-001/styles.css"),
      sh('cd x && rm -rf workspace/objects/object-001'),
      sh('cp /tmp/a.css workspace/objects/object-001/styles.css'),
      sh(`python -c "open('workspace/objects/object-001/index.html','w').write('x')"`),
      { ...sh('Set-Content workspace\\.canvas\\flow.json "{}"'), tool_name: 'PowerShell' },
    ]
    const allowed = [
      file(`${repo}\\apps\\server\\src\\objects\\lint.ts`),
      file(`${repo}\\apps\\canvas\\src\\canvas\\workspace.ts`),
      sh(`curl -s ${url}/api/health`),
      sh('curl -s http://127.0.0.1:1/mcp'),
      sh('cat workspace/.canvas/flow.json | head -5 2>/dev/null > /tmp/out.txt'),
      sh('cp workspace/objects/object-001/styles.css /tmp/a.css'),
      sh('grep -rn "objects" apps/server/src; rm -rf /tmp/canvas-test/.canvas-old'),
      sh('rm -rf node_modules && git commit -m "Lock /mcp and workspace/.canvas"'),
      sh("sed -i 's/a/b/' apps/server/src/objects/lint.ts"),
    ]
    const run = (list: object[]) => Promise.all(list.map((i) => hook('guard', i)))
    expect((await run(denied)).map((o, i) => (o.includes('deny') ? '' : denied[i]))).toEqual(
      denied.map(() => ''),
    )
    expect(await run(allowed)).toEqual(allowed.map(() => ''))
  }, 30_000)
})

describe('prompt steps', () => {
  const withPrompts = () =>
    writeFlow([
      { id: 'p1', kind: 'prompt', phase: 'build', text: 'Use our tokens only.\nNo new colours.' },
      { id: 's1', skill: 'emil-typography', phase: 'build' },
      { id: 'p2', kind: 'prompt', phase: 'after', text: 'Say what you skipped.' },
    ])

  it('the agent gets them with every prompt, and again after compaction', async () => {
    await withPrompts()
    const out = JSON.parse(await hook('prompt'))
    expect(out.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
    const ctx: string = out.hookSpecificOutput.additionalContext
    expect(ctx).toMatch(/standing instructions/)
    expect(ctx).toContain('- [while building] Use our tokens only.\n  No new colours.')
    expect(ctx).toContain('- [after building] Say what you skipped.')
    const again = JSON.parse(await hook('session'))
    expect(again.hookSpecificOutput).toEqual({
      hookEventName: 'SessionStart',
      additionalContext: ctx,
    })
  })

  it('a prompt under a step says it applies when that step ran', async () => {
    await writeFlow([
      { id: 's1', skill: 'break-ui', phase: 'after', next: ['p1'] },
      { id: 'p1', kind: 'prompt', phase: 'after', text: 'Fix every Broken row first.' },
    ])
    const out = JSON.parse(await hook('prompt'))
    expect(out.hookSpecificOutput.additionalContext).toContain(
      '- [when /break-ui ran] Fix every Broken row first.',
    )
  })

  it('no prompts: the hooks print nothing', async () => {
    expect(await hook('prompt')).toBe('')
    expect(await hook('session')).toBe('')
  })

  it('are listed for the agent but never held for or reported', async () => {
    await withPrompts()
    await hook('prompt')
    const ws = await call('get_workspace')
    expect(ws.body.flow.follow_always[0]).toBe(
      'p1 [while building] Use our tokens only.\nNo new colours.',
    )
    const r = await report('p1', 'skipped', 'n/a')
    expect(r.isError).toBe(true)
    expect(r.body.message).toMatch(/is a prompt/)
    const held = (await make()).body.message
    expect(held).toMatch(/step: "s1"/)
    expect(held).not.toMatch(/p1/)
  })

  it('save without a skill field, flag an empty one and a set too long to see', async () => {
    const saved = await fetch(`${base}/api/flow`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cookie(), origin: base },
      body: JSON.stringify({
        steps: [
          { id: 'p1', kind: 'prompt', phase: 'build', text: '' },
          { id: 'p2', kind: 'prompt', phase: 'after', text: 'x'.repeat(9500) },
        ],
      }),
    }).then((x) => x.json() as Promise<{ problems: string[] }>)
    const file = JSON.parse(readFileSync(join(dir, '.canvas', 'flow.json'), 'utf8'))
    expect(file.steps[0]).toEqual({ id: 'p1', kind: 'prompt', text: '', phase: 'build' })
    expect(saved.problems.join('\n')).toMatch(/Prompt p1 is empty/)
    expect(saved.problems.join('\n')).toMatch(/Shorten them/)
  })
})

describe('the flow in the app', () => {
  const api = (path: string, init?: RequestInit) =>
    fetch(`${base}${path}`, init).then(async (r) => ({
      status: r.status,
      // biome-ignore lint/suspicious/noExplicitAny: the tests read whatever JSON came back
      body: (await r.json()) as any,
    }))
  const put = (body: unknown) =>
    api('/api/flow', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cookie() },
      body: JSON.stringify(body),
    })

  it('saves the whole flow, and the file reads back the same', async () => {
    const steps = [
      { id: 's1', skill: 'emil-color', phase: 'build', when: 'it sets colors' },
      { id: 's2', skill: 'break-ui', phase: 'after', next: ['s3'] },
      { id: 's3', skill: 'verify', phase: 'after', note: 'in the app' },
    ]
    const saved = await put({ steps })
    expect(saved.status).toBe(200)
    expect(saved.body.steps).toEqual(steps)
    expect((await api('/api/flow')).body.steps).toEqual(steps)
  })

  it('refuses a flow it cannot read, and keeps the old one', async () => {
    expect((await put({ steps: [{ id: 's1' }] })).status).toBe(400)
    expect(
      (
        await put({
          steps: [
            { id: 'a', skill: 'verify' },
            { id: 'a', skill: 'verify' },
          ],
        })
      ).status,
    ).toBe(400)
    expect((await api('/api/flow')).body.steps).toHaveLength(4)
  })

  it('remembers what the last build reported, live until the next prompt', async () => {
    ranSkill('emil-typography')
    await report('s1', 'ran', 'scale ok')
    await skip('s2', 'no colors')
    await make()
    ranSkill('break-ui')
    await report('s3', 'ran', 'fixed 2 overflows')
    const run = (await api('/api/flow')).body.run
    expect(run.live).toBe(true)
    expect(run.reports).toEqual({
      s1: { status: 'ran', reason: 'scale ok' },
      s2: { status: 'skipped', reason: 'no colors' },
      s3: { status: 'ran', reason: 'fixed 2 overflows' },
    })
    await hook('prompt')
    const after = (await api('/api/flow')).body.run
    expect(after.live).toBe(false)
    expect(Object.keys(after.reports)).toEqual(['s1', 's2', 's3'])
  })

  it('a file broken by hand reads as broken, and a save never overwrites it', async () => {
    const file = join(dir, '.canvas', 'flow.json')
    await byHand(() => writeFileSync(file, '{"steps": [ }'))
    const got = (await api('/api/flow')).body
    expect(got.broken).toMatch(/JSON/)
    expect(got.steps).toEqual([])
    expect((await put({ steps: [{ id: 's1', skill: 'verify' }] })).status).toBe(400)
    expect(readFileSync(file, 'utf8')).toBe('{"steps": [ }')
  })
})

describe('flow templates', () => {
  const req = (method: string, path: string, body?: unknown) =>
    fetch(`${base}/api/flow/templates${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: cookie() },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }).then(async (r) => ({
      status: r.status,
      // biome-ignore lint/suspicious/noExplicitAny: the tests read whatever JSON came back
      body: (await r.json()) as any,
    }))
  const steps = [
    { id: 's1', skill: 'emil-color', phase: 'build' },
    { id: 's2', skill: 'break-ui', phase: 'after', next: ['s3'] },
    { id: 's3', skill: 'verify', phase: 'after' },
  ]

  it('saves, lists by name, replaces the same name in any case, and deletes', async () => {
    expect((await req('GET', '')).body.templates).toEqual([])
    expect((await req('PUT', `/${encodeURIComponent('UI build / v2')}`, { steps })).status).toBe(
      200,
    )
    await req('PUT', '/Quick', { steps: steps.slice(0, 1) })
    const again = await req('PUT', '/quick', { steps: steps.slice(0, 2) })
    expect(again.body.templates.map((t: { name: string }) => t.name)).toEqual([
      'quick',
      'UI build / v2',
    ])
    expect(again.body.templates[1].steps).toEqual(steps)
    expect((await req('DELETE', '/QUICK')).body.templates).toHaveLength(1)
  })

  it('refuses an empty flow or a long name, and never writes over a broken file', async () => {
    expect((await req('PUT', '/Empty', { steps: [] })).status).toBe(400)
    expect((await req('PUT', `/${'x'.repeat(61)}`, { steps })).status).toBe(400)
    writeFileSync(join(dir, 'home', 'flow-templates.json'), '{ nope')
    expect((await req('GET', '')).body.broken).toBeTruthy()
    const r = await req('PUT', '/Again', { steps })
    expect(r.status).toBe(400)
    expect(r.body.message).toMatch(/wasn't overwritten/)
    expect(readFileSync(join(dir, 'home', 'flow-templates.json'), 'utf8')).toBe('{ nope')
  })
})
