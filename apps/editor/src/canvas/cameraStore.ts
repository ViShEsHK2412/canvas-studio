import type { Camera } from '@canvas/geometry'

/** How long after the last camera change before frames re-raster sharply (FEEL.md: 150 ms). */
export const SETTLE_MS = 150

/**
 * Camera state lives outside React; the world element is styled directly on every change so
 * panning never re-renders components.
 *
 *   settled ──change──▶ moving ──150ms without change──▶ settled
 */
export class CameraStore {
  camera: Camera = { x: 0, y: 0, zoom: 1 }
  moving = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly saved = new Map<string, Camera>()

  set(camera: Camera): void {
    if (
      camera.x === this.camera.x &&
      camera.y === this.camera.y &&
      camera.zoom === this.camera.zoom
    ) {
      return
    }
    this.camera = camera
    this.moving = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.moving = false
      this.notify()
    }, SETTLE_MS)
    this.notify()
  }

  /** Jump without the moving phase (page switch, initial fit). */
  jump(camera: Camera): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.camera = camera
    this.moving = false
    this.notify()
  }

  /** Each page remembers where you were looking. */
  remember(pageId: string): void {
    this.saved.set(pageId, this.camera)
  }

  recall(pageId: string): Camera | undefined {
    return this.saved.get(pageId)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.camera

  private notify(): void {
    for (const l of this.listeners) l()
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    this.listeners.clear()
  }
}
