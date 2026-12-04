import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRegistry } from '@canvas/commands'
import { PROTOCOL_VERSION } from '@canvas/schema'
import { serve } from '@hono/node-server'
import pino, { type Logger } from 'pino'
import { createApp, newId } from './app.ts'
import { acquireVerifiedLock, type Lock } from './lock.ts'
import { loadProject, Persistence } from './persist.ts'
import { ensureDirs, ensureProject, projectPaths } from './project.ts'
import { createExternalSync, type ExternalResult } from './sync.ts'
import { watchProject } from './watcher.ts'

export interface StartOptions {
  projectDir: string
  port: number
  log?: Logger
  flushDelayMs?: number
  watch?: boolean
}

export interface RunningServer {
  port: number
  token: string
  stop(): Promise<void>
}

/**
 * Lifecycle:  starting ─▶ running ─▶ stopping ─▶ stopped
 * Startup order matters: lock first (so two servers never load the same project), then load,
 * then listen, then write the real port into the lock.
 */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  const log = options.log ?? pino({ level: 'info' }, pino.destination(2))
  const paths = projectPaths(options.projectDir)
  // Only folders before the lock: nothing that could change project content.
  ensureDirs(paths)

  const token = randomBytes(32).toString('hex')
  const lockInfo = {
    pid: process.pid,
    port: options.port || 1,
    token,
    startedAt: new Date().toISOString(),
    version: PROTOCOL_VERSION,
  }
  const lock: Lock = await acquireVerifiedLock(paths.lock, lockInfo)

  try {
    const { created } = ensureProject(paths, newId)
    if (created) log.info({ project: paths.root }, 'created new project')
    const { engine, warnings, replayed, upgraded } = loadProject(paths)
    for (const warning of warnings) log.warn(warning)

    let notify: (level: 'info' | 'warning' | 'error', message: string) => void = () => {}
    const sync = createExternalSync(paths, engine)
    const report = (result: ExternalResult) => {
      if (result.outcome === 'applied') log.info({ file: result.file }, 'applied external edit')
      else if (result.outcome === 'restored') notify('info', result.message ?? '')
      else if (result.outcome === 'rejected') {
        log.warn({ file: result.file, reason: result.message }, 'rejected external edit')
        notify('warning', `Ignored an invalid edit to ${result.file}: ${result.message}`)
      }
    }
    const persistence = new Persistence(paths, engine, {
      ...(options.flushDelayMs === undefined ? {} : { flushDelayMs: options.flushDelayMs }),
      onError: (error) => {
        log.error({ err: error }, 'saving failed; will retry')
        notify('error', `Saving failed: ${error.message}. Retrying.`)
      },
      onState: (state) => log.debug({ state }, 'persistence'),
      onUnseenChange: (path, base, theirs) => report(sync.apply(path, base, theirs)),
    })
    sync.attach(persistence)
    if (replayed > 0) {
      // Recovered changes exist only in memory and the journal; write them out before anything else.
      persistence.markAllDirty()
      if (!persistence.flushNow())
        throw new Error('could not save the recovered changes; see the error above')
      log.info({ replayed }, 'recovered unsaved changes from the journal')
    } else if (upgraded) {
      // Files from an older format (migrated in memory on load) are written in the current one,
      // so the next start doesn't migrate again and older copies of the app refuse them cleanly.
      persistence.markAllDirty()
      if (persistence.flushNow()) log.info('saved the project in the current file format')
    }

    const registry = createRegistry()
    const api = createApp({
      engine,
      registry,
      token,
      project: { name: paths.name, path: paths.root },
      log,
    })
    notify = api.notify
    for (const warning of warnings) api.notify('warning', warning)

    const watcher =
      options.watch === false ? null : watchProject({ paths, persistence, sync, onResult: report })
    await watcher?.ready

    const server = await new Promise<Server>((resolve, reject) => {
      const s = serve({ fetch: api.app.fetch, port: options.port, hostname: '127.0.0.1' }, () =>
        resolve(s as Server),
      ) as Server
      s.once('error', reject)
    })
    api.attach(server)
    const port = (server.address() as AddressInfo).port

    lock.update({ port })
    log.info({ port, project: paths.root }, 'Canvas Studio server running')

    let stopped = false
    return {
      port,
      token,
      async stop() {
        if (stopped) return
        stopped = true
        api.close()
        await watcher?.close()
        await new Promise<void>((done) => server.close(() => done()))
        persistence.close()
        lock.release()
        log.info('server stopped')
      },
    }
  } catch (error) {
    lock.release()
    throw error
  }
}
