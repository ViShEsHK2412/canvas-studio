import { featureOn } from '@canvas/codec'
import type { CanvasNode, FeatureTag, Font } from '@canvas/schema'
import {
  Captioned,
  Checkbox,
  FieldGroup,
  FieldMenu,
  FieldsRow,
  IconButton,
  Popover,
  Section,
  Segmented,
  Select,
  Wide,
} from '@canvas/ui'
import {
  ALargeSmall,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDownUp,
  ArrowLeftRight,
  BetweenVerticalStart,
  Ellipsis,
  List,
  ListIndentDecrease,
  ListOrdered,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Pilcrow,
  Rows3,
  Square,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { measureNode } from '../../canvas/measure.ts'
import type { Services } from '../../state/app.ts'
import { useServices } from '../../state/app.ts'
import {
  FEATURE_SWITCHES,
  type FeatureChanges,
  NUMBER_POSITIONS,
  NUMBER_STYLES,
  type NumberPosition,
  type NumberStyle,
  numberPositionChanges,
  numberPositionOf,
  numberStyleChanges,
  numberStyleOf,
  withFeatures,
} from '../../text/features.ts'
import {
  type ListKind,
  type ListValue,
  listSetChange,
  listValue,
  paragraphsOf,
} from '../../text/lists.ts'
import { EMPTY_TEXT, linkPatch, styleRange, stylesInRange } from '../../text/runs.ts'
import { type Change, shared } from './edit.ts'
import { Num, type SectionProps } from './fields.tsx'
import { FontPicker } from './fontPicker.tsx'
import { primaryFamily, useLocalFonts, weightsOf } from './fonts.ts'
import s from './inspector.module.css'
import { LinkField } from './linkPopover.tsx'
import { useTextRange } from './textStyle.ts'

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
].map(([value, label]) => ({ value: String(value), label: String(label) }))

/**
 * The Weight menu: the weights the family has on this computer (Figma lists a font's own styles),
 * or all nine when that's unknown. The current weight is always listed; one between the named
 * ones (450) shows its number. Names only, so the 1fr column never cuts them ("Semibold 6…").
 */
export function weightOptions(current: string, available: readonly number[] | null) {
  const list = available?.length
    ? WEIGHTS.filter((w) => available.includes(Number(w.value)))
    : WEIGHTS
  if (current === 'mixed') return [{ value: 'mixed', label: 'Mixed' }, ...list]
  if (list.some((w) => w.value === current)) return list
  const named = WEIGHTS.find((w) => w.value === current)
  return [...list, named ?? { value: current, label: current }].sort(
    (a, b) => Number(a.value) - Number(b.value),
  )
}

/**
 * Font size presets: the size field's trailing menu (Penpot's editable font-size select; spec 17
 * and research 14 §6 #12 list: 8 … 96).
 */
export const SIZE_PRESETS = [8, 10, 11, 12, 13, 14, 16, 20, 24, 32, 40, 48, 64, 96] as const

