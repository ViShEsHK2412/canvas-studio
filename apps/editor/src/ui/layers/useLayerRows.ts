import { useSyncExternalStore } from 'react'
import { useServices } from '../../state/app.ts'
import type { DocStore } from '../../state/docStore.ts'
import { flattenTree, type LayerRow, reuseRows } from './tree.ts'

interface Cached {
  version: number
  pageId: string | null
  expanded: ReadonlySet<string>
  rows: LayerRow[]
}

const cache = new WeakMap<DocStore, Cached>()

/**
 * The visible rows of the page's layer tree. Recomputed once per document version (flatten is
 * O(visible rows)); returns the previous array when nothing visible changed, so a canvas drag that
 * only moves x/y never re-renders the list.
 */
export function useLayerRows(pageId: string | null, expanded: ReadonlySet<string>): LayerRow[] {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribeFrame, () => {
    const cached = cache.get(store)
    if (
      cached &&
      cached.version === store.version &&
      cached.pageId === pageId &&
      cached.expanded === expanded
    )
      return cached.rows
    const next = flattenTree((id) => store.get(id), pageId, expanded)
    const rows = reuseRows(cached?.rows ?? null, next)
    cache.set(store, { version: store.version, pageId, expanded, rows })
    return rows
  })
}
