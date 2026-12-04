import type { CanvasNode, Font } from '@canvas/schema'
import { FieldsRow, LabeledRow, Section, Segmented, Select, Switch, TextField } from '@canvas/ui'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from 'lucide-react'
import { useId, useState } from 'react'
import { measureNode } from '../../canvas/measure.ts'
import { useServices } from '../../state/app.ts'
import { type Change, shared } from './edit.ts'
import { Num, type SectionProps } from './fields.tsx'

const ignore = () => {}

const WEIGHTS = [
  [100, 'Thin'],
  [200, 'Extra light'],
  [300, 'Light'],
  [400, 'Regular'],
  [500, 'Medium'],
  [600, 'Semibold'],
  [700, 'Bold'],
  [800, 'Extra bold'],
  [900, 'Black'],
].map(([value, label]) => ({ value: String(value), label: `${label} ${value}` }))

const ALIGN = [
  { value: 'left', label: 'Left', icon: <AlignLeft size={16} aria-hidden /> },
  { value: 'center', label: 'Center', icon: <AlignCenter size={16} aria-hidden /> },
  { value: 'right', label: 'Right', icon: <AlignRight size={16} aria-hidden /> },
  { value: 'justify', label: 'Justify', icon: <AlignJustify size={16} aria-hidden /> },
] as const
const CASE = [
  { value: 'none', label: 'As typed' },
  { value: 'upper', label: 'AB', name: 'Uppercase' },
  { value: 'lower', label: 'ab', name: 'Lowercase' },
  { value: 'title', label: 'Ab', name: 'Title case' },
] as const
const DECORATION = [
  { value: 'none', label: 'None' },
  { value: 'underline', label: 'Underline' },
  { value: 'strike', label: 'Strike' },
] as const
const RESIZING = [
  { value: 'auto', label: 'Auto width' },
  { value: 'height', label: 'Auto height' },
  { value: 'fixed', label: 'Fixed size' },
]

type Resizing = 'auto' | 'height' | 'fixed'
/** Font families the schema accepts: letters and digits in any script, spaces, , ' " - _. */
const FAMILY = /^[\p{L}\p{M}\p{N}_\s,'"-]{1,120}$/u
const resizingOf = (n: CanvasNode): Resizing =>
  n.width?.mode === 'fixed' || n.width?.mode === 'fill'
    ? n.height?.mode === 'fixed' || n.height?.mode === 'fill'
      ? 'fixed'
      : 'height'
    : 'auto'

/** Local fonts (Chrome's Local Font Access API asks for permission the first time). */
let localFamilies: Promise<string[]> | null = null
function loadLocalFamilies(): Promise<string[]> {
  const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> })
    .queryLocalFonts
  if (!query) return Promise.resolve([])
  localFamilies ??= query()
    .then((fonts) => [...new Set(fonts.map((f) => f.family))].sort())
    .catch(() => {
      localFamilies = null
      return []
    })
  return localFamilies
}

