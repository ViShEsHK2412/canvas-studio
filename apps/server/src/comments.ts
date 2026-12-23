// Comments (roadmap Phase 5): a numbered batch of comments, each pinned to an element, an object or a
// group of objects, with a capture of what the user saw. Nothing reaches Claude until the batch is sent;
// delivery.ts then takes it to the open Claude Code session.
// Kept in .canvas/comments.json so the object store's workspace.json schema stays untouched.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Handoff, HandoffCheck } from './handoff.ts'
import { writeFileAtomic, writeJsonAtomic } from './store/atomic.ts'
import { checkRoute, StoreError } from './store/types.ts'

export type CommentTarget =
  | {
      kind: 'element'
      object: string
      /** CSS path that finds the element again (the picker's identity). */
      path: string
      /** Short human label, e.g. "button.buy". */
      label: string
      /** The page width it was seen at, in the full-screen view. */
      width?: number
      /** A live screen: the app's route it was made on. */
      route?: string
      /** The element's box in the object's CSS pixels, for the capture. */
      rect?: { x: number; y: number; width: number; height: number }
      /** Its rules, most important last (same shape as the picker's). */
      rules?: { file: string; line: number; selector: string; state?: string }[]
    }
  | { kind: 'object'; object: string; width?: number; route?: string }
  | { kind: 'objects'; objects: string[] }

export type CommentStatus = 'draft' | 'sent' | 'working' | 'done'

/**
 * Where a sent batch is until Claude starts on it: on its way, held until Claude's turn ends, handed
 * to a session, in front of Claude, or nobody there to take it.
 */
export type DeliveryState = 'sent' | 'queued' | 'delivered' | 'seen' | 'missed'

/**
 * crop = the target alone with a margin; context = its whole object (or group) with the target
 * marked; detail = a sharper re-render of a tiny element (docs/planning/12-comment-captures.md);
 * attached = a screenshot the user added themselves (any moment: mid-drag, hover, another window).
 */
export type CaptureRole = 'crop' | 'context' | 'detail' | 'attached'

export interface CommentCapture {
  /** File name under .canvas/comments/. */
  file: string
  role: CaptureRole
  /** Cropped from the app window when the comment was made (what the user saw); false = re-rendered. */
  live: boolean
  width: number
  height: number
  /** Group comments: the object a crop shows. */
  object?: string
}

/** Pictures the app took, checked (data from a browser: trust nothing). */
export interface UploadedCaptures {
  images: {
    role: 'crop' | 'context' | 'attached'
    data: Buffer
    width: number
    height: number
    object?: string
  }[]
  missing: ('crop' | 'context')[]
  detail: boolean
}

export interface Comment {
  id: string
  /** Position in its batch, 1-based; drafts renumber as they are added and removed. */
  n: number
  target: CommentTarget
  text: string
  status: CommentStatus
  /** Set when sent. */
  batch?: string
  /** While it is sent: how far its batch got. */
  delivery?: DeliveryState
  /** Its pictures, in the order Claude sees them. */
  captures?: CommentCapture[]
  createdAt: string
  sentAt?: string
  resolvedAt?: string
  /** What Claude changed, or why it could not. */
  note?: string
  couldNotDo?: boolean
  /** A "could not do" result the user has read and closed. */
  dismissed?: boolean
  /** "Use this one" (planning 17 C7): build the target object into the repo. */
  handoff?: Handoff
}

interface CommentsFile {
  schema: 1
  next: number
  nextBatch: number
  comments: Comment[]
}

const MAX_TEXT = 4000
const MAX_COMMENTS = 500
const MAX_UPLOADS = 6
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024
/** Screenshots the user can attach to one comment. */
export const MAX_ATTACHED = 4
/** Order Claude sees a comment's pictures in: the user's own screenshots, the target, where it sits. */
const ROLE_RANK: Record<CaptureRole, number> = { attached: -1, crop: 0, context: 1, detail: 2 }
const GROUP_RANK: Record<CaptureRole, number> = { attached: -1, context: 0, crop: 1, detail: 2 }

