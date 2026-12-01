import { ChevronDown, ChevronUp, CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { IconButton } from './controls.tsx'
import s from './panel.module.css'

/** Collapsible panel section. Opens and closes instantly; actions sit beside (not inside) the toggle. */
export function Section({
  title,
  actions,
  defaultOpen = true,
  children,
}: {
  title: string
  actions?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const bodyId = useId()
  return (
    <section className={s.section} aria-label={title}>
      <div className={s.header}>
        <h2 className={s.heading}>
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
        </h2>
        {actions}
      </div>
      <div id={bodyId} className={s.body} hidden={!open}>
        {children}
      </div>
    </section>
  )
}

export interface ToastItem {
  id: string
  level: 'info' | 'warning' | 'error'
  message: string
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
  return (
    <>
      <div className={s.toasts} role="status" aria-live="polite">
        {items
          .filter((t) => t.level !== 'error')
          .map((t) => (
            <Toast key={t.id} item={t} onDismiss={onDismiss} />
          ))}
      </div>
      <div
        className={s.toasts}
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

function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const Icon = ICONS[item.level]
  return (
    <div className={s.toast} data-level={item.level}>
      <Icon
        size={16}
        aria-hidden
        fill={item.level === 'error' ? 'currentColor' : 'none'}
        stroke={item.level === 'error' ? 'var(--surface-1)' : 'currentColor'}
      />
      <p title={item.message}>
        <span className="visually-hidden">{item.level}: </span>
        {item.message}
      </p>
      <IconButton label="Dismiss" size="small" onClick={() => onDismiss(item.id)}>
        <X size={14} aria-hidden />
      </IconButton>
    </div>
  )
}
