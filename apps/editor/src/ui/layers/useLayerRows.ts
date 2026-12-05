import { useSyncExternalStore } from 'react'
import { useServices } from '../../state/app.ts'
import type { DocStore } from '../../state/docStore.ts'
import {
  flattenTree,
  type LayerRow,
  reuseRows,
  type SearchResult,
  type SearchType,
  searchTree,
} from './tree.ts'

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

interface SearchCached {
  version: number
  pageId: string | null
  query: string
  types: ReadonlySet<SearchType>
  result: SearchResult
}
const searchCache = new WeakMap<DocStore, SearchCached>()

/**
 * Layer search rows (tree.ts `searchTree`), recomputed once per document version or query; null
 * when not searching. Names are in memory, so it filters on every keystroke (research 20 §4.1).
 */
export function useSearchRows(
  pageId: string | null,
  search: { query: string; types: ReadonlySet<SearchType> } | null,
): SearchResult | null {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribeFrame, () => {
    if (!search) return null
    const cached = searchCache.get(store)
    if (
      cached &&
      cached.version === store.version &&
      cached.pageId === pageId &&
      cached.query === search.query &&
      cached.types === search.types
    )
      return cached.result
    const next = searchTree((id) => store.get(id), pageId, search.query, search.types)
    const result = { ...next, rows: reuseRows(cached?.result.rows ?? null, next.rows) }
    searchCache.set(store, { version: store.version, pageId, ...search, result })
    return result
  })
}
