// Canvas comments (roadmap Phase 5; look = comment variant 10, "Outline + Queue", round-025).
// A numbered batch: each comment outlines its target (element, whole object or group) with a number
// chip; the batch lists in the corner and goes to Claude Code with Send (Ctrl+Enter).
// Element targets reuse the CSS block's picker (packages/runtime/src/inspect.js) inside the object.

import type { FromObject } from '@canvas/runtime'
import { Button, IconButton } from '@canvas/ui'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Image,
  ImagePlus,
  TriangleAlert,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CanvasEngine } from '../canvas/engine.ts'
import { blockRules } from '../code/cssMap.ts'
import {
  api,
  type ClaudeSession,
  type Comment,
  type CommentCaptures,
  type CommentTarget,
} from '../state/api.ts'
import { planCaptures, type Rect, renderShots } from './capture.ts'
import s from './comments.module.css'
import { imageFiles, MAX_SHOTS, releaseShot, type Shot, toShot } from './shots.ts'

type Box = { x: number; y: number; width: number; height: number }
/** `hidden`: off = scrolled out of sight, gone = not on the page at this width. */
/** off: scrolled out of sight; gone: not at this width; away: on another route of the app. */
type Placed = Box & { hidden?: 'off' | 'gone' | 'away' }
type At =
  | { kind: 'object'; id: string; label: boolean; client: { x: number; y: number } }
  | { kind: 'group'; ids: string[] }

export interface CommentsHandle {
  /** From the engine's comment tool. */
  at: (a: At) => void
  /** A group comment on the current selection (C with 2+ selected). */
  group: (ids: string[]) => void
  message: (id: string, msg: FromObject) => void
  comments: (list: Comment[]) => void
  entered: (id: string | null) => void
  escape: () => boolean
  /** The comment tool was switched off. */
  off: () => void
  send: () => void
  /** The design in the full-screen view, after each open and flip; null once it is left. */
  full: (id: string | null) => void
  /** Full screen: commenting on or off. */
  toggle: () => void
  /** Full screen: a comment on the whole design. */
  whole: (id: string) => void
  /** Full screen: false while a half-typed comment holds the design it is about. */
  mayLeave: () => boolean
}

interface Draft {
  target: CommentTarget
  /** Editing an existing comment. */
  id?: string
  text: string
  /** The last save failed: the text stays and this says why. */
  error?: string
  /** Screenshots the user attached (paste anywhere, drop or pick). */
  shots?: Shot[]
  /** The last attach or remove failed. */
  shotError?: string
  /** Where in the element it was clicked, page px: the box goes there when there is no room beside. */
  near?: { x: number; y: number }
}

const OUTSET = { element: 1, object: 1, objects: 6 } as const
const COMPOSER_W = 280
/** Full screen: kept clear along the bottom for the bar, open, and 8px. */
const BAR_ROOM = 52
const NOTICE_MS = 4000
const HOLD = 'Press Enter to save this comment first, or Esc to put it aside.'

const MIN_KEY = 'canvas.comments.minimized'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const errText = (e: unknown) => (e as Error)?.message || 'the canvas server did not answer'
const targetIds = (t: CommentTarget) => (t.kind === 'objects' ? t.objects : [t.object])
/** How long Save waits for a capture still being taken before the server re-renders instead. */
const CAPTURE_WAIT_MS = 2000
/** A browser tab has no window to grab: ask first, so its overlays never blink for nothing. */
let hasWindow = false
const FULL = `A comment holds ${MAX_SHOTS} screenshots. Remove one to add another.`
const plural = new Intl.PluralRules('en')
const shotCount = (n: number) => `${n} ${plural.select(n) === 'one' ? 'screenshot' : 'screenshots'}`
const commentCount = (n: number) => `${n} ${plural.select(n) === 'one' ? 'comment' : 'comments'}`
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
/** How often the open sessions are asked for while Send shows. */
const SESSIONS_MS = 3000
const attachedOf = (c: Comment) => (c.captures ?? []).filter((x) => x.role === 'attached')
/** A saved draft's screenshots, shown from the server. */
const savedShots = (c: Comment): Shot[] =>
  attachedOf(c).map((x, i) => ({
    key: x.file,
    url: api.shotUrl(c.id, x.file),
    name: `Screenshot ${i + 1}`,
    width: 0,
    height: 0,
    file: x.file,
  }))
/** What a comment is about, so text put aside finds its way back. */
const keyOf = (d: { target: CommentTarget; id?: string }) =>
  d.id ?? `${targetIds(d.target).join(' ')} ${d.target.kind === 'element' ? d.target.path : ''}`
const twoFrames = () =>
  new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))

/** Beside the target, else before it. */
const composerX = (a: Box, room: number) =>
  a.x + a.width + 8 + COMPOSER_W <= room ? a.x + a.width + 8 : Math.max(8, a.x - 8 - COMPOSER_W)

/** Full screen: beside the element, or at the pointer when it is too wide for that; inside the top
 * right corner for a whole design. Always on screen and clear of the bar. */
function boxPlace(a: Placed, d: Draft | null, height: number) {
  const room = window.innerWidth - 8
  let x = a.x + a.width + 8
  let y = a.y
  if (x + COMPOSER_W > room) x = a.x - 8 - COMPOSER_W
  if (x < 8) {
    x = a.x + Math.min(d?.near?.x ?? a.width, a.width) + 12
    y = a.y + (d?.near?.y ?? 0) + 12
  }
  if (d?.target.kind !== 'element') {
    x = a.x + a.width - COMPOSER_W - 24
    y = a.y + 32
  }
  return {
    left: Math.max(8, Math.min(x, room - COMPOSER_W)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - BAR_ROOM)),
  }
}