const ALIGN = [
  { value: 'left', label: 'Align left', icon: <AlignLeft size={16} aria-hidden /> },
  { value: 'center', label: 'Align center', icon: <AlignCenter size={16} aria-hidden /> },
  { value: 'right', label: 'Align right', icon: <AlignRight size={16} aria-hidden /> },
  { value: 'justify', label: 'Justify', icon: <AlignJustify size={16} aria-hidden /> },
] as const
/** Figma "Align top / middle / bottom" (open-pencil `textAlignVertical`, Penpot vertical-align). */
const VALIGN = [
  { value: 'top', label: 'Align top', icon: <AlignVerticalJustifyStart size={16} aria-hidden /> },
  {
    value: 'middle',
    label: 'Align middle',
    icon: <AlignVerticalJustifyCenter size={16} aria-hidden />,
  },
  {
    value: 'bottom',
    label: 'Align bottom',
    icon: <AlignVerticalJustifyEnd size={16} aria-hidden />,
  },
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
/** Figma text resizing (open-pencil TextResizingControl, Penpot grow type). */
const RESIZING = [
  { value: 'auto', label: 'Auto width', icon: <MoveHorizontal size={16} aria-hidden /> },
  { value: 'height', label: 'Auto height', icon: <MoveVertical size={16} aria-hidden /> },
  { value: 'fixed', label: 'Fixed size', icon: <Square size={14} aria-hidden /> },
] as const

/** open-pencil `listOptions` (no checklist: FigJam only); Penpot list-options*. */
const LISTS = [
  { value: 'none', label: 'No list', icon: <Minus size={16} aria-hidden /> },
  { value: 'bullet', label: 'Bulleted list', icon: <List size={16} aria-hidden /> },
  { value: 'number', label: 'Numbered list', icon: <ListOrdered size={16} aria-hidden /> },
] as const

const TABS = [
  { value: 'basics', label: 'Basics' },
  { value: 'details', label: 'Details' },
] as const
type Tab = (typeof TABS)[number]['value']

type Resizing = 'auto' | 'height' | 'fixed'
export const resizingOf = (n: CanvasNode): Resizing =>
  n.width?.mode === 'fixed' || n.width?.mode === 'fill'
    ? n.height?.mode === 'fixed' || n.height?.mode === 'fill'
      ? 'fixed'
      : 'height'
    : 'auto'

/**
 * The change for a resizing mode (Figma): auto width hugs both axes; auto height keeps the width
 * it has on screen and hugs the height; fixed keeps both as they are on screen.
 */
export function resizingChange(services: Services, mode: Resizing): Change {
  return (n) => {
    const box = measureNode(services.store, services.frames, n.id)?.box
    const fixed = (axis: 'width' | 'height') => {
      const at = n[axis]?.value ?? box?.[axis]
      return at === undefined
        ? null
        : { ...n[axis], mode: 'fixed' as const, value: Math.round(at * 100) / 100 }
    }
    if (mode === 'auto') return { set: { width: { mode: 'hug' }, height: { mode: 'hug' } } }
    // Not on screen and no stored size: leave it rather than fix it at 0.
    const width = fixed('width')
    if (!width) return null
    if (mode === 'height') return { set: { width, height: { mode: 'hug' } } }
    const height = fixed('height')
    return height ? { set: { width, height } } : null
  }
}

/** Every family the document uses (node fonts and runs), most used first. */
function usedFamilies(services: Services): string[] {
  const count = new Map<string, number>()
  const add = (f: string | undefined) => {
    if (f) count.set(f, (count.get(f) ?? 0) + 1)
  }
  for (const n of services.store.doc.nodes.values()) {
    if (n.type !== 'text') continue
    add(n.font?.family)
    for (const r of n.text?.runs ?? []) add(r.style.family)
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f)
}

/**
 * Typography (open-pencil TypographySection, Penpot text menu, Figma UI3 Typography). Rows: font ·
 * weight + size · line height + letter spacing · horizontal align + "…" · vertical align +
 * resizing. "…" holds what is used less, like Penpot's "more options", in Figma's two tabs:
 * Basics (case, decoration, list, paragraph and list spacing, max lines, link, italic, trim) and
 * Details (OpenType features). With characters selected while typing, the panel shows and styles
 * just them (textStyle.ts).
 */
export function TextSection(p: SectionProps) {
  const services = useServices()
  const [more, setMore] = useState(false)
  const [tab, setTab] = useState<Tab>('basics')
  const moreRef = useRef<HTMLButtonElement>(null)
  const fonts = useLocalFonts()
  const range = useTextRange(services.textEdit)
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
  const size = shared(p.nodes, (n) => font(n).size ?? 16)
  const align = shared(p.nodes, (n) => font(n).align ?? 'left')
  const valign = shared(p.nodes, (n) => font(n).verticalAlign ?? 'top')
  const textCase = shared(p.nodes, (n) => font(n).case ?? 'none')
  const decoration = shared(p.nodes, (n) => font(n).decoration ?? 'none')
  const resizing = shared(p.nodes, resizingOf)
  const italic = shared(p.nodes, (n) => font(n).italic ?? false)
  const trim = shared(p.nodes, (n) => font(n).trim ?? false)
  const setFamily = (v: string) => setFont((f) => put(f, 'family', v || undefined))

  // Link (research 21 §2.4): one text layer, or the selected characters while typing in it
  // (open-pencil LinkField: "of the whole text when none are selected").
  const layerIds = new Set(p.nodes.map((n) => n.id))
  const only = layerIds.size === 1 ? p.nodes[0] : undefined
  const typing = only && range?.id === only.id ? range : null
  const showLink = !!only && (!typing || typing.selected)
  const links = new Set(
    (typing
      ? typing.styles
      : stylesInRange(only?.text ?? EMPTY_TEXT, 0, only?.text?.characters.length ?? 0)
    ).map((st) => st?.link ?? null),
  )
  const link = links.size === 1 ? ([...links][0] ?? null) : null
  const setLink = (url: string | null) => {
    if (typing) {
      services.textEdit.style(linkPatch(url))
      return
    }
    void p.ed
      .commit((n) => {
        const text = n.text
        if (!text) return null
        return { set: { text: styleRange(text, 0, text.characters.length, linkPatch(url)) } }
      }, 'link')
      .catch(ignore)
  }

  // Lists (research 21 §1.7): the selected paragraphs while typing in the layer, else all of the
  // text of every selected layer.
  const layers = p.nodes.filter((n, i) => p.nodes.findIndex((m) => m.id === n.id) === i)
  const allParagraphs = layers.flatMap((n) => paragraphsOf(n.text))
  const listShown: ListValue = typing ? typing.list : listValue(allParagraphs)
  const anyList = typing ? typing.anyList : allParagraphs.some((q) => !!q.list)
  const hanging = shared(p.nodes, (n) => font(n).hangingList ?? false)
  const setList = (kind: ListKind | null) => {
    if (typing) services.textEdit.setList(kind)
    else void p.ed.commit(listSetChange(kind), 'list').catch(ignore)
  }

  return (
    // open-pencil TypographySection (research 14 §5): "Typography", so a text layer's panel doesn't
    // open with two "Text" headings (the layer header already says "Text"; review 2f #8).
    <Section title="Typography" collapsible={false}>
      {/* Penpot font selector / Figma font picker: searchable, each name in its own font. */}
      <FieldsRow columns={1}>
        <FontPicker
          value={family}
          used={() => usedFamilies(services)}
          disabled={p.disabled}
          onChange={(v) => void p.ed.commit(setFamily(v), 'font').catch(ignore)}
          onPreview={(v) => p.ed.preview(setFamily(v))}
          onPreviewEnd={() => p.ed.cancel()}
        />
      </FieldsRow>
      {/* open-pencil: [weight][size], labels on top. */}
      <FieldsRow>
        <Select
          label="Weight"
          value={weight}
          disabled={p.disabled}
          options={weightOptions(
            weight,
            family === 'mixed' ? null : weightsOf(fonts, primaryFamily(family)),
          )}
          onPreview={(v) => p.ed.preview(setFont((f) => put(f, 'weight', Number(v))))}
          onPreviewEnd={() => p.ed.cancel()}
          onChange={(v) => {
            if (v !== 'mixed') commit((f) => put(f, 'weight', Number(v)), 'font weight')
          }}
        />
        <Captioned caption="Size">
          <Num
            {...p}
            handle={<ALargeSmall size={14} aria-hidden />}
            label="Font size"
            what="font size"
            min={1}
            max={1000}
            read={(n) => font(n).size ?? 16}
            write={(n, v) => setFont((f) => ({ ...f, size: v }))(n)}
            trailing={
              <FieldMenu
                label="Font size presets"
                value={size === 'mixed' ? '' : String(size)}
                disabled={p.disabled}
                options={SIZE_PRESETS.map((v) => ({ value: String(v), label: String(v) }))}
                onChange={(v) => commit((f) => ({ ...f, size: Number(v) }), 'font size')}
              />
            }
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
      {/* Figma UI3: vertical align and resizing sit under the alignment, always visible. */}
      <FieldsRow>
        <Segmented
          label="Vertical align"
          disabled={p.disabled}
          options={VALIGN}
          value={valign === 'mixed' ? null : valign}
          onChange={(v) =>
            commit((f) => put(f, 'verticalAlign', v === 'top' ? undefined : v), 'vertical align')
          }
        />
        <Segmented
          label="Resizing"
          disabled={p.disabled}
          options={RESIZING}
          value={resizing === 'mixed' ? null : resizing}
          onChange={(v) =>
            void p.ed.commit(resizingChange(services, v), 'text resizing').catch(ignore)
          }
        />
      </FieldsRow>
      <Popover open={more} onClose={() => setMore(false)} anchor={moreRef} label="Text options">
        <div className={s.popover}>
          {/* Figma UI3 Type settings: Basics / Details tabs (research 21 §3.5, [verify] names). */}
          <Segmented
            label="Text options tab"
            hideLabel
            options={TABS}
            value={tab}
            onChange={setTab}
          />
          {tab === 'details' ? (
            <DetailsTab nodes={p.nodes} disabled={p.disabled} commit={commit} put={put} />
          ) : (
            <>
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
                  // Explicit 'none', so a range can drop its layer's underline (defaults are cleaned
                  // up layer-wide in textStyle.ts).
                  commit((f) => put(f, 'decoration', v), 'text decoration')
                }
              />
              {/* open-pencil "Lists and paragraphs" (listOptions + hanging-lists IconButton);
                  Penpot list-options* radio. Applies to the selected paragraphs while typing. */}
              <FieldGroup caption="List">
                <FieldsRow>
                  <Wide>
                    <Segmented
                      label="List"
                      hideLabel
                      disabled={p.disabled}
                      options={LISTS}
                      value={listShown === 'mixed' ? null : listShown}
                      onChange={(v) => setList(v === 'none' ? null : v)}
                    />
                  </Wide>
                  <IconButton
                    label="Hanging list"
                    aria-pressed={hanging === true}
                    disabled={p.disabled}
                    onClick={() =>
                      commit(
                        (f) => put(f, 'hangingList', hanging === true ? undefined : true),
                        'hanging list',
                      )
                    }
                  >
                    <ListIndentDecrease size={16} aria-hidden />
                  </IconButton>
                </FieldsRow>
              </FieldGroup>
              {/* No trailing lane in the popover: both fields end on the Case / Decoration edge. */}
              <FieldsRow lane={false}>
                <Captioned caption="Paragraph spacing">
                  <Num
                    {...p}
                    handle={<Pilcrow size={14} aria-hidden />}
                    label="Paragraph spacing"
                    unit="px"
                    what="paragraph spacing"
                    min={0}
                    max={1000}
                    read={(n) => font(n).paragraphSpacing ?? 0}
                    write={(n, v) =>
                      setFont((f) => put(f, 'paragraphSpacing', v === 0 ? undefined : v))(n)
                    }
                  />
                </Captioned>
                {/* open-pencil paragraphFields: list spacing is off while no paragraph is a list. */}
                <Captioned caption="List spacing">
                  <Num
                    {...p}
                    disabled={p.disabled || !anyList}
                    handle={<BetweenVerticalStart size={14} aria-hidden />}
                    label="List spacing"
                    unit="px"
                    what="list spacing"
                    min={0}
                    max={1000}
                    read={(n) => font(n).listSpacing ?? 0}
                    write={(n, v) =>
                      setFont((f) => put(f, 'listSpacing', v === 0 ? undefined : v))(n)
                    }
                  />
                </Captioned>
              </FieldsRow>
              <FieldsRow lane={false}>
                <Captioned caption="Maximum lines">
                  <Num
                    {...p}
                    handle={<Rows3 size={14} aria-hidden />}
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
              </FieldsRow>
              {showLink ? (
                <FieldGroup caption="Link">
                  <LinkField url={link} disabled={p.disabled} onChange={setLink} />
                </FieldGroup>
              ) : null}
              <div>
                <Checkbox
                  label="Italic"
                  checked={italic === true}
                  mixed={italic === 'mixed'}
                  disabled={p.disabled}
                  onChange={(on) => commit((f) => put(f, 'italic', on), 'italic')}
                />
                <Checkbox
                  label="Trim to cap height"
                  checked={trim === true}
                  mixed={trim === 'mixed'}
                  disabled={p.disabled}
                  onChange={(on) => commit((f) => put(f, 'trim', on || undefined), 'text trim')}
                />
              </div>
            </>
          )}
        </div>
      </Popover>
    </Section>
  )
}