/** A JPEG from the browser, checked: right magic bytes, not too big, sane size. Null when bad. */
export function checkJpeg(x: unknown) {
  const i = (x ?? {}) as Record<string, unknown>
  if (typeof i.data !== 'string') return null
  const data = Buffer.from(i.data, 'base64')
  // JPEG only: starts FF D8 FF.
  if (data.length < 4 || data.length > MAX_UPLOAD_BYTES) return null
  if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return null
  const dim = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(1, Math.min(8000, Math.round(v))) : 1
  return { data, width: dim(i.width), height: dim(i.height) }
}

/** Checks the pictures the app uploaded with a new comment. Bad entries are dropped, not fatal. */
export function checkCaptures(b: unknown, objects: string[]): UploadedCaptures {
  const o = (b ?? {}) as Record<string, unknown>
  const roles = ['crop', 'context', 'attached'] as const
  const isRole = (v: unknown): v is (typeof roles)[number] => roles.includes(v as 'crop')
  const images: UploadedCaptures['images'] = []
  let attached = 0
  for (const x of (Array.isArray(o.images) ? o.images : []).slice(0, MAX_UPLOADS + MAX_ATTACHED)) {
    const i = (x ?? {}) as Record<string, unknown>
    if (!isRole(i.role)) continue
    if (i.role === 'attached' && ++attached > MAX_ATTACHED) continue
    const jpeg = checkJpeg(i)
    if (!jpeg) continue
    images.push({
      role: i.role,
      ...jpeg,
      ...(typeof i.object === 'string' && objects.includes(i.object) ? { object: i.object } : {}),
    })
  }
  const missing = (Array.isArray(o.missing) ? o.missing : []).filter(
    (r): r is 'crop' | 'context' => r === 'crop' || r === 'context',
  )
  return { images, missing: [...new Set(missing)], detail: o.detail === true }
}

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')

/** Validate a target coming from the app (data from a browser: trust nothing). */
export function checkTarget(
  t: unknown,
  has: (id: string) => boolean,
  /** Live screens keep the route a comment was made on. */
  live: (id: string) => boolean = () => false,
): CommentTarget {
  const o = (t ?? {}) as Record<string, unknown>
  const routeOf = (id: string) => {
    if (!live(id) || typeof o.route !== 'string') return {}
    try {
      return { route: checkRoute(o.route) }
    } catch {
      return {}
    }
  }
  const need = (id: unknown) => {
    if (typeof id !== 'string' || !has(id))
      throw new StoreError('not_found', `No object ${String(id)}`)
    return id
  }
  const width =
    typeof o.width === 'number' && Number.isFinite(o.width)
      ? { width: Math.round(Math.max(240, Math.min(o.width, 4096))) }
      : {}
  if (o.kind === 'object') {
    const object = need(o.object)
    return { kind: 'object', object, ...width, ...routeOf(object) }
  }
  if (o.kind === 'objects') {
    const ids = Array.isArray(o.objects) ? [...new Set(o.objects)].slice(0, 200) : []
    if (ids.length < 2) throw new StoreError('invalid', 'A group comment needs at least 2 objects')
    return { kind: 'objects', objects: ids.map(need) }
  }
  if (o.kind === 'element') {
    const r = o.rect as Record<string, unknown> | undefined
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const path = str(o.path, 400)
    if (!path) throw new StoreError('invalid', 'An element comment needs a path')
    const object = need(o.object)
    return {
      kind: 'element',
      object,
      path,
      label: str(o.label, 120) || path.split(' ').at(-1) || path,
      ...width,
      ...routeOf(object),
      ...(r
        ? {
            rect: {
              x: num(r.x),
              y: num(r.y),
              width: Math.max(1, num(r.width)),
              height: Math.max(1, num(r.height)),
            },
          }
        : {}),
      ...(Array.isArray(o.rules)
        ? {
            rules: (o.rules as Record<string, unknown>[]).slice(0, 50).map((x) => ({
              file: str(x.file, 200),
              line: typeof x.line === 'number' ? x.line : 0,
              selector: str(x.selector, 400),
              ...(typeof x.state === 'string' ? { state: str(x.state, 30) } : {}),
            })),
          }
        : {}),
    }
  }
  throw new StoreError('invalid', 'target.kind must be element, object or objects')
}

