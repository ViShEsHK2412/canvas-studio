// Brings edits made to object files by anything other than this server (VS Code, git, an agent
// writing files directly) into the store (planning/03 §6). Own writes are recognised by content hash
// in Store.externalChange, so they cause no extra revision.
import { sep } from 'node:path'
import { watch } from 'chokidar'
import type { Store } from './store/store.ts'

export function watchObjects(store: Store, onError: (error: unknown) => void = () => {}) {
  const timers = new Map<string, NodeJS.Timeout>()
  const changed = new Map<string, Set<string>>()
  const watcher = watch(store.objectsDir, {
    ignoreInitial: true,
    ignored: (path) => path.endsWith('.tmp'),
    awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
  })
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
      setTimeout(() => {
        timers.delete(id)
        const paths = [...(changed.get(id) ?? [])]
        changed.delete(id)
        try {
          store.externalChange(id, paths)
        } catch (error) {
          onError(error)
        }
      }, 120),
    )
  }
  watcher.on('all', (_event, path) => touch(path))
  watcher.on('error', onError)
  return { close: () => watcher.close() }
}
