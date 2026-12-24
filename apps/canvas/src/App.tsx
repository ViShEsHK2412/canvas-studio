import { RULER_SIZE } from '@canvas/geometry'
import { Button, IconButton, type ToastItem, Toasts } from '@canvas/ui'
import { Hand, MessageSquare, MousePointer2, Plus, Ruler, SquareMousePointer } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ConnectAgents } from './agents/ConnectAgents.tsx'
import { CanvasEngine, type LayerStatus, type Tool } from './canvas/engine.ts'
import { RoundStrip } from './canvas/roundStrip.ts'
import { FilesPanel, type FilesPanelHandle } from './code/FilesPanel.tsx'
import { Inspector, type InspectorHandle } from './code/Inspector.tsx'
import { Comments, type CommentsHandle } from './comments/Comments.tsx'
import { SkillFlow, type SkillFlowHandle } from './flow/SkillFlow.tsx'
import { Search } from './search/Search.tsx'
import { api, connectEvents } from './state/api.ts'
import { useDevServer } from './state/useDevServer.ts'
import s from './toolbar.module.css'
import { SafeMode, TrustDialog, useTrust } from './trust/Trust.tsx'

let toastSeq = 0

export function App() {
  const stageRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<CanvasEngine | null>(null)
  const presentRef = useRef<HTMLDivElement>(null)
  const chromeRef = useRef<HTMLDivElement>(null)
  const [tool, setTool] = useState<Tool>('select')
  // Space or the middle button held: the toolbar shows the hand until it is let go.
  const [heldHand, setHeldHand] = useState(false)
  const shownTool: Tool = heldHand ? 'hand' : tool
  const [selection, setSelection] = useState<string[]>([])
  const [entered, setEntered] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [connected, setConnected] = useState(true)
  const [rulers, setRulers] = useState(false)
  const [layers, setLayers] = useState<LayerStatus | null>(null)
  const [empty, setEmpty] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const loadRef = useRef<() => void>(() => {})
  const inspectorRef = useRef<InspectorHandle>(null)
  const filesRef = useRef<FilesPanelHandle>(null)
  const [panelWidth, setPanelWidth] = useState(0)
  const onPanel = useCallback((open: boolean, w: number) => setPanelWidth(open ? w : 0), [])
  const [picking, setPicking] = useState(false)
  // First-run questions ask one at a time: agents first, then trust.
  const [agentsDone, setAgentsDone] = useState(false)
  const onAgentsDone = useCallback(() => setAgentsDone(true), [])
  const trust = useTrust(agentsDone)
  const devStart = useDevServer(
    () => engineRef.current,
    trust.info?.trusted ?? true,
    () => trust.answer(true),
    (m) => notifyRef.current('error', m),
  )
  const devStartRef = useRef(devStart)
  devStartRef.current = devStart
  const pickingRef = useRef(false)
  pickingRef.current = picking
  /** Which of the two element tools is on while picking: Pick (CSS panel) or Measure. */
  const [pickMode, setPickMode] = useState<'pick' | 'measure'>('pick')
  const measuringRef = useRef(false)
  measuringRef.current = picking && pickMode === 'measure'
  const commentsRef = useRef<CommentsHandle>(null)
  const flowRef = useRef<SkillFlowHandle>(null)
  const [commentingIn, setCommentingIn] = useState<string | null>(null)
  const notifyRef = useRef<
    (level: ToastItem['level'], message: string, action?: ToastItem['action']) => void
  >(() => {})

  useEffect(() => {
    const notify = (level: ToastItem['level'], message: string, action?: ToastItem['action']) => {
      const id = `t${++toastSeq}`
      setToasts((t) => {
        // A toast with an action stays long enough to reach it (8s); plain notices 4s; errors stay.
        const ttl = level === 'error' ? undefined : action ? 8000 : 4000
        const next = [
          ...t,
          { id, level, message, ...(action ? { action } : {}), ...(ttl ? { ttl } : {}) },
        ]
        // At most 4: drop the oldest notice first; an unread error is never pushed out.
        while (next.length > 4) {
          const i = next.findIndex((x) => x.level !== 'error')
          next.splice(i === -1 ? 0 : i, 1)
        }
        return next
      })
    }
    notifyRef.current = notify
    const stage = stageRef.current
    const layer = presentRef.current
    const chrome = chromeRef.current
    if (!stage || !layer || !chrome) return
    let strip: RoundStrip | null = null
    const engine = new CanvasEngine(
      stage,
      layer,
      {
        selection: setSelection,
        camera: (c) => setZoom(c.zoom),
        view: () => strip?.view(),
        layout: () => strip?.layout(),
        hand: setHeldHand,
        entered: (id) => {
          setEntered(id)
          commentsRef.current?.entered(id)
          if (id === null) inspectorRef.current?.left()
        },
        presenting: () => {
          setTool('select')
          if (pickingRef.current) inspectorRef.current?.escape()
        },
        full: (id) => commentsRef.current?.full(id),
        flip: () => commentsRef.current?.mayLeave() ?? true,
        commentKey: () => commentsRef.current?.toggle(),
        commentOn: (id) => commentsRef.current?.whole(id),
        object: (id, msg) => {
          inspectorRef.current?.message(id, msg)
          commentsRef.current?.message(id, msg)
          filesRef.current?.message(id, msg)
        },
        escape: () => commentsRef.current?.escape() || (inspectorRef.current?.escape() ?? false),
        comment: (at) => commentsRef.current?.at(at),
        dblclick: (id) => inspectorRef.current?.dismiss(id),
        stats: (s) => setEmpty(s.total === 0),
        notice: notify,
        rulers: setRulers,
        layers: (l) => setLayers(l.xray || l.lint ? l : null),
        devStart: (t, w) => void devStartRef.current(t, w),
      },
      // Never snapshot a frame covered by app chrome (the snapshot would include it).
      () =>
        [...(chromeRef.current?.querySelectorAll('[data-chrome]') ?? [])].map((e) =>
          e.getBoundingClientRect(),
        ),
    )
    engineRef.current = engine
    strip = new RoundStrip(chrome, {
      spans: () => engine.roundSpans(),
      view: () => engine.viewRange(),
      goTo: (span, animate) => engine.goToRound(span, animate),
      scrubTo: (y) => engine.scrubToY(y),
      stop: () => engine.stopFlight(),
    })
    const onResize = () => strip?.view(true)
    window.addEventListener('resize', onResize)
    ;(window as unknown as { __canvas: unknown }).__canvas = engine
    let alive = true
    let failed = false
    let loadedOnce = false
    let wasOpen = false
    const load = () => {
      failed = false
      setRetrying(true)
      api
        .workspace()
        .then((ws) => {
          if (!alive) return
          engine.load(ws, { keepCamera: loadedOnce })
          api
            .comments()
            .then((r) => alive && engine.setHandoffs(r.comments))
            .catch(() => {})
          if (!loadedOnce) setZoom(ws.camera.zoom)
          loadedOnce = true
          setLoadError(null)
          setLoaded(true)
          if (ws.warnings.length === 1) notify('warning', ws.warnings[0] as string)
          else if (ws.warnings.length > 1)
            notify('warning', `${ws.warnings.length} warnings: ${ws.warnings.join(' · ')}`)
        })
        .catch((e) => {
          if (!alive) return
          failed = true
          // Never reached the server (fetch threw) vs. the server answered with an error.
          setLoadError(
            e instanceof TypeError
              ? 'canvas-studio is not answering. It retries as soon as the server is back.'
              : `${(e as Error).message.replace(/\.$/, '')}. Check the terminal running canvas-studio, then try again.`,
          )
        })
        .finally(() => alive && setRetrying(false))
    }
    loadRef.current = load
    load()
    const stop = connectEvents(
      (m) => {
        void engine.handle(m).catch(() => {})
        if (m.type === 'store') filesRef.current?.storeEvent(m.event)
        else if (m.type === 'comments') commentsRef.current?.comments(m.comments)
        else if (m.type === 'flow') flowRef.current?.refresh()
      },
      (open) => {
        setConnected(open)
        // Back online: events sent while the socket was down are lost, so read everything again.
        if (open && (failed || wasOpen)) load()
        if (open) wasOpen = true
      },
    )
    return () => {
      alive = false
      stop()
      window.removeEventListener('resize', onResize)
      strip?.destroy()
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, .cm-editor')) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      // With Measure on, V / H drop a guide at the pointer and Shift clears that axis (align-ui);
      // otherwise they are the Move and Hand tools.
      if ((e.code === 'KeyV' || e.code === 'KeyH') && measuringRef.current) {
        e.preventDefault()
        if (!e.repeat) engineRef.current?.guideKey(e.code === 'KeyV' ? 'x' : 'y', e.shiftKey)
        return
      }
      if (e.key === 'v' || e.key === 'V') setTool('select')
      if (e.key === 'h' || e.key === 'H') setTool('hand')
      if (e.key === 'm' || e.key === 'M') togglePickRef.current(true)
      if (e.key === 'c' || e.key === 'C') {
        // C with several objects selected: one comment on all of them (a new round).
        const sel = selectionRef.current
        if (sel.length >= 2) commentsRef.current?.group(sel)
        setTool('comment')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const selectionRef = useRef(selection)
  selectionRef.current = selection
  useEffect(() => {
    engineRef.current?.setTool(tool)
    if (tool !== 'comment') commentsRef.current?.off()
  }, [tool])
  // Ctrl+Enter sends the batch (also from the composer, which commits first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return
      if ((e.target as HTMLElement).closest('input, textarea, .cm-editor')) return
      e.preventDefault()
      commentsRef.current?.send()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Pick an element in the selected object (DevTools' Ctrl+Shift+C). Inside an object the stub
  // relays the same keys.
  const togglePick = (measure = false) => {
    const id = entered ?? (selection.length === 1 ? selection[0] : null)
    if (!id) return
    setPickMode(measure ? 'measure' : 'pick')
    inspectorRef.current?.toggle(id, measure)
  }
  const togglePickRef = useRef(togglePick)
  togglePickRef.current = togglePick
  // The files panel: VS Code's Explorer shortcut (Ctrl+Shift+E), also from inside the editor.
  const target = entered ?? (selection.length === 1 ? (selection[0] ?? null) : null)
  const targetRef = useRef(target)
  targetRef.current = target
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== 'e') return
      if ((e.target as HTMLElement).closest('input, textarea:not(.cm-content)')) return
      e.preventDefault()
      filesRef.current?.toggle(targetRef.current)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== 'c') return
      if ((e.target as HTMLElement).closest('input, textarea, .cm-editor')) return
      e.preventDefault()
      togglePickRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className="app"
      ref={chromeRef}
      style={
        {
          '--panel-w': `${panelWidth}px`,
          '--ruler': rulers ? `${RULER_SIZE}px` : '0px',
        } as React.CSSProperties
      }
    >
      <div
        ref={stageRef}
        className="stage"
        aria-label="Canvas"
        role="application"
        style={{ right: panelWidth }}
      />
      {/* The full-screen view (canvas/present.ts): the engine moves a design's live page in here. */}
      <div ref={presentRef} className="present" />
      <Inspector
        ref={inspectorRef}
        engine={() => engineRef.current}
        onPickingChange={setPicking}
        notify={(level, message) => notifyRef.current(level, message)}
        onOpenFile={(id, file, line) => filesRef.current?.open(id, { file, line })}
      />
      <Comments
        ref={commentsRef}
        engine={() => engineRef.current}
        notify={(level, message) => notifyRef.current(level, message)}
        onBusy={setCommentingIn}
      />
      <ConnectAgents onDone={onAgentsDone} />
      <TrustDialog trust={trust} />
      <FilesPanel
        ref={filesRef}
        engine={() => engineRef.current}
        target={target}
        notify={(level, message, action) => notifyRef.current(level, message, action)}
        onOpenChange={onPanel}
      />

      {loadError ? (
        <div className="empty" role="alert">
          <p>Couldn't load the workspace.</p>
          <p className="hint">{loadError}</p>
          <Button
            variant="secondary"
            className="retry"
            disabled={retrying}
            onClick={() => loadRef.current()}
          >
            {retrying ? 'Trying…' : 'Try again'}
          </Button>
        </div>
      ) : !loaded ? (
        <p className="empty reading" role="status">
          Reading the workspace…
        </p>
      ) : (
        empty && (
          <div className="empty">
            <p>No objects yet.</p>
            <p className="hint">Ask Claude Code to make something, or start one yourself.</p>
            <Button
              variant="secondary"
              className="retry"
              onClick={() => void engineRef.current?.newObject()}
            >
              New object
            </Button>
          </div>
        )
      )}

      <div className="status" data-chrome>
        <SafeMode trust={trust} />
        {!connected && (
          <span className="offline" role="status">
            Offline · reconnecting, changes may not save
          </span>
        )}
        {/* Tab walks the selection object to object; this says which one it landed on. */}
        <span className="status-live" aria-live="polite">
          {entered ? (
            <span className="status-sel" title={engineRef.current?.nameOf(entered) ?? entered}>
              <span className="status-name">
                {commentingIn === entered
                  ? 'Commenting in'
                  : picking
                    ? 'Picking in'
                    : 'Interacting with'}{' '}
                <b dir="auto">{engineRef.current?.nameOf(entered) ?? entered}</b>
              </span>
              <span className="status-hint">
                {picking || commentingIn === entered ? '· Esc to stop' : '· Esc to leave'}
              </span>
            </span>
          ) : selection.length ? (
            <span
              className="status-sel"
              title={
                selection.length === 1
                  ? engineRef.current?.nameOf(selection[0] as string)
                  : undefined
              }
            >
              <span className="status-name" dir="auto">
                {selection.length === 1
                  ? (engineRef.current?.nameOf(selection[0] as string) ?? selection[0])
                  : `${selection.length} selected`}
              </span>
            </span>
          ) : null}
        </span>
        {layers && (
          <span className="status-layers">
            {layers.xray && <span>X-ray</span>}
            {layers.lint && (
              <span>
                {layers.targets === 0 || layers.issues === null
                  ? 'Spacing'
                  : layers.issues === 0
                    ? 'Spacing on scale'
                    : `Spacing · ${layers.issues} off scale`}
              </span>
            )}
            {layers.targets === 0 && <span className="status-hint">· select an object</span>}
          </span>
        )}
        <Search engine={() => engineRef.current} />
        <SkillFlow
          ref={flowRef}
          host={() => chromeRef.current}
          notify={(level, message, action) => notifyRef.current(level, message, action)}
        />
        {/* ds-allow restyle: .zoom keeps a fixed min-width and right-aligns the % so the toolbar doesn't shift as zoom changes */}
        <Button
          variant="ghost"
          className="zoom num"
          title="Zoom to fit (Shift+1)"
          aria-label={`${Math.round(zoom * 100)}%, zoom to fit`}
          onClick={() => engineRef.current?.fitAll()}
        >
          {Math.round(zoom * 100)}%
        </Button>
      </div>

      <div className={s.bar} role="toolbar" aria-label="Tools" data-chrome>
        <IconButton
          label="Move"
          shortcut="V"
          size="tool"
          aria-pressed={shownTool === 'select'}
          onClick={() => setTool('select')}
        >
          <MousePointer2 size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Hand"
          shortcut="H"
          size="tool"
          aria-pressed={shownTool === 'hand'}
          onClick={() => setTool('hand')}
        >
          <Hand size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Comment"
          shortcut="C"
          size="tool"
          aria-pressed={shownTool === 'comment'}
          onClick={() => setTool('comment')}
        >
          <MessageSquare size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Pick an element"
          shortcut="Ctrl+Shift+C"
          size="tool"
          aria-pressed={picking && pickMode === 'pick'}
          unavailable={
            !picking && !entered && selection.length !== 1 ? 'select one object first' : undefined
          }
          onClick={() => togglePick(false)}
        >
          <SquareMousePointer size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Measure"
          shortcut="M"
          size="tool"
          aria-pressed={picking && pickMode === 'measure'}
          unavailable={
            !picking && !entered && selection.length !== 1 ? 'select one object first' : undefined
          }
          onClick={() => togglePick(true)}
        >
          <Ruler size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <span className={s.divider} aria-hidden />
        <IconButton
          label="New object"
          size="tool"
          onClick={() => void engineRef.current?.newObject()}
        >
          <Plus size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>

      <Toasts items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  )
}
