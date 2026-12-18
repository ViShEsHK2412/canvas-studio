// The user's taste, learned from what they keep (planning 18b step 8). When the user deletes some
// objects of a round and keeps others, that is a choice between variants: it is written down here,
// with the round's prompt, so the next variants can lean towards what survived. Research: designers
// agree little on taste (DesignPref, arXiv 2511.20513), so one user's own choices beat general rules.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

export interface Choice {
  at: string
  round: string
  prompt?: string
  kept: string[]
  deleted: string[]
}

const MAX_SHOWN = 12

export class Taste {
  private file: string
  constructor(file: string) {
    this.file = file
  }

  /** A choice between variants: only when the round still has objects left after the delete. */
  record(c: Omit<Choice, 'at'>) {
    if (!c.kept.length || !c.deleted.length) return
    appendFileSync(this.file, `${JSON.stringify({ at: new Date().toISOString(), ...c })}\n`)
  }

  recent(n = MAX_SHOWN): Choice[] {
    if (!existsSync(this.file)) return []
    const out: Choice[] = []
    for (const line of readFileSync(this.file, 'utf8')
      .split('\n')
      .slice(-n * 2)) {
      try {
        if (line.trim()) out.push(JSON.parse(line))
      } catch {
        // A torn last line from a crash: skip it.
      }
    }
    return out.slice(-n)
  }
}
