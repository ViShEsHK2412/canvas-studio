import { frameSize } from '@canvas/codec'
import { fitRect, type Rect, unionRects, zoomStep, zoomTo } from '@canvas/geometry'
import type { CanvasNode } from '@canvas/schema'
import { type Services, useUi } from '../state/app.ts'

/** FEEL.md §1. */
export const FIT_PADDING = 40
export const FIT_SELECTION_PADDING = 56
export const FIT_SELECTION_MAX_ZOOM = 16

export function frameRect(node: CanvasNode): Rect {
  const size = frameSize(node)
  return { x: node.x ?? 0, y: node.y ?? 0, width: size.width, height: size.height }
}

export function pageFrames(services: Services, pageId: string | null): CanvasNode[] {
  const page = pageId ? services.store.get(pageId) : undefined
  return (page?.children ?? [])
    .map((id) => services.store.get(id))
    .filter((n): n is CanvasNode => n?.type === 'frame')
}

/**
 * Camera commands shared by keyboard shortcuts and the zoom menu, so both behave identically.
 * They act on the canvas's viewport (center for keyboard zoom, size for fitting).
 */
export function cameraActions(services: Services) {
  const { camera, viewport } = services
  const center = () => ({ x: viewport.width / 2, y: viewport.height / 2 })
  return {
    zoomIn: () => camera.set(zoomStep(camera.camera, 1, center())),
    zoomOut: () => camera.set(zoomStep(camera.camera, -1, center())),
    zoomTo100: () => camera.set(zoomTo(camera.camera, 1, center())),
    fitAll: () => {
      const bounds = unionRects(pageFrames(services, useUi.getState().pageId).map(frameRect))
      if (bounds) camera.set(fitRect(viewport, bounds, FIT_PADDING))
    },
    fitSelection: () => {
      const id = useUi.getState().selectedId
      const node = id ? services.store.get(id) : undefined
      if (node?.type !== 'frame') return false
      camera.set(fitRect(viewport, frameRect(node), FIT_SELECTION_PADDING, FIT_SELECTION_MAX_ZOOM))
      return true
    },
  }
}
