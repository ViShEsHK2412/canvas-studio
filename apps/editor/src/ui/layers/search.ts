import { create } from 'zustand'
import { measureNode } from '../../canvas/measure.ts'
import type { Services } from '../../state/app.ts'
import type { SearchType } from './tree.ts'

/**
 * Layer search state (research 20 §4). UI state only, never undone; it survives switching pages
 * within the session (Penpot `session-search*`).
 */
export interface LayerSearch {
  open: boolean
  query: string
  types: ReadonlySet<SearchType>
  /** Index of the current match ("3 / 12"). */
  current: number
  /** Bumped to move focus into the search field (Ctrl+F while it is already open). */
  focusTick: number
  show: () => void
  close: () => void
  setQuery: (query: string) => void
  toggleType: (type: SearchType) => void
  setCurrent: (index: number) => void
}

export const useLayerSearch = create<LayerSearch>((set) => ({
  open: false,
  query: '',
  types: new Set(),
  current: 0,
  focusTick: 0,
  show: () => set((s) => ({ open: true, focusTick: s.focusTick + 1 })),
  close: () => set({ open: false, query: '', types: new Set(), current: 0 }),
  setQuery: (query) => set({ query, current: 0 }),
  toggleType: (type) =>
    set((s) => {
      const types = new Set(s.types)
      if (types.has(type)) types.delete(type)
      else types.add(type)
      return { types, current: 0 }
    }),
  setCurrent: (current) => set({ current }),
}))

/** Is a search narrowing the tree right now? */
export const searching = (s: Pick<LayerSearch, 'open' | 'query' | 'types'>) =>
  s.open && (s.query.trim() !== '' || s.types.size > 0)

/**
 * Bring a layer into view when it is off screen, keeping the zoom (Excalidraw SearchMenu scrolls
 * the canvas to the match).
 */
export function revealOnCanvas(services: Services, id: string): void {
  const bounds = measureNode(services.store, services.frames, id)?.bounds
  if (!bounds) return
  const { camera, viewport } = services
  const { x, y, zoom } = camera.camera
  const left = (bounds.x * zoom + x) | 0
  const top = (bounds.y * zoom + y) | 0
  const right = left + bounds.width * zoom
  const bottom = top + bounds.height * zoom
  if (right > 0 && bottom > 0 && left < viewport.width && top < viewport.height) return
  const cx = bounds.x + bounds.width / 2
  const cy = bounds.y + bounds.height / 2
  camera.set({ zoom, x: viewport.width / 2 - cx * zoom, y: viewport.height / 2 - cy * zoom })
}
