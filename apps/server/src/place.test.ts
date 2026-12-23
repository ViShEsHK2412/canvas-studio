import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { handoffMarkdown } from './handoff.ts'
import { FOLDER_HEADER, placeOf, worktreeOf } from './place.ts'
import { startServer } from './server.ts'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true })

let repo: string
let tree: string
beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'canvas-place-'))
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
  tree = join(repo, '.claude', 'worktrees', 'quiet-form')
  git(repo, 'worktree', 'add', '-q', '-b', 'claude/quiet-form', tree)
  mkdirSync(join(tree, 'src'), { recursive: true })
})
afterAll(() => rmSync(repo, { recursive: true, force: true }))

describe('place', () => {
  it('names the worktree and branch of a folder in the project, and nothing outside it', () => {
    expect(worktreeOf(repo, join(tree, 'src'))).toBe('.claude/worktrees/quiet-form')
    expect(worktreeOf(repo, join(repo, 'src'))).toBe('')
    expect(worktreeOf(repo, tmpdir())).toBeNull()
    expect(placeOf(repo, encodeURIComponent(join(tree, 'src')))).toEqual({
      branch: 'claude/quiet-form',
      worktree: '.claude/worktrees/quiet-form',
    })
    expect(placeOf(repo, encodeURIComponent(repo))).toEqual({ branch: 'main' })
    expect(placeOf(repo, encodeURIComponent(tmpdir()))).toEqual({})
    expect(placeOf(repo, 'src')).toEqual({})
    expect(placeOf(repo, '%E0%A4%A')).toEqual({})
    expect(placeOf(repo, undefined)).toEqual({})
  })

  it('tells the agent to build in the worktree the round came from', () => {
    const md = handoffMarkdown({
      id: 'c1',
      object: { id: 'object-001', name: 'Quiet', files: { 'index.html': '<p>x</p>' } },
      round: {
        name: 'Settings',
        branch: 'claude/quiet-form',
        worktree: '.claude/worktrees/quiet-form',
      },
      route: '/settings',
      open: [],
      components: [],
      tokens: undefined,
    })
    expect(md).toContain(
      'designed from the worktree .claude/worktrees/quiet-form (branch claude/quiet-form): build it there',
    )
  })

  it('a round started from a worktree session records its branch; get_workspace shows it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-place-ws-'))
    writeFileSync(join(repo, 'README.md'), 'x')
    const port = 8090 + Math.floor(Math.random() * 40)
    const srv = await startServer({
      workspaceDir: dir,
      port,
      thumbnails: false,
      log: () => {},
      project: { id: 'place00000', name: 'place', root: repo },
    })
    const session = async (folder: string) => {
      const c = new Client({ name: 'test', version: '1' })
      await c.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
          requestInit: { headers: { [FOLDER_HEADER]: encodeURIComponent(folder) } },
        }),
      )
      return c
    }
    const text = (r: unknown) =>
      JSON.parse(((r as { content: { text: string }[] }).content[0] as { text: string }).text)
    try {
      const a = await session(join(tree, 'src'))
      const b = await session(tmpdir())
      const html = { 'index.html': '<p>Hi</p>' }
      await a.callTool({
        name: 'create_objects',
        arguments: {
          round: { name: 'From the worktree', branch: 'forged', place: { branch: 'forged' } },
          objects: [{ name: 'A', files: html }],
        },
      })
      await b.callTool({
        name: 'create_objects',
        arguments: { round: { name: 'From outside' }, objects: [{ name: 'B', files: html }] },
      })
      const ws = text(await a.callTool({ name: 'get_workspace', arguments: {} }))
      const byName = Object.fromEntries((ws.rounds as { name: string }[]).map((r) => [r.name, r]))
      expect(byName['From the worktree']).toMatchObject({
        branch: 'claude/quiet-form',
        worktree: '.claude/worktrees/quiet-form',
      })
      expect(byName['From outside']).not.toHaveProperty('branch')
      expect(byName['From outside']).not.toHaveProperty('worktree')
      await a.close()
      await b.close()
    } finally {
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
