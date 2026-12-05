import {
  Button,
  IconButton,
  MenuButton,
  Section,
  StatusDot,
  type StatusKind,
  TextField,
  Toasts,
} from '@canvas/ui'
import { ChevronDown, File, Plus, Redo2, Trash2, Undo2 } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { Canvas } from '../canvas/Canvas.tsx'
import { cameraActions } from '../canvas/cameraActions.ts'
import { useClipboard } from '../clipboard/clipboard.ts'
import { createFrame, createPage, deleteNode, undoRedo } from '../state/actions.ts'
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
import { Announcer } from './announce.tsx'
import { CommandPalette } from './CommandPalette.tsx'
import s from './editor.module.css'
import { SelectionInspector } from './inspector/Inspector.tsx'
import { LinkPopover } from './inspector/linkPopover.tsx'
import { LayersPanel, NavigatorColumn } from './layers/index.ts'
import { ShortcutsDialog } from './ShortcutsDialog.tsx'
import { useShortcuts } from './shortcuts.ts'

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
  useClipboard()
  const toasts = useUi((u) => u.toasts)
  const dismiss = useUi((u) => u.dismiss)
  const failed = connection.kind === 'failed'

  return (
    <div className={s.shell}>
      <TopBar connection={connection} />
      <aside className={`${s.panel} ${s.left}`} aria-label="Pages and layers">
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
      <ShortcutsDialog />
      <CommandPalette />
      {ready ? <LinkPopover /> : null}
      <Announcer />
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
  { value: 'in', label: 'Zoom in', shortcut: 'Ctrl +' },
  { value: 'out', label: 'Zoom out', shortcut: 'Ctrl −' },
  { value: '100', label: 'Zoom to 100%', shortcut: 'Shift 0' },
  { value: 'fit', label: 'Zoom to fit', shortcut: 'Shift 1' },
  { value: 'selection', label: 'Zoom to selection', shortcut: 'Shift 2' },
] as const

/**
 * Current zoom, and the zoom commands (the same ones the keyboard uses): a menu of commands with
 * their shortcuts as Kbd (DESIGN §9.11; Base UI Menu via @canvas/ui MenuButton).
 */
function ZoomMenu() {
  const services = useServices()
  const percent = useZoomPercent()
  const hasSelection = useUi((u) => u.selectedId !== null)
  return (
    <MenuButton
      label={`Zoom, ${percent}%`}
      className={s.zoom}
      options={ZOOM_ACTIONS.map((a) => ({
        ...a,
        action: true,
        disabled: a.value === 'selection' && !hasSelection,
      }))}
      onChange={(choice) => {
        const actions = cameraActions(services)
        if (choice === 'in') actions.zoomIn()
        else if (choice === 'out') actions.zoomOut()
        else if (choice === '100') actions.zoomTo100()
        else if (choice === 'fit') actions.fitAll()
        else if (choice === 'selection') actions.fitSelection()
      }}
    >
      <span>{percent}%</span>
      <ChevronDown size={14} aria-hidden />
    </MenuButton>
  )
}

function Navigator({ rootIds, pageId }: { rootIds: readonly string[]; pageId: string | null }) {
  const services = useServices()
  const busy = useUi((u) => u.busy)
  const setPage = useUi((u) => u.setPage)
  const online = useConnectionState().kind === 'open'

  return (
    <NavigatorColumn>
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
      <LayersPanel pageId={pageId} />
    </NavigatorColumn>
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
  if (count > 0 && selected?.type !== 'page') return <SelectionInspector />
  if (pageId) return <PageInspector pageId={pageId} onlyPage={onlyPage} />
  return <p className={s.hint}>Select a page or frame to edit it.</p>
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