export function TextSection(p: SectionProps) {
  const listId = useId()
  const [families, setFamilies] = useState<string[]>([])
  const services = useServices()
  if (!p.nodes.every((n) => n.type === 'text')) return null
  const font = (n: CanvasNode): Font => n.font ?? {}
  const setFont =
    (build: (f: Font, n: CanvasNode) => Font): Change =>
    (n) => ({
      set: { font: build(font(n), n) },
    })
  const commit = (build: (f: Font, n: CanvasNode) => Font, what: string) =>
    void p.ed.commit(setFont(build), what).catch(ignore)
  /** Clears a font key when set to its default, so the document stays small. */
  const put = <K extends keyof Font>(f: Font, key: K, value: Font[K] | undefined): Font => {
    const next = { ...f }
    if (value === undefined) delete next[key]
    else next[key] = value
    return next
  }

  const family = shared(p.nodes, (n) => font(n).family ?? '')
  const weight = shared(p.nodes, (n) => String(font(n).weight ?? 400))
  const align = shared(p.nodes, (n) => font(n).align ?? 'left')
  const textCase = shared(p.nodes, (n) => font(n).case ?? 'none')
  const decoration = shared(p.nodes, (n) => font(n).decoration ?? 'none')
  const resizing = shared(p.nodes, resizingOf)
  const italic = shared(p.nodes, (n) => font(n).italic ?? false)
  const trim = shared(p.nodes, (n) => font(n).trim ?? false)

  return (
    <Section title="Text">
      <LabeledRow label="Font">
        <TextField
          label="Font family"
          list={listId}
          disabled={p.disabled}
          allowEmpty
          maxLength={120}
          placeholder={family === 'mixed' ? 'Mixed' : 'System default'}
          value={family === 'mixed' ? '' : family}
          onFocus={() => void loadLocalFamilies().then(setFamilies)}
          validate={(v) =>
            FAMILY.test(v) ? null : 'Use letters, numbers, spaces, commas, quotes or hyphens'
          }
          onCommit={(value) =>
            p.ed.commit(
              setFont((f) => put(f, 'family', (value as string) || undefined)),
              'font',
            )
          }
        />
        <datalist id={listId}>
          {families.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </LabeledRow>
      <Select
        label="Weight"
        value={weight}
        disabled={p.disabled}
        options={weight === 'mixed' ? [{ value: 'mixed', label: 'Mixed' }, ...WEIGHTS] : WEIGHTS}
        onChange={(v) => {
          if (v !== 'mixed')
            commit((f) => put(f, 'weight', v === '400' ? undefined : Number(v)), 'font weight')
        }}
      />
      <FieldsRow>
        <Num
          {...p}
          handle="Size"
          label="Font size"
          what="font size"
          min={1}
          max={1000}
          read={(n) => font(n).size ?? 16}
          write={(n, size) => setFont((f) => ({ ...f, size }))(n)}
        />
        <Num
          {...p}
          handle="LH"
          label="Line height (px, or a multiplier up to 4)"
          what="line height"
          min={0}
          max={1000}
          read={(n) => font(n).lineHeight ?? null}
          write={(n, v) => setFont((f) => put(f, 'lineHeight', v === 0 ? undefined : v))(n)}
        />
      </FieldsRow>
      <FieldsRow>
        <Num
          {...p}
          handle="LS"
          label="Letter spacing"
          unit="%"
          what="letter spacing"
          min={-100}
          max={500}
          read={(n) => Math.round((font(n).letterSpacing ?? 0) * 1000) / 10}
          write={(n, v) =>
            setFont((f) => put(f, 'letterSpacing', v === 0 ? undefined : v / 100))(n)
          }
        />
        <Num
          {...p}
          handle="Lines"
          label="Maximum lines (0 for no limit)"
          what="maximum lines"
          min={0}
          max={1000}
          precision={0}
          read={(n) => font(n).maxLines ?? 0}
          write={(n, v) => setFont((f) => put(f, 'maxLines', v === 0 ? undefined : v))(n)}
        />
      </FieldsRow>
      <Segmented
        label="Align"
        disabled={p.disabled}
        options={ALIGN}
        value={align === 'mixed' ? null : align}
        onChange={(v) =>
          commit((f) => put(f, 'align', v === 'left' ? undefined : v), 'text alignment')
        }
      />
      <Segmented
        label="Case"
        disabled={p.disabled}
        options={CASE}
        value={textCase === 'mixed' ? null : textCase}
        onChange={(v) => commit((f) => put(f, 'case', v === 'none' ? undefined : v), 'text case')}
      />
      <Segmented
        label="Decoration"
        disabled={p.disabled}
        options={DECORATION}
        value={decoration === 'mixed' ? null : decoration}
        onChange={(v) =>
          commit((f) => put(f, 'decoration', v === 'none' ? undefined : v), 'text decoration')
        }
      />
      <Select
        label="Resizing"
        disabled={p.disabled}
        options={
          resizing === 'mixed' ? [{ value: 'mixed', label: 'Mixed' }, ...RESIZING] : RESIZING
        }
        value={resizing}
        onChange={(v) => {
          if (v === 'mixed') return
          void p.ed
            .commit((n) => {
              // Fixed keeps the size it has on screen; the auto modes hug the text.
              const box = measureNode(services.store, services.frames, n.id)?.box
              const fixed = (axis: 'width' | 'height') => ({
                ...n[axis],
                mode: 'fixed' as const,
                value: Math.round((n[axis]?.value ?? box?.[axis] ?? 0) * 100) / 100,
              })
              if (v === 'auto') return { set: { width: { mode: 'hug' }, height: { mode: 'hug' } } }
              if (v === 'height') return { set: { width: fixed('width'), height: { mode: 'hug' } } }
              return { set: { width: fixed('width'), height: fixed('height') } }
            }, 'text resizing')
            .catch(ignore)
        }}
      />
      <Switch
        label="Italic"
        checked={italic === true}
        disabled={p.disabled}
        onChange={(on) => commit((f) => put(f, 'italic', on || undefined), 'italic')}
      />
      <Switch
        label="Trim to cap height"
        checked={trim === true}
        disabled={p.disabled}
        onChange={(on) => commit((f) => put(f, 'trim', on || undefined), 'text trim')}
      />
    </Section>
  )
}
