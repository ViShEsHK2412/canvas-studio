import { Autocomplete } from '@base-ui/react/autocomplete'
import { Dialog } from '@base-ui/react/dialog'
import type { CanvasNode } from '@canvas/schema'
import { Kbd } from '@canvas/ui'
import { Search } from 'lucide-react'
import { useId, useState } from 'react'
import { cameraActions } from '../canvas/cameraActions.ts'
import { type Services, useServices, useUi } from '../state/app.ts'
import s from './commandPalette.module.css'
import { chordKeys } from './keys.ts'
import { matchesFilter } from './ShortcutsDialog.tsx'
import { COMMANDS, type Command, runCommand, useCommandPalette } from './shortcuts.ts'
import { typeName } from './typeName.ts'

/**
 * Command palette (Ctrl+K / Ctrl+/): Figma's Actions search over the command registry and the
 * page's layers, after doop `CommandPalette` (only commands that can run now, each with its keys;
 * the command runs once the dialog has let go of focus). Recently used commands come first (Figma
 * Actions "Recents"). Built on Base UI Dialog + Autocomplete (the "command palette" pattern: the
 * list is inline, the first match is always highlighted, Enter runs it). It opens and closes with
 * no animation: it is used many times a day (animations.dev frequency rule).
 */

const RECENT_KEY = 'canvas-studio:recent-commands'
const RECENT_MAX = 5
/** Layers are listed only once you type, and at most this many (a page can hold thousands). */
const LAYER_MAX = 50

function readRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

function remember(id: string) {
  try {
    const list = [id, ...readRecent().filter((r) => r !== id)].slice(0, RECENT_MAX)
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {}
}

type Entry =
  | { kind: 'command'; value: string; label: string; keys: string | null; command: Command }
  | { kind: 'layer'; value: string; label: string; detail: string; id: string }

interface Group {
  value: string
  items: Entry[]
}

const runnable = (services: Services, c: Command) =>
  !!c.run && c.id !== 'palette' && (!c.when || c.when(services))

const commandEntry = (c: Command): Entry => ({
  kind: 'command',
  value: `command:${c.id}`,
  label: c.label,
  keys: c.keys[0] ? chordKeys(c.keys[0]).join('+') : null,
  command: c,
})

/** Every layer on the page whose name contains the query, top-level first. */
function layersMatching(services: Services, pageId: string | null, query: string): Entry[] {
  const text = query.trim().toLowerCase()
  const page = pageId ? services.store.get(pageId) : undefined
  if (!text || !page) return []
  const out: Entry[] = []
  const queue: CanvasNode[] = []
  for (const id of page.children) {
    const n = services.store.get(id)
    if (n) queue.push(n)
  }
  while (queue.length > 0 && out.length < LAYER_MAX) {
    const node = queue.shift() as CanvasNode
    if (node.name.toLowerCase().includes(text))
      out.push({
        kind: 'layer',
        value: `layer:${node.id}`,
        label: node.name,
        detail: typeName(node.type),
        id: node.id,
      })
    for (const id of node.children) {
      const child = services.store.get(id)
      if (child) queue.push(child)
    }
  }
  return out
}

function groupsFor(services: Services, pageId: string | null, query: string): Group[] {
  const commands = COMMANDS.filter((c) => runnable(services, c))
  const text = query.trim().toLowerCase()
  const matching = commands.filter(
    (c) => matchesFilter(c, query) || (!!text && !!c.keywords?.includes(text)),
  )
  const recentIds = readRecent()
  const recent = recentIds
    .map((id) => matching.find((c) => c.id === id))
    .filter((c): c is Command => !!c)
  const rest = matching.filter((c) => !recentIds.includes(c.id))
  const groups: Group[] = []
  if (recent.length) groups.push({ value: 'Recent', items: recent.map(commandEntry) })
  if (rest.length) groups.push({ value: 'Commands', items: rest.map(commandEntry) })
  const layers = layersMatching(services, pageId, query)
  if (layers.length) groups.push({ value: 'Layers', items: layers })
  return groups
}

export function CommandPalette() {
  const open = useCommandPalette((p) => p.open)
  const setOpen = useCommandPalette((p) => p.setOpen)
  const services = useServices()
  const pageId = useUi((u) => u.pageId)
  const [query, setQuery] = useState('')
  const hintId = useId()
  const groups = open ? groupsFor(services, pageId, query) : []

  const choose = (entry: Entry) => {
    setOpen(false)
    setQuery('')
    // After the dialog lets go of focus, so a command that moves focus keeps it (doop).
    setTimeout(() => {
      if (entry.kind === 'command') {
        remember(entry.command.id)
        runCommand(services, entry.command.id)
        return
      }
      // A layer: select it and bring it into view (Figma Actions → layer results).
      useUi.getState().setSelection([entry.id])
      cameraActions(services).fitSelection()
    }, 0)
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup className={s.popup} aria-label="Command palette">
          <Autocomplete.Root
            open
            inline
            items={groups}
            filter={null}
            value={query}
            onValueChange={(v) => setQuery(v)}
            itemToStringValue={(item: Entry) => item.label}
            autoHighlight="always"
            keepHighlight
          >
            <div className={s.field}>
              <Search size={16} aria-hidden className={s.icon} />
              <Autocomplete.Input
                className={s.input}
                aria-label="Search commands and layers"
                aria-describedby={hintId}
                placeholder="Search commands and layers"
                spellCheck={false}
              />
            </div>
            <p id={hintId} className={s.srOnly}>
              Arrow keys move through the results, Enter runs the highlighted one, Escape closes.
            </p>
            <Autocomplete.Empty className={s.empty}>
              {query.trim() ? `Nothing matches “${query.trim()}”.` : 'Nothing can run right now.'}
            </Autocomplete.Empty>
            <Autocomplete.List className={s.list}>
              {(group: Group) => (
                <Autocomplete.Group key={group.value} items={group.items} className={s.group}>
                  <Autocomplete.GroupLabel className={s.groupLabel}>
                    {group.value}
                  </Autocomplete.GroupLabel>
                  <Autocomplete.Collection>
                    {(entry: Entry) => (
                      <Autocomplete.Item
                        key={entry.value}
                        value={entry}
                        className={s.item}
                        onClick={() => choose(entry)}
                      >
                        <span className={s.label} title={entry.label}>
                          {entry.label}
                        </span>
                        {entry.kind === 'command' ? (
                          entry.keys ? (
                            <Kbd>{entry.keys}</Kbd>
                          ) : null
                        ) : (
                          <span className={s.detail}>{entry.detail}</span>
                        )}
                      </Autocomplete.Item>
                    )}
                  </Autocomplete.Collection>
                </Autocomplete.Group>
              )}
            </Autocomplete.List>
          </Autocomplete.Root>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
