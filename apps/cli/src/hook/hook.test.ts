// Planning 17 A5: one hook command for every agent, quiet outside canvas repos.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeCanvasDir, projectId, projectRoot } from '@canvas/projects'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hooksLeft } from './flow.mjs'
import { parseHookInput } from './input.ts'
import { runHook } from './run.ts'

let base: string
let home: string
let repo: string
let plain: string
let hub: http.Server | null = null
let hubPort = 0
const seen: { path: string; auth: string | undefined; body: string }[] = []
/** What the stand-in canvas answers, by path. */
let answers: Record<string, unknown> = {}

const startHub = () =>
  new Promise<void>((ok) => {
    const s = http.createServer((req, res) => {
      let body = ''
      req.on('data', (c) => {
        body += c
      })
      req.on('end', () => {
        const path = (req.url ?? '').split('?')[0] ?? ''
        seen.push({ path, auth: req.headers.authorization, body })
        const key = Object.keys(answers).find((k) => path.endsWith(k))
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(key ? answers[key] : {}))
      })
    })
    hub = s
    s.listen(0, '127.0.0.1', () => {
      hubPort = (s.address() as AddressInfo).port
      ok()
    })
  })

beforeEach(async () => {
  hubPort = await freePort()
  base = mkdtempSync(join(tmpdir(), 'canvas-hook-'))
  home = join(base, 'home')
  mkdirSync(home)
  writeFileSync(join(home, 'hub-token'), 'a'.repeat(64))
  repo = join(base, 'shop')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'src'))
  makeCanvasDir(repo, { id: 'shop', name: 'shop' })
  plain = join(base, 'plain')
  mkdirSync(plain)
  answers = {}
  seen.length = 0
})

afterEach(async () => {
  await new Promise<void>((done) => (hub ? hub.close(() => done()) : done()))
  hub = null
  rmSync(base, { recursive: true, force: true })
})

/** A port nothing listens on: taken, then given back. (Port 1 is one fetch refuses outright.) */
const freePort = () =>
  new Promise<number>((ok) => {
    const s = http.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port
      s.close(() => ok(p))
    })
  })

const env = (more: Record<string, string> = {}) => ({
  CANVAS_HOME: home,
  CANVAS_HUB_PORT: String(hubPort),
  ...more,
})

describe('hook input', () => {
  it('reads a payload that starts with a BOM, and non-ASCII text', () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(JSON.stringify({ cwd: 'C:\\Users\\Zoë\\shop', prompt: 'café' }), 'utf8'),
    ])
    expect(parseHookInput(bytes)).toEqual({ cwd: 'C:\\Users\\Zoë\\shop', prompt: 'café' })
    expect(parseHookInput(Buffer.from('not json'))).toEqual({})
  })
})

