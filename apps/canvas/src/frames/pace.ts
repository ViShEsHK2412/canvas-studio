/** The pages of a pool share one renderer. Below this many frames a second it can't keep up with all of them. */
export const LOW_FPS = 45
/** What the other pages drop to then (planning 21, step 1). */
export const BACKGROUND_HZ = 10
/** One slow reading can be a page starting up or a picture being taken. */
const LOW_READINGS = 2
/** With this share of the pages gone, try full speed again. */
const FEWER = 0.75

/**
 * Decides when the pages nobody is looking at run slower. It stays decided while about as many
 * pages are live: slowing them is what makes the readings good, so a good one proves nothing.
 */
export function createPace() {
  let slow = false
  let low = 0
  let size = 0
  return {
    get slow() {
      return slow
    },
    /** A frame rate measured at full speed, with this many pages live. */
    reading(fps: number, live: number) {
      if (slow) return
      low = live > 1 && fps < LOW_FPS ? low + 1 : 0
      if (low < LOW_READINGS) return
      slow = true
      size = live
    },
    /** How many pages are live now. */
    live(count: number) {
      if (slow && count > 1 && count >= size * FEWER) return
      if (slow) low = 0
      slow = false
    },
  }
}
