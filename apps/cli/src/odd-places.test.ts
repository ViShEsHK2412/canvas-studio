// Planning 17 A11: a canvas opens, and an agent reaches it, from the folders people really have:
// spaces and non-ASCII names, a OneDrive for Business folder (its name has the company's comma), a
// folder with no git and no package.json, a path past 260 characters, and a repo inside WSL.
// Each goes through the real chain an agent uses: `canvas mcp` over stdio, the hub, the project's
// own server. The design an agent makes must land in that folder's `.canvas`, nowhere else.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canvasDir, Registry } from '@canvas/projects'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { hubToken, startHub } from '../../desktop/hub.mjs'
import { startServer } from '../../server/src/server.ts'
import { cliCommand } from './connect/connect.ts'
import { applySetup } from './open/setup.ts'

vi.setConfig({ testTimeout: 60_000 })

let base: string
let canvasHome: string
let hub: { port: number; close: () => Promise<void> }
const servers = new Map<string, { port: number; server: Awaited<ReturnType<typeof startServer>> }>()
let nextPort = 6800 + Math.floor(Math.random() * 150)

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'canvas-odd-'))
  canvasHome = join(base, 'canvas-home')
  const registry = new Registry(canvasHome)
  hub = await startHub({
    port: 0,
    token: hubToken(canvasHome),
    registry,
    open: async (p: { id: string; root: string }) => {
      let s = servers.get(p.id)
      if (!s) {
        const port = nextPort++
        s = {
          port,
          // Not this machine's skill flow: its default template would gate the design.
          server: await startServer({
            workspaceDir: canvasDir(p.root),
            port,
            thumbnails: false,
            skillDirs: [],
            templatesFile: join(base, 'flow-templates.json'),
          }),
        }
        servers.set(p.id, s)
      }
      return { port: s.port }
    },
    status: (id: string) => ({ running: servers.has(id), window: false }),
    hook: async () => ({}),
  })
})
afterAll(async () => {
  await hub?.close()
  for (const s of servers.values()) await s.server.stop()
  rmSync(base, { recursive: true, force: true })
})

/** What an agent does: start `canvas mcp` in a folder, look at the canvas, make one design. */
async function agentIn(cwd: string, env: Record<string, string> = {}) {
  const cli = cliCommand()
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k, v]) =>
        v !== undefined &&
        !/^(CLAUDE_PROJECT_DIR|CANVAS_PROJECT_DIR|CANVAS_CLI|WORKSPACE_FOLDER_PATHS)$/.test(k),
    ),
  ) as Record<string, string>
  const transport = new StdioClientTransport({
    command: cli.command,
    args: [...cli.args, 'mcp'],
    cwd,
    env: { ...clean, CANVAS_HOME: canvasHome, CANVAS_HUB_PORT: String(hub.port), ...env },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'odd-places', version: '1.0.0' })
  await client.connect(transport)
  try {
    const ws = await client.callTool({ name: 'get_workspace', arguments: {} })
    expect(ws.isError).toBeFalsy()
    const made = await client.callTool({
      name: 'create_objects',
      arguments: {
        round: { name: 'Odd place' },
        objects: [{ name: 'Hello', files: { 'index.html': '<h1>Hello</h1>' } }],
      },
    })
    expect(made.isError, JSON.stringify(made.content)).toBeFalsy()
  } finally {
    await client.close()
  }
}

const designsIn = (root: string) => {
  const objects = join(canvasDir(root), 'objects')
  return existsSync(objects) ? readdirSync(objects).length : 0
}

/** A folder set up the way `canvas open` sets it up. */
function project(root: string, git = true) {
  mkdirSync(join(root, 'src', 'components'), { recursive: true })
  if (git) mkdirSync(join(root, '.git'), { recursive: true })
  applySetup(root, canvasHome)
  return root
}

describe('odd places', () => {
  it('spaces and non-ASCII in the repo name, agent started in a subfolder', async () => {
    const root = project(join(base, 'Client work', 'my repo — ünï 设计'))
    await agentIn(join(root, 'src', 'components'))
    expect(designsIn(root)).toBe(1)
  })

  it('a OneDrive for Business folder with no git and no package.json, found through Cursor’s folder list', async () => {
    const root = project(join(base, 'OneDrive - Contoso, Inc', 'Documents', 'landing page'), false)
    const elsewhere = join(base, 'elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    // Cursor passes its folders in one variable; the cwd is somewhere unrelated.
    await agentIn(elsewhere, { WORKSPACE_FOLDER_PATHS: root })
    expect(designsIn(root)).toBe(1)
    expect(existsSync(join(root, 'package.json'))).toBe(false)
  })

  it('a repo near the 260-character limit, its designs past it', async () => {
    // Windows starts no process in a folder past ~258 characters, so no agent works deeper than this;
    // the designs inside the repo still go past 260.
    const root = project(join(base, 'deep', 'x'.repeat(Math.max(1, 225 - base.length - 6)), 'repo'))
    expect(root.length).toBeLessThan(240)
    expect(join(root, '.canvas', 'objects', 'object-001', 'index.html').length).toBeGreaterThan(260)
    await agentIn(root)
    expect(designsIn(root)).toBe(1)
  })

  const wsl = (() => {
    if (process.platform !== 'win32') return null
    try {
      const out = execFileSync('wsl.exe', ['-l', '-q'], { encoding: 'utf16le', timeout: 10_000 })
      return (
        out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find((s) => s && s !== 'docker-desktop') ?? null
      )
    } catch {
      return null
    }
  })()

  it.runIf(wsl)(
    'a repo inside WSL is one canvas, whichever way Windows spells its path',
    async () => {
      const name = `canvas-odd-${process.pid}`
      execFileSync('wsl.exe', [
        '-d',
        wsl as string,
        '--',
        'mkdir',
        '-p',
        `/tmp/${name}/my repo/src`,
      ])
      try {
        const root = project(`\\\\wsl.localhost\\${wsl}\\tmp\\${name}\\my repo`)
        await agentIn(`\\\\wsl$\\${wsl}\\tmp\\${name}\\my repo\\src`)
        // From inside WSL an agent hands over Linux paths; the folder it runs in is what counts.
        await agentIn(join(root, 'src'), { CLAUDE_PROJECT_DIR: `/tmp/${name}/my repo` })
        expect(designsIn(root)).toBe(2)
        expect(new Registry(canvasHome).list().filter((p) => p.root.includes(name))).toHaveLength(1)
      } finally {
        execFileSync('wsl.exe', ['-d', wsl as string, '--', 'rm', '-rf', `/tmp/${name}`])
      }
    },
  )
})