export function Comments({
  ref,
  engine,
  notify,
  onBusy,
}: {
  ref: React.Ref<CommentsHandle>
  engine: () => CanvasEngine | null
  notify: (level: 'info' | 'warning' | 'error', message: string) => void
  /** Picking an element in this object for a comment (status line), or null. */
  onBusy: (id: string | null) => void
}) {
  const [list, setList] = useState<Comment[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [hover, setHover] = useState<{ id: string; box: Box } | null>(null)
  const [rowHover, setRowHover] = useState<string | null>(null)
  const [boxes, setBoxes] = useState<Record<string, Placed | null>>({})
  const [minimized, setMinimized] = useState(() => localStorage.getItem(MIN_KEY) === '1')
  const [sendError, setSendError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  /** The Claude Code sessions Send can reach; null until the first answer. */
  const [sessions, setSessions] = useState<ClaudeSession[] | null>(null)
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  /** Two or more sessions: the menu that picks one. */
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const sendRefEl = useRef<HTMLButtonElement>(null)
  /** The screenshot the pager shows. */
  const [shotAt, setShotAt] = useState(0)
  /** The picture being cross-faded from (a mouse step or remove); null = instant. */
  const [fadeFrom, setFadeFrom] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  /** The design in the full-screen view. */
  const [full, setFull] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef(0)
  const [holding, setHolding] = useState(false)
  const [boxH, setBoxH] = useState(0)
  const composerRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const batchRef = useRef<HTMLElement>(null)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const rmRef = useRef<HTMLButtonElement>(null)
  /** Kept on screen while the picture area closes after the last remove. */
  const lastShot = useRef<Shot | null>(null)
  /** Removed screenshots' object URLs: freed when the composer closes, after the close animation. */
  const removed = useRef<Shot[]>([])
  const live = useRef({
    picking: null as string | null,
    pendingPick: null as { x: number; y: number } | null,
    draft: null as Draft | null,
    list: [] as Comment[],
    /** The live pictures of a new draft's target, taken when it opened. */
    capture: null as Promise<CommentCaptures | null> | null,
    /** Full screen: the design shown, whether commenting is on, and where its elements are now. */
    full: null as string | null,
    commenting: false,
    followed: {} as Record<string, (Box & { out?: boolean }) | null>,
    /** The route the page in the full-screen view is on (path and query). */
    href: '',
    followKey: '',
    /** Half-typed comments put aside, by what they are about. */
    kept: new Map<string, Draft>(),
    /** Where the keyboard was before the box opened, and where it goes once it has closed. */
    from: null as Element | null,
    back: null as Element | 'page' | null,
    /** The row to focus once a removed one is gone; '' is the page. */
    nextRow: null as string | null,
  })
  live.current.draft = draft
  live.current.list = list

  useEffect(() => {
    api
      .comments()
      .then((r) => setList(r.comments.filter((c) => !c.handoff)))
      .catch(() => {})
  }, [])

  /** Where a target sits on screen (stage px), outset like variant 10. */
  const screenBox = useCallback(
    (t: CommentTarget): Box | null => {
      const e = engine()
      if (!e) return null
      if (live.current.full) return null
      const o = OUTSET[t.kind]
      if (t.kind === 'element') {
        const fb = e.frameBox(t.object) ?? e.objectBox(t.object)
        if (!fb || !t.rect) return fb
        return {
          x: Math.round(fb.x + t.rect.x * fb.scale) - o,
          y: Math.round(fb.y + t.rect.y * fb.scale) - o,
          width: Math.round(t.rect.width * fb.scale) + o * 2,
          height: Math.round(t.rect.height * fb.scale) + o * 2,
        }
      }
      const st = e.stage.getBoundingClientRect()
      const rects = targetIds(t).flatMap((id) => {
        const r = e.frameBox(id) ?? e.objectBox(id)
        if (!r) return []
        if (t.kind === 'object') return [r]
        // A group wraps whole objects, their name labels included, so its outline never cuts a label.
        const l = e.stage.querySelector(`.obj[data-id="${id}"] .obj-label`)?.getBoundingClientRect()
        return l?.width
          ? [r, { x: l.left - st.left, y: l.top - st.top, width: l.width, height: l.height }]
          : [r]
      })
      if (!rects.length) return null
      const x = Math.min(...rects.map((r) => r.x))
      const y = Math.min(...rects.map((r) => r.y))
      const r = Math.max(...rects.map((r) => r.x + r.width))
      const b = Math.max(...rects.map((r) => r.y + r.height))
      return {
        x: Math.round(x) - o,
        y: Math.round(y) - o,
        width: Math.round(r - x) + o * 2,
        height: Math.round(b - y) + o * 2,
      }
    },
    [engine],
  )

  /** The same in the full-screen view, where the page says where its elements are. Null: not on this
   * design, or the page has not said yet. */
  const fullBox = useCallback(
    (t: CommentTarget, fallback?: Box): Placed | null => {
      const id = live.current.full
      const fb = id ? engine()?.frameBox(id) : null
      if (!id || !fb || !targetIds(t).includes(id)) return null
      const { scale: _, ...page } = fb
      if (t.kind === 'objects') return { ...page, hidden: 'off' }
      // A live screen's app moved to another route: the comment belongs to its own.
      const away = !!t.route && !!live.current.href && t.route !== live.current.href
      if (away) return { x: page.x, y: page.y, width: 0, height: 0, hidden: 'away' }
      if (t.kind === 'object') return page
      const b = live.current.followed[t.path]
      if (b === null) return { x: page.x, y: page.y, width: 0, height: 0, hidden: 'gone' }
      const at = b ?? fallback
      if (!at) return null
      const off =
        b?.out ||
        at.x + at.width <= 0 ||
        at.y + at.height <= 0 ||
        at.x >= page.width ||
        at.y >= page.height
      return {
        x: Math.round(page.x + at.x) - 1,
        y: Math.round(page.y + at.y) - 1,
        width: Math.round(at.width) + 2,
        height: Math.round(at.height) + 2,
        ...(off ? { hidden: 'off' as const } : {}),
      }
    },
    [engine],
  )

  // Follow the canvas: one read per frame, re-render only when a box moved.
  useEffect(() => {
    let raf = 0
    let prev: Record<string, Placed | null> = {}
    const tick = () => {
      const next: Record<string, Placed | null> = {}
      const place = live.current.full ? fullBox : screenBox
      for (const c of live.current.list) next[c.id] = place(c.target)
      const d = live.current.draft
      if (d) {
        const rect = d.target.kind === 'element' && !d.id ? d.target.rect : undefined
        next['@draft'] = live.current.full ? fullBox(d.target, rect) : screenBox(d.target)
        // The box is kept on screen, so it moves with the window too.
        if (live.current.full)
          next['@window'] = { x: 0, y: 0, width: innerWidth, height: innerHeight }
      }
      if (!same(next, prev)) {
        prev = next
        setBoxes(next)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [screenBox, fullBox])

  /** Asks the page in the full-screen view to keep saying where its commented elements are. */
  const follow = useCallback(() => {
    const { full: id, list: all, draft: d } = live.current
    if (!id) return
    const targets = [...(d ? [d.target] : []), ...all.map((c) => c.target)]
    const paths = new Set(
      targets.flatMap((t) => (t.kind === 'element' && t.object === id ? [t.path] : [])),
    )
    const key = JSON.stringify([id, ...paths])
    if (key === live.current.followKey) return
    live.current.followKey = key
    engine()?.postTo(id, { type: 'follow', paths: [...paths] })
  }, [engine])
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow reads what these changed
  useEffect(follow, [follow, list, draft, full])

  const stopPicking = useCallback(() => {
    const id = live.current.picking
    if (!id) return
    engine()?.postTo(id, { type: 'inspect', on: false })
    live.current.picking = null
    live.current.pendingPick = null
    setHover(null)
    onBusy(null)
  }, [engine, onBusy])

  /**
   * Grabs the live window the moment a target is chosen (docs/planning/12-comment-captures.md):
   * our own overlays hide for the grab, boxes are measured in the same frame, the app crops.
   * Null when there is no window to grab (Chrome mode) or the canvas moved meanwhile: the server
   * re-renders instead and says so.
   */
  const grab = useCallback(
    async (target: CommentTarget, n: number): Promise<CommentCaptures | null> => {
      const e = engine()
      if (!e) return null
      hasWindow ||= await api.hasWindow().catch(() => false)
      if (!hasWindow) return null
      const root = document.documentElement
      root.dataset.capturing = ''
      try {
        await twoFrames()
        const st = e.stage.getBoundingClientRect()
        const win = (b: Rect): Rect => ({ ...b, x: b.x + st.left, y: b.y + st.top })
        const objects: Rect[] = []
        /** The object each box belongs to (a deleted one has no box). */
        const ids: string[] = []
        let element: Rect | undefined
        for (const id of targetIds(target)) {
          const b = e.frameBox(id) ?? e.objectBox(id)
          if (b) {
            objects.push(win(b))
            ids.push(id)
          }
          if (target.kind === 'element' && target.rect && b && id === target.object)
            element = win({
              x: b.x + target.rect.x * b.scale,
              y: b.y + target.rect.y * b.scale,
              width: target.rect.width * b.scale,
              height: target.rect.height * b.scale,
            })
        }
        const shown = e.fullId
        const layer = shown
          ? null
          : document.querySelector<HTMLElement>(`.${s.layer}`)?.getBoundingClientRect()
        const viewport = layer ?? { x: 0, y: 0, width: innerWidth, height: innerHeight }
        const plan = planCaptures({
          kind: target.kind,
          n,
          objects,
          viewport,
          ...(element ? { element } : {}),
        })
        if (!plan.shots.length) return { images: [], missing: plan.missing, detail: plan.detail }
        const cam = e.camera
        const blob = await api.captureWindow()
        // The canvas moved during the grab: the boxes no longer match the picture.
        if (e.camera !== cam || e.fullId !== shown) return null
        root.removeAttribute('data-capturing')
        const full = await createImageBitmap(blob)
        const css = getComputedStyle(root)
        const color = (v: string) => css.getPropertyValue(v).trim()
        const images = await renderShots(full, full.width / innerWidth, plan.shots, {
          accent: color('--accent'),
          chip: color('--accent-solid'),
          onChip: color('--content-on-accent'),
        })
        full.close()
        return {
          images: images.map(({ index, ...img }) => {
            const object = index === undefined ? undefined : ids[index]
            return object ? { ...img, object } : img
          }),
          missing: plan.missing,
          detail: plan.detail,
        }
      } catch {
        return null
      } finally {
        root.removeAttribute('data-capturing')
      }
    },
    [engine],
  )

  const open = useCallback(
    (to: Draft) => {
      const was = live.current.kept.get(keyOf(to))
      live.current.kept.delete(keyOf(to))
      const d = was
        ? { ...to, text: was.text, ...(was.shots && !to.id ? { shots: was.shots } : {}) }
        : to
      if (!live.current.draft) live.current.from = document.activeElement
      live.current.back = null
      live.current.draft = d
      setNotice(null)
      setHolding(false)
      setHover(null)
      setDraft(d)
      setShotAt(0)
      setFadeFrom(null)
      lastShot.current = null
      // A new comment: picture what the user is looking at now. Editing keeps the first pictures.
      live.current.capture = d.id
        ? null
        : grab(d.target, live.current.list.filter((c) => c.status === 'draft').length + 1)
    },
    [grab],
  )

  const clear = useCallback(() => {
    for (const sh of removed.current) releaseShot(sh)
    removed.current = []
    if (live.current.full && composerRef.current?.contains(document.activeElement))
      live.current.back = live.current.from ?? 'page'
    live.current.draft = null
    setDraft(null)
    setHover(null)
    setHolding(false)
    live.current.capture = null
  }, [])
  const close = useCallback(() => {
    for (const sh of live.current.draft?.shots ?? []) releaseShot(sh)
    clear()
  }, [clear])
  // Once the box is gone, the keyboard is back where it was: a row, a number, else the page.
  useEffect(() => {
    const { back } = live.current
    if (draft || !back) return
    live.current.back = null
    if (back !== 'page' && back !== document.body && back.isConnected && !back.closest('[inert]'))
      (back as HTMLElement).focus({ preventScroll: true })
    else engine()?.fullPage()
  }, [draft, engine])

  const say = useCallback((t: string) => {
    setSaid('')
    requestAnimationFrame(() => setSaid(t))
  }, [])
  const tell = useCallback(
    (t: string) => {
      setNotice(t)
      say(t)
      clearTimeout(noticeTimer.current)
      noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS)
    },
    [say],
  )
  /** Something in the box would be lost by closing it. */
  const dirty = useCallback((d: Draft) => {
    const text = d.text.trim()
    const saved = live.current.list.find((c) => c.id === d.id)?.text
    return (!!text && text !== saved?.trim()) || (!d.id && !!d.shots?.length)
  }, [])
  /** Full screen: closes the box, keeping what was typed. False when there was nothing to keep. */
  const putAside = useCallback(() => {
    const d = live.current.draft
    if (!d) return false
    if (!dirty(d)) {
      close()
      return false
    }
    live.current.kept.set(keyOf(d), d)
    clear()
    const what = d.id ? 'number' : d.target.kind === 'element' ? 'element' : 'tab'
    if (live.current.full) tell(`Comment put aside. Click the same ${what} to finish it.`)
    else notify('info', 'Comment put aside. Open it in full screen again to finish it.')
    return true
  }, [clear, close, dirty, notify, tell])
  const hold = useCallback(() => {
    setHolding(true)
    say(HOLD)
    fieldRef.current?.focus()
  }, [say])
  /** Full screen: closes the box, unless half-typed text is in it. */
  const mayLeave = useCallback(() => {
    const d = live.current.draft
    if (d && dirty(d)) {
      hold()
      return false
    }
    if (d) close()
    return true
  }, [close, dirty, hold])
  const toggle = useCallback(
    (on = !live.current.commenting) => {
      const e = engine()
      const id = live.current.full
      if (!e || !id) return
      live.current.commenting = on
      e.markCommenting(on)
      if (on) {
        live.current.picking = id
        e.postTo(id, { type: 'inspect', on: true, comment: true })
        say('Commenting on. Click an element, or Tab to one and press Enter.')
        return
      }
      stopPicking()
      if (!putAside()) say('Commenting off.')
    },
    [engine, putAside, say, stopPicking],
  )

  const pickIn = useCallback(
    (id: string, client: { x: number; y: number }) => {
      const e = engine()
      if (!e) return
      const fb = e.frameBox(id) ?? e.objectBox(id)
      const st = e.stage.getBoundingClientRect()
      const at = fb
        ? { x: (client.x - st.left - fb.x) / fb.scale, y: (client.y - st.top - fb.y) / fb.scale }
        : null
      if (live.current.picking !== id) {
        stopPicking()
        live.current.picking = id
        e.enter(id)
        onBusy(id)
      }
      live.current.pendingPick = at
      // The page may still be loading: `ready` sends both again.
      if (e.postTo(id, { type: 'inspect', on: true }) && at) {
        e.postTo(id, { type: 'pick-at', x: at.x, y: at.y })
        live.current.pendingPick = null
      }
    },
    [engine, onBusy, stopPicking],
  )

  const commit = useCallback(
    async (andSend: boolean) => {
      const d = live.current.draft
      if (!d) return
      try {
        if (d.id) await api.editComment(d.id, d.text)
        else if (d.text.trim()) {
          const pending = live.current.capture
          const captures = pending
            ? await Promise.race([
                pending,
                new Promise<null>((ok) => setTimeout(() => ok(null), CAPTURE_WAIT_MS)),
              ])
            : null
          const attached = (d.shots ?? []).flatMap((sh) =>
            sh.data
              ? [{ role: 'attached' as const, data: sh.data, width: sh.width, height: sh.height }]
              : [],
          )
          await api.addComment(
            d.target,
            d.text,
            attached.length
              ? {
                  images: [...(captures?.images ?? []), ...attached],
                  missing: captures ? captures.missing : ['crop', 'context'],
                  detail: captures?.detail ?? false,
                }
              : captures,
          )
        }
      } catch (e) {
        // Keep what was typed; Enter tries again.
        setDraft((cur) => (cur === d || cur?.text === d.text ? { ...d, error: errText(e) } : cur))
        return
      }
      live.current.kept.delete(keyOf(d))
      close()
      if (andSend) void sendRef.current()
    },
    [close],
  )

  /** With two or more sessions open and none picked, it asks which one first. */
  const send = useCallback(
    async (opts: { to?: string; copy?: boolean } = {}) => {
      if (!live.current.list.some((c) => c.status === 'draft')) return
      if (!opts.to && !opts.copy && (sessionsRef.current?.length ?? 0) > 1) {
        setMinimized(false)
        return setMenu(true)
      }
      setMenu(false)
      setSending(true)
      try {
        const sent = await api.sendComments(opts)
        setSendError(null)
        if (sent.text) {
          await navigator.clipboard.writeText(sent.text)
          notify('info', 'Copied. Paste it into Claude Code.')
        }
      } catch (e) {
        setSendError(`Couldn't send: ${errText(e)}.`)
        // A session closed meanwhile: show who is left.
        void api.claudeSessions().then(
          (r) => setSessions(r.sessions),
          () => {},
        )
      } finally {
        setSending(false)
      }
    },
    [notify],
  )

  const openClaude = useCallback(async () => {
    setSending(true)
    try {
      await api.openClaude()
      setSendError(null)
      // Waits as not delivered; the new session's canvas bridge takes it as it starts.
      await api.sendComments()
    } catch (e) {
      setSendError(`Couldn't open Claude Code: ${errText(e)}.`)
    } finally {
      setSending(false)
    }
  }, [])

  const wantSessions = !minimized && list.some((c) => c.status === 'draft')
  useEffect(() => {
    if (!wantSessions) return
    let gone = false
    const ask = () =>
      api.claudeSessions().then(
        (r) => !gone && setSessions((was) => (same(was, r.sessions) ? was : r.sessions)),
        () => {},
      )
    void ask()
    const timer = setInterval(ask, SESSIONS_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [wantSessions])
  useEffect(() => {
    if ((sessions?.length ?? 0) < 2) setMenu(false)
  }, [sessions])
  useEffect(() => {
    if (!menu) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const away = (ev: PointerEvent) => {
      const t = ev.target as Node
      if (!menuRef.current?.contains(t) && !sendRefEl.current?.contains(t)) setMenu(false)
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [menu])
  /** The menu's keys (APG menu button): arrows, Home and End move, Escape goes back to Send. */
  const menuKeys = (ev: React.KeyboardEvent) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => {
      ev.preventDefault()
      items[(i + items.length) % items.length]?.focus()
    }
    if (ev.key === 'ArrowDown') go(at + 1)
    else if (ev.key === 'ArrowUp') go(at - 1)
    else if (ev.key === 'Home') go(0)
    else if (ev.key === 'End') go(items.length - 1)
    else if (ev.key === 'Tab') setMenu(false)
    else if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      setMenu(false)
      sendRefEl.current?.focus()
    }
  }
  const sendRef = useRef(send)
  sendRef.current = send

  const remove = useCallback(
    async (c: Comment) => {
      const all = live.current.list
      const k = all.indexOf(c)
      if (live.current.full && batchRef.current?.contains(document.activeElement))
        live.current.nextRow = (all[k + 1] ?? all[k - 1])?.id ?? ''
      try {
        await api.removeComment(c.id)
        live.current.kept.delete(c.id)
        if (live.current.full && live.current.draft?.id === c.id) close()
      } catch (e) {
        live.current.nextRow = null
        notify('error', `Couldn't remove comment ${c.n}: ${errText(e)}`)
      }
    },
    [close, notify],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list has changed
  useEffect(() => {
    const { nextRow } = live.current
    if (nextRow === null) return
    live.current.nextRow = null
    const row = batchRef.current?.querySelector<HTMLElement>(`[data-row="${nextRow}"] button`)
    if (row) row.focus()
    else engine()?.fullPage()
  }, [list, engine])

  /** Full screen: a row or a number opens its comment, on the design it is about. */
  const go = useCallback(
    async (c: Comment) => {
      const e = engine()
      const ids = targetIds(c.target)
      const now = live.current.full
      if (!e || !now || !mayLeave()) return
      const from = document.activeElement
      const id = ids.includes(now) ? now : ids[0]
      if (!id || (id !== now && !(await e.showInFull(id)))) return
      if (c.target.kind === 'element') e.postTo(id, { type: 'reveal', path: c.target.path })
      if (c.status !== 'draft') {
        if (!c.couldNotDo) tell(`Comment ${c.n} is with Claude now.`)
        return
      }
      open({ target: c.target, id: c.id, text: c.text, shots: savedShots(c) })
      live.current.from = from
    },
    [engine, mayLeave, open, tell],
  )

  /** Updates the open draft if it is still the one `d` was. */
  const patchDraft = useCallback((d: Draft, patch: (cur: Draft) => Draft) => {
    setDraft((cur) => (cur && cur.target === d.target && cur.id === d.id ? patch(cur) : cur))
  }, [])
  const shotError = useCallback(
    (d: Draft, error?: string) =>
      patchDraft(d, ({ shotError: _gone, ...rest }) =>
        error ? { ...rest, shotError: error } : rest,
      ),
    [patchDraft],
  )

  /** Paste (anywhere while a comment is open), drop or pick: up to MAX_SHOTS per comment. */
  const attach = useCallback(
    async (files: File[]) => {
      const d = live.current.draft
      if (!d) return
      const imgs = imageFiles(files)
      if (!imgs.length) return shotError(d, "That isn't an image. Paste or drop a PNG or JPEG.")
      const shots = [...(d.shots ?? [])]
      if (shots.length >= MAX_SHOTS) return shotError(d, FULL)
      let error: string | undefined
      let added = 0
      for (const f of imgs) {
        if (shots.length >= MAX_SHOTS) {
          error = FULL
          break
        }
        const sh = await toShot(f)
        if (!sh) {
          error = `Couldn't read ${f.name || 'that image'}. Try a PNG or JPEG.`
          continue
        }
        if (d.id && sh.data) {
          // A saved draft: the server keeps it now.
          try {
            const r = await api.attachShot(d.id, {
              data: sh.data,
              width: sh.width,
              height: sh.height,
            })
            const known = new Set(shots.map((x) => x.file))
            const file = attachedOf(r.comment).find((x) => !known.has(x.file))?.file
            if (file) sh.file = file
            delete sh.data
          } catch (e) {
            releaseShot(sh)
            error = `Couldn't attach: ${errText(e)}.`
            continue
          }
        }
        shots.push(sh)
        added++
      }
      if (live.current.draft?.target !== d.target) {
        for (const sh of shots.slice(shots.length - added)) releaseShot(sh)
        return
      }
      patchDraft(d, ({ shotError: _gone, ...cur }) => ({
        ...cur,
        shots,
        ...(error ? { shotError: error } : {}),
      }))
      if (!added) return
      const prev = d.shots?.[Math.min(shotAt, d.shots.length - 1)]
      setFadeFrom(prev?.url ?? null)
      setShotAt(shots.length - 1)
      say(`Attached. ${shotCount(shots.length)} on this comment.`)
    },
    [patchDraft, say, shotAt, shotError],
  )
  const attachRef = useRef(attach)
  attachRef.current = attach

  const removeShot = async (i: number, keyboard: boolean) => {
    const d = live.current.draft
    const sh = d?.shots?.[i]
    if (!d || !sh) return
    if (d.id && sh.file) {
      try {
        await api.detachShot(d.id, sh.file)
      } catch (e) {
        return shotError(d, `Couldn't remove it: ${errText(e)}.`)
      }
    }
    removed.current.push(sh)
    const next = (d.shots ?? []).filter((x) => x !== sh)
    patchDraft(d, ({ shotError: _gone, ...cur }) => ({ ...cur, shots: next }))
    setFadeFrom(keyboard || !next.length ? null : sh.url)
    setShotAt(Math.min(i, Math.max(next.length - 1, 0)))
    say(`Removed. ${shotCount(next.length)} on this comment.`)
    requestAnimationFrame(() => (next.length ? rmRef.current : addRef.current)?.focus())
  }

  const step = (dir: number, keyboard: boolean) => {
    const shots = live.current.draft?.shots ?? []
    if (shots.length < 2) return
    const at = Math.min(shotAt, shots.length - 1)
    setFadeFrom(keyboard ? null : (shots[at]?.url ?? null))
    setShotAt((at + dir + shots.length) % shots.length)
  }

  // Paste anywhere while a comment is open: Print Screen or Win+Shift+S, then Ctrl+V.
  const composing = draft !== null
  useEffect(() => {
    if (!composing) return
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFiles(e.clipboardData?.files)
      if (!files.length) return
      e.preventDefault()
      void attachRef.current(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [composing])

  const toggleMin = () =>
    setMinimized((m) => {
      localStorage.setItem(MIN_KEY, m ? '0' : '1')
      return !m
    })

  useImperativeHandle(
    ref,
    () => ({
      at(a) {
        if (live.current.draft?.text.trim()) return
        if (a.kind === 'group') {
          stopPicking()
          return open({ target: { kind: 'objects', objects: a.ids }, text: '' })
        }
        if (a.label) {
          stopPicking()
          engine()?.leave()
          return open({ target: { kind: 'object', object: a.id }, text: '' })
        }
        close()
        pickIn(a.id, a.client)
      },
      group(ids) {
        stopPicking()
        open({ target: { kind: 'objects', objects: ids }, text: '' })
      },
      message(id, msg) {
        const inFull = id === live.current.full
        if (inFull && msg.type === 'followed') {
          live.current.followed = msg.boxes
          live.current.href = msg.href
          return
        }
        if (inFull && msg.type === 'ready') {
          const u = new URL(msg.href)
          live.current.href = u.pathname + u.search
          live.current.followed = {}
          live.current.followKey = ''
          follow()
        }
        if (id !== live.current.picking) return
        if (msg.type === 'ready') {
          const e = engine()
          e?.postTo(id, { type: 'inspect', on: true, comment: live.current.commenting })
          const p = live.current.pendingPick
          if (p) e?.postTo(id, { type: 'pick-at', x: p.x, y: p.y })
          live.current.pendingPick = null
        } else if (msg.type === 'hover') {
          if (live.current.draft && !inFull) return
          setHover(msg.name === null ? null : { id, box: msg.box })
        } else if (msg.type === 'pick-empty') {
          mayLeave()
        } else if (msg.type === 'picked') {
          if (!inFull && live.current.draft?.text.trim()) return
          engine()?.postTo(id, { type: 'unpick' })
          if (inFull && !mayLeave()) return
          const target: CommentTarget = {
            kind: 'element',
            object: id,
            path: msg.path,
            label: msg.name,
            route: msg.href,
            ...(inFull ? { width: engine()?.fullWidth ?? 0 } : {}),
            rect: msg.box,
          }
          const { at, box } = msg
          open({
            target,
            text: '',
            ...(at ? { near: { x: at.x - box.x, y: at.y - box.y } } : {}),
          })
          // Rules at file:line (what Claude edits), from the object's source like the CSS block does.
          void api
            .object(id)
            .then((o) => {
              const rules = blockRules(msg.rules, o.files, msg.inline).map((r) => ({
                file: r.file,
                line: r.line,
                selector: r.selector,
                ...(r.match.state ? { state: r.match.state } : {}),
              }))
              setDraft((d) =>
                d && d.target === target ? { ...d, target: { ...target, rules } } : d,
              )
            })
            .catch(() => {})
        }
      },
      comments(next) {
        setList(next.filter((c) => !c.handoff))
      },
      entered(id) {
        if (id !== live.current.picking) stopPicking()
      },
      escape() {
        if (live.current.full) {
          if (live.current.draft) putAside()
          else if (live.current.commenting) toggle(false)
          else return false
          return true
        }
        if (live.current.draft) {
          close()
          return true
        }
        if (live.current.picking) {
          stopPicking()
          engine()?.leave()
          return true
        }
        return false
      },
      off() {
        if (live.current.full) return
        stopPicking()
        if (!live.current.draft?.text.trim()) close()
      },
      send() {
        void send()
      },
      full(id) {
        const was = live.current.full
        if (was && was !== id) engine()?.postTo(was, { type: 'follow', paths: [] })
        live.current.full = id
        live.current.href = ''
        live.current.followed = {}
        live.current.followKey = ''
        setFull(id)
        setHover(null)
        const d = live.current.draft
        if (d && (!id || !targetIds(d.target).includes(id) || !dirty(d))) putAside()
        if (!id) setNotice(null)
        const { commenting } = live.current
        stopPicking()
        live.current.commenting = commenting && !!id
        engine()?.markCommenting(live.current.commenting)
        if (!id || !commenting) return
        live.current.picking = id
        engine()?.postTo(id, { type: 'inspect', on: true, comment: true })
      },
      toggle: () => toggle(),
      whole(id) {
        if (!mayLeave()) return
        const width = engine()?.fullWidth ?? 0
        const route = live.current.href
        open({
          target: { kind: 'object', object: id, width, ...(route ? { route } : {}) },
          text: '',
        })
      },
      mayLeave,
    }),
    [close, dirty, engine, follow, mayLeave, open, pickIn, putAside, send, stopPicking, toggle],
  )

  const e = engine()
  const name = (id: string) => (e && !e.objectBox(id) ? 'Deleted object' : (e?.nameOf(id) ?? id))
  const crumb = (t: CommentTarget) =>
    t.kind === 'element'
      ? `${name(t.object)} › ${t.label}`
      : t.kind === 'object'
        ? `${name(t.object)} · whole object`
        : `${t.objects.length} objects · new round`

  const drafts = list.filter((c) => c.status === 'draft')
  const shots = draft?.shots ?? []
  const shotN = shots.length
  const at = Math.min(shotAt, Math.max(shotN - 1, 0))
  if (shots[at]) lastShot.current = shots[at]
  const shown = shots[at] ?? lastShot.current
  const describedBy =
    [
      holding && 'comment-hold',
      draft?.error && 'comment-error',
      draft?.shotError && 'comment-shot-error',
    ]
      .filter(Boolean)
      .join(' ') || undefined
  const anchor = draft ? boxes['@draft'] : null
  const stageW = e?.stage.clientWidth ?? 0
  const composerAt = (() => {
    if (!anchor) return { left: 0, top: 0 }
    if (full) return boxPlace(anchor, draft, boxH)
    return { left: composerX(anchor, stageW), top: Math.max(8, anchor.y) }
  })()
  const hoverBox = (() => {
    if (!hover || !e) return null
    const fb = e.frameBox(hover.id)
    if (!fb) return null
    return {
      x: Math.round(fb.x + hover.box.x * fb.scale) - 1,
      y: Math.round(fb.y + hover.box.y * fb.scale) - 1,
      width: Math.round(hover.box.width * fb.scale) + 2,
      height: Math.round(hover.box.height * fb.scale) + 2,
    }
  })()

  // The box grows as it is typed in, and stays on screen.
  const showing = !!draft && !!anchor
  useEffect(() => {
    const el = composerRef.current
    if (!showing || !el) return
    const seen = new ResizeObserver(() => setBoxH(el.offsetHeight))
    seen.observe(el)
    return () => seen.disconnect()
  }, [showing])

  /** Numbers drawn so far. One that would land on another sits 4px beside it: two comments on one
   * element, or on a box and the first thing in it. */
  const taken: { x: number; y: number; whole: boolean; shift: number; width: number }[] = []
  return (
    <>
      <div
        className={s.layer}
        aria-hidden={full ? undefined : true}
        data-full={full ? '' : undefined}
        data-comment-pins
        data-capture-hide
      >
        {list.map((c) => {
          const b = boxes[c.id]
          if (!b || b.hidden || (c.id === draft?.id && !full)) return null
          if (full) {
            const whole = c.target.kind !== 'element'
            const last = taken.findLast(
              (t) => t.whole === whole && Math.abs(t.x - b.x) < 20 && Math.abs(t.y - b.y) < 18,
            )
            // At least as wide as the number is drawn: 16px, and more for each digit after the first.
            const width = 8 + 8 * String(c.n).length
            const shift = last ? last.shift + Math.max(last.width, width) + 4 : 0
            taken.push({ x: b.x, y: b.y, whole, shift, width })
            return (
              <div
                key={c.id}
                className={s.outline}
                data-kind={c.target.kind}
                data-status={c.status}
                data-hot={rowHover === c.id || c.id === draft?.id || undefined}
                data-inside={b.x < 23 || undefined}
                style={
                  {
                    left: b.x,
                    top: b.y,
                    width: b.width,
                    height: b.height,
                    '--shift': `${shift}px`,
                  } as React.CSSProperties
                }
              >
                {/* ds-allow raw-element: the 16px number chip on an outline, as on the canvas, only pressable */}
                <button
                  type="button"
                  className={s.num}
                  aria-label={`Comment ${c.n}: ${c.text}`}
                  title={c.text}
                  onClick={() => void go(c)}
                >
                  <b>{c.n}</b>
                </button>
              </div>
            )
          }
          return (
            <div
              key={c.id}
              className={s.outline}
              data-kind={c.target.kind}
              data-status={c.status}
              data-hot={rowHover === c.id || undefined}
              style={{ left: b.x, top: b.y, width: b.width, height: b.height }}
            >
              <span className={s.num}>
                <b>{c.n}</b>
              </span>
            </div>
          )
        })}
        {hoverBox && (
          <div
            className={s.outline}
            data-hover
            style={{
              left: hoverBox.x,
              top: hoverBox.y,
              width: hoverBox.width,
              height: hoverBox.height,
            }}
          />
        )}
        {anchor && !anchor.hidden && !(full && draft?.id) && (
          <div
            className={s.outline}
            data-kind={draft?.target.kind}
            style={{ left: anchor.x, top: anchor.y, width: anchor.width, height: anchor.height }}
          />
        )}
      </div>

      {list.length > 0 && (
        <section
          ref={batchRef}
          className={s.batch}
          data-full={full ? '' : undefined}
          data-writing={draft ? '' : undefined}
          aria-label="Comment batch"
          data-chrome
          data-capture-hide
          data-minimized={minimized || undefined}
        >
          <header className={s.head}>
            <span className={s.title}>
              Batch
              <span className={s.count}>
                {list.length} comment{list.length === 1 ? '' : 's'}
              </span>
            </span>
            <IconButton
              label={minimized ? 'Expand batch' : 'Minimize batch'}
              size="small"
              onClick={toggleMin}
            >
              {minimized ? (
                <ChevronUp size={14} aria-hidden />
              ) : (
                <ChevronDown size={14} aria-hidden />
              )}
            </IconButton>
          </header>
          {!minimized && (
            <ol className={s.rows}>
              {list.map((c) => {
                const failed = c.status === 'done' && c.couldNotDo
                return (
                  <li
                    key={c.id}
                    data-row={c.id}
                    className={s.row}
                    data-status={failed ? 'failed' : c.status}
                    onPointerEnter={() => setRowHover(c.id)}
                    onPointerLeave={() => setRowHover(null)}
                    onFocus={() => full && setRowHover(c.id)}
                    onBlur={() => full && setRowHover(null)}
                  >
                    <span className={s.rowNum}>{c.n}</span>
                    <span className={s.rowBody}>
                      {c.status === 'draft' || full ? (
                        <Button
                          variant="ghost"
                          className={s.rowText}
                          title={full ? c.text : 'Edit'}
                          onClick={() =>
                            full
                              ? void go(c)
                              : open({
                                  target: c.target,
                                  id: c.id,
                                  text: c.text,
                                  shots: savedShots(c),
                                })
                          }
                        >
                          {c.text}
                        </Button>
                      ) : (
                        <span className={s.rowText} title={c.text}>
                          {c.text}
                        </span>
                      )}
                      {failed ? (
                        <span className={s.rowNote}>
                          Claude couldn't: {c.note || 'no reason given'}
                        </span>
                      ) : (
                        <span className={s.rowMeta}>
                          <span className={s.rowCrumb} dir="auto" title={crumb(c.target)}>
                            {crumb(c.target)}
                          </span>
                          {attachedOf(c).length > 0 && (
                            <span
                              className={s.rowPics}
                              title={`${shotCount(attachedOf(c).length)} attached`}
                            >
                              <Image size={12} aria-hidden />
                              {attachedOf(c).length}
                            </span>
                          )}
                          {c.status !== 'draft' && (
                            <span className={s.rowStatus}>
                              ·{' '}
                              {c.delivery === 'missed' ? 'not delivered' : (c.delivery ?? c.status)}
                            </span>
                          )}
                          {boxes[c.id]?.hidden === 'gone' && (
                            <span className={s.rowStatus}>· hidden at this width</span>
                          )}
                          {boxes[c.id]?.hidden === 'away' && c.target.kind !== 'objects' && (
                            <span className={s.rowRoute} title={c.target.route}>
                              · on {c.target.route}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    {c.status !== 'working' && (
                      <IconButton
                        className={s.rowAction}
                        label={failed ? `Dismiss comment ${c.n}` : `Remove comment ${c.n}`}
                        size="small"
                        onClick={() => void remove(c)}
                      >
                        <X size={14} aria-hidden />
                      </IconButton>
                    )}
                  </li>
                )
              })}
            </ol>
          )}
          {list.some((c) => c.delivery === 'missed') && (
            <p className={s.error} role="alert">
              {sessions?.length === 0
                ? 'Waiting for Claude Code. It gets these when it starts.'
                : "Claude Code isn't listening. Type anything there to hand these over."}
            </p>
          )}
          {drafts.length > 0 && !minimized && (
            <footer className={s.foot}>
              {sendError && (
                <p className={s.error} role="alert">
                  {sendError}
                </p>
              )}
              {sessions?.length === 0 ? (
                <>
                  <div className={s.alert} role="status">
                    <TriangleAlert size={16} className={s.warn} aria-hidden />
                    <p>
                      <b>No Claude Code is open in this project.</b> Open one and it gets{' '}
                      {drafts.length === 1 ? 'this comment' : `these ${drafts.length} comments`}{' '}
                      when it starts.
                    </p>
                  </div>
                  <div className={s.pair}>
                    <Button variant="accent" disabled={sending} onClick={() => void openClaude()}>
                      Open Claude Code here
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={sending}
                      onClick={() => void send({ copy: true })}
                    >
                      Copy prompt
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  {menu && sessions && (
                    <div
                      ref={menuRef}
                      id="comment-send-menu"
                      className={s.menu}
                      role="menu"
                      aria-labelledby="comment-send-menu-head"
                      onKeyDown={menuKeys}
                    >
                      <p id="comment-send-menu-head" className={s.menuHead}>
                        Send {commentCount(drafts.length)} to
                      </p>
                      {sessions.map((x) => (
                        <button
                          key={x.id}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          className={s.item}
                          onClick={() => void send({ to: x.id })}
                        >
                          <span className={s.itemName}>{x.name || 'Claude Code'}</span>
                          <span className={s.itemMeta}>
                            {x.busy
                              ? `Busy, reads ${drafts.length === 1 ? 'it' : 'them'} after its step`
                              : 'Idle'}{' '}
                            · started {clock.format(x.startedAt)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <Button
                    ref={sendRefEl}
                    variant="accent"
                    className={s.send}
                    disabled={sending}
                    {...((sessions?.length ?? 0) > 1 && {
                      'aria-haspopup': 'menu' as const,
                      'aria-expanded': menu,
                      'aria-controls': menu ? 'comment-send-menu' : undefined,
                    })}
                    onKeyDown={(ev) => {
                      if ((sessions?.length ?? 0) < 2 || !['ArrowUp', 'ArrowDown'].includes(ev.key))
                        return
                      ev.preventDefault()
                      setMenu(true)
                    }}
                    onClick={() =>
                      menu
                        ? setMenu(false)
                        : void send(
                            sessions?.length === 1 && sessions[0] ? { to: sessions[0].id } : {},
                          )
                    }
                  >
                    <span>
                      {sending
                        ? 'Sending…'
                        : sendError
                          ? 'Try again'
                          : `Send ${commentCount(drafts.length)}`}
                    </span>
                    {sessions && sessions.length > 1 ? (
                      <span className={s.sendTo}>
                        Choose a session
                        <ChevronUp size={14} aria-hidden />
                      </span>
                    ) : sessions?.length === 1 ? (
                      <span className={s.sendTo} title={sessions[0]?.name}>
                        to {sessions[0]?.name || 'Claude Code'}
                      </span>
                    ) : null}
                  </Button>
                </>
              )}
            </footer>
          )}
        </section>
      )}

      {draft && anchor && (
        // biome-ignore lint/a11y/noStaticElementInteractions: a file drop target; Add screenshot and paste do the same from the keyboard
        <div
          ref={composerRef}
          className={s.composer}
          style={composerAt}
          data-full={full ? '' : undefined}
          onKeyDown={(ev) => {
            // From its buttons; the text field has its own.
            if (!full || ev.key !== 'Escape') return
            ev.preventDefault()
            putAside()
          }}
          onBlur={() => {
            // With commenting off, a click on the page closes a box with nothing new in it.
            if (!full || live.current.commenting) return
            requestAnimationFrame(() => {
              const d = live.current.draft
              if (d && !dirty(d) && document.activeElement instanceof HTMLIFrameElement) close()
            })
          }}
          data-chrome
          data-capture-hide
          data-own-keys
          data-drag={dragging || undefined}
          onDragEnter={(ev) => {
            if (!ev.dataTransfer.types.includes('Files')) return
            ev.preventDefault()
            dragDepth.current++
            setDragging(true)
          }}
          onDragOver={(ev) => {
            if (!dragDepth.current) return
            ev.preventDefault()
            ev.stopPropagation()
          }}
          onDragLeave={() => {
            if (--dragDepth.current > 0) return
            dragDepth.current = 0
            setDragging(false)
          }}
          onDrop={(ev) => {
            if (!dragDepth.current) return
            ev.preventDefault()
            ev.stopPropagation()
            dragDepth.current = 0
            setDragging(false)
            void attach([...ev.dataTransfer.files])
          }}
        >
          <div className={s.composerHead}>
            <div className={s.crumb} dir="auto" title={crumb(draft.target)}>
              {crumb(draft.target)}
            </div>
            <IconButton label="Close" shortcut="Esc" size="small" onClick={full ? putAside : close}>
              <X size={14} aria-hidden />
            </IconButton>
          </div>
          <textarea
            ref={fieldRef}
            className={s.field}
            aria-label={`Comment on ${crumb(draft.target)}`}
            aria-invalid={draft.error ? true : undefined}
            aria-describedby={describedBy}
            placeholder="What should change?"
            // biome-ignore lint/a11y/noAutofocus: the composer opens from a deliberate click and exists to be typed in
            autoFocus
            rows={2}
            value={draft.text}
            onChange={(ev) => {
              const { error: _gone, ...rest } = draft
              setHolding(false)
              setDraft({ ...rest, text: ev.target.value })
            }}
            onKeyDown={(ev) => {
              if (ev.nativeEvent.isComposing) return
              if (ev.key === 'Escape') {
                ev.preventDefault()
                ev.stopPropagation()
                if (full) putAside()
                else close()
              } else if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault()
                void commit(ev.ctrlKey || ev.metaKey)
              }
            }}
          />
          {holding && (
            <p id="comment-hold" className={s.hold}>
              {HOLD}
            </p>
          )}
          {draft.error && (
            <p id="comment-error" className={s.error} role="alert">
              Couldn't save: {draft.error}. Enter tries again.
            </p>
          )}
          {/* Opens with the first screenshot and closes with the last (DESIGN: dur-move). */}
          <div className={s.reveal} data-on={shotN > 0 || undefined} inert={shotN === 0}>
            <div>
              {shown && (
                <div
                  className={s.shot}
                  style={fadeFrom ? { backgroundImage: `url("${fadeFrom}")` } : undefined}
                >
                  <img
                    key={shown.key}
                    src={shown.url}
                    alt={shown.name}
                    className={fadeFrom ? s.fadeIn : undefined}
                  />
                  <IconButton
                    ref={rmRef}
                    className={s.shotRemove}
                    label={`Remove ${shown.name}`}
                    size="small"
                    onClick={(ev) => void removeShot(at, ev.detail === 0)}
                  >
                    <X size={12} aria-hidden />
                  </IconButton>
                </div>
              )}
            </div>
          </div>
          {draft.shotError && (
            <p id="comment-shot-error" className={s.error} role="alert">
              {draft.shotError}
            </p>
          )}
          <div className={s.attachRow}>
            <Button
              ref={addRef}
              variant="ghost"
              className={s.add}
              aria-disabled={shotN >= MAX_SHOTS || undefined}
              title="Paste with Ctrl+V, drop, or pick a file"
              onClick={() =>
                shotN >= MAX_SHOTS ? shotError(draft, FULL) : fileInput.current?.click()
              }
            >
              <ImagePlus size={14} aria-hidden />
              Add screenshot
            </Button>
            {shotN > 1 && (
              <div className={s.pager}>
                <IconButton
                  label="Previous screenshot"
                  size="small"
                  onClick={(ev) => step(-1, ev.detail === 0)}
                >
                  <ChevronLeft size={14} aria-hidden />
                </IconButton>
                <span className={s.pagerPos} aria-live="polite">
                  {at + 1} of {shotN}
                </span>
                <IconButton
                  label="Next screenshot"
                  size="small"
                  onClick={(ev) => step(1, ev.detail === 0)}
                >
                  <ChevronRight size={14} aria-hidden />
                </IconButton>
              </div>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(ev) => {
              void attach([...(ev.target.files ?? [])])
              ev.target.value = ''
            }}
          />
          <div className={s.drop} aria-hidden>
            <span className={s.dropLabel}>
              <ImagePlus size={14} aria-hidden />
              Drop to attach
            </span>
            <span className={s.dropHint}>Up to {MAX_SHOTS} screenshots</span>
          </div>
        </div>
      )}

      {full && notice && (
        <p className={s.notice} data-full data-capture-hide aria-hidden>
          {notice}
        </p>
      )}
      <div className="visually-hidden" role="status" data-full={full ? '' : undefined}>
        {said}
      </div>
    </>
  )
}
