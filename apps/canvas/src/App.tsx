import { Button, IconButton, type ToastItem, Toasts } from '@canvas/ui'
import { Hand, MousePointer2, SquareMousePointer } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CanvasEngine, type Tool } from './canvas/engine.ts'
import { FilesPanel, type FilesPanelHandle } from './code/FilesPanel.tsx'
import { Inspector, type InspectorHandle } from './code/Inspector.tsx'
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
  const inspectorRef = useRef<InspectorHandle>(null)
  const filesRef = useRef<FilesPanelHandle>(null)
  const [panelWidth, setPanelWidth] = useState(0)
  const onPanel = useCallback((open: boolean, w: number) => setPanelWidth(open ? w : 0), [])
  const [picking, setPicking] = useState(false)
  const notifyRef = useRef<(level: ToastItem['level'], message: string) => void>(() => {})

  useEffect(() => {
    const notify = (level: ToastItem['level'], message: string, action?: ToastItem['action']) => {
      const id = `t${++toastSeq}`
      setToasts((t) => [...t.slice(-3), { id, level, message, ...(action ? { action } : {}) }])
      // A toast with an action stays long enough to reach it (8s); plain notices go after 4s.
      if (level !== 'error')
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 8000 : 4000)
    }
    notifyRef.current = notify
    const stage = stageRef.current
    if (!stage) return
    const engine = new CanvasEngine(
      stage,
      {
        selection: setSelection,
        camera: (c) => setZoom(c.zoom),
        entered: (id) => {
          setEntered(id)
          if (id === null) inspectorRef.current?.left()
        },
        object: (id, msg) => {
          inspectorRef.current?.message(id, msg)
          filesRef.current?.message(id, msg)
        },
        escape: () => inspectorRef.current?.escape() ?? false,
        dblclick: (id) => inspectorRef.current?.dismiss(id),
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
      (m) => {
        void engine.handle(m).catch(() => {})
        if (m.type === 'store') filesRef.current?.storeEvent(m.event)
      },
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

  // Pick an element in the selected object (DevTools' Ctrl+Shift+C). Inside an object the stub
  // relays the same keys.
  const togglePick = () => {
    const id = entered ?? (selection.length === 1 ? selection[0] : null)
    if (id) inspectorRef.current?.toggle(id)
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
      style={{ '--panel-w': `${panelWidth}px` } as React.CSSProperties}
    >
      <div
        ref={stageRef}
        className="stage"
        aria-label="Canvas"
        role="application"
        style={{ right: panelWidth }}
      />
      <Inspector
        ref={inspectorRef}
        engine={() => engineRef.current}
        onPickingChange={setPicking}
        notify={(level, message) => notifyRef.current(level, message)}
        onOpenFile={(id, file, line) => filesRef.current?.open(id, { file, line })}
      />
      <FilesPanel
        ref={filesRef}
        engine={() => engineRef.current}
        target={target}
        notify={(level, message) => notifyRef.current(level, message)}
        onOpenChange={onPanel}
      />

      {loadError ? (
        <div className="empty" role="alert">
          <p>Could not load the workspace.</p>
          <p className="hint">
            {loadError}. Check the terminal running canvas-studio, then try again.
          </p>
          <Button variant="secondary" className="retry" onClick={() => loadRef.current()}>
            Try again
          </Button>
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
              {picking ? 'Picking in' : 'Interacting with'}{' '}
              <b dir="auto">{engineRef.current?.nameOf(entered) ?? entered}</b>
            </span>
            <span className="status-hint">{picking ? '· Esc to stop' : '· Esc to leave'}</span>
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
        {/* ds-allow restyle: .zoom keeps a fixed min-width and right-aligns the % so the toolbar doesn't shift as zoom changes */}
        <Button
          variant="ghost"
          className="zoom num"
          title="Zoom to fit (Shift+1)"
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
          aria-pressed={tool === 'select'}
          onClick={() => setTool('select')}
        >
          <MousePointer2 size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Hand"
          shortcut="H"
          size="tool"
          aria-pressed={tool === 'hand'}
          onClick={() => setTool('hand')}
        >
          <Hand size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton
          label="Pick an element"
          shortcut="Ctrl+Shift+C"
          size="tool"
          aria-pressed={picking}
          disabled={!picking && !entered && selection.length !== 1}
          onClick={togglePick}
        >
          <SquareMousePointer size={20} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>

      <Toasts items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  )
}
