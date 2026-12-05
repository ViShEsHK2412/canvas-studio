import type { CanvasNode, HistoryState } from '@canvas/schema'
import type { ToastItem } from '@canvas/ui'
import { createContext, useContext, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { CameraStore } from '../canvas/cameraStore.ts'
import { FrameRegistry } from '../canvas/measure.ts'
import { Nudger } from '../canvas/nudge.ts'
import { TextEditing } from '../text/textEdit.ts'
import type { ConnectionState } from './connection.machine.ts'
import { CommandFailed, Connection, type Notice } from './connection.ts'
import { DocStore } from './docStore.ts'

/** The active canvas tool (FEEL.md §8): V select, F frame, R rectangle, T text. */
export type Tool = 'select' | 'hand' | 'frame' | 'rect' | 'ellipse' | 'text'

/** Editor-only UI state (not part of the document). */
interface UiState {
  tool: Tool
  setTool: (tool: Tool) => void
  /** Q: draw tools stay active after each layer instead of returning to Move (tldraw, Excalidraw). */
  toolLocked: boolean
  setToolLocked: (locked: boolean) => void
  pageId: string | null
  /** Selected node ids, in selection order. */
  selection: readonly string[]
  /** The primary selection (last selected), for single-node UI. */
  selectedId: string | null
  toasts: ToastItem[]
  /**
   * Shift+R: rulers on the top and left edges of the canvas (research 20 §1). A view preference,
   * not a document change: no undo, remembered per browser.
   */
  rulers: boolean
  toggleRulers: () => void
  /**
   * Shift+G "Layout guides": shows or hides layout grids and ruler guides together (Figma help,
   * "Create layout grids"). Hidden ones still snap. Remembered per browser, like the rulers.
   */
  layoutGuides: boolean
  toggleLayoutGuides: () => void
  /**
   * The selected ruler guide (research 20 §2.1): one at a time, and selecting it clears the layer
   * selection (open-pencil GuideOverlayState.selected). UI state, not undoable.
   */
  guide: { ownerId: string; guideId: string } | null
  setGuide: (guide: { ownerId: string; guideId: string } | null) => void
  /** Name of the create/delete action in flight; buttons show busy and ignore repeats. */
  busy: string | null
  setBusy: (name: string | null) => void
  select: (id: string | null) => void
  setSelection: (ids: readonly string[]) => void
  setPage: (id: string | null) => void
  toast: (notice: Notice) => void
  dismiss: (id: string) => void
}

let toastSeq = 0
const TOAST_MS = 4000
const MAX_TOASTS = 4

/** View preferences kept per browser (localStorage can be missing or throw: private windows). */
const RULERS_KEY = 'canvas-studio:rulers'
const LAYOUT_GUIDES_KEY = 'canvas-studio:layout-guides'
function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}
function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {}
}

