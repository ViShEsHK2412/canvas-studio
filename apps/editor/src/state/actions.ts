import type { Op } from '@canvas/schema'
import { gestureLabel } from '../canvas/gestures.ts'
import { editLocked } from '../canvas/selection.ts'
import { announce } from '../ui/announce.tsx'
import { describeFailure, type Services, useUi } from './app.ts'
import { CommandFailed } from './connection.ts'

/**
 * Editor actions shared by buttons and keyboard shortcuts, so both give the same feedback:
 * offline → one info notice; failure → readable error; creates can't double-fire while pending.
 */

const OFFLINE = "You're offline. Changes can't be made until the server is back."

function ensureOnline({ connection }: Services): boolean {
  if (connection.state.kind === 'open') return true
  useUi.getState().toast({ level: 'info', message: OFFLINE })
  return false
}

function report(error: unknown) {
  const offline = error instanceof CommandFailed && error.code === 'offline'
  useUi.getState().toast({ level: offline ? 'info' : 'error', message: describeFailure(error) })
}

/** Runs `task` unless another create is pending; marks the UI busy meanwhile. */
async function exclusive<T>(name: string, task: () => Promise<T>): Promise<T | undefined> {
  const ui = useUi.getState()
  if (ui.busy) return undefined
  ui.setBusy(name)
  try {
    return await task()
  } catch (error) {
    report(error)
    return undefined
  } finally {
    useUi.getState().setBusy(null)
  }
}

export function createFrame(services: Services, pageId: string | null) {
  if (!pageId || !ensureOnline(services)) return
  void exclusive('frame.create', async () => {
    const result = await services.connection.run<{ id: string }>('frame.create', { pageId })
    useUi.getState().select(result.id)
  })
}

export function createPage(services: Services) {
  if (!ensureOnline(services)) return
  void exclusive('page.create', async () => {
    const result = await services.connection.run<{ id: string }>('page.create')
    useUi.getState().setPage(result.id)
  })
}

export function duplicateFrame(services: Services, id: string) {
  if (services.store.get(id)?.type !== 'frame' || !ensureOnline(services)) return
  void exclusive('frame.duplicate', async () => {
    const result = await services.connection.run<{ id: string }>('frame.duplicate', { id })
    useUi.getState().select(result.id)
  })
}

/** Deletes the given pages and layers, except locked layers (canvas, tree and panel alike). */
export function deleteNodes(services: Services, requested: readonly string[]) {
  const get = (id: string) => services.store.get(id)
  const ids = requested.filter((id) => get(id) && !editLocked(get, id))
  if (ids.length === 0) {
    if (requested.length > 0)
      useUi.getState().toast({ level: 'info', message: 'Unlock the layer to delete it.' })
    return
  }
  if (!ensureOnline(services)) return
  const name =
    ids.length === 1
      ? (services.store.get(ids[0] as string)?.name ?? 'layer')
      : `${ids.length} layers`
  void exclusive('node.delete', async () => {
    await services.connection.run('node.delete', { ids: [...ids] })
    const ui = useUi.getState()
    ui.setSelection(ui.selection.filter((id) => !ids.includes(id) && services.store.get(id)))
    ui.toast({ level: 'info', message: `Deleted ${name}. Press Ctrl+Z to undo.` })
  })
}

export function deleteNode(services: Services, id: string) {
  deleteNodes(services, [id])
}

/** “Card”, or “2 layers”: how an announcement names the layers it moved. */
export function layerNames(names: readonly string[]): string {
  return names.length === 1 ? `“${names[0]}”` : `${names.length} layers`
}

/** A keyboard move as one undo step; once applied, `describe` says where the layers went. */
export async function moveLayers(
  services: Services,
  ops: Op[],
  label: string,
  describe: () => string,
): Promise<void> {
  if (ops.length === 0 || !ensureOnline(services)) return
  await services.nudge.flush()
  try {
    await services.connection.run('document.apply', { ops, label })
    announce(describe())
  } catch (error) {
    report(error)
  }
}

/** Move layers one slot in their auto layout (keyboard path for 2d). One undo step per press. */
export function reorderLayers(services: Services, ops: Op[]): Promise<void> {
  const { store } = services
  const ids = ops.flatMap((op) => (op.op === 'move' ? [op.id] : []))
  const names = ids.map((id) => store.get(id)?.name ?? 'layer')
  return moveLayers(services, ops, gestureLabel('Reorder', names), () => {
    const parent = store.get(store.get(ids[0] as string)?.parentId ?? '')
    const flow = (parent?.children ?? []).filter((id) => store.get(id)?.position !== 'absolute')
    const at = flow.indexOf(ids[0] as string) + 1
    return `Moved ${layerNames(names)} to position ${at} of ${flow.length} in “${parent?.name}”`
  })
}

export function undoRedo(services: Services, which: 'undo' | 'redo') {
  if (!ensureOnline(services)) return
  const history = services.store.history
  const label = which === 'undo' ? history.undoLabel : history.redoLabel
  if (!label) {
    useUi
      .getState()
      .toast({ level: 'info', message: which === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.' })
    return
  }
  services.connection
    .run(which === 'undo' ? 'history.undo' : 'history.redo')
    .then(() =>
      useUi
        .getState()
        .toast({ level: 'info', message: `${which === 'undo' ? 'Undid' : 'Redid'} ${label}` }),
    )
    .catch(report)
}
