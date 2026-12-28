// Phase 4 (planning/11): pick an element inside an object and edit its CSS in a block beside it.
// The object's inspector (packages/runtime/src/inspect.js) finds the element and its matching rules;
// this draws the outlines, the funnel and the block in screen space, maps the rules to file lines
// (cssMap.ts), applies edits live and saves them into the real stylesheet.
import type { Box, FromObject } from '@canvas/runtime'
import {
  Button,
  CssRuleBlock,
  Funnel,
  IconButton,
  namesFrom,
  PickOutline,
  type Rect,
} from '@canvas/ui'
import { X } from 'lucide-react'
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { CanvasEngine, FrameBox } from '../canvas/engine.ts'
import { ApiError, api } from '../state/api.ts'
import {
  appendRule,
  type BlockRule,
  blockRules,
  linkStylesheet,
  parseRules,
  syntaxError,
  writeRule,
} from './cssMap.ts'
import s from './inspector.module.css'

type Picked = Extract<FromObject, { type: 'picked' }>
type Hover = { name: string; box: Box; deep: boolean; alt: boolean }

export interface InspectorHandle {
  /** Toggle picking in this object (the selected one). */
  /** Pick (CSS panel) or measure (clicks build the measured set) in this object. */
  toggle: (id: string, measure?: boolean) => void
  /** Esc: stop picking, then close the block. True when it was used. */
  escape: () => boolean
  /** A message from an object page. */
  message: (id: string, msg: FromObject) => void
  /** The object stopped being interacted with (Esc, a click on the canvas). */
  left: () => void
  /** A double-click on the canvas outside the picked object (or on empty canvas) closes the block. */
  dismiss: (id: string | null) => void
  readonly picking: boolean
}

interface Files {
  text: Record<string, string>
  revision: number
}

const SAVE_MS = 400
// The block sits 48px out from the object, never under it; 16px from the stage's edges.
const GAP = 48
const EDGE = 16

