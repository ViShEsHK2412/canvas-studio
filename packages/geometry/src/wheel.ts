/*
 * Wheel and pinch navigation.
 *
 * Adapted from open-pencil (packages/vue/src/shared/input/wheel.ts), MIT License,
 * Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors.
 * The constants reproduce Figma's behaviour as open-pencil measured it on Figma desktop 126.
 *
 * Every event pans twice its delta, at most 120 px. Ctrl+wheel, which is how Chromium reports a
 * touchpad pinch (deltaY = -100 ln scale), zooms by 2^(-deltaY / 50); a mouse wheel zoom
 * (Meta+wheel, or Ctrl with a wheel notch) zooms by e^(-0.005 deltaY).
 */

const WHEEL_DELTA_LINE = 1
const WHEEL_DELTA_PAGE = 2

const PAN_SCALE = 2
const MAX_PAN_PER_EVENT = 120
const PINCH_ZOOM_PER_DELTA = Math.LN2 / 50
const WHEEL_ZOOM_PER_DELTA = 0.005
const MAX_ZOOM_STEP = Math.log(10)

/*
 * One wheel tick is 120 legacy wheelDelta units. Figma moves 8 units per notch and multiplies the
 * step by 2.5 for each notch that follows within 50 ms in the same direction, up to 120 units, or
 * 40 while zooming, so a slow turn moves 16 px and a fast spin speeds up.
 */
const WHEEL_NOTCH = 120
const MIN_WHEEL_NOTCH = 99
const NOTCH_STEP = 8
const NOTCH_ACCELERATION = 2.5
const NOTCH_ACCELERATION_WINDOW_MS = 50
const MAX_NOTCH_PAN = 120
const MAX_NOTCH_ZOOM = 40

export interface WheelInput {
  deltaX: number
  deltaY: number
  deltaMode: number
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  timeStamp: number
  wheelDeltaX?: number
  wheelDeltaY?: number
}

export type WheelPlatform = 'mac' | 'windows' | 'webkitgtk' | 'other'
export type WheelStep = { kind: 'pan'; dx: number; dy: number } | { kind: 'zoom'; scale: number }
type Delta = { dx: number; dy: number }

export function detectWheelPlatform(platform: string, userAgent: string): WheelPlatform {
  if (/Mac|iPhone|iPad|iPod/.test(platform)) return 'mac'
  if (/Win/.test(platform)) return 'windows'
  if (
    /Linux/.test(platform) &&
    /AppleWebKit\//.test(userAgent) &&
    !/Chrom(?:e|ium)\//.test(userAgent)
  ) {
    return 'webkitgtk'
  }
  return 'other'
}

function normalized(event: WheelInput): Delta {
  let { deltaX, deltaY } = event
  if (event.deltaMode === WHEEL_DELTA_LINE) {
    deltaX *= 40
    deltaY *= 40
  } else if (event.deltaMode === WHEEL_DELTA_PAGE) {
    deltaX *= 800
    deltaY *= 800
  }
  return { dx: deltaX, dy: deltaY }
}

export const isWheelZoom = (event: Pick<WheelInput, 'ctrlKey' | 'metaKey'>) =>
  event.ctrlKey || event.metaKey

function shiftToHorizontal(delta: Delta, shiftKey: boolean): Delta {
  if (!shiftKey || Math.abs(delta.dx) >= Math.abs(delta.dy)) return delta
  return { dx: delta.dy, dy: 0 }
}

function capLength(delta: Delta, max: number): Delta {
  const length = Math.hypot(delta.dx, delta.dy)
  if (length <= max) return delta
  return { dx: (delta.dx * max) / length, dy: (delta.dy * max) / length }
}

/** Whole wheel notches in deltaY's direction, when this Windows event is a mouse wheel notch. */
function windowsNotches(event: WheelInput): Delta | null {
  if (!Number.isInteger(event.deltaX) || !Number.isInteger(event.deltaY)) return null
  const notches =
    event.wheelDeltaX !== undefined && event.wheelDeltaY !== undefined
      ? { dx: -event.wheelDeltaX, dy: -event.wheelDeltaY }
      : normalized(event)
  if (Math.abs(notches.dx) < MIN_WHEEL_NOTCH && Math.abs(notches.dy) < MIN_WHEEL_NOTCH) return null
  return { dx: notches.dx / WHEEL_NOTCH, dy: notches.dy / WHEEL_NOTCH }
}

