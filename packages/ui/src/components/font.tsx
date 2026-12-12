import { Check, Search } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from 'react'
import {
  canvasMeasure,
  detectInstalledFonts,
  type FontEntry,
  fontEntries,
  type InstalledFont,
  matchFonts,
  mergeLocalFonts,
  sameFamily,
} from '../fonts.ts'
import s from './font.module.css'

/** Measured once per page: the fonts on this machine don't change while it is open. */
let installedCache: InstalledFont[] | null = null
const installedFonts = () => {
  if (installedCache) return installedCache
  const measure = canvasMeasure()
  installedCache = measure ? detectInstalledFonts(measure) : []
  return installedCache
}

type QueryLocalFonts = () => Promise<readonly { family: string }[]>
const queryLocalFonts =
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts?.bind(window)

const PAGE: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 7, PageUp: -7 }

export interface FontPickerProps {
  /** The current font-family value, e.g. `"Segoe UI", sans-serif` or `var(--font-sans)`. */
  value: string
  /** font-family values the document already uses, listed first ("In this file"). */
  documentFonts?: readonly string[]
  onPreview: (value: string) => void
  onCommit: (value: string) => void
  onCancel: () => void
}

/**
 * Search, then the document's fonts, installed fonts and generic families, each row drawn in its
 * own font (Penpot font selector). ↑↓ and pointer hover preview; Enter or a click commits; Escape
 * puts the old value back (and is left to close a surrounding popover). Leaving with arrow-key
 * changes keeps them, as the prototype did.
 */
