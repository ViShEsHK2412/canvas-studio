import { IconButton, Kbd, mergeRefs, useTooltip } from '@canvas/ui'
import { Check, Circle, Frame, Hand, ImagePlus, MousePointer2, Square, Type } from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { type Tool, useConnectionState, useServices, useUi } from '../state/app.ts'
import { toggleHand } from '../ui/shortcuts.ts'
import { insertImages } from './insert.ts'
import s from './toolbar.module.css'

interface ToolDef {
  tool: Tool
  label: string
  key: string
  Icon: typeof Frame
}

const MOVE: ToolDef = { tool: 'select', label: 'Move', key: 'V', Icon: MousePointer2 }
const HAND: ToolDef = { tool: 'hand', label: 'Hand', key: 'H', Icon: Hand }
const FRAME: ToolDef = { tool: 'frame', label: 'Frame', key: 'F', Icon: Frame }
const TEXT: ToolDef = { tool: 'text', label: 'Text', key: 'T', Icon: Type }
/** One slot for the shapes (spec 17 §D: Penpot shape group, open-pencil/FigCraft flyout). */
const SHAPES: ToolDef[] = [
  { tool: 'rect', label: 'Rectangle', key: 'R', Icon: Square },
  { tool: 'ellipse', label: 'Ellipse', key: 'O', Icon: Circle },
]
/** Tools that create a layer and so can be locked (tldraw: the lock exists for lockable tools only). */
const LOCKABLE: ReadonlySet<Tool> = new Set(['frame', 'rect', 'ellipse', 'text'])

const shapeOf = (tool: Tool) => SHAPES.find((d) => d.tool === tool)
const menuItems = (menu: HTMLElement | null) => [
  ...(menu?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []),
]

/**
 * The canvas toolbar (DESIGN §9.17): a square glass bar at the bottom centre with square icon buttons;
 * the active tool is the inverse button. Nothing animates. Presses never reach the canvas below.
 */
export function Toolbar() {
  const services = useServices()
  const tool = useUi((u) => u.tool)
  const setTool = useUi((u) => u.setTool)
  // `toolLocked` (Q) may not exist yet in useUi; read it optionally (spec 17 §D tool lock).
  const toolLocked = useUi((u) => !!(u as { toolLocked?: boolean }).toolLocked)
  const online = useConnectionState().kind === 'open'
  const bar = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)

  // The shape slot's face is the last shape used (Excalidraw ToolPopover, Penpot tool groups).
  const [face, setFace] = useState<ToolDef>(SHAPES[0] as ToolDef)
  const current = shapeOf(tool)
  if (current && current !== face) setFace(current)

  // One Tab stop; arrows, Home and End move between the buttons (WAI-ARIA toolbar).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!step && e.key !== 'Home' && e.key !== 'End') return
    const items = [
      ...(bar.current?.querySelectorAll<HTMLElement>('[data-tool]:not(:disabled)') ?? []),
    ]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (at === -1) return
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : (at + step + items.length) % items.length
    e.preventDefault()
    items[next]?.focus()
  }

  const button = (def: ToolDef) => {
    const active = tool === def.tool
    return (
      <IconButton
        key={def.tool}
        data-tool=""
        className={s.tool}
        label={def.label}
        shortcut={def.key}
        aria-pressed={active}
        // The lock is shown as a dot, so say it too (doc 15 §1.4: "Tool locked").
        aria-description={
          active && toolLocked && LOCKABLE.has(def.tool) ? 'Tool locked' : undefined
        }
        data-locked={(active && toolLocked && LOCKABLE.has(def.tool)) || undefined}
        tabIndex={active ? 0 : -1}
        onClick={() => (def.tool === 'hand' ? toggleHand() : setTool(def.tool))}
      >
        <def.Icon size={20} strokeWidth={1.75} aria-hidden />
      </IconButton>
    )
  }

  return (
    <div
      ref={bar}
      className={s.bar}
      role="toolbar"
      aria-label="Tools"
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {button(MOVE)}
      {button(HAND)}
      {/* Divider after Hand: navigation | creation (tldraw/Excalidraw grouping, spec 17 §D). */}
      <span className={s.divider} aria-hidden />
      {button(FRAME)}
      <ShapeSlot face={face} button={button} onPick={(t) => setTool(t)} />
      {button(TEXT)}
      <span className={s.divider} aria-hidden />
      <IconButton
        data-tool=""
        className={s.tool}
        label="Place image"
        shortcut="Ctrl+Shift+K"
        tabIndex={-1}
        disabled={!online}
        onClick={() => file.current?.click()}
      >
        <ImagePlus size={20} strokeWidth={1.75} aria-hidden />
      </IconButton>
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          // No point: the selected frame, else the middle of the view (break 2f H1).
          void insertImages(services, files)
        }}
      />
    </div>
  )
}

