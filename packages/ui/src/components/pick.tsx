import type { ComponentPropsWithoutRef, Ref } from 'react'
import type { Rect } from './code.tsx'
import { Tag } from './code.tsx'
import s from './pick.module.css'

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

/**
 * The outline the canvas draws round an element while picking (planning/11 §3.3, scootch's boxes and
 * tag, square and dark). `hover` follows the cursor at half strength, dashed for a deep pick (Ctrl);
 * `picked` stays solid while the CSS block is open. The accent Tag sits on the box's top edge (inside
 * it when the box touches the top of the stage) and names the element with its size.
 *
 * Drawn in screen space by the app, never inside the object: the 1px line and the tag keep their size
 * at every zoom and are never clipped by the object's edges. Inert to the pointer.
 */
export function PickOutline({
  box,
  name,
  path = [],
  variant = 'hover',
  deep = false,
  showTag = true,
  size: units,
  className,
  ref,
  style,
  ...props
}: {
  /** Where the element sits, in the outline's offset parent's pixels. */
  box: Rect
  /** What the tag says, e.g. `h1 "Pro plan"`; the size follows it. */
  name: string
  /**
   * The ancestors above it, outermost first, e.g. `['section.plans', 'div.card']`: shown before the
   * name so a keyboard step up or down says where it landed.
   */
  path?: readonly string[]
  variant?: 'hover' | 'picked'
  /** Deep pick (Ctrl held): the smallest element under the cursor. Drawn dashed. */
  deep?: boolean
  /** The picked outline drops its tag while the block names the element. */
  showTag?: boolean
  /**
   * The size in the element's own units (its page px, its CSS scale divided out), so the tag says
   * what the stylesheet says at any zoom (align-ui). Defaults to the box on screen.
   */
  size?: { width: number; height: number }
  ref?: Ref<HTMLDivElement>
} & Omit<ComponentPropsWithoutRef<'div'>, 'children'>) {
  const two = (v: number) => String(Math.round(v * 100) / 100 + 0)
  const own = units ?? box
  const size = `${two(own.width)} × ${two(own.height)}`
  return (
    <div
      ref={ref}
      aria-hidden
      {...props}
      className={cx(s.outline, className)}
      data-variant={variant}
      data-deep={deep || undefined}
      data-inside={box.y < 18 || undefined}
      style={{ ...style, left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      {showTag ? (
        <span className={s.tagAnchor}>
          <Tag tone="accent" title={`${[...path, name].join(' › ')}  ${size}`} className={s.tag}>
            {path.length ? <span className={s.path}>{`${path.join(' › ')} › `}</span> : null}
            <span className={s.name}>{name}</span>
            <span className={s.size}>{size}</span>
          </Tag>
        </span>
      ) : null}
    </div>
  )
}
