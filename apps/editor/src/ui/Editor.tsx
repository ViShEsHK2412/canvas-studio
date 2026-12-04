import type { CanvasNode } from '@canvas/schema'
import {
  Button,
  FieldsRow,
  IconButton,
  NumberField,
  Section,
  StatusDot,
  type StatusKind,
  Switch,
  TextField,
  Toasts,
} from '@canvas/ui'
import { ChevronDown, File, Frame, Plus, Redo2, RotateCw, Trash2, Undo2 } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { Canvas } from '../canvas/Canvas.tsx'
import { cameraActions } from '../canvas/cameraActions.ts'
import { createFrame, createPage, deleteNode, deleteNodes, undoRedo } from '../state/actions.ts'
import {
  useCommit,
  useConnectionState,
  useHistory,
  useNode,
  useProject,
  useReady,
  useRootIds,
  useServices,
  useUi,
  useZoomPercent,
} from '../state/app.ts'
import type { ConnectionState } from '../state/connection.machine.ts'
import s from './editor.module.css'
import { useShortcuts } from './shortcuts.ts'
import { typeName } from './typeName.ts'

/** Short status for the header; the full reason is shown in the canvas area. */
export function connectionStatus(state: ConnectionState): { kind: StatusKind; label: string } {
  switch (state.kind) {
    case 'open':
      return { kind: 'connected', label: 'Connected' }
    case 'connecting':
    case 'syncing':
      return { kind: 'connecting', label: state.attempt === 0 ? 'Connecting…' : 'Reconnecting…' }
    case 'waiting':
      return { kind: 'connecting', label: 'Offline, reconnecting…' }
    case 'failed':
      return { kind: 'stopped', label: 'Disconnected' }
    case 'idle':
      return { kind: 'stopped', label: 'Not connected' }
  }
}

export function Editor() {
  const connection = useConnectionState()
  const ready = useReady()
  const rootIds = useRootIds()
  const pageId = useUi((u) => u.pageId)
  const setPage = useUi((u) => u.setPage)

  // Keep a valid current page: the first page on load, or after the current one is deleted.
  const currentPageId = pageId && rootIds.includes(pageId) ? pageId : (rootIds[0] ?? null)
  useEffect(() => {
    if (currentPageId !== pageId) setPage(currentPageId)
  }, [currentPageId, pageId, setPage])

  useShortcuts(currentPageId)
  const toasts = useUi((u) => u.toasts)
  const dismiss = useUi((u) => u.dismiss)
  const failed = connection.kind === 'failed'

  return (
    <div className={s.shell}>
      <TopBar connection={connection} />
      <aside className={`${s.panel} ${s.left}`} aria-label="Pages and frames">
        {ready ? (
          <Navigator rootIds={rootIds} pageId={currentPageId} />
        ) : (
          <p className={s.hint}>{failed ? 'Unavailable' : 'Loading…'}</p>
        )}
      </aside>
      <main className={s.canvas} aria-label="Canvas">
        <CanvasPlaceholder pageId={currentPageId} ready={ready} connection={connection} />
      </main>
      <aside className={`${s.panel} ${s.right}`} aria-label="Properties">
        {ready ? <Inspector pageId={currentPageId} onlyPage={rootIds.length <= 1} /> : null}
      </aside>
      <Toasts items={toasts} onDismiss={dismiss} />
    </div>
  )
}

function TopBar({ connection }: { connection: ConnectionState }) {
  const services = useServices()
  const project = useProject()
  const history = useHistory()
  const status = connectionStatus(connection)
  const online = connection.kind === 'open'
  const offlineNote = online ? '' : ' (offline)'
  return (
    <header className={s.top}>
      <span className={s.project} title={project?.path}>
        {project?.name ?? 'Canvas Studio'}
      </span>
      <span className={s.spacer} />
      <IconButton
        label={`${history.undoLabel ? `Undo ${history.undoLabel}` : 'Nothing to undo'}${offlineNote}`}
        shortcut="Ctrl+Z"
        disabled={!online || !history.canUndo}
        onClick={() => undoRedo(services, 'undo')}
      >
        <Undo2 size={16} aria-hidden />
      </IconButton>
      <IconButton
        label={`${history.redoLabel ? `Redo ${history.redoLabel}` : 'Nothing to redo'}${offlineNote}`}
        shortcut="Ctrl+Shift+Z"
        disabled={!online || !history.canRedo}
        onClick={() => undoRedo(services, 'redo')}
      >
        <Redo2 size={16} aria-hidden />
      </IconButton>
      <ZoomMenu />
      <StatusDot kind={status.kind} label={status.label} />
    </header>
  )
}

const ZOOM_ACTIONS = [
  { value: 'in', label: 'Zoom in (Ctrl +)' },
  { value: 'out', label: 'Zoom out (Ctrl −)' },
  { value: '100', label: 'Zoom to 100% (Shift 0)' },
  { value: 'fit', label: 'Zoom to fit (Shift 1)' },
  { value: 'selection', label: 'Zoom to selection (Shift 2)' },
] as const

