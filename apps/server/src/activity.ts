// What the user did in the app, for get_workspace (planning 18b step 6). Only the app's own routes
// record here, so the agent's changes never show up as the user's. tldraw's agent kit sends recent
// user actions with each request for the same reason: the agent and the user edit the same canvas.

export interface UserAction {
  seq: number
  kind:
    | 'created'
    | 'edited'
    | 'deleted'
    | 'restored'
    | 'moved'
    | 'selected'
    | 'picked'
    | 'commented'
  ids: string[]
  /** Files an edit touched, or a short detail (an element's name, a comment count). */
  detail?: string[]
  /** Names at the time, for objects that may be gone by the next look (deleted ones). */
  names?: string[]
}

const KEEP = 200
const MAX_LINES = 15

export class Activity {
  private list: UserAction[] = []
  private seen = 0
  private seq = 0

  add(kind: UserAction['kind'], ids: string[], detail?: string[], names?: string[]) {
    const last = this.list.at(-1)
    // Selection changes arrive on every click: keep only the latest one in a row.
    if (kind === 'selected' && last?.kind === 'selected') this.list.pop()
    this.list.push({
      seq: ++this.seq,
      kind,
      ids: ids.slice(0, 50),
      ...(detail?.length ? { detail } : {}),
      ...(names ? { names: names.slice(0, 50) } : {}),
    })
    if (this.list.length > KEEP) this.list.splice(0, this.list.length - KEEP)
  }

  /**
   * What happened since the last call, as short lines, and move the cursor. Repeats of the same
   * action on the same objects become one line with a count.
   */
  takeSummary(name: (id: string) => string | undefined): string[] {
    const fresh = this.list.filter((a) => a.seq > this.seen)
    this.seen = this.seq
    const lines: { key: string; text: string; n: number }[] = []
    for (const a of fresh) {
      const who = a.ids
        .slice(0, 4)
        .map((id, i) => {
          const n = a.names?.[i] || name(id)
          return n ? `${id} (${n})` : id
        })
        .join(', ')
      const more = a.ids.length > 4 ? ` +${a.ids.length - 4}` : ''
      const what =
        a.kind === 'edited'
          ? `edited ${who}${more}${a.detail ? `: ${a.detail.join(', ')}` : ''}`
          : a.kind === 'picked'
            ? `picked ${a.detail?.[0] ?? 'an element'} in ${who}`
            : a.kind === 'commented'
              ? `sent ${a.detail?.[0] ?? ''} comments`.replace('  ', ' ')
              : a.kind === 'selected'
                ? a.ids.length
                  ? `selected ${who}${more}`
                  : 'cleared the selection'
                : `${a.kind} ${a.ids.length > 1 ? `${a.ids.length} objects: ` : ''}${who}${more}`
      const prev = lines.at(-1)
      if (prev && prev.key === what) prev.n++
      else lines.push({ key: what, text: what, n: 1 })
    }
    const out = lines.map((l) => (l.n > 1 ? `${l.text} ×${l.n}` : l.text))
    return out.length > MAX_LINES
      ? [`${out.length - MAX_LINES} earlier actions not shown`, ...out.slice(-MAX_LINES)]
      : out
  }
}
