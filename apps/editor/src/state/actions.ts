import { type CanvasNode, MAX_OPS_PER_TX, type Op } from '@canvas/schema'
import { gestureLabel } from '../canvas/gestures.ts'
import { cancelPendingInsert } from '../canvas/insert.ts'
import { isTopLevel } from '../canvas/measure.ts'
import { editLocked } from '../canvas/selection.ts'
import {
  editable,
  type FlipAxis,
  flipOps,
  pastePropertiesOps,
  ungroupOps,
  type WrapKind,
  wrapOps,
  type ZOrder,
  zOrderOps,
} from '../canvas/structure.ts'
import { topmostOf } from '../clipboard/format.ts'
import { announce } from '../ui/announce.tsx'
import { describeFailure, type Services, useUi } from './app.ts'
import { CommandFailed } from './connection.ts'

/**
 * Editor actions shared by buttons and keyboard shortcuts, so both give the same feedback:
 * offline → one info notice; failure → readable error; creates can't double-fire while pending.
 */

const OFFLINE = "You're offline. Changes can't be made until the server is back."

export function ensureOnline({ connection }: Services): boolean {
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

/** Resolves to the copy's id (undefined when nothing was duplicated). */
export async function duplicateFrame(services: Services, id: string): Promise<string | undefined> {
  if (services.store.get(id)?.type !== 'frame' || !ensureOnline(services)) return undefined
  return exclusive('frame.duplicate', async () => {
    const result = await services.connection.run<{ id: string }>('frame.duplicate', { id })
    useUi.getState().select(result.id)
    return result.id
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

/**
 * Apply ops as one undo step (paste, cut, duplicate). Waits for a pending nudge first; failures
 * become a toast. Resolves to whether the change was applied.
 */
export async function applyOps(services: Services, ops: Op[], label: string): Promise<boolean> {
  if (ops.length === 0 || !ensureOnline(services)) return false
  // Break 2f L2: the server would answer with its raw schema text ("Too big: …").
  if (ops.length > MAX_OPS_PER_TX) {
    useUi.getState().toast({ level: 'error', message: tooManyLayers() })
    return false
  }
  await services.nudge.flush()
  try {
    await services.connection.run('document.apply', { ops, label })
    return true
  } catch (error) {
    report(error)
    return false
  }
}

/** More layers than one step can change (the server's MAX_OPS_PER_TX), in plain words. */
export const tooManyLayers = () =>
  `That changes more than ${MAX_OPS_PER_TX.toLocaleString('en')} layers in one step, so nothing changed. Select fewer layers, or a frame with fewer layers inside, then try again.`

export function undoRedo(services: Services, which: 'undo' | 'redo') {
  // Break 2f M4: undo while images upload stops that insert; history is left alone.
  if (which === 'undo') {
    const stopped = cancelPendingInsert(services)
    if (stopped > 0) {
      useUi.getState().toast({
        level: 'info',
        message:
          new Intl.PluralRules('en').select(stopped) === 'one'
            ? 'Stopped adding the image.'
            : `Stopped adding ${stopped.toLocaleString('en')} images.`,
      })
      return
    }
  }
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

// ---------- Phase 2g: structure commands (canvas/structure.ts; context menu, shortcuts, palette) ----------

const selection = () => useUi.getState().selection
const lookup = (services: Services) => (id: string) => services.store.get(id)
const namesOf = (services: Services, ids: readonly string[]) =>
  ids.map((id) => services.store.get(id)?.name ?? 'layer')

const Z_LABEL: Record<ZOrder, string> = {
  forward: 'Bring forward',
  front: 'Bring to front',
  backward: 'Send backward',
  back: 'Send to back',
}

/** Bring forward / to front, send backward / to back (Figma Ctrl+] [, Ctrl+Alt+] [). */
export function zOrder(services: Services, kind: ZOrder): void {
  const ids = editable(lookup(services), selection())
  const ops = zOrderOps(lookup(services), ids, kind)
  if (ops.length === 0) {
    if (ids.length > 0)
      announce(
        kind === 'front' || kind === 'forward' ? 'Already at the front' : 'Already at the back',
      )
    return
  }
  void applyOps(services, ops, gestureLabel(Z_LABEL[kind], namesOf(services, ids))).then(
    (ok) => ok && announce(`${Z_LABEL[kind]}: ${layerNames(namesOf(services, ids))}`),
  )
}

/** Frame selection (Ctrl+Alt+G) and Group (Ctrl+G): one new container per parent, one undo step. */
export function wrapSelection(services: Services, kind: WrapKind): void {
  const ids = selection()
  if (ids.length === 0) return
  services.frames.flushAll()
  const { ops, containers, skipped } = wrapOps(services, ids, kind)
  if (ops.length === 0) {
    useUi.getState().toast({
      level: 'info',
      message:
        skipped > 0
          ? 'Those layers are off screen, so they can’t be measured. Zoom to them, then try again.'
          : 'Unlock the layers first, then try again.',
    })
    return
  }
  const verb = kind === 'group' ? 'Group' : 'Frame'
  void applyOps(
    services,
    ops,
    gestureLabel(verb, namesOf(services, editable(lookup(services), ids))),
  ).then((ok) => ok && useUi.getState().setSelection(containers))
}

/** Ungroup (Ctrl+Shift+G): the selected frames' children take their place; the frames go. */
export function ungroupSelection(services: Services): void {
  const ids = selection()
  if (ids.length === 0) return
  services.frames.flushAll()
  const { ops, freed, kept } = ungroupOps(services, ids)
  // Top-level frames whose shapes or text can't sit on the page are kept (break 2g L2): say so,
  // rather than asking for what is already selected.
  const get = lookup(services)
  const onPage = kept.filter((id) => {
    const node = get(id)
    return node?.type === 'frame' && node.children.length > 0 && isTopLevel(services.store, node)
  })
  const keptMessage =
    onPage.length > 0
      ? `Shapes and text can’t sit directly on the canvas, so ${
          onPage.length === 1
            ? `“${get(onPage[0] as string)?.name}” was`
            : `${onPage.length} frames were`
        } kept.`
      : null
  if (ops.length === 0) {
    useUi.getState().toast({
      level: 'info',
      message: keptMessage ?? 'Select a frame or group with layers inside to ungroup it.',
    })
    return
  }
  if (keptMessage) useUi.getState().toast({ level: 'info', message: keptMessage })
  const names = namesOf(
    services,
    ids.filter((id) => !kept.includes(id)),
  )
  void applyOps(services, ops, gestureLabel('Ungroup', names)).then(
    (ok) => ok && useUi.getState().setSelection([...freed, ...kept]),
  )
}

/** Flip horizontal / vertical (Shift+H / Shift+V). */
export function flipSelection(services: Services, axis: FlipAxis): void {
  services.frames.flushAll()
  const ops = flipOps(services, selection(), axis)
  if (ops.length === 0) return
  const ids = ops.map((op) => (op as { id: string }).id)
  const verb = axis === 'horizontal' ? 'Flip horizontal' : 'Flip vertical'
  void applyOps(services, ops, gestureLabel(verb, namesOf(services, ids)))
}

/** Show / hide and lock / unlock the selection (Figma Ctrl+Shift+H / Ctrl+Shift+L). */
export function toggleSelection(services: Services, prop: 'hidden' | 'locked'): void {
  const get = lookup(services)
  const ids = topmostOf(get, selection()).filter((id) => get(id)?.type !== 'page')
  if (ids.length === 0) return
  // Figma: if any is shown (unlocked), all become hidden (locked); else all are shown.
  const value = ids.some((id) => !get(id)?.[prop])
  const targets = ids.filter((id) => !!get(id)?.[prop] !== value)
  const ops: Op[] = targets.map((id) =>
    value
      ? { op: 'update', id, set: { [prop]: true } }
      : { op: 'update', id, set: {}, unset: [prop] },
  )
  const verb = prop === 'hidden' ? (value ? 'Hide' : 'Show') : value ? 'Lock' : 'Unlock'
  void applyOps(services, ops, gestureLabel(verb, namesOf(services, targets))).then(
    (ok) => ok && announce(`${verb}: ${layerNames(namesOf(services, targets))}`),
  )
}

/** The layer whose look Paste properties applies (in this tab; Figma Ctrl+Alt+C). */
let copiedLook: CanvasNode | null = null

export function copyProperties(services: Services): void {
  const id = useUi.getState().selectedId
  const node = id ? services.store.get(id) : undefined
  if (!node || node.type === 'page') return
  copiedLook = structuredClone(node)
  announce(`Copied the properties of “${node.name}”`)
}

export const hasCopiedProperties = () => copiedLook !== null

/** Paste properties (Ctrl+Alt+V): the copied look onto every selected layer, one undo step. */
export function pasteProperties(services: Services): void {
  const source = copiedLook
  if (!source) {
    useUi.getState().toast({
      level: 'info',
      message: 'Copy a layer’s properties first: select it and press Ctrl+Alt+C.',
    })
    return
  }
  const get = lookup(services)
  const targets = editable(get, selection()).flatMap((id) => get(id) ?? [])
  const ops = pastePropertiesOps(source, targets)
  if (ops.length === 0) return
  void applyOps(
    services,
    ops,
    gestureLabel(
      'Paste properties to',
      targets.map((t) => t.name),
    ),
  )
}
