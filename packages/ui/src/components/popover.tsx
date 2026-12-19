import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import s from './popover.module.css'

export interface PopoverProps {
  open: boolean
  /** Called on Escape, or a pointer press or focus move outside the popover and its anchor. */
  onClose: () => void
  /** The trigger: the popover is placed against it and focus returns to it on close. */
  anchor: RefObject<HTMLElement | null>
  /** Accessible name of the dialog. */
  label: string
  children: ReactNode
}

const GAP = 4
const MARGIN = 8

/**
 * Anchored floating surface in the top layer (native Popover API, `manual` so we own dismissal).
 * Below the trigger, flipped above when there is no room, always inside the viewport. Fades in
 * 100ms (opacity only), closes instantly.
 */
export function Popover({ open, onClose, anchor, label, children }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !open) return
    const place = () => {
      const a = anchor.current?.getBoundingClientRect()
      if (!a) return
      const { offsetWidth: w, offsetHeight: h } = el
      const vw = document.documentElement.clientWidth
      const vh = document.documentElement.clientHeight
      let top = a.bottom + GAP
      if (top + h > vh - MARGIN && a.top - GAP - h >= MARGIN) top = a.top - GAP - h
      top = Math.max(MARGIN, Math.min(top, vh - MARGIN - h))
      const left = Math.max(MARGIN, Math.min(a.left, vw - MARGIN - w))
      el.style.top = `${Math.round(top)}px`
      el.style.left = `${Math.round(left)}px`
    }
    el.showPopover()
    place()
    // Move focus in so the keyboard can reach the content right away.
    el.querySelector<HTMLElement>('[data-autofocus], input, button, [tabindex="0"]')?.focus({
      preventScroll: true,
    })
    const resize = new ResizeObserver(place)
    resize.observe(el)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      // Closing instantly: give focus back to the trigger if it was inside (or nowhere).
      const active = document.activeElement
      const returnFocus = !active || active === document.body || el.contains(active)
      if (el.matches(':popover-open')) el.hidePopover()
      if (returnFocus) anchor.current?.focus({ preventScroll: true })
    }
  }, [open, anchor])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (ref.current?.contains(target) || anchor.current?.contains(target)) return
      onCloseRef.current()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      onCloseRef.current()
    }
    // Modeless, but never left open behind focus: Tab out of it closes it (WCAG 2.4.11).
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node
      if (ref.current?.contains(target) || anchor.current?.contains(target)) return
      onCloseRef.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [open, anchor])

  return (
    <div
      ref={ref}
      className={s.popover}
      popover="manual"
      role="dialog"
      aria-label={label}
      // Here too, not only on the document: a panel around it handles Escape before the document
      // does, and would close along with it.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        onClose()
      }}
    >
      {open ? children : null}
    </div>
  )
}
