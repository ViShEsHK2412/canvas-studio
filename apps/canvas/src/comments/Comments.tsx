// Canvas comments (roadmap Phase 5; look = comment variant 10, "Outline + Queue", round-025).
// A numbered batch: each comment outlines its target (element, whole object or group) with a number
// chip; the batch lists in the corner and goes to Claude Code with Send (Ctrl+Enter).
// Element targets reuse the CSS block's picker (packages/runtime/src/inspect.js) inside the object.

import type { FromObject } from '@canvas/runtime'
import { Button, IconButton, Kbd } from '@canvas/ui'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { CanvasEngine } from '../canvas/engine.ts'
import { blockRules } from '../code/cssMap.ts'
import { api, type Comment, type CommentCaptures, type CommentTarget } from '../state/api.ts'
import { planCaptures, type Rect, renderShots } from './capture.ts'
import s from './comments.module.css'

type Box = { x: number; y: number; width: number; height: number }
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
}

interface Draft {
  target: CommentTarget
  /** Editing an existing comment. */
  id?: string
  text: string
  /** The last save failed: the text stays and this says why. */
  error?: string
}

const OUTSET = { element: 1, object: 1, objects: 6 } as const
const COMPOSER_W = 280

const MIN_KEY = 'canvas.comments.minimized'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const errText = (e: unknown) => (e as Error)?.message || 'the canvas server did not answer'
const targetIds = (t: CommentTarget) => (t.kind === 'objects' ? t.objects : [t.object])
/** How long Save waits for a capture still being taken before the server re-renders instead. */
const CAPTURE_WAIT_MS = 2000
/** A browser tab has no window to grab: ask first, so its overlays never blink for nothing. */
let hasWindow = false
const twoFrames = () =>
  new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())))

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
  const [boxes, setBoxes] = useState<Record<string, Box | null>>({})
  const [minimized, setMinimized] = useState(() => localStorage.getItem(MIN_KEY) === '1')
  const [sendError, setSendError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const live = useRef({
    picking: null as string | null,
    pendingPick: null as { x: number; y: number } | null,
    draft: null as Draft | null,
    list: [] as Comment[],
    /** The live pictures of a new draft's target, taken when it opened. */
    capture: null as Promise<CommentCaptures | null> | null,
  })
  live.current.draft = draft
  live.current.list = list

  useEffect(() => {
    api
      .comments()
      .then((r) => setList(r.comments))
      .catch(() => {})
  }, [])

  /** Where a target sits on screen (stage px), outset like variant 10. */
  const screenBox = useCallback(
    (t: CommentTarget): Box | null => {
      const e = engine()
      if (!e) return null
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

  // Follow the canvas: one read per frame, re-render only when a box moved.
  useEffect(() => {
    let raf = 0
    let prev: Record<string, Box | null> = {}
    const tick = () => {
      const next: Record<string, Box | null> = {}
      for (const c of live.current.list) next[c.id] = screenBox(c.target)
      const d = live.current.draft
      if (d) next['@draft'] = screenBox(d.target)
      if (!same(next, prev)) {
        prev = next
        setBoxes(next)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [screenBox])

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
        const layer = document.querySelector<HTMLElement>(`.${s.layer}`)?.getBoundingClientRect()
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
        if (e.camera !== cam) return null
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
    (d: Draft) => {
      setHover(null)
      setDraft(d)
      // A new comment: picture what the user is looking at now. Editing keeps the first pictures.
      live.current.capture = d.id
        ? null
        : grab(d.target, live.current.list.filter((c) => c.status === 'draft').length + 1)
    },
    [grab],
  )

  const close = useCallback(() => {
    setDraft(null)
    setHover(null)
    live.current.capture = null
  }, [])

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
          await api.addComment(d.target, d.text, captures)
        }
      } catch (e) {
        // Keep what was typed; Enter tries again.
        setDraft((cur) => (cur === d || cur?.text === d.text ? { ...d, error: errText(e) } : cur))
        return
      }
      close()
      if (andSend) void sendRef.current()
    },
    [close],
  )

  const send = useCallback(async () => {
    if (!live.current.list.some((c) => c.status === 'draft')) return
    setSending(true)
    try {
      await api.sendComments()
      setSendError(null)
    } catch (e) {
      setSendError(errText(e))
    } finally {
      setSending(false)
    }
  }, [])
  const sendRef = useRef(send)
  sendRef.current = send

  const remove = useCallback(
    async (c: Comment) => {
      try {
        await api.removeComment(c.id)
      } catch (e) {
        notify('error', `Couldn't remove comment ${c.n}: ${errText(e)}`)
      }
    },
    [notify],
  )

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
        if (id !== live.current.picking) return
        if (msg.type === 'ready') {
          const e = engine()
          e?.postTo(id, { type: 'inspect', on: true })
          const p = live.current.pendingPick
          if (p) e?.postTo(id, { type: 'pick-at', x: p.x, y: p.y })
          live.current.pendingPick = null
        } else if (msg.type === 'hover') {
          if (live.current.draft) return
          setHover(msg.name === null ? null : { id, box: msg.box })
        } else if (msg.type === 'picked') {
          if (live.current.draft?.text.trim()) return
          engine()?.postTo(id, { type: 'unpick' })
          const target: CommentTarget = {
            kind: 'element',
            object: id,
            path: msg.path,
            label: msg.name,
            rect: msg.box,
          }
          open({ target, text: '' })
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
        setList(next)
      },
      entered(id) {
        if (id !== live.current.picking) stopPicking()
      },
      escape() {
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
        stopPicking()
        if (!live.current.draft?.text.trim()) close()
      },
      send() {
        void send()
      },
    }),
    [close, engine, open, pickIn, send, stopPicking],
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
  const anchor = draft ? boxes['@draft'] : null
  const stageW = e?.stage.clientWidth ?? 0
  const composerX = anchor
    ? anchor.x + anchor.width + 8 + COMPOSER_W <= stageW
      ? anchor.x + anchor.width + 8
      : Math.max(8, anchor.x - 8 - COMPOSER_W)
    : 0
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

  return (
    <>
      <div className={s.layer} aria-hidden data-capture-hide>
        {list.map((c) => {
          const b = boxes[c.id]
          if (!b || c.id === draft?.id) return null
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
        {anchor && (
          <div
            className={s.outline}
            data-kind={draft?.target.kind}
            style={{ left: anchor.x, top: anchor.y, width: anchor.width, height: anchor.height }}
          />
        )}
      </div>

      {draft && anchor && (
        <div
          className={s.composer}
          style={{ left: composerX, top: Math.max(8, anchor.y) }}
          data-chrome
          data-capture-hide
          data-own-keys
        >
          <div className={s.composerHead}>
            <div className={s.crumb} dir="auto" title={crumb(draft.target)}>
              {crumb(draft.target)}
            </div>
            <IconButton label="Close" shortcut="Esc" size="small" onClick={close}>
              <X size={14} aria-hidden />
            </IconButton>
          </div>
          <textarea
            className={s.field}
            aria-label={`Comment on ${crumb(draft.target)}`}
            aria-invalid={draft.error ? true : undefined}
            aria-describedby={draft.error ? 'comment-error' : undefined}
            placeholder="What should change?"
            // biome-ignore lint/a11y/noAutofocus: the composer opens from a deliberate click and exists to be typed in
            autoFocus
            rows={2}
            value={draft.text}
            onChange={(ev) => {
              const { error: _gone, ...rest } = draft
              setDraft({ ...rest, text: ev.target.value })
            }}
            onKeyDown={(ev) => {
              if (ev.nativeEvent.isComposing) return
              if (ev.key === 'Escape') {
                ev.preventDefault()
                ev.stopPropagation()
                close()
              } else if (ev.key === 'Enter' && !ev.shiftKey) {
                ev.preventDefault()
                void commit(ev.ctrlKey || ev.metaKey)
              }
            }}
          />
          {draft.error && (
            <p id="comment-error" className={s.error} role="alert">
              Couldn't save: {draft.error}. Enter tries again.
            </p>
          )}
        </div>
      )}

      {list.length > 0 && (
        <section
          className={s.batch}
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
                    className={s.row}
                    data-status={failed ? 'failed' : c.status}
                    onPointerEnter={() => setRowHover(c.id)}
                    onPointerLeave={() => setRowHover(null)}
                  >
                    <span className={s.rowNum}>{c.n}</span>
                    <span className={s.rowBody}>
                      {c.status === 'draft' ? (
                        <Button
                          variant="ghost"
                          className={s.rowText}
                          title="Edit"
                          onClick={() => open({ target: c.target, id: c.id, text: c.text })}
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
                          <span className={s.rowCrumb} dir="auto">
                            {crumb(c.target)}
                          </span>
                          {c.status !== 'draft' && (
                            <span className={s.rowStatus}>· {c.status}</span>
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
          {drafts.length > 0 && !minimized && (
            <footer className={s.foot}>
              {sendError && (
                <p className={s.error} role="alert">
                  Couldn't send: {sendError}.
                </p>
              )}
              <Button
                variant="accent"
                className={s.send}
                disabled={sending}
                onClick={() => void send()}
              >
                {sending ? 'Sending…' : sendError ? 'Try again' : 'Send to Claude'}{' '}
                <Kbd>Ctrl ↵</Kbd>
              </Button>
            </footer>
          )}
        </section>
      )}
    </>
  )
}
