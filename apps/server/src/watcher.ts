import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { watch } from 'chokidar'
import type { Persistence } from './persist.ts'
import type { ProjectPaths } from './project.ts'
import type { createExternalSync, ExternalResult } from './sync.ts'

export interface WatcherOptions {
  paths: ProjectPaths
  persistence: Persistence
  sync: ReturnType<typeof createExternalSync>
  onResult: (result: ExternalResult) => void
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Brings edits made to `.canvas/` files by anything other than this server into the document. */
export function watchProject({ paths, persistence, sync, onResult }: WatcherOptions) {
  const canvasFile = resolve(paths.canvasFile)
  const framesDir = resolve(paths.framesDir)

  const handle = (rawPath: string) => {
    const path = resolve(rawPath)
    const isCanvas = path === canvasFile
    const isFrame = path.startsWith(framesDir) && path.endsWith('.json')
    if (!isCanvas && !isFrame) return
    const content = readOrNull(path)
    if (persistence.isOwnWrite(path, content)) return
    const result = sync.apply(path, persistence.lastKnown(path) ?? null, content)
    if (result.outcome !== 'unchanged') onResult(result)
  }

  const watcher = watch([paths.canvasFile, paths.framesDir], {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 30 },
    depth: 0,
  })
  watcher.on('add', handle).on('change', handle).on('unlink', handle)
  return {
    ready: new Promise<void>((done) => watcher.once('ready', () => done())),
    close: () => watcher.close(),
  }
}
