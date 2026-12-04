import {
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { Kbd } from './controls.tsx'
import s from './tooltip.module.css'

/** First tooltip waits this long (Excalidraw `TOOLTIP_DELAY` 500; DESIGN §9.13). */
export const TOOLTIP_DELAY = 500
/** After one hides, the next shows at once within this window (Excalidraw 300ms warm window). */
export const TOOLTIP_SKIP = 300
/**
 * After the pointer leaves the trigger the tooltip waits this long before hiding, so the pointer can
 * cross the 6px gap onto it and stay there to read it (WCAG 1.4.13 hoverable; tldraw's tooltip is a
 * Radix Tooltip, whose content stays open while hovered). Review 2f #6.
 */
export const TOOLTIP_GRACE = 150
/** Gap between trigger and tooltip (doc 15 §1.4: `--space-6`). */
const OFFSET = 6
/** Kept this far from the viewport edges (doc 15 §1.4: clamped 8px; tldraw `collisionPadding 8`). */
const MARGIN = 8

/* One tooltip on screen at a time, shared by every trigger (tldraw hand-off). */
let visible: { hide: () => void } | null = null
let lastHide = Number.NEGATIVE_INFINITY

/** Hide whatever tooltip is showing (e.g. when a command runs). */
export function hideTooltip() {
  visible?.hide()
}

export interface TooltipOptions {
  label: string
  shortcut?: string | undefined
  /** No tooltip at all (the trigger keeps its accessible name). */
  disabled?: boolean | undefined
}

export interface TooltipTriggerProps {
  ref: (el: HTMLElement | null) => void
  onPointerEnter: (e: PointerEvent<HTMLElement>) => void
  onPointerLeave: (e: PointerEvent<HTMLElement>) => void
  onPointerDown: (e: PointerEvent<HTMLElement>) => void
  onFocus: (e: FocusEvent<HTMLElement>) => void
  onBlur: (e: FocusEvent<HTMLElement>) => void
  'aria-describedby': string | undefined
}

/**
 * Tooltip behaviour for one trigger (DESIGN §9.13). Spread `trigger` on the element and render
 * `tooltip` inside it (it lives in the top layer, so it's never clipped). Shows after 500ms on
 * hover, at once within 300ms of the last hide or on keyboard focus. Hoverable: leaving the trigger
 * hides it after a 150ms grace that the pointer entering the tooltip cancels (WCAG 1.4.13); it
 * hides instantly on blur, pointer-down, Escape and scroll. No animation (DESIGN §7).
 */
export function useTooltip({ label, shortcut, disabled }: TooltipOptions): {
  trigger: TooltipTriggerProps
  tooltip: ReactNode
} {
  const id = useId()
  const kbdId = `${id}-kbd`
  const triggerRef = useRef<HTMLElement | null>(null)
  const tipRef = useRef<HTMLSpanElement | null>(null)
  // One stable controller per trigger, so global listeners can be added and removed by identity.
  const [ctl] = useState(() => {
    let timer = 0
    const c = {
      /** A press hides it until the pointer leaves (tldraw: pointer-down hides with `instant`). */
      pressed: false,
      later: () => {
        window.clearTimeout(timer)
        timer = window.setTimeout(c.show, TOOLTIP_DELAY)
      },
      /** Pointer left the trigger: hide unless it reaches the tooltip within the grace period. */
      leave: () => {
        window.clearTimeout(timer)
        if (visible !== c) return c.hide()
        timer = window.setTimeout(c.hide, TOOLTIP_GRACE)
      },
      /** Pointer on the tooltip (or back on the trigger): keep it. */
      stay: () => window.clearTimeout(timer),
      // Escape hides it but stays available to whatever else handles it (Radix/tldraw dismiss).
      onKey: (e: KeyboardEvent) => {
        if (e.key === 'Escape') c.hide()
      },
      hide: () => {
        window.clearTimeout(timer)
        const tip = tipRef.current
        window.removeEventListener('keydown', c.onKey, true)
        window.removeEventListener('scroll', c.hide, true)
        window.removeEventListener('pointerdown', c.hide, true)
        if (visible === c) visible = null
        if (!tip?.matches(':popover-open')) return
        tip.hidePopover()
        lastHide = performance.now()
      },
      show: () => {
        const tip = tipRef.current
        const at = triggerRef.current
        if (!tip || !at?.isConnected) return
        if (visible && visible !== c) visible.hide()
        if (!tip.matches(':popover-open')) tip.showPopover()
        visible = c
        const a = at.getBoundingClientRect()
        const { offsetWidth: w, offsetHeight: h } = tip
        const vw = document.documentElement.clientWidth
        const vh = document.documentElement.clientHeight
        // 6px above by default (doc 15 §1.4: top for the bottom bar); below when there is no room.
        let top = a.top - OFFSET - h
        if (top < MARGIN) top = Math.min(a.bottom + OFFSET, vh - MARGIN - h)
        const left = Math.max(MARGIN, Math.min(a.left + a.width / 2 - w / 2, vw - MARGIN - w))
        tip.style.top = `${Math.round(top)}px`
        tip.style.left = `${Math.round(left)}px`
        window.addEventListener('keydown', c.onKey, true)
        // Scrolling anywhere and pressing anywhere hide it at once (Excalidraw: immediate hide).
        window.addEventListener('scroll', c.hide, true)
        window.addEventListener('pointerdown', c.hide, true)
      },
    }
    return c
  })

  // Unmounting or disabling while shown hides it.
  useEffect(() => {
    if (disabled) ctl.hide()
    return ctl.hide
  }, [disabled, ctl])

  const trigger: TooltipTriggerProps = {
    ref: (el) => {
      triggerRef.current = el
    },
    onPointerEnter: (e) => {
      // Mouse and pen only: touch has no hover (tldraw/Excalidraw show none on touch).
      if (disabled || e.pointerType === 'touch' || ctl.pressed) return
      if (visible === ctl) return ctl.stay()
      // 0ms while another is showing or within 300ms of the last hide (Excalidraw; tldraw hand-off).
      const warm = visible !== null || performance.now() - lastHide < TOOLTIP_SKIP
      if (warm) ctl.show()
      else ctl.later()
    },
    onPointerLeave: () => {
      ctl.pressed = false
      ctl.leave()
    },
    onPointerDown: () => {
      ctl.pressed = true
      ctl.hide()
    },
    // Keyboard focus shows it at once (tldraw a11y behaviour; doc 15 §1.4).
    onFocus: (e) => {
      if (!disabled && e.currentTarget.matches(':focus-visible')) ctl.show()
    },
    onBlur: () => ctl.hide(),
    // The shortcut is the only part not already in the accessible name, so it is the description.
    'aria-describedby': shortcut && !disabled ? kbdId : undefined,
  }

  const tooltip = disabled ? null : (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click handler only stops a pointer click on the tooltip from reaching its trigger; keyboard never targets the tooltip.
    <span
      ref={tipRef}
      id={id}
      popover="manual"
      role="tooltip"
      className={s.tooltip}
      onPointerEnter={ctl.stay}
      onPointerLeave={ctl.leave}
      // It renders inside its trigger: a press or click on the tooltip must not reach the trigger's
      // handlers (the window listener still hides it on pointer-down).
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
      }}
    >
      {label}
      {shortcut ? (
        <span id={kbdId} className={s.kbd}>
          <Kbd>{shortcut}</Kbd>
        </span>
      ) : null}
    </span>
  )

  return { trigger, tooltip }
}

/** Merge a forwarded ref with the tooltip's own. */
export function mergeRefs<T>(...refs: (Ref<T> | undefined)[]) {
  return (el: T | null) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(el)
      else if (ref) (ref as { current: T | null }).current = el
    }
  }
}
