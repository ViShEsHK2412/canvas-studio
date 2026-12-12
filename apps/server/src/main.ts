// canvas-studio server: one process for the app, object origins, REST/WebSocket and (Phase 3) MCP.
//   node apps/server/src/main.ts [--workspace DIR] [--port 4317] [--dev] [--open]
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openAppWindow } from './frames/window.ts'
import { startServer } from './server.ts'

const { values } = parseArgs({
  options: {
    workspace: { type: 'string', short: 'w' },
    port: { type: 'string' },
    dev: { type: 'boolean', default: false },
    open: { type: 'boolean', default: false },
  },
})

const repo = resolve(import.meta.dirname, '../../..')
const workspaceDir = resolve(
  values.workspace ?? process.env.CANVAS_WORKSPACE ?? resolve(repo, 'workspace'),
)
const port = Number(values.port ?? process.env.CANVAS_PORT ?? 4317)
const log = (m: string) => console.error(`[server] ${m}`)

try {
  const server = await startServer({
    workspaceDir,
    port,
    log,
    ...(values.dev
      ? { viteRoot: resolve(repo, 'apps/canvas') }
      : { appDist: resolve(repo, 'apps/canvas/dist') }),
    staticDirs: { '/spike/': resolve(repo, 'scripts/spike') },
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

  if (values.open) {
    // Closing the app window stops the server (one app, one lifetime).
    const w = await openAppWindow({
      url: `${server.appOrigin}/`,
      profileDir: resolve(workspaceDir, '.canvas/chrome-profile'),
      onExit: () => {
        log('app window closed')
        void shutdown()
      },
      log,
    }).catch((e) => {
      log(
        `could not open the app window: ${(e as Error).message}. Open ${server.appOrigin} yourself.`,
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
    log(`port ${port} is in use; is canvas-studio already running? (or pass --port)`)
  else log(String((error as Error)?.stack ?? error))
  process.exit(1)
}
