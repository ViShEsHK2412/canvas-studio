import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Info,
  Plus,
  RotateCcw,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { IconButton, useReadOnly } from './controls.tsx'
import s from './panel.module.css'

/** A section's "undo my changes" action (Scootch `Heading` `onReset`). */
export interface SectionReset {
  onReset: () => void
}

/**
 * Supplies the reset for a section by its title, or null while the section is unchanged (Scootch
 * shows Reset only once the section has changes). Provided by the panel that knows the baseline.
 */
export const SectionResetContext = createContext<((title: string) => SectionReset | null) | null>(
  null,
)

function ResetButton({ title }: { title: string }) {
  const readOnly = useReadOnly()
  const reset = useContext(SectionResetContext)?.(title) ?? null
  if (!reset) return null
  return (
    <IconButton
      label={`Reset ${title.toLowerCase()}`}
      title={`Reset ${title.toLowerCase()} to how it was when selected`}
      size="small"
      disabled={readOnly}
      onClick={reset.onReset}
    >
      <RotateCcw size={14} aria-hidden />
    </IconButton>
  )
}

/**
 * Panel section (spec 17 §A). Header 32px, title 12/600 `--content-secondary`, actions always visible on the
 * right (FigCraft, open-pencil, Figma UI3). `collapsible` keeps a chevron toggle only where a
 * reference collapses (Pages, Layers); the Properties sections are always open, with no chevron.
 *
 * `add` + `empty` (FigCraft, Figma): an empty list section shows a dimmed title and the whole
 * header is one button that adds the first item. Otherwise `add` is a + in the actions.
 */
export function Section({
  title,
  actions,
  collapsible = true,
  defaultOpen = true,
  add,
  empty = false,
  children,
}: {
  title: string
  actions?: ReactNode
  collapsible?: boolean
  defaultOpen?: boolean
  add?: { label: string; onAdd: () => void; disabled?: boolean; title?: string }
  empty?: boolean
  children?: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const bodyId = useId()
  const shown = !collapsible || open
  const plus = add ? (
    <IconButton
      label={add.label}
      title={add.title ?? add.label}
      size="small"
      disabled={add.disabled}
      onClick={add.onAdd}
    >
      <Plus size={14} aria-hidden />
    </IconButton>
  ) : null
  if (add && empty) {
    // Review 2g #2 (no layout shift): the + keeps a fixed 20px slot in the trailing lane, after
    // Reset, so Reset appearing never moves it. The header button still covers the whole row
    // (its ::after); the + is only its picture, so it is hidden from assistive tech.
    return (
      <section className={s.section} aria-label={title} data-empty>
        <div className={s.emptyRow}>
          <h2 className={s.heading}>
            <button
              type="button"
              className={s.addHeader}
              aria-label={add.label}
              title={add.title}
              disabled={add.disabled}
              onClick={add.onAdd}
            >
              <span>{title}</span>
            </button>
          </h2>
          <ResetButton title={title} />
          <span className={s.addIcon} aria-hidden>
            <Plus size={14} />
          </span>
        </div>
      </section>
    )
  }
  return (
    <section className={s.section} aria-label={title}>
      <div className={s.header}>
        <h2 className={s.heading}>
          {collapsible ? (
            <button
              type="button"
              className={s.toggle}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => setOpen(!open)}
            >
              <span>{title}</span>
              {open ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
            </button>
          ) : (
            <span className={s.title}>{title}</span>
          )}
        </h2>
        {/* Scootch Heading: Reset sits before the section's own actions, once there are changes. */}
        <ResetButton title={title} />
        {actions}
        {plus}
      </div>
      {children === undefined || children === null ? null : (
        <div id={bodyId} className={s.body} hidden={!shown}>
          {children}
        </div>
      )}
    </section>
  )
}

export interface ToastItem {
  id: string
  level: 'info' | 'warning' | 'error'
  message: string
  /** One optional action, e.g. Undo after a delete. Running it also dismisses the toast. */
  action?: { label: string; run: () => void }
  /** Dismisses itself after this many ms of being seen (paused while hovered, focused or the tab
   * is hidden). Leave out to keep it until dismissed (errors). */
  ttl?: number
}

const ICONS = { info: Info, warning: TriangleAlert, error: CircleAlert } as const

/** Notices from the app. Errors are announced assertively; everything has a dismiss button. */
export function Toasts({
  items,
  onDismiss,
}: {
  items: readonly ToastItem[]
  onDismiss: (id: string) => void
}) {
  const stack = useRef<HTMLDivElement>(null)
  const alerts = useRef<HTMLDivElement>(null)
  useMakeRoom(stack, items)
  useMakeRoom(alerts, items)
  return (
    <>
      {/* data-capture-hide: an app grabbing its window for a picture hides toasts for that frame. */}
      <div ref={stack} className={s.toasts} role="status" aria-live="polite" data-capture-hide>
        {items
          .filter((t) => t.level !== 'error')
          .map((t) => (
            <Toast key={t.id} item={t} onDismiss={onDismiss} />
          ))}
      </div>
      <div
        ref={alerts}
        className={s.toasts}
        data-capture-hide
        style={{ bottom: 'auto', top: 56 }}
        role="alert"
        aria-live="assertive"
      >
        {items
          .filter((t) => t.level === 'error')
          .map((t) => (
            <Toast key={t.id} item={t} onDismiss={onDismiss} />
          ))}
      </div>
    </>
  )
}

/**
 * When a toast arrives or leaves, the ones already shown travel to their new place instead of
 * jumping (FLIP). A move still running is picked up from where it is, never restarted.
 */
function useMakeRoom(ref: { current: HTMLElement | null }, items: unknown) {
  const tops = useRef(new Map<Element, number>())
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the list changes
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const root = getComputedStyle(document.documentElement)
    const duration = Number.parseFloat(root.getPropertyValue('--dur-move')) || 0
    const easing = root.getPropertyValue('--ease-move').trim() || 'ease-in-out'
    const next = new Map<Element, number>()
    for (const el of box.children) {
      // Where it is on screen now, part way through a move included.
      const offset = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42
      for (const a of el.getAnimations()) if (a.id === 'make-room') a.cancel()
      const top = el.getBoundingClientRect().top
      next.set(el, top)
      const was = tops.current.get(el)
      if (was === undefined || !duration) continue
      const dy = was + offset - top
      if (Math.abs(dy) < 1) continue
      const a = el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], {
        duration,
        easing,
      })
      a.id = 'make-room'
    }
    tops.current = next
  }, [items])
}

