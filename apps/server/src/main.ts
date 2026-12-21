// canvas-studio server: one process for the app, object origins, REST/WebSocket and (Phase 3) MCP.
//   node apps/server/src/main.ts [--workspace DIR | --project REPO] [--port 4317] [--dev] [--open] [--app-dist DIR]
// --project serves a repo's own canvas (planning 17): <repo>/.canvas, on that project's fixed port.
import { type AddressInfo, createServer as createNetServer } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { makeCanvasDir, projectRoot, Registry } from '@canvas/projects'
import { electronShell } from './frames/shell.ts'
import { openAppWindow } from './frames/window.ts'
import { startServer } from './server.ts'

const { values } = parseArgs({
  options: {
    workspace: { type: 'string', short: 'w' },
    project: { type: 'string' },
    port: { type: 'string' },
    dev: { type: 'boolean', default: false },
    open: { type: 'boolean', default: false },
    'app-dist': { type: 'string' },
  },
})

const repo = resolve(import.meta.dirname, '../../..')
const project = values.project
  ? (() => {
      const root = projectRoot(values.project)
      const p = new Registry().ensure(root)
      makeCanvasDir(root, p)
      return p
    })()
  : null
const workspaceDir = project
  ? join(project.root, '.canvas')
  : resolve(values.workspace ?? process.env.CANVAS_WORKSPACE ?? resolve(repo, 'workspace'))
const wanted = Number(values.port ?? process.env.CANVAS_PORT ?? project?.port ?? 4317)
const log = (m: string) => console.error(`[server] ${m}`)

/**
 * The port asked for when it is free, otherwise any free port the system picks. The system's
 * picks come from far above 4400-4499, so a moved server never takes another project's port.
 * Its objects get a new origin for this run, so data they saved in the browser is not there.
 */
function freePort(preferred: number): Promise<number> {
  const tryPort = (p: number) =>
    new Promise<number>((ok, fail) => {
      const probe = createNetServer()
      probe.once('error', fail)
      probe.listen(p, '127.0.0.1', () => {
        const got = (probe.address() as AddressInfo).port
        probe.close(() => ok(got))
      })
    })
  return tryPort(preferred).catch((e: NodeJS.ErrnoException) =>
    e.code === 'EADDRINUSE' ? tryPort(0) : Promise.reject(e),
  )
}
const port = await freePort(wanted)
if (port !== wanted) log(`port ${wanted} is in use, so this canvas runs on ${port}`)
// Started by the desktop app: it owns the window and takes the pictures.
const shell = electronShell()

try {
  const server = await startServer({
    workspaceDir,
    port,
    log,
    ...(values.dev
      ? { viteRoot: resolve(repo, 'apps/canvas') }
      : { appDist: resolve(values['app-dist'] ?? resolve(repo, 'apps/canvas/dist')) }),
    staticDirs: { '/spike/': resolve(repo, 'scripts/spike') },
    ...(shell ? { shooter: shell.shooter } : {}),
    ...(project
      ? {
          project: { id: project.id, name: project.name, root: project.root },
          // The user's skills, the project's own, then this app's.
          skillDirs: [
            join(homedir(), '.claude', 'skills'),
            join(project.root, '.claude', 'skills'),
            resolve(repo, '.claude/skills'),
          ],
        }
      : {}),
    // Benchmarks turn the background renderer off to measure the canvas alone.
    ...(process.env.CANVAS_THUMBNAILS === '0' ? { thumbnails: false } : {}),
    ...(process.env.CANVAS_FLOW_TEMPLATES
      ? { templatesFile: resolve(process.env.CANVAS_FLOW_TEMPLATES) }
      : {}),
  })
  log(`http://127.0.0.1:${port}  workspace ${workspaceDir}${values.dev ? '  (dev)' : ''}`)
  let stopping = false
  const shutdown = async () => {
    if (stopping) return
    stopping = true
    await server.stop().catch(() => {})
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())

  if (shell) {
    server.setWindow(shell.window)
    shell.onStop(() => void shutdown())
    shell.onLaunch(() => server.launchUrl())
    shell.ready(
      server.launchUrl(),
      port,
      project ? { id: project.id, name: project.name, root: project.root, port } : undefined,
    )
  }

  if (values.open && !shell) {
    // Closing the app window stops the server (one app, one lifetime).
    const w = await openAppWindow({
      url: server.launchUrl(),
      profileDir: resolve(workspaceDir, '.canvas/chrome-profile'),
      onExit: () => {
        log('app window closed')
        void shutdown()
      },
      log,
    }).catch((e) => {
      log(
        `could not open the app window: ${(e as Error).message}. Open ${server.launchUrl()} yourself within a minute.`,
      )
      return null
    })
    server.setWindow(w)
  }

  // Started by scripts/start.mjs: stop when it is gone, even if it was killed hard.
  const parentPid = Number(process.env.CANVAS_PARENT_PID)
  if (Number.isInteger(parentPid) && parentPid > 0) {
    const watch = setInterval(() => {
      try {
        process.kill(parentPid, 0)
      } catch {
        clearInterval(watch)
        void shutdown()
      }
    }, 1000)
    watch.unref()
  }
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE')
    log(`port ${port} was taken while starting; open it again (or pass --port)`)
  else log(String((error as Error)?.stack ?? error))
  process.exit(1)
}
