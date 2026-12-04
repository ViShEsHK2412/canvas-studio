import { describe, expect, it } from 'vitest'
import {
  type Camera,
  clampZoom,
  computeLod,
  createWheelSteps,
  EMPTY_LOD,
  fitRect,
  MAX_ZOOM,
  MIN_ZOOM,
  rasterScale,
  screenToWorld,
  tierOf,
  worldToScreen,
  zoomAt,
  zoomStep,
} from './index.ts'

const cam: Camera = { x: 100, y: 50, zoom: 2 }
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9)

describe('camera', () => {
  it('world and screen conversions are inverses', () => {
    const p = { x: 37.5, y: -12 }
    const back = screenToWorld(cam, worldToScreen(cam, p))
    close(back.x, p.x)
    close(back.y, p.y)
  })

  it('zoomAt keeps the point under the cursor fixed and clamps', () => {
    const cursor = { x: 300, y: 200 }
    const before = screenToWorld(cam, cursor)
    const after = screenToWorld(zoomAt(cam, 3.7, cursor), cursor)
    close(after.x, before.x)
    close(after.y, before.y)
    expect(zoomAt(cam, 1e9, cursor).zoom).toBe(MAX_ZOOM)
    expect(zoomAt(cam, 1e-9, cursor).zoom).toBe(MIN_ZOOM)
    expect(clampZoom(Number.NaN)).toBeNaN()
  })

  it('keyboard zoom steps land on powers of two from any start', () => {
    const c = { x: 0, y: 0 }
    expect(zoomStep({ ...cam, zoom: 1 }, 1, c).zoom).toBe(2)
    expect(zoomStep({ ...cam, zoom: 1 }, -1, c).zoom).toBe(0.5)
    expect(zoomStep({ ...cam, zoom: 1.3 }, 1, c).zoom).toBe(2)
    expect(zoomStep({ ...cam, zoom: 1.3 }, -1, c).zoom).toBe(1)
    expect(zoomStep({ ...cam, zoom: 64 }, 1, c).zoom).toBe(64)
    expect(zoomStep({ ...cam, zoom: 0.03 }, -1, c).zoom).toBe(MIN_ZOOM)
  })

  it('fitRect centers the rect with padding and respects maxZoom', () => {
    const fit = fitRect({ width: 1000, height: 800 }, { x: 0, y: 0, width: 1440, height: 900 }, 40)
    const center = worldToScreen(fit, { x: 720, y: 450 })
    close(center.x, 500)
    close(center.y, 400)
    expect(fit.zoom).toBeCloseTo(920 / 1440)
    expect(
      fitRect({ width: 1000, height: 800 }, { x: 0, y: 0, width: 10, height: 10 }, 56, 16).zoom,
    ).toBe(16)
    expect(
      Number.isFinite(
        fitRect({ width: 0, height: 0 }, { x: 0, y: 0, width: 0, height: 0 }, 40).zoom,
      ),
    ).toBe(true)
  })

  it('raster scale is an integer >= 1', () => {
    expect([0.1, 1, 1.01, 2, 2.5, 100].map(rasterScale)).toEqual([1, 1, 2, 2, 3, 16])
  })
})

describe('wheel', () => {
  const ev = (o: Partial<Parameters<ReturnType<typeof createWheelSteps>>[0]>) => ({
    deltaX: 0,
    deltaY: 0,
    deltaMode: 0,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    timeStamp: 0,
    ...o,
  })

  it('trackpad scroll pans 2x, capped at 120px', () => {
    const step = createWheelSteps('windows')
    expect(step(ev({ deltaX: 3.5, deltaY: 10.25 }))).toEqual({ kind: 'pan', dx: 7, dy: 20.5 })
    const big = step(ev({ deltaY: 500.5 }))
    expect(big.kind === 'pan' && Math.hypot(big.dx, big.dy)).toBeCloseTo(120)
  })

  it('pinch (ctrl + fractional delta) zooms by 2^(-dy/50)', () => {
    const step = createWheelSteps('windows')
    const s = step(ev({ ctrlKey: true, deltaY: -25.5 }))
    expect(s.kind === 'zoom' && s.scale).toBeCloseTo(2 ** (25.5 / 50))
  })

  it('a Windows mouse wheel notch accelerates within 50ms and caps', () => {
    const step = createWheelSteps('windows')
    const notch = (t: number) =>
      step(ev({ deltaY: 100, wheelDeltaX: 0, wheelDeltaY: -120, timeStamp: t }))
    const steps = [0, 20, 40, 60, 80, 500].map((t) => {
      const s = notch(t)
      return s.kind === 'pan' ? s.dy : 0
    })
    expect(steps).toEqual([16, 40, 100, 240, 240, 16].map((v) => Math.min(v, 120)))
  })

  it('shift turns vertical scrolling horizontal; mouse-wheel zoom uses its own rate', () => {
    const step = createWheelSteps('mac')
    expect(step(ev({ deltaY: 10, shiftKey: true }))).toEqual({ kind: 'pan', dx: 20, dy: 0 })
    const z = step(ev({ metaKey: true, deltaY: 100 }))
    expect(z.kind === 'zoom' && z.scale).toBeCloseTo(Math.exp(-0.5))
  })
})

describe('level of detail', () => {
  const frames = Array.from({ length: 40 }, (_, i) => ({
    id: `f${i}`,
    rect: { x: (i % 10) * 1600, y: Math.floor(i / 10) * 1000, width: 1440, height: 900 },
  }))
  const viewport = { width: 1600, height: 1000 }

  it('only frames big enough on screen and near the viewport go live, capped', () => {
    const zoomedIn = computeLod(frames, { x: 0, y: 0, zoom: 1 }, viewport, EMPTY_LOD)
    expect([...zoomedIn.live]).toContain('f0')
    expect(zoomedIn.live.size).toBeLessThanOrEqual(16)
    const far = computeLod(frames, { x: 0, y: 0, zoom: 0.05 }, viewport, EMPTY_LOD)
    expect(far.live.size).toBe(0)
    const many = computeLod(
      frames,
      { x: 0, y: 0, zoom: 0.2 },
      { width: 4000, height: 3000 },
      EMPTY_LOD,
    )
    expect(many.live.size).toBe(16)
  })

  it('hysteresis keeps a live frame live slightly below the entry width', () => {
    const z = 220 / 1440
    expect(computeLod(frames, { x: 0, y: 0, zoom: z }, viewport, EMPTY_LOD).live.has('f0')).toBe(
      false,
    )
    const was = { live: new Set(['f0']), parked: [] }
    expect(computeLod(frames, { x: 0, y: 0, zoom: z }, viewport, was).live.has('f0')).toBe(true)
  })

  it('frames that stop being live are parked (bounded), deleted frames are forgotten', () => {
    const first = computeLod(frames, { x: 0, y: 0, zoom: 1 }, viewport, EMPTY_LOD)
    const away = computeLod(frames, { x: -100_000, y: 0, zoom: 1 }, viewport, first)
    expect(away.live.size).toBe(0)
    expect(tierOf(away, 'f0')).toBe('parked')
    expect(away.parked.length).toBeLessThanOrEqual(8)
    const gone = computeLod(frames.slice(1), { x: -100_000, y: 0, zoom: 1 }, viewport, away)
    expect(gone.parked).not.toContain('f0')
  })
})
