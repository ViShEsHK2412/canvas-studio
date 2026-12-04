import type { CanvasNode } from '@canvas/schema'
import { NumberField, type NumberFieldProps, SliderRow } from '@canvas/ui'
import { type Change, type Editor, type Extra, shared } from './edit.ts'

/** What every section gets: the selected layers, the editor for them and whether edits are possible. */
export interface SectionProps {
  nodes: readonly CanvasNode[]
  ed: Editor
  disabled: boolean
}

/**
 * A number bound to the selection: shows the shared value or "Mixed", scrubs with a live preview,
 * commits one undo step, and applies relative math per layer on a mixed selection ("Mixed+10").
 */
export function Num({
  nodes,
  ed,
  disabled,
  read,
  write,
  writeEach,
  what,
  extra,
  ...field
}: SectionProps & {
  /** null = no value (the field shows empty). */
  read: (n: CanvasNode) => number | null
  write: (n: CanvasNode, value: number) => ReturnType<Change>
  /**
   * For a value made of parts (four corners, a padding pair): applies a relative entry to each part
   * when `read` gives NaN because the parts differ.
   */
  writeEach?: (n: CanvasNode, apply: (part: number) => number) => ReturnType<Change>
  /** Names the change in the undo label, e.g. "width". */
  what: string
  extra?: (value: (n: CanvasNode) => number) => Extra
} & Omit<NumberFieldProps, 'value' | 'onCommit' | 'onPreview' | 'onCancel' | 'onCommitEach'>) {
  // NaN from `read` means "this layer alone already disagrees" (e.g. four different corners).
  const raw = shared(nodes, read)
  const value = typeof raw === 'number' && Number.isNaN(raw) ? 'mixed' : raw
  // The raw promise goes to NumberField, so a rejected edit shows the document value again.
  const commit = (to: (n: CanvasNode) => number) =>
    ed.commit(
      (n) => {
        const v = to(n)
        return Number.isFinite(v) ? write(n, v) : null
      },
      what,
      extra?.(to),
    )
  return (
    <NumberField
      {...field}
      disabled={disabled}
      value={value}
      onPreview={(v) =>
        ed.preview(
          (n) => write(n, v),
          extra?.(() => v),
        )
      }
      onCancel={() => ed.cancel()}
      onCommit={(v) => commit(() => v)}
      onCommitEach={(apply) => {
        const parts = (n: CanvasNode) => writeEach && Number.isNaN(read(n))
        if (!nodes.some(parts)) return commit((n) => apply(read(n) ?? 0))
        return ed.commit(
          (n) => (parts(n) ? (writeEach?.(n, apply) ?? null) : write(n, apply(read(n) ?? 0))),
          what,
        )
      }}
    />
  )
}

/** A bounded value as a slider row; `bare` = track only, beside a field showing the value. */
export function Slider({
  nodes,
  ed,
  disabled,
  read,
  write,
  what,
  label,
  min,
  max,
  step,
  unit,
  bare,
}: SectionProps & {
  read: (n: CanvasNode) => number
  write: (n: CanvasNode, value: number) => ReturnType<Change>
  what: string
  label: string
  min: number
  max: number
  step?: number
  unit?: string
  bare?: boolean
}) {
  return (
    <SliderRow
      label={label}
      value={shared(nodes, read)}
      min={min}
      max={max}
      {...(step === undefined ? {} : { step })}
      {...(unit === undefined ? {} : { unit })}
      disabled={disabled}
      bare={bare ?? false}
      onPreview={(v) => ed.preview((n) => write(n, v))}
      onCancel={() => ed.cancel()}
      onCommit={(v) => ed.commit((n) => write(n, v), what)}
    />
  )
}
