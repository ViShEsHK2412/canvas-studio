import { Button, Dialog, Kbd } from '@canvas/ui'
import { useId, useState } from 'react'
import { chordKeys } from './keys.ts'
import s from './shortcuts.module.css'
import { COMMANDS, type Command, type CommandGroup, useShortcutsHelp } from './shortcuts.ts'

const GROUPS: readonly CommandGroup[] = ['Tools', 'Edit', 'Arrange', 'Selection', 'View', 'Help']

/** Distinct key caps for a command: its display override, or up to two of its chords. */
function capsOf(command: Command): string[][] {
  // Distinct caps only (Enter and numpad Enter look the same).
  const all = command.display ? [[...command.display]] : command.keys.map(chordKeys)
  return all
    .filter((caps, i) => all.findIndex((c) => c.join('+') === caps.join('+')) === i)
    .slice(0, 2)
}

function Keys({ command }: { command: Command }) {
  return (
    <span className={s.keys}>
      {capsOf(command).map((caps, i) => (
        <span key={caps.join('+')} className={s.chord}>
          {i > 0 ? <span className={s.or}>or</span> : null}
          {caps.map((cap) => (
            <Kbd key={cap}>{cap}</Kbd>
          ))}
        </span>
      ))}
    </span>
  )
}

/**
 * Filter text against a command's name ("dup") or its keys ("ctrl d", "Ctrl+D": every word is a
 * key cap of one chord). Ours (research 15 §3: neither tldraw nor Excalidraw has search in the sheet).
 */
export function matchesFilter(command: Command, query: string): boolean {
  const text = query.trim().toLowerCase()
  if (!text) return true
  if (`${command.label} ${command.group}`.toLowerCase().includes(text)) return true
  const words = text.split(/[\s+]+/).filter(Boolean)
  return capsOf(command).some((caps) => {
    const lower = caps.map((c) => c.toLowerCase())
    return words.every((w) => lower.includes(w))
  })
}

/** The keyboard cheat sheet (Shift+?), built from the command registry. */
export function ShortcutsDialog() {
  const open = useShortcutsHelp((h) => h.open)
  const setOpen = useShortcutsHelp((h) => h.setOpen)
  const [query, setQuery] = useState('')
  const filterId = useId()
  const close = () => {
    setOpen(false)
    setQuery('')
  }
  const groups = GROUPS.map((group) => ({
    group,
    commands: COMMANDS.filter((c) => c.group === group && matchesFilter(c, query)),
  })).filter((g) => g.commands.length > 0)
  const count = groups.reduce((n, g) => n + g.commands.length, 0)
  return (
    <Dialog
      open={open}
      onClose={close}
      wide
      title="Keyboard shortcuts"
      description="Ctrl+W, Ctrl+T, Ctrl+N and Ctrl+Tab belong to the browser, so they can't be used here."
      actions={
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      }
    >
      <div className={s.filter}>
        <label htmlFor={filterId} className={s.srOnly}>
          Filter shortcuts
        </label>
        <input
          id={filterId}
          className={s.input}
          type="search"
          placeholder="Filter shortcuts"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            // Escape clears the filter first; the next Escape closes the dialog.
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              e.stopPropagation()
              setQuery('')
            }
          }}
        />
      </div>
      <p className={s.srOnly} role="status">
        {query ? `${count} ${count === 1 ? 'shortcut' : 'shortcuts'} shown` : ''}
      </p>
      {groups.length === 0 ? (
        <p className={s.empty}>No shortcut matches “{query.trim()}”.</p>
      ) : (
        // Only the groups scroll; the title, filter and Done stay in view (review 2f #9). The
        // columns sit inside the scroller so they balance at their natural height.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region must be reachable by keyboard (WCAG 2.1.1).
        <section className={s.scroll} data-scroll tabIndex={0} aria-label="Shortcuts">
          <div className={s.groups}>
            {groups.map(({ group, commands }) => (
              <section key={group} className={s.group} aria-labelledby={`keys-${group}`}>
                <h3 id={`keys-${group}`} className={s.heading}>
                  {group}
                </h3>
                <dl className={s.list}>
                  {commands.map((command) => (
                    <div key={command.id} className={s.row}>
                      <dt>{command.label}</dt>
                      <dd>
                        <Keys command={command} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </section>
      )}
    </Dialog>
  )
}
