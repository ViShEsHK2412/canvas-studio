import type { CanvasNode, Font } from '@canvas/schema'
import {
  Captioned,
  Checkbox,
  FieldGroup,
  FieldsRow,
  IconButton,
  Popover,
  Section,
  Segmented,
  Select,
  TextField,
  Wide,
} from '@canvas/ui'
import {
  ALargeSmall,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDownUp,
  ArrowLeftRight,
  Ellipsis,
  ListOrdered,
} from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { measureNode } from '../../canvas/measure.ts'
import { useServices } from '../../state/app.ts'
import { type Change, shared } from './edit.ts'
import { Num, type SectionProps } from './fields.tsx'
import s from './inspector.module.css'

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
  { value: 'fixed', label: 'Fixed' },
] as const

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
  const [more, setMore] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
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

  const resize = (v: string) =>
    void p.ed
      .commit((n) => {
        // Fixed keeps the size it has on screen; the auto modes hug the text.
        const box = measureNode(services.store, services.frames, n.id)?.box
        const fixed = (axis: 'width' | 'height') => {
          const at = n[axis]?.value ?? box?.[axis]
          return at === undefined
            ? null
            : { ...n[axis], mode: 'fixed' as const, value: Math.round(at * 100) / 100 }
        }
        if (v === 'auto') return { set: { width: { mode: 'hug' }, height: { mode: 'hug' } } }
        // Not on screen and no stored size: leave it rather than fix it at 0.
        const width = fixed('width')
        if (!width) return null
        if (v === 'height') return { set: { width, height: { mode: 'hug' } } }
        const height = fixed('height')
        return height ? { set: { width, height } } : null
      }, 'text resizing')
      .catch(ignore)

  return (
    // open-pencil TypographySection (research 14 §5): "Typography", so a text layer's panel doesn't
    // open with two "Text" headings (the layer header already says "Text"; review 2f #8).
    <Section title="Typography" collapsible={false}>
      {/* FigCraft typography / open-pencil TypographySection: family fills the row. */}
      <FieldsRow columns={1}>
        <Captioned caption="Font">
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
        </Captioned>
      </FieldsRow>
      {/* open-pencil: [weight][size], labels on top. */}
      <FieldsRow>
        <Select
          label="Weight"
          value={weight}
          disabled={p.disabled}
          options={
            weight === 'mixed'
              ? [{ value: 'mixed', label: 'Mixed' }, ...WEIGHTS]
              : WEIGHTS.some((w) => w.value === weight)
                ? WEIGHTS
                : // A weight between the named ones (450, 950) is shown by its number.
                  [...WEIGHTS, { value: weight, label: weight }].sort(
                    (a, b) => Number(a.value) - Number(b.value),
                  )
          }
          onChange={(v) => {
            if (v !== 'mixed')
              commit((f) => put(f, 'weight', v === '400' ? undefined : Number(v)), 'font weight')
          }}
        />
        <Captioned caption="Size">
          <Num
            {...p}
            handle={<ALargeSmall size={14} aria-hidden />}
            label="Size"
            what="font size"
            min={1}
            max={1000}
            read={(n) => font(n).size ?? 16}
            write={(n, size) => setFont((f) => ({ ...f, size }))(n)}
          />
        </Captioned>
      </FieldsRow>
      {/* open-pencil / FigCraft: [line height][letter spacing], labels on top, glyph handles. */}
      <FieldsRow>
        <Captioned caption="Line height">
          <Num
            {...p}
            handle={<ArrowDownUp size={14} aria-hidden />}
            label="Line height (px, or a multiplier up to 4)"
            placeholder="Auto"
            what="line height"
            min={0}
            max={1000}
            read={(n) => font(n).lineHeight ?? null}
            write={(n, v) => setFont((f) => put(f, 'lineHeight', v === 0 ? undefined : v))(n)}
          />
        </Captioned>
        <Captioned caption="Letter spacing">
          <Num
            {...p}
            handle={<ArrowLeftRight size={14} aria-hidden />}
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
        </Captioned>
      </FieldsRow>
      {/* Penpot "more options" / FigCraft "…" Type settings: align icons, then a 264px popover
          with everything used less often. */}
      <FieldGroup caption="Alignment">
        <FieldsRow>
          <Wide>
            <Segmented
              label="Text alignment"
              hideLabel
              disabled={p.disabled}
              options={ALIGN}
              value={align === 'mixed' ? null : align}
              onPreview={(v) =>
                p.ed.preview(setFont((f) => put(f, 'align', v === 'left' ? undefined : v)))
              }
              onCancel={() => p.ed.cancel()}
              onChange={(v) =>
                commit((f) => put(f, 'align', v === 'left' ? undefined : v), 'text alignment')
              }
            />
          </Wide>
          <IconButton
            ref={moreRef}
            label="More text options"
            aria-haspopup="dialog"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            <Ellipsis size={16} aria-hidden />
          </IconButton>
        </FieldsRow>
      </FieldGroup>
      <Popover open={more} onClose={() => setMore(false)} anchor={moreRef} label="Text options">
        <div className={s.popover}>
          <Segmented
            label="Case"
            disabled={p.disabled}
            options={CASE}
            value={textCase === 'mixed' ? null : textCase}
            onChange={(v) =>
              commit((f) => put(f, 'case', v === 'none' ? undefined : v), 'text case')
            }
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
          {/* Penpot grow type: Fixed / Auto width / Auto height. */}
          <Segmented
            label="Resizing"
            disabled={p.disabled}
            options={RESIZING}
            value={resizing === 'mixed' ? null : resizing}
            onChange={resize}
          />
          <Captioned caption="Maximum lines">
            <Num
              {...p}
              handle={<ListOrdered size={14} aria-hidden />}
              label="Maximum lines"
              placeholder="No limit"
              what="maximum lines"
              min={0}
              max={1000}
              precision={0}
              read={(n) => font(n).maxLines ?? null}
              write={(n, v) => setFont((f) => put(f, 'maxLines', v === 0 ? undefined : v))(n)}
            />
          </Captioned>
          <div>
            <Checkbox
              label="Italic"
              checked={italic === true}
              mixed={italic === 'mixed'}
              disabled={p.disabled}
              onChange={(on) => commit((f) => put(f, 'italic', on || undefined), 'italic')}
            />
            <Checkbox
              label="Trim to cap height"
              checked={trim === true}
              mixed={trim === 'mixed'}
              disabled={p.disabled}
              onChange={(on) => commit((f) => put(f, 'trim', on || undefined), 'text trim')}
            />
          </div>
        </div>
      </Popover>
    </Section>
  )
}
