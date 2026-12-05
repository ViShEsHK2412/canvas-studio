import { fitRect, pan } from '@canvas/geometry'
import type { CanvasNode, Paint, Stroke } from '@canvas/schema'
import { create } from 'zustand'
import {
  FIT_SELECTION_MAX_ZOOM,
  FIT_SELECTION_PADDING,
  frameRect,
  pageFrames,
} from '../canvas/cameraActions.ts'
import { editable } from '../canvas/structure.ts'
import { type Services, useUi } from '../state/app.ts'
import { announce } from './announce.tsx'
import { editorFor } from './inspector/edit.ts'

/**
 * Figma keys that only needed wiring to features we already have (research 19, "wiring only").
 * Each names its Figma action; keys live in the registry (shortcuts.ts).
 */

const get = (services: Services) => (id: string) => services.store.get(id)
const visible = (n: CanvasNode | undefined): n is CanvasNode => !!n && !n.hidden && !n.locked

/** Figma Enter: select every child of the selection (visible, unlocked), not just the first. */
export function childrenOf(services: Services, ids: readonly string[]): string[] {
  const lookup = get(services)
  return ids.flatMap((id) => (lookup(id)?.children ?? []).filter((c) => visible(lookup(c))))
}

/**
 * Figma "Select inverse" (Ctrl+Shift+A): the selection's siblings that aren't selected; with
 * nothing selected, every frame on the page.
 */
export function selectInverse(services: Services, pageId: string | null): void {
  const ui = useUi.getState()
  const lookup = get(services)
  const parents = new Set(
    ui.selection.length ? ui.selection.map((id) => lookup(id)?.parentId ?? null) : [pageId],
  )
  const next = [...parents].flatMap((parentId) =>
    (parentId ? (lookup(parentId)?.children ?? []) : []).filter(
      (id) => !ui.selection.includes(id) && visible(lookup(id)),
    ),
  )
  ui.setSelection(next)
}

/**
 * Figma opacity digits: 1 → 10% … 9 → 90%, 0 → 100%; two digits typed quickly set an exact value
 * ("5" "5" → 55%, "0" "0" → 0%).
 */
const DIGIT_WINDOW_MS = 500
let lastDigit: { digit: number; at: number } | null = null

export function opacityFromDigits(digit: number, now: number): number {
  const previous = lastDigit && now - lastDigit.at < DIGIT_WINDOW_MS ? lastDigit.digit : null
  lastDigit = previous === null ? { digit, at: now } : null
  if (previous !== null) return (previous * 10 + digit) / 100
  return digit === 0 ? 1 : digit / 10
}

export function setOpacityDigit(
  services: Services,
  digit: number,
  now = performance.now(),
): boolean {
  const ids = editable(get(services), useUi.getState().selection)
  if (ids.length === 0) return false
  const opacity = opacityFromDigits(digit, now)
  void editorFor(services)
    .commit(
      (n) =>
        ids.includes(n.id)
          ? opacity === 1
            ? n.opacity === undefined
              ? null
              : { unset: ['opacity'] }
            : { set: { opacity } }
          : null,
      'opacity',
    )
    .catch(() => {})
  announce(`Opacity ${Math.round(opacity * 100)}%`)
  return true
}

/** A stroke made from a solid fill, keeping the layer's stroke width if it had one. */
const strokeFrom = (paint: Extract<Paint, { type: 'solid' }>, width: number): Stroke => ({
  color: paint.color,
  opacity: paint.opacity ?? 1,
  width,
  align: 'inside',
  visible: paint.visible ?? true,
})

/**
 * Figma "Swap fill and stroke" (Shift+X). Strokes are solid colours here, so a layer whose fills
 * include a gradient or image is left as it is.
 */
export function swapFillStroke(services: Services): boolean {
  if (!editable(get(services), useUi.getState().selection).length) return false
  void editorFor(services)
    .commit((n) => {
      if (n.type === 'page' || n.type === 'text') return null
      const fills = n.fills ?? []
      const strokes = n.strokes ?? []
      if (fills.length === 0 && strokes.length === 0) return null
      if (fills.some((f) => f.type !== 'solid')) return null
      const width = strokes[0]?.width ?? 1
      return {
        set: {
          fills: strokes.map((s) => ({
            type: 'solid' as const,
            color: s.color,
            opacity: s.opacity ?? 1,
            visible: s.visible ?? true,
          })),
          strokes: fills.map((f) => strokeFrom(f as Extract<Paint, { type: 'solid' }>, width)),
        },
      }
    }, 'fill and stroke')
    .catch(() => {})
  return true
}

/** Figma "Remove fill" (Alt+/) and "Remove stroke" (Shift+/). */
export function removePaints(services: Services, key: 'fills' | 'strokes'): boolean {
  if (!editable(get(services), useUi.getState().selection).length) return false
  void editorFor(services)
    .commit(
      (n) => (n.type !== 'page' && (n[key]?.length ?? 0) > 0 ? { set: { [key]: [] } } : null),
      key === 'fills' ? 'fill' : 'stroke',
    )
    .catch(() => {})
  return true
}

/**
 * Figma N / Shift+N: select the next / previous frame on the page (layers order) and zoom to it.
 */
export function stepFrame(services: Services, pageId: string | null, dir: 1 | -1): void {
  const frames = pageFrames(services, pageId).filter((f) => !f.hidden)
  if (frames.length === 0) return
  const current = useUi.getState().selection
  const at = frames.findIndex((f) => current.includes(f.id))
  const index =
    at < 0 ? (dir > 0 ? 0 : frames.length - 1) : (at + dir + frames.length) % frames.length
  const frame = frames[index] as CanvasNode
  useUi.getState().setSelection([frame.id])
  services.camera.set(
    fitRect(services.viewport, frameRect(frame), FIT_SELECTION_PADDING, FIT_SELECTION_MAX_ZOOM),
  )
  announce(frame.name)
}

/** Figma Page Down / Page Up: the next / previous page. */
export function stepPage(services: Services, pageId: string | null, dir: 1 | -1): void {
  const pages = services.store.doc.rootIds
  if (pages.length < 2) return
  const at = pageId ? pages.indexOf(pageId) : -1
  const next = pages[Math.min(pages.length - 1, Math.max(0, at + dir))]
  if (!next || next === pageId) return
  useUi.getState().setPage(next)
  announce(services.store.get(next)?.name ?? 'Page')
}

/** Arrows with nothing selected pan the canvas (Figma); Shift pans further. */
export const PAN_SMALL = 40
export const PAN_BIG = 200
export function panBy(services: Services, dx: number, dy: number, big: boolean): void {
  const step = big ? PAN_BIG : PAN_SMALL
  services.camera.set(pan(services.camera.camera, -dx * step, -dy * step))
}

/** Ctrl+R (Figma Rename): the layers panel starts renaming this layer. */
export const useRenameRequest = create<{ id: string | null; request: (id: string | null) => void }>(
  (set) => ({ id: null, request: (id) => set({ id }) }),
)

/** Alt+1 / Alt+8 (Figma): move focus to the layers panel / the properties panel. */
export function focusPanel(which: 'layers' | 'properties'): boolean {
  const target =
    which === 'layers'
      ? (document.querySelector<HTMLElement>('[role="tree"][aria-label="Layers"] [tabindex="0"]') ??
        document.querySelector<HTMLElement>('[role="tree"][aria-label="Layers"]'))
      : document.querySelector<HTMLElement>(
          'aside[aria-label="Properties"] :is(input, button, [tabindex="0"]):not(:disabled)',
        )
  if (!target) return false
  target.focus()
  return true
}
