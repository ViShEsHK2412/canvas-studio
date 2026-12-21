// What happens when the flow is gone around, and what is written down about it (planning 22 L4, L7,
// L9, L12): through the real hook script, a real git project and the real server.
import { execFileSync, spawn } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { isCodePath, kindsOfCode } from './code-gate.ts'
import { startServer } from './server.ts'
import { faults, score, TurnLog, type TurnRecord } from './turn-log.ts'

const turn = (over: Partial<TurnRecord> = {}): TurnRecord => ({
  at: '2026-12-19T10:00:00.000Z',
  turn: 'a:1',
  kinds: ['edit-style'],
  steps: [{ id: 's1', skill: 'color', phase: 'build', status: 'ran', invoked: true }],
  builds: 1,
  refused: 0,
  objects: [],
  code: [],
  scripted: [],
  open: [],
  fixed: [],
  waived: [],
  tampered: [],
  incomplete: false,
  ...over,
})
const step = (over: object) => ({ steps: [{ ...turn().steps[0], ...over }] }) as Partial<TurnRecord>

describe('the scorer', () => {
  it('flags every way a turn can go around the flow', () => {
    expect(faults(turn())).toEqual([])
    const bad: [Partial<TurnRecord>, RegExp][] = [
      [step({ late: true }), /open when the first build/],
      [step({ status: 'open' }), /not done/],
      [step({ invoked: false }), /never ran/],
      [step({ status: 'skipped' }), /without the user/],
      [{ open: ['contrast'] }, /neither fixed nor waived/],
      [{ scripted: ['apps/a.css'] }, /around the flow: apps\/a\.css/],
      [{ tampered: ['the flow file was changed during the turn'] }, /flow file was changed/],
    ]
    for (const [over, why] of bad) expect(faults(turn(over)).join()).toMatch(why)
    expect(faults(turn(step({ status: 'skipped', allowed: true })))).toEqual([])
  })

  it('counts turns that built, the steps they met, and the run of clean ones', () => {
    const list = [turn(), turn(step({ status: 'open' })), turn(), turn(), turn({ builds: 0 })]
    expect(score(list)).toEqual({ turns: 4, clean: 3, steps: 4, met: 3, streak: 2 })
    expect(score([])).toEqual({ turns: 0, clean: 0, steps: 0, met: 0, streak: 0 })
    expect(score([turn(), turn()]).streak).toBe(2)
  })
})

describe('the log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'canvas-log-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  it('shows a line that was changed or taken out, also after a restart', () => {
    const at = (name: string) => join(dir, name)
    const fill = (name: string) => {
      const log = new TurnLog(at(name))
      log.append(turn({ turn: 'a:1' }))
      log.append(turn({ turn: 'a:2' }))
      new TurnLog(at(name)).append(turn({ turn: 'a:3', at: '2026-12-20T10:00:00.000Z' }))
    }
    const day = (name: string) => join(at(name), '2026-12-19.jsonl')
    fill('ok')
    expect(new TurnLog(at('ok')).read()).toMatchObject({ broken: [], turns: [{}, {}, {}] })
    fill('edited')
    writeFileSync(
      day('edited'),
      readFileSync(day('edited'), 'utf8').replace('"builds":1', '"builds":0'),
    )
    expect(new TurnLog(at('edited')).read().broken).toEqual(['2026-12-19.jsonl:1'])
    fill('cut')
    writeFileSync(day('cut'), `${readFileSync(day('cut'), 'utf8').split('\n')[0]}\n`)
    expect(new TurnLog(at('cut')).read().broken).toEqual(['2026-12-20.jsonl:1'])
  })
})

describe('what an edit to app code designs', () => {
  const of = (path: string, a: string, b: string) => {
    const k = kindsOfCode(path, a, b)
    return k && [...k].sort()
  }
  it('reads JSX by tags, styles, motion and words, and lets logic through', () => {
    const tsx = (s: string) => `const n = useState<string>(a < b ? 'x' : 'y')\nreturn ${s}`
    const from = tsx('<p className="a">Hi</p>')
    expect(of('a.tsx', from, tsx('<p className="b">Hi</p>'))).toEqual(['edit-style'])
    expect(of('a.tsx', from, tsx('<p className="a">Hello</p>'))).toEqual(['edit-copy'])
    expect(of('a.tsx', from, tsx('<b><p className="a">Hi</p></b>'))).toEqual(['layout'])
    expect(of('a.tsx', from, tsx('<p className="a" animate={{ x: 1 }}>Hi</p>'))).toEqual(['motion'])
    expect(of('a.tsx', from, from.replace('a < b', 'a < c'))).toBeNull()
    expect(of('a.tsx', from, from.replace('<string>', '<number>'))).toBeNull()
    expect(of('a.tsx', '', from)).toEqual(['new-design'])
    expect(of('a.css', '.a{color:red}', '.a{color:blue}')).toEqual(['edit-style'])
  })
  it('only UI files count, and the user can choose which', () => {
    expect(isCodePath('apps/canvas/src/flow/flow.module.css')).toBe(true)
    expect(isCodePath('apps/canvas/src/App.test.tsx')).toBe(false)
    expect(isCodePath('apps/canvas/dist/a.css')).toBe(false)
    expect(isCodePath('apps/server/src/flow.ts')).toBe(false)
    expect(isCodePath('web/a.css')).toBe(false)
    expect(isCodePath('web/a.css', ['web/**/*.css'])).toBe(true)
  })
})