const same = (a: FrameBox | null, b: FrameBox | null) =>
  a === b ||
  (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

export function Inspector({
  engine,
  onPickingChange,
  notify,
  onOpenFile,
  ref,
}: {
  engine: () => CanvasEngine | null
  onPickingChange: (on: boolean) => void
  notify: (level: 'info' | 'warning' | 'error', message: string) => void
  /** The block header's file:line: open the whole file there in the files panel. */
  onOpenFile?: (id: string, file: string, line: number) => void
  ref?: React.Ref<InspectorHandle>
}) {
  const [target, setTarget] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [using, setUsing] = useState(false)
  const [hover, setHover] = useState<Hover | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [elBox, setElBox] = useState<Box | null>(null)
  const [marked, setMarked] = useState<Box[]>([])
  const [files, setFiles] = useState<Files | null>(null)
  const [frame, setFrame] = useState<FrameBox | null>(null)
  const [blockSize, setBlockSize] = useState({ width: 0, height: 0 })
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [lost, setLost] = useState(false)
  // Where the user dragged the block: an offset from the object's corner in object pixels, so it
  // stays put beside the object through pans and zooms. Null = placed automatically.
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null)
  // The rule being edited, by file:line:selector; null = the element's own (last) rule.
  const [editKey, setEditKey] = useState<string | null>(null)
  // A rule just added (Add rule / Only this one): the editor moves to it once the object reports it.
  const newRule = useRef<{ file: string; selector: string; line: number } | null>(null)
  // The last edit made a stylesheet that doesn't parse (shown live, not saved).
  const [syntax, setSyntax] = useState<string | null>(null)
  /** Reading the object's files failed: shown in the block with Retry. */
  const [filesError, setFilesError] = useState<string | null>(null)
  /** The last save failed: the edit stays queued and this stays up until a save succeeds. */
  const [saveError, setSaveError] = useState<string | null>(null)
  /** Someone else changed the file being edited: theirs is shown, ours waits for Keep mine. */
  const [conflict, setConflict] = useState<{ id: string; file: string; text: string } | null>(null)
  /** Bumped when the files are replaced from outside, so the editor drops its own copy. */
  const [reset, setReset] = useState(0)
  // Names the object defines across all its stylesheets and <style> blocks (for the hints).
  const hintNamesOf = useMemo(() => {
    const text = files?.text ?? {}
    return namesFrom(
      Object.entries(text).flatMap(([name, body]) =>
        name.endsWith('.css')
          ? [body]
          : name.endsWith('.html')
            ? [...body.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? '')
            : [],
      ),
    )
  }, [files])
  const blockRef = useRef<HTMLElement | null>(null)

  // The latest values for callbacks that outlive a render (messages, timers).
  const [measuring, setMeasuring] = useState(false)
  const live = useRef({ target, picking, picked, files, measuring })
  live.current = { target, picking, picked, files, measuring }
  const saveTimer = useRef(0)
  const pending = useRef<{ id: string; file: string; text: string } | null>(null)
  const lastLocal = useRef(0)
  const frameRef = useRef<typeof frame>(null)
  const syntaxTimer = useRef(0)

  const setPickingBoth = useCallback(
    (on: boolean) => {
      setPicking(on)
      onPickingChange(on)
    },
    [onPickingChange],
  )

  const loadFiles = useCallback(async (id: string) => {
    setFilesError(null)
    try {
      const o = await api.object(id)
      if (live.current.target !== id) return
      setFiles({ text: o.files, revision: o.manifest.revision })
    } catch (e) {
      if (live.current.target === id) setFilesError((e as Error).message)
    }
  }, [])

  const stopPicking = useCallback(() => {
    const id = live.current.target
    if (id) engine()?.postTo(id, { type: 'inspect', on: false })
    setHover(null)
    setUsing(false)
    setPickingBoth(false)
  }, [engine, setPickingBoth])

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current)
    const p = pending.current
    const f = live.current.files
    if (!p || !f) return
    pending.current = null
    try {
      const r = await api.updateObject(p.id, f.revision, { [p.file]: p.text })
      setFiles((cur) => (cur ? { ...cur, revision: r.revision } : cur))
      setSaveError(null)
      setConflict((c) => (c && c.file === p.file ? null : c))
    } catch (e) {
      const d =
        e instanceof ApiError && e.code === 'conflict'
          ? (e.detail as { revision: number; files: Record<string, string> } | undefined)
          : undefined
      if (d) {
        // Someone else wrote another file: ours still applies on top of theirs.
        if (d.files[p.file] === f.text[p.file] || d.files[p.file] === p.text) {
          setFiles({ text: { ...d.files, [p.file]: p.text }, revision: d.revision })
          pending.current = p
          return void flush()
        }
        // They changed the same file: never overwrite their edit silently. Theirs is shown (the
        // editor reloads from it); ours stays one click away until the user picks.
        setFiles({ text: d.files, revision: d.revision })
        live.current.files = { text: d.files, revision: d.revision }
        setReset((n) => n + 1)
        const theirs = d.files[p.file]
        if (typeof theirs === 'string')
          engine()?.postTo(p.id, { type: 'css', file: p.file, text: theirs })
        setConflict(p)
        return
      }
      // Keep the edit queued (unless a newer one replaced it) and say so until a save works.
      pending.current ??= p
      setSaveError(`${p.file} isn't saved: ${(e as Error).message}`)
    }
  }, [engine])

  const close = useCallback(() => {
    void flush()
    const id = live.current.target
    if (id) {
      engine()?.postTo(id, { type: 'unpick' })
      engine()?.postTo(id, { type: 'inspect', on: false })
    }
    setPicked(null)
    setElBox(null)
    setMarked([])
    setMeasuring(false)
    setHover(null)
    setUsing(false)
    setLost(false)
    setMoved(null)
    setEditKey(null)
    clearTimeout(syntaxTimer.current)
    setSyntax(null)
    setFilesError(null)
    setSaveError(null)
    setConflict(null)
    setFiles(null)
    setTarget(null)
    setPickingBoth(false)
  }, [engine, flush, setPickingBoth])

  const start = useCallback(
    (id: string, measure = false) => {
      const e = engine()
      if (!e) return
      if (live.current.target && live.current.target !== id) close()
      setTarget(id)
      live.current.target = id
      setMeasuring(measure)
      live.current.measuring = measure
      e.enter(id)
      setPickingBoth(true)
      // The page may still be loading: `ready` sends this again.
      e.postTo(id, { type: 'inspect', on: true, measure })
      void loadFiles(id)
    },
    [close, engine, loadFiles, setPickingBoth],
  )

  useImperativeHandle(
    ref,
    () => ({
      get picking() {
        return live.current.picking
      },
      toggle(id, measure = false) {
        const same = live.current.picking && live.current.target === id
        // Measuring leaves nothing behind when it stops: no picked element, no CSS panel.
        if (same && live.current.measuring === measure) {
          if (measure) close()
          else stopPicking()
        } else start(id, measure)
      },
      escape() {
        if (live.current.picking) {
          if (live.current.measuring) close()
          else stopPicking()
          engine()?.leave()
          return true
        }
        if (live.current.target) {
          close()
          return true
        }
        return false
      },
      left() {
        if (live.current.picking && live.current.measuring) close()
        else if (live.current.picking) stopPicking()
      },
      dismiss(id) {
        if (live.current.target && id !== live.current.target) close()
      },
      message(id, msg) {
        if (id !== live.current.target) return
        switch (msg.type) {
          case 'ready':
            // A reload (HTML/JS changed): load the inspector again and find the element by its path.
            if (live.current.picking || live.current.picked) {
              const path = live.current.picked?.path
              engine()?.postTo(id, {
                type: 'inspect',
                on: live.current.picking,
                measure: live.current.measuring,
                ...(path ? { path } : {}),
              })
              if (!live.current.picking && path)
                engine()?.postTo(id, { type: 'inspect', on: false })
              void loadFiles(id)
            }
            break
          case 'hover':
            setHover(
              msg.name === null
                ? null
                : { name: msg.name, box: msg.box, deep: msg.deep, alt: !!msg.alt },
            )
            break
          case 'picked':
            setPicked(msg)
            setElBox(msg.box)
            setLost(false)
            break
          case 'boxes':
            setElBox(msg.picked)
            setMarked(msg.marked ?? [])
            break
          case 'lost':
            setLost(true)
            break
          case 'using':
            setUsing(msg.on)
            if (msg.on) setHover(null)
            break
          case 'pick-toggle':
            if (live.current.picking && live.current.measuring) close()
            else if (live.current.picking) stopPicking()
            else start(id)
            break
          case 'css-applied':
            // A change from elsewhere (Claude, another editor): read the files again so the block's
            // lines match what's on disk. Our own live edits don't need it.
            if (!pending.current && performance.now() - lastLocal.current > 1500) void loadFiles(id)
            break
        }
      },
    }),
    [close, engine, loadFiles, start, stopPicking],
  )

  // Follow the object through camera moves, drags and resizes: one read per frame while open.
  useEffect(() => {
    if (!target) return
    let raf = 0
    let prev: FrameBox | null = null
    const tick = () => {
      const e = engine()
      const fb = e?.frameBox(target) ?? e?.objectBox(target) ?? null
      if (!same(fb, prev)) {
        prev = fb
        setFrame(fb)
      }
      const st = e?.stage
      if (st) {
        const w = st.clientWidth
        const h = st.clientHeight
        setStageSize((p) => (p.width === w && p.height === h ? p : { width: w, height: h }))
      }
      const b = blockRef.current
      if (b) {
        const w = b.offsetWidth
        const h = b.offsetHeight
        setBlockSize((p) => (p.width === w && p.height === h ? p : { width: w, height: h }))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, target])

  // The canvas overlay measures from the picked element to the one Alt points at, and the rulers
  // show the picked element's extent.
  const measureTo = picking && hover?.alt ? hover.box : null
  useEffect(() => {
    // Before a pick, the hovered element alone still measures to the ruler guides (align-ui).
    const on = target && (elBox || measureTo) && !lost && !using
    engine()?.setElement(on ? { id: target, picked: elBox, marked, to: measureTo } : null)
  }, [target, elBox, marked, lost, using, measureTo, engine])

  // Claude reads the picked element from get_workspace ("make this bigger").
  const pickedKey = picked && target ? `${target}|${picked.path}|${picked.rules.length}` : ''
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key says when the pick changed
  useEffect(() => {
    if (!pickedKey || !picked || !target || !files) {
      void api.picked(null).catch(() => {})
      return
    }
    const rs = blockRules(picked.rules, files.text, picked.inline)
    void api
      .picked({
        object: target,
        name: picked.name,
        path: picked.path,
        ...(picked.react ? { react: picked.react } : {}),
        rules: rs.map((r) => ({
          file: r.file,
          line: r.line,
          selector: r.selector,
          ...(r.match.state ? { state: r.match.state } : {}),
        })),
      })
      .catch(() => {})
  }, [pickedKey, !!files])

  // Unsaved text goes to disk before the tab closes.
  useEffect(() => {
    const onHide = () => void flush()
    addEventListener('pagehide', onHide)
    return () => removeEventListener('pagehide', onHide)
  }, [flush])

  const ruleKey = (r: BlockRule) => `${r.file}:${r.line}:${r.selector}`
  // Any rule found in a stylesheet file can be edited: a click on it moves the editor there.
  const rules: BlockRule[] = (
    picked && files ? blockRules(picked.rules, files.text, picked.inline) : []
  ).map((r) => (r.source ? { ...r, editable: true } : r))
  const chosen = editKey ? rules.findIndex((r) => ruleKey(r) === editKey) : -1
  const added = newRule.current
  const addedIndex = added
    ? rules.findIndex(
        (r) =>
          r.file === added.file &&
          !!r.source &&
          (r.selector.replace(/\s+/g, '') === added.selector.replace(/\s+/g, '') ||
            r.line === added.line),
      )
    : -1
  useEffect(() => {
    const r = rules[addedIndex]
    if (!r) return
    newRule.current = null
    setEditKey(ruleKey(r))
    requestAnimationFrame(() => blockRef.current?.querySelector('textarea')?.focus())
  })
  const own = (chosen >= 0 ? rules[chosen] : rules.findLast((r) => !r.state)) ?? null
  const ownSource = own?.source ?? null
  const hintNames = hintNamesOf
  const editable = !!ownSource && own?.file.endsWith('.css') === true
  // A stylesheet already broken on disk: none of its rules can be found, so say why it's read-only.
  const brokenFile = (() => {
    const file = own?.file
    if (!file?.endsWith('.css') || !files || ownSource) return null
    const bad = syntaxError(files.text[file] ?? '')
    return bad ? `${file} doesn't parse (${bad}), so its rules are read-only. Fix that line.` : null
  })()

  const onText = (text: string) => {
    const id = live.current.target
    const f = live.current.files
    if (!id || !f || !own || !ownSource) return
    const file = own.file
    const current = f.text[file] ?? ''
    // Re-find the rule in the current text: earlier edits moved everything after them.
    const fresh = parseRules(current)?.find((r) => r.index === ownSource.index) ?? ownSource
    const next = writeRule(current, fresh, text)
    if (next === current) return
    // Show it live, but never save a stylesheet that no longer parses: every rule in it would turn
    // read-only. The last good file stays; the next good edit saves.
    const bad = syntaxError(next)
    // Half-typed text is invalid for a moment on every keystroke: only say so once typing pauses.
    clearTimeout(syntaxTimer.current)
    if (bad)
      syntaxTimer.current = window.setTimeout(() => setSyntax(`${file} ${bad}: not saved`), 1500)
    else setSyntax(null)
    if (bad) {
      engine()?.postTo(id, { type: 'css', file, text: next })
      return
    }
    lastLocal.current = performance.now()
    setFiles({ ...f, text: { ...f.text, [file]: next } })
    live.current.files = { ...f, text: { ...f.text, [file]: next } }
    engine()?.postTo(id, { type: 'css', file, text: next })
    pending.current = { id, file, text: next }
    clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void flush(), SAVE_MS)
  }

  // --- layout in screen space --------------------------------------------------------------
  const toScreen = (b: Box): Rect | null =>
    frame
      ? {
          x: frame.x + b.x * frame.scale,
          y: frame.y + b.y * frame.scale,
          width: b.width * frame.scale,
          height: b.height * frame.scale,
        }
      : null
  const hoverRect = hover ? toScreen(hover.box) : null
  // In the element's own units: page px with its CSS scale divided out (align-ui).
  const ownSize = (b: Box) => ({
    width: b.width / (b.scale?.x ?? 1),
    height: b.height / (b.scale?.y ?? 1),
  })
  const pickedRect = elBox && !lost ? toScreen(elBox) : null

  frameRef.current = frame
  let blockRect: Rect | null = null
  if (frame && picked) {
    const W = stageSize.width
    const H = stageSize.height
    const w = blockSize.width || 380
    const h = blockSize.height || 200
    const clampX = (v: number) => Math.min(Math.max(EDGE, v), Math.max(EDGE, W - w - EDGE))
    const clampY = (v: number) => Math.min(Math.max(EDGE, v), Math.max(EDGE, H - h - EDGE))
    // Beside the object, then above or below it; where none fits, the place that covers the least
    // of the picked element (never parked on top of what's being edited).
    const el = pickedRect ?? { x: frame.x, y: frame.y, width: frame.width, height: frame.height }
    const tries = [
      { x: frame.x + frame.width + GAP, y: frame.y },
      { x: frame.x - GAP - w, y: frame.y },
      { x: frame.x, y: frame.y + frame.height + GAP },
      { x: frame.x, y: frame.y - GAP - h },
      { x: el.x + el.width + EDGE, y: el.y },
      { x: el.x - EDGE - w, y: el.y },
      { x: el.x, y: el.y + el.height + EDGE },
      { x: el.x, y: el.y - EDGE - h },
    ]
    const fits = (t: { x: number; y: number }) =>
      t.x >= EDGE && t.y >= EDGE && t.x + w <= W - EDGE && t.y + h <= H - EDGE
    const covers = (t: { x: number; y: number }) =>
      Math.max(0, Math.min(t.x + w, el.x + el.width) - Math.max(t.x, el.x)) *
      Math.max(0, Math.min(t.y + h, el.y + el.height) - Math.max(t.y, el.y))
    const best =
      tries.find(fits) ??
      tries
        .map((t) => ({ x: clampX(t.x), y: clampY(t.y) }))
        .reduce((a, b) => (covers(b) < covers(a) ? b : a))
    let x = clampX(best.x)
    let y = clampY(best.y)
    if (moved) {
      // Kept on the stage, so it can never be dragged out of reach.
      x = Math.min(Math.max(EDGE, frame.x + moved.x * frame.scale), Math.max(EDGE, W - w - EDGE))
      y = Math.min(Math.max(EDGE, frame.y + moved.y * frame.scale), Math.max(EDGE, H - 32 - EDGE))
    }
    blockRect = { x: Math.round(x), y: Math.round(y), width: w, height: h }
  }

  // Drag the block by its header; the pointer keeps its grip point on the header.
  function startDrag(e: React.PointerEvent<HTMLElement>, from: Rect | null) {
    if (!from || !frame) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const grab = { x: e.clientX - from.x, y: e.clientY - from.y }
    const move = (ev: PointerEvent) => {
      const f = frameRef.current
      if (!f) return
      setMoved({
        x: (ev.clientX - grab.x - f.x) / f.scale,
        y: (ev.clientY - grab.y - f.y) / f.scale,
      })
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  // Add rule (nothing styles the element) and Only this one (its rule is shared): append an empty
  // rule to the stylesheet, then the editor moves to it (plan 11 step 6). With no stylesheet yet,
  // styles.css is created and linked from index.html.
  const addRule = async (kind: 'add' | 'only') => {
    const id = live.current.target
    const f = live.current.files
    const p = live.current.picked
    if (!id || !f || !p?.selectors) return
    await flush()
    const cur = live.current.files ?? f
    const sheet =
      own?.file.endsWith('.css') && own.source
        ? own.file
        : 'styles.css' in cur.text
          ? 'styles.css'
          : (Object.keys(cur.text).find((n) => n.endsWith('.css')) ?? 'styles.css')
    // Only this one keeps the edited rule's state: from input:hover it makes #email:hover, not #email.
    const state = kind === 'only' ? own?.match.state : null
    const selector =
      kind === 'add'
        ? p.selectors.add
        : state
          ? (p.selectors.onlyIn?.[state] ?? `${p.selectors.only}:${state}`)
          : p.selectors.only
    // Already there (a second click, or written by hand): edit that rule, never append a copy.
    const squash = (sel: string) => sel.replace(/\s+/g, '')
    const there = rules.find(
      (r) => r.file === sheet && !!r.source && squash(r.selector) === squash(selector),
    )
    if (there) {
      setEditKey(ruleKey(there))
      requestAnimationFrame(() => blockRef.current?.querySelector('textarea')?.focus())
      return
    }
    const { text, line } = appendRule(cur.text[sheet] ?? '', selector)
    const write: Record<string, string> = { [sheet]: text }
    if (!(sheet in cur.text) && typeof cur.text['index.html'] === 'string')
      write['index.html'] = linkStylesheet(cur.text['index.html'], sheet)
    newRule.current = { file: sheet, selector, line }
    try {
      const r = await api.updateObject(id, cur.revision, write)
      setFiles({ text: { ...cur.text, ...write }, revision: r.revision })
    } catch (e) {
      newRule.current = null
      notify(
        'error',
        e instanceof ApiError && e.code === 'conflict'
          ? `${sheet} changed somewhere else just now. Try again.`
          : `Couldn't add the rule: ${(e as Error).message}`,
      )
    }
  }

  // Keep mine: write our version over theirs, on top of the revision we now have.
  const keepMine = () => {
    const c = conflict
    const f = live.current.files
    if (!c || !f) return
    setConflict(null)
    const next = { ...f, text: { ...f.text, [c.file]: c.text } }
    setFiles(next)
    live.current.files = next
    setReset((n) => n + 1)
    engine()?.postTo(c.id, { type: 'css', file: c.file, text: c.text })
    pending.current = c
    void flush()
  }

  if (!target) return null
  const label = picked ? `CSS of ${picked.name}` : 'CSS'
  return (
    <div className={s.layer} data-using={using || undefined} data-own-keys="" data-capture-hide>
      {picking && hoverRect && hover && !using ? (
        <PickOutline
          box={hoverRect}
          name={hover.name}
          deep={hover.deep}
          size={ownSize(hover.box)}
        />
      ) : null}
      {pickedRect && picked && !using ? (
        <PickOutline
          box={pickedRect}
          name={picked.name}
          path={picked.crumbs.slice(-3, -1)}
          variant="picked"
          size={ownSize(elBox as Box)}
        />
      ) : null}
      {pickedRect && !using
        ? marked.map((m) => {
            const r = toScreen(m)
            return r ? (
              <PickOutline
                key={`${m.x},${m.y},${m.width},${m.height}`}
                box={r}
                name=""
                variant="picked"
                showTag={false}
              />
            ) : null
          })
        : null}
      {pickedRect && blockRect && !using && !measuring ? (
        <Funnel from={pickedRect} to={blockRect} />
      ) : null}
      {picked && blockRect && !measuring ? (
        // A click anywhere in the block keeps focus in it, so Backspace never reaches the canvas.
        <div
          className={s.blockSlot}
          style={{ left: blockRect.x, top: blockRect.y }}
          tabIndex={-1}
          // The whole slot (notes and block) is what the outline and funnel point at.
          ref={(el) => {
            blockRef.current = el
          }}
        >
          {lost ? (
            <div className={`${s.note} ${s.noteRow}`}>
              <p className={s.noteText} role="status">
                {picked.name} is no longer on the page.
              </p>
              <Button variant="secondary" onClick={() => target && start(target)}>
                Pick again
              </Button>
            </div>
          ) : null}
          {conflict ? (
            <div className={`${s.note} ${s.noteRow}`} data-tone="error">
              <p className={s.noteText} role="alert">
                {conflict.file} changed somewhere else while you typed. Theirs is shown; your edit
                isn't saved.
              </p>
              <Button variant="secondary" onClick={keepMine}>
                Keep mine
              </Button>
              <IconButton label="Keep theirs" size="small" onClick={() => setConflict(null)}>
                <X size={14} aria-hidden />
              </IconButton>
            </div>
          ) : null}
          {saveError ? (
            <div className={`${s.note} ${s.noteRow}`} data-tone="error">
              <p className={s.noteText} role="alert">
                {saveError}.
              </p>
              <Button variant="secondary" onClick={() => void flush()}>
                Try again
              </Button>
            </div>
          ) : null}
          {syntax ? (
            <p className={s.note} data-tone="error" role="status">
              {syntax}
            </p>
          ) : brokenFile ? (
            <p className={s.note} data-tone="error" role="status">
              {brokenFile}
            </p>
          ) : own && !editable && own.line > 0 && !own.file.endsWith('.css') ? (
            <div className={`${s.note} ${s.noteRow}`}>
              <p className={s.noteText} role="status">
                This rule is in a &lt;style&gt; block in {own.file}, so it's read-only here.
              </p>
              {onOpenFile && target ? (
                <Button variant="secondary" onClick={() => onOpenFile(target, own.file, own.line)}>
                  Open {own.file}
                </Button>
              ) : null}
            </div>
          ) : null}
          {rules.length ? (
            <CssRuleBlock
              // A new edited rule starts from its own text.
              key={`${own ? ruleKey(own) : 'none'}#${reset}`}
              {...(chosen >= 0 ? { editIndex: chosen } : {})}
              onEditRule={(i) => {
                const r = rules[i]
                if (!r) return
                void flush()
                setEditKey(ruleKey(r))
                // Straight into typing: focus the new rule's editor once it mounts.
                requestAnimationFrame(() => blockRef.current?.querySelector('textarea')?.focus())
              }}
              label={label}
              rules={rules}
              readOnly={!editable}
              onHeadPointerDown={(e) => startDrag(e, blockRect)}
              hintNames={hintNames}
              {...(onOpenFile && target
                ? { onOpenFile: (file: string, line: number) => onOpenFile(target, file, line) }
                : {})}
              hintElement={picked.facts ?? null}
              onOnlyThis={() => void addRule('only')}
              onClose={close}
              onValueChange={onText}
              onValueCommit={() => void flush()}
            />
          ) : (
            <div className={`${s.note} ${s.noteRow}`} data-tone={filesError ? 'error' : undefined}>
              {/* The words are the live region; the buttons stay outside it. */}
              <p className={s.noteText} role={filesError ? 'alert' : 'status'}>
                {filesError
                  ? `Couldn't read the CSS: ${filesError}.`
                  : files
                    ? `No rule in this object's CSS styles ${picked.name}.`
                    : 'Reading the CSS…'}
              </p>
              {filesError ? (
                <Button variant="secondary" onClick={() => target && void loadFiles(target)}>
                  Try again
                </Button>
              ) : files ? (
                <Button variant="secondary" onClick={() => void addRule('add')}>
                  Add rule
                </Button>
              ) : null}
              <IconButton label="Close" shortcut="Esc" size="small" onClick={close}>
                <X size={14} aria-hidden />
              </IconButton>
            </div>
          )}
        </div>
      ) : null}
      {picking && !picked ? (
        <p className={s.hint} role="status">
          Click an element to see its CSS · Ctrl-click: innermost · Alt-click: whole object · Then
          arrow keys: parent, child, sibling · Esc to stop
        </p>
      ) : null}
    </div>
  )
}