describe('canvas hook', () => {
  it('outside a canvas repo answers allow without calling anything', async () => {
    await startHub()
    for (const mode of ['pre', 'guard', 'prompt', 'stop', 'check', 'here']) {
      const a = await runHook({
        agent: 'claude',
        mode,
        input: { cwd: plain, tool_name: 'mcp__canvas__create_objects', tool_input: {} },
        env: env(),
      })
      expect(a.out).toEqual({})
      expect(a.code).toBe(0)
    }
    const c = await runHook({
      agent: 'cursor',
      mode: 'pre',
      input: { workspace_roots: [plain] },
      env: env(),
    })
    expect(c.out).toEqual({ permission: 'allow' })
    expect(seen).toEqual([])
  })

  it("keeps canvas files behind the canvas tools, in each agent's format", async () => {
    const write = { tool_name: 'Write', tool_input: { file_path: join(repo, '.canvas', 'x.json') } }
    const claude = await runHook({
      agent: 'claude',
      mode: 'guard',
      input: { cwd: repo, ...write },
      env: env(),
    })
    expect(claude.out).toMatchObject({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' },
    })
    const cursor = await runHook({
      agent: 'cursor',
      mode: 'guard',
      input: { workspace_roots: [repo], command: 'echo hi > .canvas/canvas.json' },
      env: env(),
    })
    expect(cursor.out).toMatchObject({ permission: 'deny' })
    // Codex writes files with a patch.
    const patch = (path: string) => ({
      cwd: repo,
      tool_name: 'apply_patch',
      tool_input: {
        command: `*** Begin Patch\r\n*** Update File: ${path}\r\n@@\r\n-a\r\n+b\r\n*** End Patch`,
      },
    })
    const codex = await runHook({
      agent: 'codex',
      mode: 'guard',
      input: patch('.canvas/canvas.json'),
      env: env(),
    })
    expect(codex.out).toHaveProperty('hookSpecificOutput.permissionDecision', 'deny')
    const fine = await runHook({
      agent: 'codex',
      mode: 'guard',
      input: patch('src/app.ts'),
      env: env(),
    })
    expect(fine.out).toEqual({})
  })

  it("asks that repo's canvas through the hub, with the token", async () => {
    await startHub()
    answers = { '/api/flow/hook': { reason: 'Report the brief step first.' } }
    const a = await runHook({
      agent: 'codex',
      mode: 'pre',
      input: {
        cwd: join(repo, 'src'),
        session_id: 's1',
        tool_name: 'mcp__canvas__create_objects',
        tool_input: {},
      },
      env: env(),
    })
    expect(a.out).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'Report the brief step first.',
      },
    })
    // First the repo is made known to the hub, then its canvas is asked.
    const [resolved, asked] = seen
    expect(resolved?.path).toBe('/api/resolve')
    expect(JSON.parse(resolved?.body ?? '{}')).toEqual({ dir: projectRoot(repo), start: false })
    expect(resolved?.auth).toBe(`Bearer ${'a'.repeat(64)}`)
    expect(asked?.path).toBe(`/p/${projectId(repo)}/api/flow/hook`)
    expect(asked?.auth).toBe(`Bearer ${'a'.repeat(64)}`)
    expect(JSON.parse(asked?.body ?? '{}')).toMatchObject({
      hook_event_name: 'PreToolUse',
      session_id: 's1',
    })
  })

  it("Claude Code's project folder wins over the payload's cwd", async () => {
    await startHub()
    answers = { '/api/flow/hook': { reason: 'no' } }
    const a = await runHook({
      agent: 'claude',
      mode: 'pre',
      input: { cwd: plain, tool_name: 'mcp__canvas__create_objects', tool_input: {} },
      env: env({ CLAUDE_PROJECT_DIR: repo }),
    })
    expect(a.out).toHaveProperty('hookSpecificOutput.permissionDecision', 'deny')
  })

  it('with the app closed, lets the agent through with a note', async () => {
    const a = await runHook({
      agent: 'claude',
      mode: 'pre',
      input: { cwd: repo, tool_name: 'mcp__canvas__create_objects', tool_input: {} },
      env: env({ CANVAS_HUB_PORT: String(await freePort()) }),
    })
    expect(a.out).toEqual({
      systemMessage: 'Canvas Studio is closed, so the skill flow was not checked.',
    })
  })

  it('hands a waiting comment batch to the prompt, and wakes an idle session', async () => {
    await startHub()
    answers = {
      '/api/hook/check': { text: 'Canvas comment batch b1: fix the button' },
      '/api/hook/wait': { text: 'Canvas comment batch b2: and the header' },
    }
    const check = await runHook({
      agent: 'claude',
      mode: 'check',
      input: { cwd: repo, session_id: 's1' },
      env: env(),
    })
    expect(check.out).toEqual({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: 'Canvas comment batch b1: fix the button',
      },
    })
    const wait = await runHook({
      agent: 'claude',
      mode: 'wait',
      input: { cwd: repo, session_id: 's1' },
      env: env(),
    })
    expect(wait.code).toBe(2)
    expect(wait.stderr).toContain('b2')
    // Codex has no way to wake an idle session from a Stop hook.
    const codex = await runHook({
      agent: 'codex',
      mode: 'wait',
      input: { cwd: repo, session_id: 's1' },
      env: env(),
    })
    expect(codex.code).toBe(0)
  })

  it('counts user-level canvas hooks as the flow hooks still loaded', () => {
    const user = join(base, 'user')
    mkdirSync(join(user, '.claude'), { recursive: true })
    const entry = (mode: string) => ({
      hooks: [{ type: 'command', command: 'canvas.exe', args: ['hook', 'claude', mode] }],
    })
    writeFileSync(
      join(user, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          UserPromptSubmit: [entry('prompt')],
          PreToolUse: [entry('pre'), entry('guard')],
          Stop: [entry('stop')],
        },
      }),
    )
    expect(hooksLeft(repo, user)).toBe(true)
    expect(hooksLeft(repo, plain)).toBe(false)
  })
})
