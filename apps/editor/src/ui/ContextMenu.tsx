import { ContextMenu } from '@base-ui/react/context-menu'
import type { Vec } from '@canvas/geometry'
import { Kbd } from '@canvas/ui'
import { Fragment, type ReactNode, useState } from 'react'
import { editLocked } from '../canvas/selection.ts'
import { copySelection, cutSelection, pasteAt, pasteFromClipboard } from '../clipboard/clipboard.ts'
import { type Services, useServices, useUi } from '../state/app.ts'
import s from './contextMenu.module.css'
import { chordKeys } from './keys.ts'
import { COMMANDS, runCommand } from './shortcuts.ts'

/**
 * The selection context menu on the canvas and in the layers tree (DESIGN §9.11, research 15 §7):
 * groups and order after tldraw `DefaultContextMenuContent` with Figma's wording — clipboard ·
 * arrange · frame / group · flip · select / show / lock · properties · delete. Every row comes from
 * the command registry, so its label and keys match the shortcut sheet; rows that can't run now stay
 * visible and dimmed (discoverable). Built on Base UI `ContextMenu` (keyboard: arrows, Home / End,
 * typeahead, Enter / Space, Escape).
 */

/**
 * Where the menu was opened on the canvas (for Paste here). Set by the canvas on right-click and
 * taken once by the menu that opens from it, so a later keyboard open (Shift+F10 / the Menu key)
 * never offers a stale point (break 2g L1). Without a point the row is a plain Paste, placed as
 * Ctrl+V places it: over the selection, or in the middle of the view (Figma; tldraw
 * `paste` with no point uses the viewport centre).
 */
let canvasPoint: { world: Vec; frameId: string | null; containerId: string | null } | null = null
export function setMenuPoint(point: typeof canvasPoint): void {
  canvasPoint = point
}
function takeMenuPoint(): typeof canvasPoint {
  const point = canvasPoint
  canvasPoint = null
  return point
}

interface Row {
  id: string
  label: string
  keys?: string | undefined
  disabled: boolean
  run: () => unknown
}

const caps = (id: string) => {
  const chord = COMMANDS.find((c) => c.id === id)?.keys[0]
  return chord ? chordKeys(chord).join('+') : undefined
}

/** A registry command as a row. */
function command(services: Services, id: string, label?: string): Row {
  const c = COMMANDS.find((x) => x.id === id)
  const disabled = !c?.run || (c.when ? !c.when(services) : false) || services.store.gestureActive
  return {
    id,
    label: label ?? c?.label ?? id,
    keys: caps(id),
    disabled,
    run: () => runCommand(services, id),
  }
}

/** The rows for the current selection, read once as the menu opens (doop: it doesn't change under it). */
function rowsFor(services: Services, where: 'canvas' | 'layers'): Row[][] {
  const { store } = services
  const get = (id: string) => store.get(id)
  const ids = useUi.getState().selection.filter((id) => get(id)?.type !== 'page')
  const any = ids.length > 0
  const free = ids.filter((id) => !editLocked(get, id))
  const allHidden = any && ids.every((id) => get(id)?.hidden)
  const allLocked = any && ids.every((id) => get(id)?.locked)
  const point = where === 'canvas' ? takeMenuPoint() : null
  return [
    [
      {
        id: 'cut',
        label: 'Cut',
        keys: caps('cut'),
        disabled: free.length === 0,
        run: () => cutSelection(services),
      },
      {
        id: 'copy',
        label: 'Copy',
        keys: caps('copy'),
        disabled: !any,
        run: () => copySelection(services),
      },
      point
        ? {
            id: 'pasteHere',
            label: 'Paste here',
            disabled: false,
            run: () =>
              void pasteAt(services, point.world, {
                frameId: point.frameId,
                containerId: point.containerId,
              }),
          }
        : {
            id: 'paste',
            label: 'Paste',
            keys: caps('paste'),
            disabled: false,
            run: () => void pasteFromClipboard(services),
          },
      command(services, 'duplicate'),
    ],
    [
      command(services, 'bringToFront'),
      command(services, 'bringForward'),
      command(services, 'sendBackward'),
      command(services, 'sendToBack'),
    ],
    [command(services, 'frameSelection'), command(services, 'group'), command(services, 'ungroup')],
    [command(services, 'flipHorizontal'), command(services, 'flipVertical')],
    [
      command(services, 'exit'),
      command(services, 'toggleHidden', allHidden ? 'Show' : 'Hide'),
      command(services, 'toggleLocked', allLocked ? 'Unlock' : 'Lock'),
    ],
    [command(services, 'copyProperties'), command(services, 'pasteProperties')],
    [
      {
        ...command(services, 'delete'),
        disabled: free.length === 0,
        keys: 'Del',
      },
    ],
  ]
}

export function SelectionContextMenu({
  where,
  className,
  children,
}: {
  where: 'canvas' | 'layers'
  className?: string
  children: ReactNode
}) {
  const services = useServices()
  const [rows, setRows] = useState<Row[][]>([])
  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        if (open) setRows(rowsFor(services, where))
      }}
    >
      <ContextMenu.Trigger className={className ?? s.area}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className={s.positioner} collisionPadding={8}>
          <ContextMenu.Popup
            className={s.popup}
            data-glass={where === 'canvas' || undefined}
            aria-label={where === 'canvas' ? 'Canvas actions' : 'Layer actions'}
          >
            {rows.map((group, i) => (
              <Fragment key={group[0]?.id ?? i}>
                {i > 0 ? <ContextMenu.Separator className={s.separator} /> : null}
                {group.map((row) => (
                  <ContextMenu.Item
                    key={row.id}
                    className={s.item}
                    disabled={row.disabled}
                    onClick={row.run}
                  >
                    <span className={s.text}>{row.label}</span>
                    {row.keys ? <Kbd>{row.keys}</Kbd> : null}
                  </ContextMenu.Item>
                ))}
              </Fragment>
            ))}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
