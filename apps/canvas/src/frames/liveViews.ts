// Lifted from Design Studio (https://github.com/itspatmorgan/design-studio),
// src/platform/modules/canvas/liveViews.ts at commit c414168, MIT licence (see THIRD_PARTY_NOTICES.md).
// Unchanged except for this header and formatting.

// Which views on a canvas stay live (mounted). A view mounts when it comes near the viewport;
// past MAX_LIVE the ones seen longest ago unmount, so memory stays bounded however large the
// canvas is. An unmounted view keeps its sized frame, so nothing moves.

export const MAX_LIVE = 30
// What a device keeps live: a number of views, their total page area (laid-out width × height, in CSS pixels), and
// whether a view waits for a tap before it goes live (otherwise anything on screen does).
export type LiveBudget = { count: number; area: number; tap: boolean }
export const DESKTOP_BUDGET: LiveBudget = { count: MAX_LIVE, area: Infinity, tap: false }
// A phone or tablet keeps far less. Each live view is a whole page in a frame, and a mobile browser that runs out of
// memory kills the tab ("A problem repeatedly occurred"). Area counts as well as number: one full-length page drawn
// at desktop width can be ten screens tall. About four desktop screens' worth; one view always fits, however large.
// And only what someone taps goes live (selects, on the canvas). The rest show their name and "Tap to load", so
// opening a canvas of full-length pages costs nothing.
export const MOBILE_BUDGET: LiveBudget = { count: 2, area: 4 * 1440 * 1000, tap: true }
/** Whether a view goes live on this device: anything on screen, or on a phone, the one tapped. */
export const inFocus = (selected: boolean, budget: LiveBudget) => !budget.tap || selected
const MOBILE = '(pointer: coarse), (max-width: 767px)'
/** What this device keeps live at once. */
export const liveBudget = (): LiveBudget =>
  typeof matchMedia === 'function' && matchMedia(MOBILE).matches ? MOBILE_BUDGET : DESKTOP_BUDGET
/** Whether one more view of `area` fits beside the live ones (`live` maps each to its area). An empty canvas always
 * takes one. */
export function fits(live: Map<string, number>, area: number, budget: LiveBudget) {
  if (!live.size) return true
  let used = 0
  for (const a of live.values()) used += a
  return live.size < budget.count && used + area <= budget.area
}
// Never unmount a view seen this recently (panning back and forth doesn't thrash).
const EVICT_GRACE_MS = 5000
// How often the canvas checks for views to unmount.
export const SWEEP_INTERVAL_MS = 3000
// New views go live at most this often: several heavy views mounting in one frame freeze panning.
export const MOUNT_INTERVAL_MS = 150

// admit(now): true for at most one new view per interval; the rest wait as placeholders.
export function createMountGate(intervalMs = MOUNT_INTERVAL_MS) {
  let last = -Infinity
  return (now: number) => {
    if (now - last < intervalMs) return false
    last = now
    return true
  }
}

// The ids to unmount: views no longer on the canvas, and the least recently seen ones beyond the budget, counting the
// visible views still waiting to go live. `lastSeen` maps each live view to when it was last visible; `areas` gives each
// view's page area (missing counts as 0).
export function pickEvictions({
  lastSeen,
  visible,
  onCanvas,
  now,
  budget = DESKTOP_BUDGET,
  areas = new Map(),
}: {
  lastSeen: Map<string, number>
  visible: Set<string>
  onCanvas: Set<string>
  now: number
  budget?: LiveBudget
  areas?: Map<string, number>
}): string[] {
  const gone = [...lastSeen.keys()].filter((id) => !onCanvas.has(id))
  const area = (id: string) => areas.get(id) ?? 0
  const kept = [...lastSeen.keys()].filter((id) => onCanvas.has(id))
  const waiting = [...visible].filter((id) => !lastSeen.has(id))
  let count = kept.length + waiting.length - budget.count
  let over =
    kept.reduce((sum, id) => sum + area(id), 0) +
    waiting.reduce((sum, id) => sum + area(id), 0) -
    budget.area
  if (count <= 0 && over <= 0) return gone
  const oldest = [...lastSeen.entries()]
    .filter(([id, seen]) => onCanvas.has(id) && !visible.has(id) && now - seen >= EVICT_GRACE_MS)
    .sort((a, b) => a[1] - b[1])
  const evicted: string[] = []
  for (const [id] of oldest) {
    if (count <= 0 && over <= 0) break
    evicted.push(id)
    count -= 1
    over -= area(id)
  }
  return [...gone, ...evicted]
}
