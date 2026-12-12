import { contrastRatio } from '@canvas/ui'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'

export function Section({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <section className="ks-section" id={id} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="ks-h2">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** One grid cell: the thing, with its name in the corner. */
export function Cell({
  name,
  wide,
  children,
}: {
  name: string
  wide?: boolean
  children: ReactNode
}) {
  return (
    <div className="ks-cell" data-wide={wide || undefined}>
      <span className="ks-name">{name}</span>
      <div className="ks-cell-body">{children}</div>
    </div>
  )
}

/** A value read from the rendered element (never typed). */
export function useComputed<T>(read: (el: HTMLElement) => T) {
  const ref = useRef<HTMLElement | null>(null)
  const [value, setValue] = useState<T | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once after mount and fonts load
  useLayoutEffect(() => {
    if (!ref.current) return
    const el = ref.current
    const run = () => setValue(read(el))
    document.fonts.ready.then(run)
    run()
  }, [])
  return [ref, value] as const
}

const bgOf = (el: HTMLElement): string => {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg
  }
  return 'rgb(0, 0, 0)'
}

/** Contrast of an element's text against the first opaque background behind it. */
export function Contrast({ children, large }: { children: ReactNode; large?: boolean }) {
  const [ref, ratio] = useComputed((el) => contrastRatio(getComputedStyle(el).color, bgOf(el)))
  const need = large ? 3 : 4.5
  const fails = ratio !== null && ratio < need
  return (
    <span className="ks-contrast">
      <span ref={ref as React.Ref<HTMLSpanElement>}>{children}</span>
      <span className="ks-ratio num" data-fails={fails || undefined}>
        {ratio === null ? '…' : `${ratio.toFixed(2)}:1${fails ? ` · under ${need}` : ''}`}
      </span>
    </span>
  )
}
