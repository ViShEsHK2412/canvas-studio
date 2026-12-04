import { IconButton } from '@canvas/ui'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
} from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import { useServices } from '../../state/app.ts'
import {
  ALIGN_NAMES,
  type AlignEdge,
  DISTRIBUTE_NAMES,
  type DistributeAxis,
  planAlign,
  runAlign,
  runDistribute,
} from './align.ts'
import type { SectionProps } from './fields.tsx'
import s from './inspector.module.css'

const ignore = () => {}

/*
 * Align and distribute at the top of the panel (Penpot menus/align.cljs: two groups of four ghost
 * icon buttons, horizontal then vertical, each ending with its distribute; icons as open-pencil
 * PositionSection: lucide align-start/center/end-vertical and -horizontal). Always the same row
 * for any selection; a button that can't act stays focusable with its reason (review 2f #4).
 * One Tab stop with roving focus: arrows, Home and End move along the row (WAI-ARIA APG toolbar,
 * as canvas/Toolbar.tsx; review 2g #6). Unavailable buttons stay in the roving order (APG: a
 * toolbar keeps aria-disabled items focusable so their reason can be read).
 */

const H: { edge: AlignEdge; key: string; icon: ReactNode }[] = [
  { edge: 'left', key: 'Alt+A', icon: <AlignStartVertical size={16} aria-hidden /> },
  { edge: 'hcenter', key: 'Alt+H', icon: <AlignCenterVertical size={16} aria-hidden /> },
  { edge: 'right', key: 'Alt+D', icon: <AlignEndVertical size={16} aria-hidden /> },
]
const V: { edge: AlignEdge; key: string; icon: ReactNode }[] = [
  { edge: 'top', key: 'Alt+W', icon: <AlignStartHorizontal size={16} aria-hidden /> },
  { edge: 'vcenter', key: 'Alt+V', icon: <AlignCenterHorizontal size={16} aria-hidden /> },
  { edge: 'bottom', key: 'Alt+S', icon: <AlignEndHorizontal size={16} aria-hidden /> },
]
const D: Record<DistributeAxis, { key: string; icon: ReactNode }> = {
  horizontal: { key: 'Alt+Shift+H', icon: <AlignHorizontalSpaceAround size={16} aria-hidden /> },
  vertical: { key: 'Alt+Shift+V', icon: <AlignVerticalSpaceAround size={16} aria-hidden /> },
}

/** Left to right: three horizontal aligns, distribute, three vertical aligns, distribute. */
const ORDER = [...H.map((b) => b.edge), 'horizontal', ...V.map((b) => b.edge), 'vertical']

export function AlignBar(p: SectionProps) {
  const services = useServices()
  const plan = planAlign(services, p.nodes)
  const bar = useRef<HTMLDivElement>(null)
  // The button that holds the row's one Tab stop: the last one focused, else the first.
  const [current, setCurrent] = useState(0)
  const roving = (id: string) => {
    const i = ORDER.indexOf(id)
    return { tabIndex: i === current ? 0 : -1, onFocus: () => setCurrent(i), 'data-align': '' }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!step && e.key !== 'Home' && e.key !== 'End') return
    const items = [...(bar.current?.querySelectorAll<HTMLElement>('[data-align]') ?? [])]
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
  const align = (b: (typeof H)[number]) => (
    <IconButton
      key={b.edge}
      {...roving(b.edge)}
      label={ALIGN_NAMES[b.edge]}
      shortcut={b.key}
      disabled={p.disabled}
      unavailable={plan.alignReason ?? undefined}
      onClick={() => void runAlign(services, b.edge).catch(ignore)}
    >
      {b.icon}
    </IconButton>
  )
  const distribute = (axis: DistributeAxis) => (
    <IconButton
      {...roving(axis)}
      label={DISTRIBUTE_NAMES[axis]}
      shortcut={D[axis].key}
      disabled={p.disabled}
      unavailable={plan.distributeReason ?? undefined}
      onClick={() => void runDistribute(services, axis).catch(ignore)}
    >
      {D[axis].icon}
    </IconButton>
  )
  return (
    <div
      ref={bar}
      className={s.alignBar}
      role="toolbar"
      aria-label="Align and distribute"
      onKeyDown={onKeyDown}
    >
      <div className={s.alignGroup}>
        {H.map(align)}
        {distribute('horizontal')}
      </div>
      <div className={s.alignGroup}>
        {V.map(align)}
        {distribute('vertical')}
      </div>
    </div>
  )
}
