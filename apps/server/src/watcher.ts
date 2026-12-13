// Brings edits made to object files by anything other than this server (VS Code, git, an agent
// writing files directly) into the store (planning/03 §6). Own writes are recognised by content hash
// in Store.externalChange, so they cause no extra revision.
import { existsSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { watch } from 'chokidar'
import { isJunkFile, type Store } from './store/store.ts'

/** Quiet time per object before its changes are read: one save, or one burst of a checkout. */
export const SETTLE_MS = 120
/**
 * A folder that vanished is looked at again after this long before its object is dropped: a git
 * checkout or a branch switch removes folders and brings them back within a few hundred ms.
 */
export const GONE_MS = 600

export function watchObjects(store: Store, onError: (error: unknown) => void = () => {}) {
  const timers = new Map<string, NodeJS.Timeout>()
  const changed = new Map<string, Set<string>>()
  const watcher = watch(store.objectsDir, {
    ignoreInitial: true,
    ignored: (path) => isJunkFile(basename(path)),
    awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
  })
  const flush = (id: string, waitedForGone: boolean) => {
    timers.delete(id)
    if (!waitedForGone && !existsSync(join(store.objectsDir, id, 'index.html'))) {
      // Possibly a checkout in flight: decide once it has gone quiet.
      timers.set(
        id,
        setTimeout(() => flush(id, true), GONE_MS),
      )
      return
    }
    const paths = [...(changed.get(id) ?? [])]
    changed.delete(id)
    try {
      store.externalChange(id, paths)
    } catch (error) {
      onError(error)
    }
  }
  const touch = (path: string) => {
    const rel = path.slice(store.objectsDir.length + 1)
    const [id, ...rest] = rel.split(sep)
    if (!id) return
    const files = changed.get(id) ?? new Set<string>()
    if (rest.length) files.add(rest.join('/'))
    changed.set(id, files)
    clearTimeout(timers.get(id))
    timers.set(
      id,
      setTimeout(() => flush(id, false), SETTLE_MS),
    )
  }
  watcher.on('all', (_event, path) => touch(path))
  watcher.on('error', onError)
  return {
    close: () => {
      for (const t of timers.values()) clearTimeout(t)
      return watcher.close()
    },
  }
}