/** Current zoom, and the zoom commands (the same ones the keyboard uses). */
function ZoomMenu() {
  const services = useServices()
  const percent = useZoomPercent()
  const hasSelection = useUi((u) => u.selectedId !== null)
  return (
    <div className={s.zoom}>
      <select
        aria-label={`Zoom, ${percent}%`}
        value=""
        onChange={(e) => {
          const actions = cameraActions(services)
          const choice = e.currentTarget.value
          if (choice === 'in') actions.zoomIn()
          else if (choice === 'out') actions.zoomOut()
          else if (choice === '100') actions.zoomTo100()
          else if (choice === 'fit') actions.fitAll()
          else if (choice === 'selection') actions.fitSelection()
        }}
      >
        <option value="" disabled hidden>
          {percent}%
        </option>
        {ZOOM_ACTIONS.map((a) => (
          <option key={a.value} value={a.value} disabled={a.value === 'selection' && !hasSelection}>
            {a.label}
          </option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden />
    </div>
  )
}

function Navigator({ rootIds, pageId }: { rootIds: readonly string[]; pageId: string | null }) {
  const services = useServices()
  const selectedId = useUi((u) => u.selectedId)
  const busy = useUi((u) => u.busy)
  const select = useUi((u) => u.select)
  const setPage = useUi((u) => u.setPage)
  const online = useConnectionState().kind === 'open'
  const page = useNode(pageId)
  const frameIds = page?.children ?? []

  return (
    <>
      <Section
        title="Pages"
        actions={
          <IconButton
            label="New page"
            size="small"
            disabled={!online || busy !== null}
            aria-busy={busy === 'page.create' || undefined}
            onClick={() => createPage(services)}
          >
            <Plus size={14} aria-hidden />
          </IconButton>
        }
      >
        <ul className={s.list}>
          {rootIds.map((id) => (
            <ListItem
              key={id}
              id={id}
              icon={<File size={16} aria-hidden />}
              current={id === pageId}
              onSelect={() => setPage(id)}
            />
          ))}
        </ul>
      </Section>
      <Section
        title="Frames"
        actions={
          <IconButton
            label="New frame"
            shortcut="F"
            size="small"
            disabled={!online || !pageId || busy !== null}
            aria-busy={busy === 'frame.create' || undefined}
            onClick={() => createFrame(services, pageId)}
          >
            <Plus size={14} aria-hidden />
          </IconButton>
        }
      >
        {frameIds.length === 0 ? (
          <p className={s.hint}>No frames on this page.</p>
        ) : (
          <ul className={s.list}>
            {frameIds.map((id) => (
              <ListItem
                key={id}
                id={id}
                icon={<Frame size={16} aria-hidden />}
                current={id === selectedId}
                onSelect={() => select(id)}
              />
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}

/** One row per node: re-renders only when that node changes (e.g. a rename). */
function ListItem({
  id,
  icon,
  current,
  onSelect,
}: {
  id: string
  icon: ReactNode
  current: boolean
  onSelect: () => void
}) {
  const node = useNode(id)
  if (!node) return null
  return (
    <li>
      <button type="button" className={s.item} aria-current={current} onClick={onSelect}>
        {icon}
        <span title={node.name}>{node.name}</span>
      </button>
    </li>
  )
}

function CanvasPlaceholder({
  pageId,
  ready,
  connection,
}: {
  pageId: string | null
  ready: boolean
  connection: ConnectionState
}) {
  const services = useServices()
  const page = useNode(pageId)
  const busy = useUi((u) => u.busy)
  if (!ready) {
    if (connection.kind === 'failed') {
      return (
        <div className={s.empty}>
          <h1>Cannot open the project</h1>
          <p>{connection.reason}</p>
        </div>
      )
    }
    return (
      <div className={s.empty}>
        <h1>Connecting to the project</h1>
        <p>If this takes long, start the app with npm run dev. This page reconnects by itself.</p>
      </div>
    )
  }
  const count = page?.children.length ?? 0
  return (
    <>
      <Canvas pageId={pageId} />
      {count === 0 ? (
        <div className={`${s.empty} ${s.emptyOverlay}`}>
          <h1>This page is empty</h1>
          <p>
            Press F or use the button to add a frame. Scroll to pan, Ctrl+scroll or pinch to zoom.
          </p>
          <Button
            disabled={connection.kind !== 'open' || !pageId || busy !== null}
            aria-busy={busy === 'frame.create' || undefined}
            onClick={() => createFrame(services, pageId)}
          >
            <Plus size={14} aria-hidden /> New frame
          </Button>
        </div>
      ) : null}
    </>
  )
}

function Inspector({ pageId, onlyPage }: { pageId: string | null; onlyPage: boolean }) {
  const selectedId = useUi((u) => u.selectedId)
  const count = useUi((u) => u.selection.length)
  const selected = useNode(selectedId)
  if (count > 1) return <MultiInspector count={count} />
  if (selected && selected.type !== 'page') return <FrameInspector node={selected} />
  if (pageId) return <PageInspector pageId={pageId} onlyPage={onlyPage} />
  return <p className={s.hint}>Select a page or frame to edit it.</p>
}

/** Several layers: only what applies to all of them (mixed-value editing arrives with the panels in 2e). */
function MultiInspector({ count }: { count: number }) {
  const services = useServices()
  const online = useConnectionState().kind === 'open'
  const busy = useUi((u) => u.busy)
  return (
    <Section title={`${count} layers selected`}>
      <p className={s.hint}>
        Drag to move them together, or use a handle to resize them as a group.
      </p>
      <div className={s.actions}>
        <Button
          disabled={!online || busy !== null}
          onClick={() => deleteNodes(services, useUi.getState().selection)}
        >
          <Trash2 size={14} aria-hidden /> Delete {count} layers
        </Button>
      </div>
    </Section>
  )
}

function PageInspector({ pageId, onlyPage }: { pageId: string; onlyPage: boolean }) {
  const services = useServices()
  const page = useNode(pageId)
  const online = useConnectionState().kind === 'open'
  const busy = useUi((u) => u.busy)
  const commit = useCommit()
  if (!page) return null
  return (
    <Section title="Page">
      <TextField
        label="Page name"
        value={page.name}
        disabled={!online}
        onCommit={(name) => commit('node.update', { id: page.id, set: { name } })}
      />
      <div className={s.actions}>
        <Button
          disabled={!online || onlyPage || busy !== null}
          onClick={() => deleteNode(services, page.id)}
        >
          <Trash2 size={14} aria-hidden /> Delete page
        </Button>
      </div>
      {onlyPage ? <p className={s.note}>A project needs at least one page.</p> : null}
    </Section>
  )
}

function FrameInspector({ node }: { node: CanvasNode }) {
  const services = useServices()
  const online = useConnectionState().kind === 'open'
  const busy = useUi((u) => u.busy)
  const toast = useUi((u) => u.toast)
  const commit = useCommit()
  const set = (props: Record<string, unknown>) =>
    commit('node.update', { id: node.id, set: props }).catch((error: Error) => {
      toast({ level: 'error', message: error.message })
      throw error
    })
  const onInvalid = (message: string) => toast({ level: 'info', message })
  const width = node.width?.value ?? null
  const height = node.height?.value ?? null
  return (
    <>
      <Section title={typeName(node.type)}>
        <TextField
          label={`${typeName(node.type)} name`}
          value={node.name}
          disabled={!online}
          onCommit={(name) => commit('node.update', { id: node.id, set: { name } })}
        />
      </Section>
      <Section title="Position">
        <FieldsRow>
          <NumberField
            handle="X"
            label="X position"
            value={node.x ?? 0}
            min={-1_000_000}
            max={1_000_000}
            disabled={!online}
            onInvalid={onInvalid}
            onCommit={(x) => set({ x })}
          />
          <NumberField
            handle="Y"
            label="Y position"
            value={node.y ?? 0}
            min={-1_000_000}
            max={1_000_000}
            disabled={!online}
            onInvalid={onInvalid}
            onCommit={(y) => set({ y })}
          />
        </FieldsRow>
        <FieldsRow>
          <NumberField
            handle={<RotateCw size={14} aria-hidden />}
            label="Rotation"
            unit="°"
            value={node.rotation ?? 0}
            min={-360}
            max={360}
            disabled={!online}
            onInvalid={onInvalid}
            onCommit={(rotation) => set({ rotation })}
          />
        </FieldsRow>
      </Section>
      <Section title="Size">
        <FieldsRow>
          <NumberField
            handle="W"
            label="Width"
            value={width}
            min={1}
            max={100_000}
            disabled={!online}
            onInvalid={onInvalid}
            onCommit={(value) => set({ width: { ...(node.width ?? {}), mode: 'fixed', value } })}
          />
          <NumberField
            handle="H"
            label="Height"
            value={height}
            min={1}
            max={100_000}
            disabled={!online}
            onInvalid={onInvalid}
            onCommit={(value) => set({ height: { ...(node.height ?? {}), mode: 'fixed', value } })}
          />
        </FieldsRow>
      </Section>
      <Section title="Layer">
        <FieldsRow>
          <NumberField
            handle="%"
            label="Opacity percent"
            value={Math.round((node.opacity ?? 1) * 100)}
            min={0}
            max={100}
            precision={0}
            disabled={!online}
            onInvalid={onInvalid}
            onCommit={(v) => set({ opacity: v / 100 })}
          />
        </FieldsRow>
        <Switch
          label="Hidden"
          checked={node.hidden ?? false}
          disabled={!online}
          onChange={(hidden) => void set({ hidden }).catch(() => {})}
        />
        <div className={s.actions}>
          <Button disabled={!online || busy !== null} onClick={() => deleteNode(services, node.id)}>
            <Trash2 size={14} aria-hidden /> Delete {typeName(node.type).toLowerCase()}
          </Button>
        </div>
      </Section>
    </>
  )
}
