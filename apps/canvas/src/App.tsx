import { IconButton, type ToastItem, Toasts } from '@canvas/ui'
import { Hand, MousePointer2, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CanvasEngine, type Tool } from './canvas/engine.ts'
import { api, connectEvents } from './state/api.ts'
import s from './toolbar.module.css'

let toastSeq = 0

export function App() {
  const stageRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<CanvasEngine | null>(null)
  const chromeRef = useRef<HTMLDivElement>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [selection, setSelection] = useState<string[]>([])
  const [entered, setEntered] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [connected, setConnected] = useState(true)
  const [empty, setEmpty] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const loadRef = useRef<() => void>(() => {})

  useEffect(() => {
    const notify = (level: ToastItem['level'], message: string, action?: ToastItem['action']) => {
      const id = `t${++toastSeq}`
      setToasts((t) => [...t.slice(-3), { id, level, message, ...(action ? { action } : {}) }])
      // A toast with an action stays long enough to reach it (8s); plain notices go after 4s.
      if (level !== 'error')
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 8000 : 4000)
    }
    const stage = stageRef.current
    if (!stage) return
    const engine = new CanvasEngine(
      stage,
      {
        selection: setSelection,
        camera: (c) => setZoom(c.zoom),
        entered: setEntered,
        stats: (s) => setEmpty(s.total === 0),
        notice: notify,
      },
      // Never snapshot a frame covered by app chrome (the snapshot would include it).
      () =>
        [...(chromeRef.current?.querySelectorAll('[data-chrome]') ?? [])].map((e) =>
          e.getBoundingClientRect(),
        ),
    )
    engineRef.current = engine
    ;(window as unknown as { __canvas: unknown }).__canvas = engine
    let alive = true
    let failed = false
    const load = () => {
      failed = false
      setLoadError(null)
      api
        .workspace()
        .then((ws) => {
          if (!alive) return
          engine.load(ws)
          setZoom(ws.camera.zoom)
          for (const w of ws.warnings) notify('warning', w)
        })
        .catch((e) => {
          if (!alive) return
          failed = true
          setLoadError((e as Error).message)
        })
    }
    loadRef.current = load
    load()
    const stop = connectEvents(
      (m) => void engine.handle(m).catch(() => {}),
      (open) => {
        setConnected(open)
        // Back online after a failed first load: try again without making the user reload.
        if (open && failed) load()
      },
    )
    return () => {
      alive = false
      stop()
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, .cm-editor')) return
      if (e.ctrlKey || e.altKey || e.metaKey) return
      if (e.key === 'v' || e.key === 'V') setTool('select')
      if (e.key === 'h' || e.key === 'H') setTool('hand')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => engineRef.current?.setTool(tool), [tool])

  return (
    <div className="app" ref={chromeRef}>
      <div ref={stageRef} className="stage" aria-label="Canvas" role="application" />

      {loadError ? (
        <div className="empty" role="alert">
          <p>Could not load the workspace.</p>
          <p className="hint">
            {loadError}. Check the terminal running canvas-studio, then try again.
          </p>
          <button type="button" className="retry" onClick={() => loadRef.current()}>
            Try again
          </button>
        </div>
      ) : (
        empty && (
          <div className="empty">
            <p>No objects yet.</p>
            <p className="hint">Ask Claude Code to make something, or start one yourself.</p>
          </div>
        )
      )}

      <div className="status" data-chrome>
        {!connected && <span className="offline">Reconnecting…</span>}
        {entered ? (
          <span className="status-sel">
            <span className="status-name">
              Interacting with <b dir="auto">{engineRef.current?.nameOf(entered) ?? entered}</b>
            </span>
            <span className="status-hint">· Esc to leave</span>
          </span>
        ) : selection.length ? (
          <span
            className="status-sel"
            title={
              selection.length === 1 ? engineRef.current?.nameOf(selection[0] as string) : undefined
            }
          >
            <span className="status-name" dir="auto">
              {selection.length === 1
                ? (engineRef.current?.nameOf(selection[0] as string) ?? selection[0])
                : `${selection.length} selected`}
            </span>
          </span>
        ) : null}
        <button
          type="button"
          className="zoom"
          title="Zoom to fit (Shift+1)"
          onClick={() => engineRef.current?.fitAll()}
        >
          {Math.round(zoom * 100)}%
        </button>
      </div>

      <div className={s.bar} role="toolbar" aria-label="Tools" data-chrome>
        <IconButton
          label="Move"
          shortcut="V"
          shape="pill"
          aria-pressed={tool === 'select'}
          className={s.tool}
          onClick={() => setTool('select')}
        >
          <MousePointer2 size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Hand"
          shortcut="H"
          shape="pill"
          aria-pressed={tool === 'hand'}
          className={s.tool}
          onClick={() => setTool('hand')}
        >
          <Hand size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <span className={s.divider} aria-hidden />
        <IconButton
          className={s.tool}
          label="New object"
          shape="pill"
          onClick={() => void engineRef.current?.newObject()}
        >
          <Plus size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>

      <Toasts items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  )
}