type FontCommit = (build: (f: Font, n: CanvasNode) => Font, what: string) => void
type FontPut = <K extends keyof Font>(f: Font, key: K, value: Font[K] | undefined) => Font

/** A Select's options with "Mixed" first while the selection disagrees. */
const withMixed = (value: string, options: readonly { value: string; label: string }[]) =>
  value === 'mixed' ? [{ value: 'mixed', label: 'Mixed' }, ...options] : options

/**
 * Type settings → Details (Figma UI3; open-pencil `FontFeaturesPopover.vue` layout, research 21
 * §3.5 Phase A): a fixed set of OpenType features, without reading which ones the font has.
 * Checkboxes, not open-pencil's switches, like Italic and Trim in Basics. While characters are
 * selected the switches style just them (textStyle.ts routes `features` to the range).
 */
function DetailsTab({
  nodes,
  disabled,
  commit,
  put,
}: {
  nodes: readonly CanvasNode[]
  disabled: boolean
  commit: FontCommit
  put: FontPut
}) {
  const features = (n: CanvasNode) => n.font?.features
  const change = (changes: FeatureChanges) =>
    commit((f) => put(f, 'features', withFeatures(f.features, changes)), 'OpenType features')
  const style = shared(nodes, (n) => numberStyleOf(features(n)))
  const position = shared(nodes, (n) => numberPositionOf(features(n)))
  const toggle = (tag: FeatureTag, label: string) => {
    const on = shared(nodes, (n) => featureOn(features(n), tag))
    return (
      <Checkbox
        key={tag}
        label={label}
        checked={on === true}
        mixed={on === 'mixed'}
        disabled={disabled}
        onChange={(next) => change({ [tag]: next })}
      />
    )
  }
  return (
    <>
      <p className={s.note}>Fonts without a feature ignore it.</p>
      <FieldGroup caption="Numbers">
        <FieldsRow lane={false}>
          <Select
            label="Style"
            value={style}
            disabled={disabled}
            options={withMixed(style, NUMBER_STYLES)}
            onChange={(v) => {
              if (v !== 'mixed') change(numberStyleChanges(v as NumberStyle))
            }}
          />
          <Select
            label="Position"
            value={position}
            disabled={disabled}
            options={withMixed(position, NUMBER_POSITIONS)}
            onChange={(v) => {
              if (v !== 'mixed') change(numberPositionChanges(v as NumberPosition))
            }}
          />
        </FieldsRow>
        <div className={s.checks}>
          {toggle('frac', 'Fractions')}
          {toggle('zero', 'Slashed zero')}
        </div>
      </FieldGroup>
      {FEATURE_SWITCHES.map((section) => (
        <FieldGroup key={section.caption} caption={section.caption}>
          <div className={s.checks}>{section.items.map((i) => toggle(i.tag, i.label))}</div>
        </FieldGroup>
      ))}
    </>
  )
}
