// Talking to the desktop app's hub (apps/desktop/hub.mjs, planning 17 A3) from the command line: is it
// up, start it when it isn't, find a folder's project.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface HubProject {
  id: string
  name: string
  root: string
  port: number
  running: boolean
  window: boolean
}

export interface HubPlace {
  port: number
  home: string
}

export function hubPlace(env: NodeJS.ProcessEnv = process.env): HubPlace {
  return {
    port: Number(env.CANVAS_HUB_PORT ?? 4317),
    home: env.CANVAS_HOME ?? join(homedir(), '.canvas-studio'),
  }
}

const base = (h: HubPlace) => `http://127.0.0.1:${h.port}`

/** 'up', 'down' (nothing listens) or 'other' (something else holds the port, e.g. a workspace server). */
export async function hubState(h: HubPlace): Promise<'up' | 'down' | 'other'> {
  try {
    const r = await fetch(`${base(h)}/api/health`, { signal: AbortSignal.timeout(2000) })
    const body = (await r.json().catch(() => null)) as { app?: string } | null
    return r.ok && body?.app === 'canvas-studio' ? 'up' : 'other'
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code
    return code === 'ECONNREFUSED' || code === 'ECONNRESET' ? 'down' : 'other'
  }
}

/**
 * How to start the app with no window. CANVAS_APP_EXE names an installed app; from this checkout it
 * is the repo's Electron. (The installer, step A9, points it at the installed exe.)
 */
export function appCommand(env: NodeJS.ProcessEnv = process.env): { exe: string; args: string[] } {
  if (env.CANVAS_APP_EXE) return { exe: env.CANVAS_APP_EXE, args: ['--hub'] }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  const electron = join(
    repo,
    'node_modules/electron/dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron',
  )
  if (!existsSync(electron))
    throw new Error('Canvas Studio is not installed here (no Electron found).')
  return { exe: electron, args: [join(repo, 'apps/desktop'), '--hub'] }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Makes sure the hub answers, starting the app with no window when nothing is listening. */
export async function ensureHub(
  h: HubPlace,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 30_000,
): Promise<void> {
  let state = await hubState(h)
  if (state === 'up') return
  if (state === 'other')
    throw new Error(
      `Port ${h.port} is taken by something other than the Canvas Studio hub (an older Canvas Studio window?). Close it and try again.`,
    )
  const { exe, args } = appCommand(env)
  const childEnv = { ...env }
  delete childEnv.ELECTRON_RUN_AS_NODE
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    // Not hidden: Windows would apply it to the first window the app opens later, which then stays
    // invisible. The app is a GUI program, so no console shows either way.
    windowsHide: false,
    env: childEnv,
  })
  child.unref()
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    await wait(250)
    state = await hubState(h)
    if (state === 'up') return
  }
  throw new Error(`Canvas Studio did not start within ${Math.round(timeoutMs / 1000)} s.`)
}

export function hubToken(h: HubPlace): string {
  return readFileSync(join(h.home, 'hub-token'), 'utf8').trim()
}

/** The project a folder belongs to (started when `start`), or null with the hub's hint. */
export async function resolveProject(
  h: HubPlace,
  dir: string,
  start: boolean,
): Promise<{ project: HubProject } | { project: null; hint: string }> {
  const r = await fetch(`${base(h)}/api/resolve`, {
    method: 'POST',
    headers: { authorization: `Bearer ${hubToken(h)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ dir, start }),
  })
  const body = (await r.json()) as { project?: HubProject; hint?: string; error?: string }
  if (r.status === 404) return { project: null, hint: body.hint ?? 'No canvas here.' }
  if (!r.ok || !body.project) throw new Error(body.error ?? `hub answered ${r.status}`)
  return { project: body.project }
}

export const projectMcpUrl = (h: HubPlace, id: string) => new URL(`${base(h)}/p/${id}/mcp`)