export const useUi = create<UiState>((set, get) => ({
  tool: 'select',
  setTool: (tool) => set({ tool }),
  toolLocked: false,
  setToolLocked: (toolLocked) => set({ toolLocked }),
  pageId: null,
  selection: [],
  selectedId: null,
  toasts: [],
  rulers: readFlag(RULERS_KEY, false),
  toggleRulers: () => {
    const rulers = !get().rulers
    writeFlag(RULERS_KEY, rulers)
    set({ rulers })
  },
  layoutGuides: readFlag(LAYOUT_GUIDES_KEY, true),
  toggleLayoutGuides: () => {
    const layoutGuides = !get().layoutGuides
    writeFlag(LAYOUT_GUIDES_KEY, layoutGuides)
    set({ layoutGuides })
  },
  busy: null,
  setBusy: (busy) => set({ busy }),
  select: (id) =>
    set({ selection: id ? [id] : [], selectedId: id, ...(id ? { guide: null } : {}) }),
  setSelection: (ids) => {
    const unique = [...new Set(ids)]
    const current = get().selection
    if (unique.length > 0 && get().guide) set({ guide: null })
    if (unique.length === current.length && unique.every((id, i) => id === current[i])) return
    set({ selection: unique, selectedId: unique.at(-1) ?? null })
  },
  guide: null,
  setGuide: (guide) => set(guide ? { guide, selection: [], selectedId: null } : { guide: null }),
  setPage: (id) => set({ pageId: id, selection: [], selectedId: null, guide: null }),
  toast: (notice) => {
    const id = `t${++toastSeq}`
    // Identical messages replace each other instead of stacking.
    const rest = get().toasts.filter((t) => t.message !== notice.message)
    set({ toasts: [...rest, { id, ...notice }].slice(-MAX_TOASTS) })
    if (notice.level === 'info') setTimeout(() => get().dismiss(id), TOAST_MS)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}))

export interface Services {
  store: DocStore
  connection: Connection
  /** The canvas camera; lives outside React so panning never re-renders. */
  camera: CameraStore
  /** The canvas viewport size in CSS px, kept current by the canvas. */
  viewport: { width: number; height: number }
  /** Live frames' renderers, for hit-testing and measuring inside frames. */
  frames: FrameRegistry
  /** Arrow-key nudges (one undo step per run). */
  nudge: Nudger
  /** Inline text editing (PLAN 2f): one session at a time, one undo step per session. */
  textEdit: TextEditing
}

export function createServices(): Services {
  const store = new DocStore()
  const connection = new Connection(store, (notice) => useUi.getState().toast(notice))
  return withNudger({
    store,
    connection,
    camera: new CameraStore(),
    viewport: { width: 0, height: 0 },
    frames: new FrameRegistry(),
    nudge: null as unknown as Nudger,
    textEdit: null as unknown as TextEditing,
  })
}

/** The nudger and text editing need the finished services object. */
export function withNudger(services: Services): Services {
  services.nudge = new Nudger(services)
  services.textEdit = new TextEditing(services)
  return services
}

/** Zoom as a whole percentage, for the zoom readout. */
export function useZoomPercent(): number {
  const { camera } = useServices()
  return useSyncExternalStore(camera.subscribe, () => Math.round(camera.camera.zoom * 100))
}

export const ServicesContext = createContext<Services | null>(null)

export function useServices(): Services {
  const services = useContext(ServicesContext)
  if (!services) throw new Error('ServicesContext missing')
  return services
}

export function useConnectionState(): ConnectionState {
  const { connection } = useServices()
  return useSyncExternalStore(connection.subscribe, connection.getState)
}

/** Re-renders on any document change; use for lists. */
export function useDocVersion(): number {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribe, () => store.version)
}

/** Re-renders only when this node changes. */
export function useNode(id: string | null): CanvasNode | undefined {
  const { store } = useServices()
  return useSyncExternalStore(
    (listener) => (id ? store.subscribeNode(id, listener) : () => {}),
    () => (id ? store.get(id) : undefined),
  )
}

/*
 * Render code must read the document ONLY through these hooks. The React Compiler memoizes
 * render-time computations by their inputs; a direct `store.get()` in render looks constant to
 * it and goes stale. Each hook returns an immutable snapshot that changes identity on update.
 */

export function useRootIds(): readonly string[] {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribe, () => store.doc.rootIds)
}

export function useReady(): boolean {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribe, () => store.ready)
}

export function useProject() {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribe, () => store.project)
}

export function useHistory(): HistoryState {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribe, () => store.history)
}

/** Plain-language message for a failed command; says what happened and what to do. */
export function describeFailure(error: unknown): string {
  const code = error instanceof CommandFailed ? error.code : 'internal'
  const detail = error instanceof Error ? error.message : ''
  switch (code) {
    case 'offline':
      return "You're offline, so this wasn't saved. It will work again once the server is back."
    case 'timeout':
      return "The server didn't answer in time. Try again."
    case 'conflict':
      return 'This changed somewhere else at the same moment, so your change was not applied. Try again.'
    case 'not_found':
      return 'That item no longer exists. It may have been deleted.'
    case 'bad_parent':
    case 'bad_anchor':
    case 'cycle':
      return "That move isn't possible here."
    case 'invalid_input':
    case 'invalid':
      return `That value isn't allowed: ${
        detail
          .replace(/^.*?: /s, '')
          .split('\n')[0]
          ?.replace(/^✖\s*/, '') ?? ''
      }`
    default:
      return 'Something went wrong on the server. Check the server log, then try again.'
  }
}

/** Run a command and surface failures as a toast. Resolves to undefined on failure. */
export function useRun() {
  const { connection } = useServices()
  const toast = useUi((s) => s.toast)
  return async <T>(command: string, input?: unknown): Promise<T | undefined> => {
    try {
      return await connection.run<T>(command, input)
    } catch (error) {
      toast({
        level: error instanceof CommandFailed && error.code === 'offline' ? 'info' : 'error',
        message: describeFailure(error),
      })
      return undefined
    }
  }
}

/** Run a command; reject with a readable Error (for fields that restore their draft on failure). */
export function useCommit() {
  const { connection } = useServices()
  return async (command: string, input: unknown): Promise<void> => {
    try {
      await connection.run(command, input)
    } catch (error) {
      throw new Error(describeFailure(error))
    }
  }
}