export function FontPicker({
  value,
  documentFonts = [],
  onPreview,
  onCommit,
  onCancel,
}: FontPickerProps) {
  const [installed, setInstalled] = useState(installedFonts)
  const [localState, setLocalState] = useState<'idle' | 'loaded' | 'denied'>(() =>
    installed.some((f) => f.local) ? 'loaded' : 'idle',
  )
  const [query, setQuery] = useState('')
  // `kept` is the last value chosen with the keys: hover previews fall back to it on leave.
  const session = useRef<{ start: string; kept: string } | null>(null)
  const listId = useId()
  const optionId = (i: number) => `${listId}-${i}`
  const listRef = useRef<HTMLDivElement>(null)

  const all = fontEntries(documentFonts, installed, value)
  const items = matchFonts(all, query)
  const current = session.current?.start ?? value
  const [hi, setHi] = useState(() => items.findIndex((e) => sameFamily(e.value, value)))
  const scrollTo = useRef<number | null>(null)
  const hovered = useRef(-1)

  useEffect(() => {
    if (scrollTo.current === null) return
    document.getElementById(optionId(scrollTo.current))?.scrollIntoView({ block: 'nearest' })
    scrollTo.current = null
  })

  const highlight = (i: number, scroll: boolean) => {
    if (scroll) scrollTo.current = i
    setHi(i)
  }
  const preview = (next: string, fromKeys: boolean) => {
    if (!session.current) session.current = { start: value, kept: value }
    if (fromKeys) session.current.kept = next
    onPreview(next)
  }
  /** Pointer left the list: back to what the keys chose, or to the document value. */
  const unhover = () => {
    const cur = session.current
    if (!cur) return
    if (cur.kept !== cur.start) onPreview(cur.kept)
    else {
      session.current = null
      onCancel()
    }
  }
  const end = (keep: boolean) => {
    const cur = session.current
    session.current = null
    if (!cur) return
    if (keep && cur.kept !== cur.start) onCommit(cur.kept)
    else onCancel()
  }
  // Closed with a preview showing (the popover unmounted us): keep what the keys chose.
  const endRef = useRef(end)
  endRef.current = end
  useEffect(() => () => endRef.current(true), [])
  const pick = (entry: FontEntry | undefined) => {
    if (!entry) return end(true)
    session.current = null
    onCommit(entry.value)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    const n = items.length
    const d = PAGE[e.key]
    if (d && n) {
      e.preventDefault()
      const i =
        hi < 0
          ? d > 0
            ? 0
            : n - 1
          : Math.abs(d) === 1
            ? (hi + d + n) % n
            : Math.min(n - 1, Math.max(0, hi + d))
      highlight(i, true)
      const entry = items[i]
      if (entry) preview(entry.value, true)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(hi >= 0 ? items[hi] : undefined)
    } else if (e.key === 'Escape') {
      // Restore. Not stopped, so a surrounding popover closes too; marked, so a host's own Escape
      // handler knows it was handled.
      e.preventDefault()
      end(false)
    }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-index]')
    const i = row ? Number(row.dataset.index) : -1
    const entry = items[i]
    if (!entry || i === hovered.current) return
    hovered.current = i
    highlight(i, false)
    preview(entry.value, false)
  }

  const showAll = async () => {
    if (!queryLocalFonts) return
    try {
      const fonts = await queryLocalFonts()
      installedCache = mergeLocalFonts(
        installedFonts(),
        fonts.map((f) => f.family),
      )
      setInstalled(installedCache)
      setLocalState('loaded')
    } catch {
      setLocalState('denied')
    }
  }

  // Rows in groups, each group named by its caption.
  const groups: { name: FontEntry['group']; rows: { entry: FontEntry; index: number }[] }[] = []
  items.forEach((entry, index) => {
    const last = groups.at(-1)
    if (last?.name === entry.group) last.rows.push({ entry, index })
    else groups.push({ name: entry.group, rows: [{ entry, index }] })
  })

  return (
    <div className={s.picker}>
      <label className={s.search}>
        <Search size={16} aria-hidden />
        <input
          className={s.input}
          type="text"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={hi >= 0 && items[hi] ? optionId(hi) : undefined}
          aria-label="Search fonts"
          placeholder="Search fonts"
          spellCheck={false}
          autoComplete="off"
          data-autofocus
          value={query}
          onChange={(e) => {
            const q = e.currentTarget.value
            setQuery(q)
            setHi(q.trim() ? 0 : -1)
            if (listRef.current) listRef.current.scrollTop = 0
          }}
          onKeyDown={onKeyDown}
          onBlur={() => end(true)}
        />
      </label>
      <div
        ref={listRef}
        id={listId}
        className={s.list}
        role="listbox"
        aria-label="Fonts"
        hidden={items.length === 0}
        onMouseDown={(e) => e.preventDefault()}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          hovered.current = -1
          unhover()
        }}
      >
        {groups.map((g, gi) => (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset can't sit in a listbox; ARIA groups options.
          <div key={g.name} role="group" aria-labelledby={`${listId}-g${gi}`}>
            <div id={`${listId}-g${gi}`} className={s.caption}>
              {g.name}
            </div>
            {g.rows.map(({ entry, index }) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox handles the keys.
              <div
                key={`${entry.group}|${entry.value}`}
                id={optionId(index)}
                className={s.row}
                role="option"
                tabIndex={-1}
                aria-selected={index === hi}
                data-index={index}
                onClick={() => pick(entry)}
              >
                <span className={s.check} aria-hidden>
                  {sameFamily(entry.value, current) ? <Check size={16} /> : null}
                </span>
                <span className={s.name} style={{ fontFamily: entry.face }}>
                  {entry.label}
                </span>
                {sameFamily(entry.value, current) ? (
                  <span className={s.srOnly}>, current</span>
                ) : null}
              </div>
            ))}
          </div>
        ))}
      </div>
      {items.length === 0 ? <p className={s.empty}>No font matches</p> : null}
      {queryLocalFonts && localState === 'denied' ? (
        <p className={s.empty}>
          Font access is blocked. Allow it in this site's settings to list every font.
        </p>
      ) : null}
      {queryLocalFonts && localState !== 'loaded' ? (
        <button
          type="button"
          className={s.more}
          onMouseDown={(e) => e.preventDefault()}
          onClick={showAll}
        >
          {localState === 'denied' ? 'Try again' : 'Show all installed fonts'}
        </button>
      ) : null}
    </div>
  )
}