function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const Icon = ICONS[item.level]
  const [leaving, setLeaving] = useState(false)
  const el = useRef<HTMLDivElement>(null)
  // A quiet fade out, then gone (opacity only; instant under reduced motion, where durations are 0).
  const leave = () => {
    setLeaving(true)
    // Wait as long as the exit fade runs (.toast[data-leaving] uses --dur-micro; 0 under reduced
    // motion), read from the token rather than a copy of it.
    const d = getComputedStyle(document.documentElement).getPropertyValue('--dur-micro')
    setTimeout(() => onDismiss(item.id), Number.parseFloat(d) || 0)
  }
  const leaveRef = useRef(leave)
  leaveRef.current = leave
  // The lifetime counts only while the toast can be read: paused on hover, focus and a hidden tab,
  // then resumed with what was left.
  useEffect(() => {
    const ttl = item.ttl
    const node = el.current
    if (!ttl || !node) return
    let left = ttl
    let started = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const held = new Set<string>()
    const run = () => {
      if (held.size || timer) return
      started = performance.now()
      timer = setTimeout(() => leaveRef.current(), left)
    }
    const hold = (why: string) => {
      held.add(why)
      if (!timer) return
      clearTimeout(timer)
      timer = undefined
      left = Math.max(0, left - (performance.now() - started))
    }
    const release = (why: string) => {
      held.delete(why)
      run()
    }
    const on: [EventTarget, string, () => void][] = [
      [node, 'pointerenter', () => hold('hover')],
      [node, 'pointerleave', () => release('hover')],
      [node, 'focusin', () => hold('focus')],
      [node, 'focusout', () => release('focus')],
      [document, 'visibilitychange', () => (document.hidden ? hold('hidden') : release('hidden'))],
    ]
    for (const [t, type, fn] of on) t.addEventListener(type, fn)
    if (document.hidden) held.add('hidden')
    run()
    return () => {
      clearTimeout(timer)
      for (const [t, type, fn] of on) t.removeEventListener(type, fn)
    }
  }, [item.ttl])
  return (
    <div ref={el} className={s.toast} data-level={item.level} data-leaving={leaving || undefined}>
      <Icon
        size={16}
        aria-hidden
        fill={item.level === 'error' ? 'currentColor' : 'none'}
        stroke={item.level === 'error' ? 'var(--surface-raised)' : 'currentColor'}
      />
      <p title={item.message}>
        <span className="visually-hidden">{item.level}: </span>
        {item.message}
      </p>
      {item.action && (
        <button
          type="button"
          className={s.toastAction}
          onClick={() => {
            item.action?.run()
            leave()
          }}
        >
          {item.action.label}
        </button>
      )}
      <IconButton label="Dismiss" size="small" onClick={leave}>
        <X size={14} aria-hidden />
      </IconButton>
    </div>
  )
}