// Each test starts about ten real node and git processes, which a full parallel run slows down.
describe('around the flow, for real', { timeout: 30_000 }, () => {
  const port = 4900 + Math.floor(Math.random() * 60)
  const hookScript = resolve(import.meta.dirname, '../../../scripts/flow-hook.mjs')
  let root: string
  let space: string
  let srv: Awaited<ReturnType<typeof startServer>>
  let n = 0
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      encoding: 'utf8',
    })
  const hook = (mode: string, over: object = {}) =>
    new Promise<{ reason?: string; context?: string; raw: string }>((ok) => {
      const p = spawn(process.execPath, [hookScript, mode], {
        env: { ...process.env, CANVAS_PORT: String(port), CLAUDE_PROJECT_DIR: root },
      })
      let raw = ''
      p.stdout.on('data', (d) => (raw += d))
      p.stdin.end(
        JSON.stringify({
          session_id: 's',
          prompt_id: `p${n}`,
          transcript_path: join(root, 'logs', 's.jsonl'),
          cwd: root,
          ...over,
        }),
      )
      p.on('close', () => {
        const o = raw ? JSON.parse(raw) : {}
        const h = o.hookSpecificOutput
        ok({ raw, reason: o.reason ?? h?.permissionDecisionReason, context: h?.additionalContext })
      })
    })
  const view = async () =>
    // biome-ignore lint/suspicious/noExplicitAny: JSON body
    (await fetch(`http://127.0.0.1:${port}/api/flow`)).json() as Promise<any>
  const css = () => join(root, 'apps', 'a.css')
  const edit = (from: string, to: string) =>
    hook('guard', {
      tool_name: 'Edit',
      tool_input: { file_path: css(), old_string: from, new_string: to },
    })
  const entry = (e: object) =>
    appendFileSync(join(root, 'logs', 's.jsonl'), `${JSON.stringify(e)}\n`)
  const ran = async (id: string, skill: string) => {
    entry({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] },
    })
    const args = { step: id, status: 'ran', reason: 'ok' }
    await hook('pre', { tool_name: 'mcp__canvas__report_skill', tool_input: args })
    await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'report_skill', arguments: args },
      }),
    }).then((r) => r.text())
  }
  const prompt = async () => {
    entry({ type: 'user', promptId: `p${++n}`, message: { role: 'user', content: 'go' } })
    return hook('prompt', { prompt: 'go' })
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'canvas-project-'))
    space = join(root, 'space')
    for (const d of ['apps', 'logs', 'space/.canvas', '.claude'])
      mkdirSync(join(root, d), { recursive: true })
    for (const s of ['color', 'review']) {
      mkdirSync(join(root, 'skills', s), { recursive: true })
      writeFileSync(join(root, 'skills', s, 'SKILL.md'), `---\nname: ${s}\n---\n`)
    }
    const steps = [
      { id: 's1', skill: 'color', phase: 'build' },
      { id: 's2', skill: 'review', phase: 'after' },
    ]
    writeFileSync(join(space, '.canvas', 'flow.json'), JSON.stringify({ version: 1, steps }))
    writeFileSync(join(root, '.gitignore'), 'space\nlogs\n')
    writeFileSync(css(), '.a { color: red }\n')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'one')
    srv = await startServer({
      workspaceDir: space,
      port,
      thumbnails: false,
      skillDirs: [join(root, 'skills')],
      transcriptsDir: root,
      templatesFile: join(root, 'templates.json'),
      log: () => {},
    })
  })
  afterAll(async () => {
    await srv?.stop()
    rmSync(root, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await hook('interrupted')
    await prompt()
  })

  it('an app edit waits for its steps, then Stop waits for the rest', async () => {
    const first = await edit('red', 'blue')
    expect(first.reason).toMatch(/^apps\/a\.css was not changed: .* 1 step to do first/)
    await ran('s1', 'color')
    expect((await edit('red', 'blue')).raw).toBe('')
    writeFileSync(css(), '.a { color: blue }\n')
    const stop = await hook('stop')
    expect(stop.reason).toMatch(/1 step after building is not done.*s2/)
    await ran('s2', 'review')
    expect((await hook('stop')).raw).toBe('')
    expect((await view()).score).toMatchObject({ streak: 1 })
  })

  it('an edit that designs nothing, and a file outside the paths, go through', async () => {
    expect((await edit('red', 'red')).raw).toBe('')
    const note = {
      tool_name: 'Write',
      tool_input: { file_path: join(root, 'x.css'), content: '.b{}' },
    }
    expect((await hook('guard', note)).raw).toBe('')
  })

  it('a script that writes app code is caught at Stop, also when it was committed', async () => {
    writeFileSync(css(), '.a { color: green }\n')
    git('commit', '-qam', 'by script')
    const stop = await hook('stop')
    expect(stop.reason).toContain('without passing the flow')
    expect(stop.reason).toContain('apps/a.css')
    expect(stop.reason).toMatch(/step: "s1"/)
    // It gives up after four tries, but not in silence.
    for (let i = 0; i < 3; i++) expect((await hook('stop')).reason).toBeTruthy()
    expect((await hook('stop')).raw).toBe('')
    expect((await view()).run.incomplete).toEqual(['s1 color', 's2 review'])
    expect((await view()).score.streak).toBe(0)
    expect((await prompt()).context).toMatch(/last turn ended with these not done[\s\S]*s1 color/)
  })

  it('a pulled or switched-to commit is nobody’s edit', async () => {
    git('checkout', '-qb', 'other')
    writeFileSync(css(), '.a { color: black }\n')
    git('add', '.')
    execFileSync(
      'git',
      ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'old work'],
      { env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' } },
    )
    git('checkout', '-q', '-')
    await hook('interrupted')
    await prompt()
    git('checkout', '-q', 'other')
    expect((await hook('stop')).raw).toBe('')
  })

  it('the flow file is put back during a turn, and stays the user’s between turns', async () => {
    const file = join(space, '.canvas', 'flow.json')
    const was = readFileSync(file, 'utf8')
    writeFileSync(file, '{"version":1,"steps":[]}')
    expect((await edit('color', 'background')).reason).toMatch(/s1/)
    expect(readFileSync(file, 'utf8')).toBe(was)
    expect(readdirSync(join(space, '.canvas')).some((f) => f.startsWith('flow.changed-'))).toBe(
      true,
    )
    expect((await view()).problems[0]).toMatch(/changed outside the app while Claude was working/)
    await hook('stop')
    writeFileSync(file, was.replace('"version":1', '"version":1,"codePaths":[]'))
    expect((await view()).steps).toHaveLength(2)
    expect(readFileSync(file, 'utf8')).toContain('codePaths')
    await prompt()
    expect((await edit('color', 'background')).raw).toBe('')
    await hook('interrupted')
    writeFileSync(file, was)
    await view()
  })

  it('a settings change that drops the hooks is not loaded, and is written down', async () => {
    // Project settings that load the script's four flow hooks, as this repo shipped before A10.
    const hook4 = (m: string) => ({
      hooks: [{ type: 'command', command: 'node', args: ['scripts/flow-hook.mjs', m] }],
    })
    const shipped = JSON.stringify({
      hooks: {
        UserPromptSubmit: [hook4('prompt')],
        PreToolUse: [hook4('pre'), hook4('guard')],
        Stop: [hook4('stop')],
      },
    })
    const settings = join(root, '.claude', 'settings.json')
    const local = join(root, '.claude', 'settings.local.json')
    writeFileSync(settings, shipped)
    expect((await hook('config')).raw).toBe('')
    writeFileSync(local, '{"disableAllHooks":true}')
    expect((await hook('config')).raw).toContain('"decision":"block"')
    rmSync(local)
    writeFileSync(settings, '{"hooks":{}}')
    expect((await hook('config')).raw).toContain('"decision":"block"')
    await hook('stop')
    const logs = join(space, '.canvas', 'flow-log')
    expect(existsSync(logs)).toBe(true)
    const { turns, broken } = new TurnLog(logs).read()
    expect(broken).toEqual([])
    expect(turns.at(-1)?.tampered).toEqual(['the flow hooks were turned off during the turn'])
  })
})
