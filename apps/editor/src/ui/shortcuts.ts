import { useEffect } from 'react'
import { createFrame, deleteNode, duplicateFrame, undoRedo } from '../state/actions.ts'
import { useServices, useUi } from '../state/app.ts'

const NON_TEXT_INPUTS = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
])

type TargetLike = {
  tagName?: unknown
  isContentEditable?: boolean
  type?: string
  closest?: (selector: string) => unknown
} | null

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as TargetLike
  if (!el || typeof el.tagName !== 'string') return false
  if (el.isContentEditable) return true
  const tag = el.tagName.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has(el.type ?? 'text')
}

/**
 * Single-key shortcuts (F, Delete) fire only when focus is on the page itself or inside the canvas
 * (WCAG 2.1.4): never while a button, list or panel control has focus.
 */
export function isShortcutSurface(target: EventTarget | null): boolean {
  const el = target as TargetLike
  if (!el || typeof el.tagName !== 'string') return true
  const tag = el.tagName.toUpperCase()
  if (tag === 'BODY' || tag === 'HTML') return true
  return !!el.closest?.('[data-shortcut-scope]')
}

export type ShortcutAction = 'undo' | 'redo' | 'newFrame' | 'delete' | 'deselect' | 'duplicate'

/** Layout-independent (event.code) matching. Typing in a field never triggers shortcuts. */
export function matchShortcut(
  e: Pick<
    KeyboardEvent,
    'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'target'
  >,
): ShortcutAction | null {
  const mod = e.ctrlKey || e.metaKey
  if (isTypingTarget(e.target)) return null
  if (mod && !e.altKey && e.code === 'KeyZ') return e.shiftKey ? 'redo' : 'undo'
  if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyY') return 'redo'
  if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyD') return 'duplicate'
  if (mod || e.altKey) return null
  if (e.code === 'Escape') return 'deselect'
  if (!isShortcutSurface(e.target)) return null
  if (e.code === 'KeyF' && !e.shiftKey && !e.repeat) return 'newFrame'
  if ((e.code === 'Delete' || e.code === 'Backspace') && !e.repeat) return 'delete'
  return null
}

export function useShortcuts(pageId: string | null) {
  const services = useServices()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = matchShortcut(e)
      if (!action) return
      // Mid-drag, history and structure must not change under the gesture (Escape cancels it).
      if (action !== 'deselect' && services.store.gestureActive) {
        e.preventDefault()
        return
      }
      const ui = useUi.getState()
      switch (action) {
        case 'undo':
        case 'redo':
          e.preventDefault()
          undoRedo(services, action)
          return
        case 'newFrame':
          e.preventDefault()
          createFrame(services, pageId)
          return
        case 'delete': {
          const id = ui.selectedId
          const node = id ? services.store.get(id) : undefined
          if (!id || !node || node.type === 'page') return
          e.preventDefault()
          deleteNode(services, id)
          return
        }
        case 'duplicate': {
          e.preventDefault()
          const id = ui.selectedId
          if (id) duplicateFrame(services, id)
          return
        }
        case 'deselect':
          if (ui.selectedId) ui.select(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [services, pageId])
}