/**
 * The shape button plus its flyout trigger, which opens a Rectangle / Ellipse menu (open-pencil
 * flyout: check · icon · label · shortcut). The trigger is its own button beside the face, not a
 * corner of it (open-pencil `toolbar.ts`: a separate flyout trigger next to the group button;
 * FigCraft: the caret's hit area sits after the cell), so the two targets never overlap.
 */
function ShapeSlot({
  face,
  button,
  onPick,
}: {
  face: ToolDef
  button: (def: ToolDef) => ReactNode
  onPick: (tool: Tool) => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  /** Which item gets focus on open: the checked one, or the last for ArrowUp (APG menu button). */
  const focusAt = useRef<'checked' | 'last'>('checked')
  // Its name as a tooltip (review 2f #5); none while the menu it opens is showing.
  const { trigger: tip, tooltip } = useTooltip({ label: 'Shape tools', disabled: open })

  useLayoutEffect(() => {
    const el = menu.current
    const at = trigger.current?.closest('[role="toolbar"]')?.getBoundingClientRect()
    const slot = trigger.current?.parentElement?.getBoundingClientRect()
    if (!el || !open || !at || !slot) return
    el.showPopover()
    // Above the bar, 8px off it, left edge on the slot's visible square (doc 15 §1.4 #6: offset 8).
    const left = Math.max(
      8,
      Math.min(slot.left + 2, document.documentElement.clientWidth - 8 - el.offsetWidth),
    )
    el.style.left = `${Math.round(left)}px`
    el.style.top = `${Math.round(at.top - 8 - el.offsetHeight)}px`
    const list = menuItems(menu.current)
    const target =
      focusAt.current === 'last'
        ? list.at(-1)
        : list.find((i) => i.getAttribute('aria-checked') === 'true')
    target?.focus({ preventScroll: true })
    return () => {
      if (el.matches(':popover-open')) el.hidePopover()
    }
  }, [open])

  // Any press outside closes it (Excalidraw ToolPopover: closes on canvas pointer-down).
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!menu.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [open])

  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) trigger.current?.focus({ preventScroll: true })
  }

  const pick = (t: Tool) => {
    onPick(t)
    close(true)
  }

  // WAI-ARIA menu: arrows wrap, Home/End, Enter/Space pick, Escape closes, Tab leaves.
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = menuItems(menu.current)
    const at = list.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => list[(i + list.length) % list.length]?.focus()
    switch (e.key) {
      case 'ArrowDown':
        go(at + 1)
        break
      case 'ArrowUp':
        go(at - 1)
        break
      case 'Home':
        go(0)
        break
      case 'End':
        go(list.length - 1)
        break
      case 'Escape':
        close(true)
        break
      case 'Tab':
        setOpen(false)
        return
      case 'ArrowLeft':
      case 'ArrowRight':
        break
      default:
        return
    }
    // The menu owns these keys: keep them from the toolbar's roving and the canvas shortcuts.
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <span className={s.slot}>
      {button(face)}
      <button
        {...tip}
        ref={mergeRefs(trigger, tip.ref)}
        type="button"
        data-tool=""
        className={s.flyout}
        aria-label="Shape tools"
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={-1}
        onClick={() => {
          focusAt.current = 'checked'
          setOpen((o) => !o)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          focusAt.current = e.key === 'ArrowUp' ? 'last' : 'checked'
          e.preventDefault()
          e.stopPropagation()
          setOpen(true)
        }}
      >
        <svg width="6" height="6" viewBox="0 0 6 6" aria-hidden>
          <path d="M0.75 2 3 4.25 5.25 2" fill="none" stroke="currentColor" strokeWidth="1.25" />
        </svg>
        {tooltip}
      </button>
      <div
        ref={menu}
        role="menu"
        aria-label="Shape tools"
        popover="manual"
        className={s.menu}
        onKeyDown={onMenuKey}
      >
        {SHAPES.map((d) => (
          <button
            key={d.tool}
            type="button"
            role="menuitemradio"
            aria-checked={d.tool === face.tool}
            tabIndex={-1}
            className={s.item}
            onClick={() => pick(d.tool)}
          >
            <span className={s.check}>
              {d.tool === face.tool ? <Check size={16} aria-hidden /> : null}
            </span>
            <d.Icon size={16} strokeWidth={1.75} aria-hidden />
            <span>{d.label}</span>
            <Kbd>{d.key}</Kbd>
          </button>
        ))}
      </div>
    </span>
  )
}
