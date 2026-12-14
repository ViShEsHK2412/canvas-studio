/** A page loaded, changed or used this long after every other one is taken to have started a hang. */
export const ALONE_MS = 2000

export interface Suspect {
  id: string
  /** When it was last loaded, changed or used (performance.now()). */
  touchedAt: number
}

/**
 * Every object page shares one renderer, so when it stops answering any running page may be the
 * cause. Pages started after `since` (the renderer's last answer plus one ping) were queued behind
 * the hang and are cleared. Of the rest, blame one only when that is clear: the only one, or the
 * one touched well after all the others. Otherwise null: run them again one at a time.
 */
export function blame(suspects: Suspect[], since: number): string | null {
  const [first, second] = suspects
    .filter((s) => s.touchedAt <= since)
    .sort((a, b) => b.touchedAt - a.touchedAt)
  if (!first) return null
  if (!second || first.touchedAt - second.touchedAt > ALONE_MS) return first.id
  return null
}
