// The files panel's shell (plan 11 §4): docked on the right, a divider to resize it, a header with
// the object's name and a close button, file tabs, an optional banner, then the editor the host
// puts in. Tabs follow the ARIA tabs pattern (WAI-ARIA APG "Tabs with automatic activation"): arrow
// keys move and select, Home/End jump. The divider follows the APG "Window splitter": a focusable
// separator with arrow keys, the value as aria-valuenow. Layout from VS Code's side bar.

import { X } from 'lucide-react'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
} from 'react'
import { IconButton } from './controls.tsx'
import s from './files.module.css'

export interface FileTab {
  id: string
  label: string
  /** Unsaved text in it: a dot after the name, and "unsaved" for screen readers. */
  dirty?: boolean
  /** Something wrong in it (a parse error, a runtime error): a red dot, and the reason as its title. */
  problem?: string | null
}

export interface FilePanelProps {
  /** The object's name, shown in the header. */
  title: string
  width: number
  minWidth: number
  maxWidth: number
  onWidthChange: (width: number) => void
  tabs: readonly FileTab[]
  tab: string
  onTabChange: (id: string) => void
  onClose: () => void
  /** A FileBanner shown between the tabs and the editor. */
  banner?: ReactNode
  /** The editor (or the assets list) for the current tab. */
  children: ReactNode
  /** In the flow instead of docked to the window's right edge (the kitchen sink). */
  inline?: boolean
}

export function FilePanel({
  title,
  width,
  minWidth,
  maxWidth,
  onWidthChange,
  tabs,
  tab,
  onTabChange,
  onClose,
  banner,
  children,
  inline,
}: FilePanelProps) {
  const id = useId()
  const tabRefs = useRef(new Map<string, HTMLButtonElement>())
  // The selected tab stays in view when it changes (a file link, a click on a half-hidden tab).
  useEffect(() => {
    tabRefs.current.get(tab)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  const clamp = (w: number) => Math.round(Math.min(maxWidth, Math.max(minWidth, w)))

  const dragDivider = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startW = width
    const move = (m: PointerEvent) => onWidthChange(clamp(startW + (startX - m.clientX)))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const dividerKey = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16
    // The panel grows to the left: ArrowLeft widens it.
    const next =
      e.key === 'ArrowLeft'
        ? width + step
        : e.key === 'ArrowRight'
          ? width - step
          : e.key === 'Home'
            ? maxWidth
            : e.key === 'End'
              ? minWidth
              : null
    if (next === null) return
    e.preventDefault()
    onWidthChange(clamp(next))
  }
  const tabKey = (e: ReactKeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === tab)
    const n = tabs.length
    const to =
      e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : -1
    const next = tabs[to]
    if (!next) return
    e.preventDefault()
    onTabChange(next.id)
    tabRefs.current.get(next.id)?.focus()
  }

  return (
    <aside
      className={s.panel}
      data-inline={inline || undefined}
      style={{ width }}
      aria-label={`Files of ${title}`}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a window splitter is a focusable separator (APG); <hr> can't take focus or a value */}
      <div
        className={s.divider}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the files panel"
        aria-valuenow={width}
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        tabIndex={0}
        onPointerDown={dragDivider}
        onKeyDown={dividerKey}
        onDoubleClick={() => onWidthChange(clamp(440))}
      />
      <header className={s.head}>
        <span className={s.title} dir="auto" title={title}>
          {title}
        </span>
        <IconButton label="Close files" shortcut="Ctrl+Shift+E" size="small" onClick={onClose}>
          <X size={14} aria-hidden />
        </IconButton>
      </header>
      <div className={s.tabs} role="tablist" aria-label="Files">
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              if (el) tabRefs.current.set(t.id, el)
              else tabRefs.current.delete(t.id)
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${t.id}`}
            aria-selected={t.id === tab}
            aria-controls={`${id}-body`}
            tabIndex={t.id === tab ? 0 : -1}
            className={s.tab}
            title={t.problem ?? undefined}
            onClick={() => onTabChange(t.id)}
            onKeyDown={tabKey}
          >
            {t.label}
            {t.problem ? (
              <span className={s.problem}>
                <span className="visually-hidden">(has a problem)</span>
              </span>
            ) : t.dirty ? (
              <span className={s.dirty}>
                <span className="visually-hidden">(unsaved)</span>
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {banner}
      <div
        className={s.body}
        role="tabpanel"
        id={`${id}-body`}
        aria-labelledby={`${id}-tab-${tab}`}
      >
        {children}
      </div>
    </aside>
  )
}

export interface FileBannerProps {
  /**
   * `warning`: someone else changed the file; `error`: it can't be saved as typed; `info`: a mode
   * the panel is in (an old version open beside now), no problem.
   */
  tone: 'info' | 'warning' | 'error'
  children: ReactNode
  /** Buttons, right-aligned (Use theirs / Keep mine / Compare). */
  actions?: ReactNode
}

/** One line under the tabs that needs a decision or explains why nothing is saving. */
export function FileBanner({ tone, children, actions }: FileBannerProps) {
  return (
    <div className={s.banner} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <span className={s.bannerText}>{children}</span>
      {actions ? <span className={s.bannerActions}>{actions}</span> : null}
    </div>
  )
}

/** Read-only list (the assets tab): names only, one per line. */
export function FileList({ items, empty }: { items: readonly string[]; empty: string }) {
  if (!items.length) return <p className={s.empty}>{empty}</p>
  return (
    <ul className={s.list}>
      {items.map((i) => (
        <li key={i} dir="auto">
          {i}
        </li>
      ))}
    </ul>
  )
}

export interface VersionRow {
  /** Version number, the row's key. */
  n: number
  /** Who and what, e.g. "Claude edited", "Restored from version 4". */
  label: string
  /** Relative time shown at the end of the row ("2 min ago"). */
  when: string
  /** Exact time, for the tooltip. */
  title: string
  /** The version that is on disk now. */
  current?: boolean
}

/**
 * An object's versions, newest first (VS Code Timeline, Figma version history): picking a row
 * compares it with now; the current one is marked and can't be picked.
 */
export function VersionList({
  rows,
  selected,
  onSelect,
  empty,
}: {
  rows: readonly VersionRow[]
  selected: number | null
  onSelect: (n: number) => void
  empty: string
}) {
  if (!rows.length) return <p className={s.empty}>{empty}</p>
  return (
    <ul className={s.versions}>
      {rows.map((r) => (
        <li key={r.n}>
          <button
            type="button"
            className={s.version}
            aria-pressed={selected === r.n}
            disabled={r.current}
            title={r.title}
            onClick={() => onSelect(r.n)}
          >
            <span className={s.versionLabel}>{r.label}</span>
            <span className={s.versionWhen}>{r.current ? 'Now' : r.when}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
