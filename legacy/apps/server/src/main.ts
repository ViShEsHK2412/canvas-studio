import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import pino from 'pino'
import { isProcessAlive, LockHeldError } from './lock.ts'
import { LoadError } from './persist.ts'
import { startServer } from './server.ts'

const log = pino({ level: process.env.LOG_LEVEL ?? 'info' }, pino.destination(2))

const { values } = parseArgs({
  options: {
    project: { type: 'string', short: 'p' },
    port: { type: 'string' },
  },
})

const projectDir = resolve(
  values.project ?? process.env.CANVAS_PROJECT ?? resolve(import.meta.dirname, '../../../sandbox'),
)
const port = Number(values.port ?? process.env.CANVAS_PORT ?? 4317)

try {
  const server = await startServer({ projectDir, port, log })
  let stopping = false
  const shutdown = async (signal: string) => {
    if (stopping) return
    stopping = true
    log.info({ signal }, 'shutting down')
    await server.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGHUP', () => void shutdown('SIGHUP'))

  // Started by scripts/dev.mjs: stop when it is gone, even if it was killed hard, so no server is
  // left orphaned holding the port and the project lock. Also stop the node --watch wrapper.
  const parentPid = Number(process.env.CANVAS_PARENT_PID)
  if (Number.isInteger(parentPid) && parentPid > 0) {
    const watch = setInterval(() => {
      if (isProcessAlive(parentPid)) return
      clearInterval(watch)
      log.warn('dev script is gone; stopping')
      // shutdown() exits the process, so stop the node --watch wrapper first.
      const wrapper = process.ppid
      if (wrapper && wrapper !== parentPid) {
        try {
          process.kill(wrapper)
        } catch {}
      }
      void shutdown('parent exited')
    }, 1000)
    watch.unref()
  }
} catch (error) {
  if (error instanceof LockHeldError || error instanceof LoadError) {
    log.error(error.message)
  } else if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    log.error(`port ${port} is in use; pass --port or set CANVAS_PORT`)
  } else {
    log.error({ err: error }, 'failed to start')
  }
  process.exit(1)
}
