// Search designs (Ctrl+K / ⌘K): the icon beside Skill flow opens a palette at the top; arrowing
// through matches flies the canvas to each one with the rest dimmed, Enter selects it, Esc puts the
// camera back (round-093, object-331).
import { IconButton } from '@canvas/ui'
import { Search as SearchIcon } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasEngine } from '../canvas/engine.ts'
import { api, type Camera, type Comment } from '../state/api.ts'
import s from './search.module.css'
import { type Design, search, terms } from './search.ts'

const isMac = /mac|iphone|ipad/i.test(navigator.userAgent)
/** Rows drawn at once; the count still says how many matched. */
const MAX_ROWS = 50

const rel = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
function age(ms: number) {
  const min = Math.round((Date.now() - ms) / 60000)
  if (min < 60) return rel.format(-Math.max(min, 1), 'minute')
  if (min < 60 * 24) return rel.format(-Math.round(min / 60), 'hour')
  if (min < 60 * 24 * 7) return rel.format(-Math.round(min / 1440), 'day')
  return day.format(ms)
}

function Marked({ text, tm }: { text: string; tm: string[] }) {
  if (!tm.length) return <>{text}</>
  const re = new RegExp(
    `(${tm.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi',
  )
  return (
    <>
      {text.split(re).map((part, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one string, in a fixed order
        i % 2 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  )
}

const objectsOf = (c: Comment) =>
  c.target.kind === 'objects' ? c.target.objects : [c.target.object]

export function Search({ engine }: { engine: () => CanvasEngine | null }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [act, setAct] = useState(0)
  const [designs, setDesigns] = useState<Design[]>([])
  const opener = useRef<HTMLButtonElement>(null)
  const pal = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const before = useRef<Camera | null>(null)

  const build = useCallback(
    (texts: Record<string, string>, comments: Comment[]) => {
      const notes = new Map<string, string[]>()
      const used = new Set<string>()
      for (const c of comments)
        for (const id of objectsOf(c)) {
          if (c.handoff) used.add(id)
          else if (c.text.trim()) notes.set(id, [...(notes.get(id) ?? []), c.text.trim()])
        }
      return (engine()?.designs() ?? []).map(({ view, round }) => ({
        id: view.id,
        name: view.name.trim() || 'Untitled',
        round: round?.name.trim() || 'Untitled',
        branch: [round?.branch, round?.worktree].filter(Boolean).join(' '),
        text: texts[view.id] ?? (view.live ? view.live.route : ''),
        comments: notes.get(view.id) ?? [],
        used: used.has(view.id),
        edited: Date.parse(view.updatedAt) || 0,
      }))
    },
    [engine],
  )

  const show = useCallback(() => {
    const e = engine()
    if (!e) return
    before.current = { ...e.camera }
    setQ('')
    setAct(0)
    setDesigns(build({}, []))
    setOpen(true)
    // Names are there at once; page text and comments fill in when they arrive.
    void Promise.all([
      api.searchText().catch(() => ({ texts: {} })),
      api.comments().catch(() => ({ comments: [] })),
    ]).then(([t, c]) => setDesigns(build(t.texts, c.comments)))
  }, [build, engine])

  const hide = useCallback(
    (picked?: string) => {
      const e = engine()
      e?.spotlight(null)
      if (picked) e?.reveal(picked)
      else if (before.current) e?.jumpTo(before.current)
      before.current = null
      setOpen(false)
      opener.current?.focus()
    },
    [engine],
  )

  const hits = useMemo(() => (open ? search(designs, q) : []), [designs, q, open])
  const rows = hits.slice(0, MAX_ROWS)
  const tm = terms(q)
  const current = rows[Math.min(act, rows.length - 1)]?.d.id

  // The highlighted design is the preview: on the canvas, under the palette.
  useEffect(() => {
    if (!open) return
    const bottom = pal.current?.getBoundingClientRect().bottom ?? 0
    engine()?.spotlight(current ?? null, bottom)
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, current, engine])

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  const toggle = useRef(() => {})
  toggle.current = () => (open ? hide() : show())
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return
      if ((e.target as HTMLElement).closest('.cm-editor')) return
      e.preventDefault()
      toggle.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) {
      e.preventDefault()
      setAct((a) => Math.min(rows.length - 1, Math.max(0, Math.min(a, rows.length - 1) + step)))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (current) hide(current)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      hide()
    }
  }

  return (
    <>
      <IconButton
        ref={opener}
        label="Search designs"
        shortcut={isMac ? '⌘K' : 'Ctrl+K'}
        aria-expanded={open}
        aria-controls={open ? 'search-designs' : undefined}
        aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
        onClick={() => toggle.current()}
      >
        <SearchIcon size={14} aria-hidden />
      </IconButton>
      {open && (
        <>
          <div
            className={s.backdrop}
            onPointerDown={(e) => {
              // Stops the click from moving focus to the page, so it lands back on the icon.
              e.preventDefault()
              hide()
            }}
          />
          <div
            ref={pal}
            id="search-designs"
            className={s.pal}
            role="dialog"
            aria-modal="true"
            aria-label="Search designs"
            onKeyDown={onKeyDown}
          >
            <div className={s.field}>
              <SearchIcon size={16} aria-hidden />
              <input
                ref={input}
                role="combobox"
                aria-expanded="true"
                aria-controls="search-designs-list"
                aria-autocomplete="list"
                aria-activedescendant={current ? `search-${current}` : undefined}
                aria-label="Search designs"
                placeholder="Search designs"
                autoComplete="off"
                spellCheck={false}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setAct(0)
                }}
              />
              <span className={`num ${s.count}`} role="status">
                {q.trim() ? `${hits.length} of ${designs.length}` : ''}
              </span>
            </div>
            <div
              ref={list}
              id="search-designs-list"
              className={s.list}
              role="listbox"
              aria-label="Designs"
            >
              {!rows.length ? (
                <p className={s.none}>
                  {q.trim() ? `No designs match “${q.trim()}”` : 'No designs yet'}
                </p>
              ) : (
                <>
                  {!q.trim() && (
                    <div className={s.sec} role="presentation">
                      Recent
                    </div>
                  )}
                  {rows.map(({ d, why }, i) => (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: options are chosen from the input (combobox), keys live there
                    <div
                      key={d.id}
                      id={`search-${d.id}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={d.id === current}
                      className={s.row}
                      onPointerMove={() => i !== act && setAct(i)}
                      onClick={() => hide(d.id)}
                    >
                      <span className={s.name} title={d.name} dir="auto">
                        <Marked text={d.name} tm={tm} />
                      </span>
                      {d.used ? (
                        <span className={s.tag}>Used</span>
                      ) : (
                        <span className={`num ${s.age}`}>{age(d.edited)}</span>
                      )}
                      <span className={s.why} title={why.text} dir="auto">
                        {why.label && <span className={s.label}>{why.label} </span>}
                        <Marked text={why.text} tm={tm} />
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}