/** WebKitGTK exposes wheel ticks separately from pixel distance, including fractional ticks. */
function webkitGtkNotches(event: WheelInput): Delta | null {
  const x = event.wheelDeltaX ?? 0
  const y = event.wheelDeltaY ?? 0
  if (!x && !y) return null
  return { dx: -x / WHEEL_NOTCH, dy: -y / WHEEL_NOTCH }
}

/**
 * Chromium and Firefox on Linux report a Ctrl+wheel notch as whole pixels or lines and count it in
 * wheelDelta, 120 per notch. A Chromium pinch is never a whole number of pixels, even when a busy
 * page merges its updates into one large event.
 */
function ctrlWheelNotches(event: WheelInput): Delta | null {
  const lines = event.deltaMode === WHEEL_DELTA_LINE || event.deltaMode === WHEEL_DELTA_PAGE
  if (!lines && (!Number.isInteger(event.deltaX) || !Number.isInteger(event.deltaY))) return null
  const x = event.wheelDeltaX ?? 0
  const y = event.wheelDeltaY ?? 0
  if (x || y) return { dx: -x / WHEEL_NOTCH, dy: -y / WHEEL_NOTCH }
  return { dx: Math.sign(event.deltaX), dy: Math.sign(event.deltaY) }
}

function zoomStepFor(delta: number, perDelta: number): WheelStep {
  const exponent = Math.max(-MAX_ZOOM_STEP, Math.min(MAX_ZOOM_STEP, -delta * perDelta))
  return { kind: 'zoom', scale: Math.exp(exponent) }
}

/**
 * Turns wheel events into pan and zoom steps. Keeps the last mouse-wheel notch so a fast spin
 * accelerates, so each canvas needs its own instance.
 */
export function createWheelSteps(platform: WheelPlatform, zoomSpeed: () => number = () => 1) {
  let last = { time: Number.NEGATIVE_INFINITY, signX: 0, signY: 0, step: 0 }

  function notchStep(event: WheelInput, notches: Delta, zoom: boolean): Delta {
    const time = event.timeStamp
    const signX = Math.sign(notches.dx)
    const signY = Math.sign(notches.dy)
    const accelerates =
      time - last.time < NOTCH_ACCELERATION_WINDOW_MS &&
      signX === last.signX &&
      signY === last.signY
    const step = accelerates ? Math.min(last.step * NOTCH_ACCELERATION, MAX_NOTCH_PAN) : NOTCH_STEP
    last = { time, signX, signY, step }
    return capLength(
      { dx: notches.dx * step, dy: notches.dy * step },
      zoom ? MAX_NOTCH_ZOOM : MAX_NOTCH_PAN,
    )
  }

  return function wheelStep(event: WheelInput): WheelStep {
    const zoom = isWheelZoom(event)
    let notches: Delta | null = null
    if (platform === 'windows') notches = windowsNotches(event)
    else if (platform === 'webkitgtk' && zoom) notches = webkitGtkNotches(event)
    else if (platform === 'other' && event.ctrlKey) notches = ctrlWheelNotches(event)
    const delta = notches ? notchStep(event, notches, zoom) : normalized(event)

    if (zoom) {
      const perDelta = event.ctrlKey && !notches ? PINCH_ZOOM_PER_DELTA : WHEEL_ZOOM_PER_DELTA
      return zoomStepFor(delta.dy, perDelta * zoomSpeed())
    }
    const panned = shiftToHorizontal(delta, event.shiftKey)
    const { dx, dy } = capLength(
      { dx: panned.dx * PAN_SCALE, dy: panned.dy * PAN_SCALE },
      MAX_PAN_PER_EVENT,
    )
    return { kind: 'pan', dx, dy }
  }
}
