import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react'
import s from './dialog.module.css'

export interface DialogProps {
  open: boolean
  /** Called on Escape, a click on the backdrop, or a close button. */
  onClose: () => void
  title: string
  /** One line under the title (14, muted). */
  description?: ReactNode
  children?: ReactNode
  /** Buttons, right-aligned. */
  actions?: ReactNode
  /** Wider than the default 400px (a cheat sheet, a table). */
  wide?: boolean
}

/**
 * Modal dialog (DESIGN §9.14) on the native <dialog>: `showModal()` makes the rest of the page
 * inert, so focus stays inside; Escape closes. Opacity-in 100ms, closes instantly; focus returns
 * to whatever had it before. Long content: mark the part that should scroll with `data-scroll`;
 * the title and actions then stay in view.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  wide,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const onCloseRef = useRef(onClose)
  const titleId = useId()
  const descriptionId = useId()
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !open) return
    const previous = document.activeElement as HTMLElement | null
    el.showModal()
    return () => {
      if (el.open) el.close()
      previous?.focus?.({ preventScroll: true })
    }
  }, [open])

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the backdrop click mirrors Escape, which the dialog already handles (onCancel).
    <dialog
      ref={ref}
      className={s.dialog}
      data-wide={wide || undefined}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(e) => {
        // Escape: let React state close it, so open and the DOM never disagree.
        e.preventDefault()
        onCloseRef.current()
      }}
      onClose={() => {
        if (open) onCloseRef.current()
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> itself, outside its padding box.
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        const inside =
          e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
        if (!inside) onCloseRef.current()
      }}
    >
      {open ? (
        <>
          <h2 id={titleId} className={s.title}>
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className={s.description}>
              {description}
            </p>
          ) : null}
          {children}
          {actions ? <div className={s.actions}>{actions}</div> : null}
        </>
      ) : null}
    </dialog>
  )
}