/** Which part of the page to picture again. Seen in the full-screen view, the element is found by its
 * path at that width: its box there depends on how far the page was scrolled. */
export function pictureOf(t: CommentTarget) {
  if (t.kind === 'objects') return {}
  const width = { ...(t.width ? { width: t.width } : {}), ...(t.route ? { route: t.route } : {}) }
  if (t.kind === 'object') return width
  if (t.width) return { ...width, selector: t.path }
  const pad = 24
  return t.rect
    ? {
        ...(t.route ? { route: t.route } : {}),
        clip: {
          x: t.rect.x - pad,
          y: t.rect.y - pad,
          width: t.rect.width + pad * 2,
          height: t.rect.height + pad * 2,
        },
      }
    : t.route
      ? { route: t.route }
      : {}
}

export const targetObjects = (t: CommentTarget) => (t.kind === 'objects' ? t.objects : [t.object])

export class Comments extends EventEmitter<{
  change: [Comment[]]
  sent: [batch: string]
  resolved: [Comment]
}> {
  readonly dir: string
  private readonly file: string
  private data: CommentsFile

  constructor(canvasDir: string) {
    super()
    this.dir = join(canvasDir, 'comments')
    this.file = join(canvasDir, 'comments.json')
    mkdirSync(this.dir, { recursive: true })
    this.data = { schema: 1, next: 1, nextBatch: 1, comments: [] }
    if (existsSync(this.file)) {
      try {
        // Before delivery states: a list of the batches handed over.
        const { delivered = [], ...d } = JSON.parse(
          readFileSync(this.file, 'utf8'),
        ) as CommentsFile & { delivered?: string[] }
        if (d.schema === 1 && Array.isArray(d.comments)) this.data = { ...this.data, ...d }
        for (const c of this.data.comments)
          if (c.status === 'sent' && delivered.includes(c.batch as string)) c.delivery = 'delivered'
        // Before captures: one re-rendered picture in `capture`.
        for (const c of this.data.comments as (Comment & { capture?: string })[]) {
          if (c.capture && !c.captures)
            c.captures = [{ file: c.capture, role: 'context', live: false, width: 0, height: 0 }]
          delete c.capture
        }
      } catch {
        // A broken file starts an empty batch; the old one stays for inspection.
        writeFileAtomic(`${this.file}.broken`, readFileSync(this.file))
      }
    }
  }

  private save() {
    writeJsonAtomic(this.file, this.data)
    this.emit('change', this.list())
  }

  /**
   * What the canvas shows, sent and working first (by batch), then drafts: everything not done,
   * "could not do" results until dismissed, and each object's latest handoff (its built state).
   */
  list(): Comment[] {
    const rank = (c: Comment) => (c.status === 'draft' ? 1 : 0)
    return this.data.comments
      .filter((c) => c.status !== 'done' || ((c.couldNotDo || c.handoff) && !c.dismissed))
      .sort(
        (a, b) => rank(a) - rank(b) || (a.batch ?? '').localeCompare(b.batch ?? '') || a.n - b.n,
      )
  }

  get(id: string): Comment {
    const c = this.data.comments.find((x) => x.id === id)
    if (!c) throw new StoreError('not_found', `No comment ${id}`)
    return c
  }

  /** Drafts continue after the numbers still on the canvas (sent, working), so no two chips match. */
  private renumberDrafts() {
    const shown = this.list().filter((c) => c.status !== 'draft' && !c.handoff)
    let n = shown.reduce((m, c) => Math.max(m, c.n), 0) + 1
    for (const c of this.data.comments) if (c.status === 'draft') c.n = n++
  }

  add(target: CommentTarget, text: string): Comment {
    const body = str(text, MAX_TEXT).trim()
    if (!body) throw new StoreError('invalid', 'A comment needs text')
    if (this.data.comments.length >= MAX_COMMENTS) this.prune()
    const c: Comment = {
      id: `c${this.data.next++}`,
      n: 0,
      target,
      text: body,
      status: 'draft',
      createdAt: new Date().toISOString(),
    }
    this.data.comments.push(c)
    this.renumberDrafts()
    this.save()
    return c
  }

  edit(id: string, text: string): Comment | null {
    const c = this.get(id)
    if (c.status !== 'draft')
      throw new StoreError('conflict', 'Only a comment that is not sent can change')
    const body = str(text, MAX_TEXT).trim()
    if (!body) {
      this.remove(id)
      return null
    }
    c.text = body
    this.save()
    return c
  }

  /**
   * Draft or sent (Claude has not started it): gone. Done: a "could not do" result is dismissed and
   * kept for history. Working: Claude is on it, so it can't be pulled back.
   */
  remove(id: string) {
    const c = this.get(id)
    if (c.status === 'working')
      throw new StoreError('conflict', 'Claude is working on this comment; it can not be removed')
    if (c.status === 'done') {
      c.dismissed = true
      this.save()
      return
    }
    this.data.comments = this.data.comments.filter((x) => x !== c)
    this.dropFiles(c)
    this.renumberDrafts()
    this.save()
  }

  private dropFiles(c: Comment) {
    for (const p of c.captures ?? []) rmSync(join(this.dir, p.file), { force: true })
  }

  /** Adds one picture, kept in the order Claude reads them (target, then context, then detail). */
  addCapture(id: string, cap: Omit<CommentCapture, 'file'>, jpeg: Buffer) {
    const c = this.data.comments.find((x) => x.id === id)
    if (!c) return
    const list = c.captures ?? []
    let k = list.length
    while (list.some((x) => x.file === `${id}-${k}.jpg`)) k++
    const file = `${id}-${k}.jpg`
    writeFileAtomic(join(this.dir, file), jpeg)
    const rank = c.target.kind === 'objects' ? GROUP_RANK : ROLE_RANK
    c.captures = [...list, { file, ...cap }].sort((a, b) => rank[a.role] - rank[b.role])
    this.save()
  }

  /** A screenshot the user attaches to a comment that is not sent yet. */
  attach(id: string, jpeg: { data: Buffer; width: number; height: number }) {
    const c = this.get(id)
    if (c.status !== 'draft')
      throw new StoreError('conflict', 'Only a comment that is not sent can change')
    if ((c.captures ?? []).filter((x) => x.role === 'attached').length >= MAX_ATTACHED)
      throw new StoreError('invalid', `A comment holds at most ${MAX_ATTACHED} screenshots`)
    this.addCapture(
      id,
      { role: 'attached', live: true, width: jpeg.width, height: jpeg.height },
      jpeg.data,
    )
    return this.get(id)
  }

  /** Takes off a screenshot the user attached (by its file), while the comment is not sent. */
  detach(id: string, file: string) {
    const c = this.get(id)
    if (c.status !== 'draft')
      throw new StoreError('conflict', 'Only a comment that is not sent can change')
    const cap = c.captures?.find((x) => x.file === file && x.role === 'attached')
    if (!cap) throw new StoreError('not_found', `No screenshot ${file} on ${id}`)
    rmSync(join(this.dir, cap.file), { force: true })
    c.captures = (c.captures ?? []).filter((x) => x !== cap)
    this.save()
    return c
  }

  /** Picture `i` of a comment on disk, or null. */
  capturePath(c: Comment, i = 0) {
    const cap = c.captures?.[i]
    return cap ? join(this.dir, cap.file) : null
  }

  /** Every draft becomes one numbered batch. */
  send(): { batch: string; count: number } {
    const drafts = this.data.comments.filter((c) => c.status === 'draft')
    if (!drafts.length) throw new StoreError('invalid', 'There are no comments to send')
    const batch = `b${this.data.nextBatch++}`
    const at = new Date().toISOString()
    for (const c of drafts)
      Object.assign(c, { status: 'sent', delivery: 'sent', batch, sentAt: at })
    this.save()
    this.emit('sent', batch)
    return { batch, count: drafts.length }
  }

  /**
   * "Use this one": a comment already sent, in a batch of its own, so delivery wakes the agent as
   * for any batch. Drafts stay drafts. The object's older handoff, if done, is put away.
   */
  handoff(object: string, text: string, handoff: (id: string) => Handoff): Comment {
    const busy = this.data.comments.find(
      (c) => c.handoff && c.status !== 'done' && targetObjects(c.target).includes(object),
    )
    if (busy) throw new StoreError('conflict', `${object} is already handed off (${busy.id})`)
    for (const c of this.data.comments)
      if (c.handoff && targetObjects(c.target).includes(object)) c.dismissed = true
    if (this.data.comments.length >= MAX_COMMENTS) this.prune()
    const id = `c${this.data.next++}`
    const at = new Date().toISOString()
    const c: Comment = {
      id,
      n: 1,
      target: { kind: 'object', object },
      text: str(text, MAX_TEXT),
      status: 'sent',
      delivery: 'sent',
      batch: `b${this.data.nextBatch++}`,
      createdAt: at,
      sentAt: at,
      handoff: handoff(id),
    }
    this.data.comments.push(c)
    this.save()
    this.emit('sent', c.batch as string)
    return c
  }

  /** The built-vs-design check of a handoff, once measured. */
  setCheck(id: string, check: HandoffCheck, route?: string) {
    const c = this.get(id)
    if (!c.handoff) throw new StoreError('invalid', `${id} is not a handoff`)
    c.handoff = { ...c.handoff, ...(route ? { route } : {}), check }
    this.save()
  }

  /** The last comments Claude finished, oldest first: what the user asked for (guide taste). */
  recentDone(n: number): Comment[] {
    return this.data.comments.filter((c) => c.status === 'done' && !c.couldNotDo).slice(-n)
  }

  /** Sent comments not done yet, in batch order. */
  pending(): Comment[] {
    return this.list().filter((c) => c.status === 'sent' || c.status === 'working')
  }

  private sentIn(batch: string) {
    return this.data.comments.filter((c) => c.status === 'sent' && c.batch === batch)
  }

  /** How far a batch got; undefined once Claude has started on it, or it was pulled back. */
  delivery(batch: string): DeliveryState | undefined {
    const [c] = this.sentIn(batch)
    return c && (c.delivery ?? 'sent')
  }

  /** Sent batches nobody has been handed. */
  undelivered(): string[] {
    const sent = new Set(
      this.data.comments.filter((c) => c.status === 'sent').map((c) => c.batch as string),
    )
    return [...sent].filter((b) => !['delivered', 'seen'].includes(this.delivery(b) as string))
  }

  setDelivery(batch: string, state: DeliveryState) {
    if (this.delivery(batch) === state) return
    for (const c of this.sentIn(batch)) c.delivery = state
    this.save()
  }

  start(ids: string[]) {
    let changed = false
    for (const id of ids) {
      const c = this.data.comments.find((x) => x.id === id)
      if (c?.status === 'sent') {
        c.status = 'working'
        delete c.delivery
        changed = true
      }
    }
    if (changed) this.save()
  }

  /** route: a handoff's route, as the agent built it (when the canvas did not know it). */
  resolve(id: string, note: string, couldNotDo = false, route?: string): Comment {
    const c = this.get(id)
    if (c.status === 'draft') throw new StoreError('conflict', `${id} has not been sent`)
    if (c.status === 'done') return c
    Object.assign(c, {
      status: 'done',
      resolvedAt: new Date().toISOString(),
      note: str(note, 2000),
      couldNotDo,
    })
    if (c.handoff && route && !c.handoff.route) c.handoff = { ...c.handoff, route }
    delete c.delivery
    this.save()
    this.emit('resolved', c)
    return c
  }

  /** Drop the oldest done comments (and their captures) to keep the file small. */
  private prune() {
    const done = this.data.comments.filter((c) => c.status === 'done')
    for (const c of done.slice(0, Math.max(1, done.length - 200))) {
      this.dropFiles(c)
      this.data.comments = this.data.comments.filter((x) => x !== c)
    }
  }
}
