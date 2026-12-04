import { paintBackground } from '@canvas/codec'
import {
  type CanvasNode,
  COORD_LIMIT,
  type Effect,
  type GradientStop,
  type Paint,
  type Stroke,
} from '@canvas/schema'
import {
  alphaOf,
  Button,
  ColorField,
  type ColorFieldValue,
  FieldsRow,
  IconButton,
  Section,
  Segmented,
  Select,
  withAlpha,
} from '@canvas/ui'
import { Eye, EyeOff, Minus, Plus, RotateCw, Scan, SquareDashed } from 'lucide-react'
import type { ReactNode } from 'react'
import { type Change, shared } from './edit.ts'
import { Num, type SectionProps } from './fields.tsx'
import s from './inspector.module.css'
import { withStopAdded } from './stops.ts'

const ignore = () => {}

/**
 * Fills, strokes and effects are lists. The panel lists the top one first (as Figma does) while the
 * document keeps them bottom → top. A selection whose lists differ shows "Mixed"; + replaces it.
 */
type ListKey = 'fills' | 'strokes' | 'effects'

function useList<T>(p: SectionProps, key: ListKey) {
  const list = shared(p.nodes, (n) => (n[key] ?? []) as T[])
  const write =
    (build: (items: T[], n: CanvasNode) => T[]): Change =>
    (n) => {
      const next = build([...((n[key] ?? []) as T[])], n)
      return next.length === 0 ? { unset: [key] } : { set: { [key]: next } }
    }
  return { list, write }
}

/**
 * Header and row chrome shared by the three lists. Always open, + always visible (FigCraft,
 * open-pencil); with no items the title dims and the whole header adds the first one (FigCraft,
 * Figma).
 */
function ListSection({
  title,
  addLabel,
  mixedNote,
  full,
  onAdd,
  mixed,
  empty,
  disabled,
  children,
}: {
  title: string
  addLabel: string
  /** Shown when the selected layers' lists differ. */
  mixedNote: string
  /** Set when the list is at the schema's limit: + is off and its tooltip says why. */
  full: string | null
  onAdd: () => void
  mixed: boolean
  /** No items (and not mixed). */
  empty: boolean
  disabled: boolean
  children: ReactNode
}) {
  return (
    <Section
      title={title}
      collapsible={false}
      empty={empty && !mixed}
      add={{
        label: addLabel,
        onAdd,
        disabled: disabled || !!full,
        ...(full ? { title: full } : {}),
      }}
    >
      {mixed ? <p className={s.note}>{mixedNote}</p> : children}
    </Section>
  )
}

/** The schema's list limits (packages/schema node.ts). */
const MAX_FILLS = 32
const MAX_STROKES = 16
const MAX_EFFECTS = 16
/** The longest list in the selection reached `max`? Then the tooltip says the limit. */
const fullAt = (p: SectionProps, key: ListKey, max: number, noun: string) =>
  p.nodes.some((n) => (n[key]?.length ?? 0) >= max) ? `Up to ${max} ${noun}` : null

/** "Fill", "Fill 2": names start upper-case in labels; the tools use the lower-case form. */
const itemName = (noun: string, k: number, count: number) => (count > 1 ? `${noun} ${k + 1}` : noun)

function RowTools({
  name,
  visible,
  disabled,
  onToggle,
  onRemove,
}: {
  name: string
  visible: boolean
  disabled: boolean
  onToggle: () => void
  onRemove: () => void
}) {
  return (
    <>
      <IconButton
        label={`Hide ${name.toLowerCase()}`}
        aria-pressed={!visible}
        disabled={disabled}
        onClick={onToggle}
      >
        {visible ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}
      </IconButton>
      <IconButton label={`Remove ${name.toLowerCase()}`} disabled={disabled} onClick={onRemove}>
        <Minus size={16} aria-hidden />
      </IconButton>
    </>
  )
}

/** The ColorField's value applied to a color + opacity pair ("mixed" parts stay as they were). */
const applyColor = <T extends { color: string; opacity?: number }>(
  item: T,
  v: ColorFieldValue,
): T => ({
  ...item,
  ...(v.color === 'mixed' ? {} : { color: v.color }),
  ...(v.opacity === 'mixed' ? {} : { opacity: v.opacity }),
})

// ---------------------------------------------------------------- Fill

const PAINT_TYPES = [
  { value: 'solid', label: 'Solid' },
  { value: 'linear', label: 'Linear' },
  { value: 'radial', label: 'Radial' },
  { value: 'angular', label: 'Angular' },
] as const
const PAINT_NAMES: Record<Paint['type'], string> = {
  solid: 'Solid',
  linear: 'Linear',
  radial: 'Radial',
  angular: 'Angular',
}

const firstColor = (paint: Paint) =>
  paint.type === 'solid' ? paint.color : (paint.stops[0]?.color ?? '#000000')

/** Switch a paint's type, keeping its colour (a gradient fades the colour out to the end). */
function convert(paint: Paint, type: Paint['type']): Paint {
  if (paint.type === type) return paint
  const color = firstColor(paint)
  const base = { opacity: paint.opacity ?? 1, visible: paint.visible ?? true }
  if (type === 'solid') return { type, color, ...base }
  const stops: GradientStop[] =
    paint.type === 'solid'
      ? [
          { position: 0, color, opacity: 1 },
          { position: 1, color, opacity: 0 },
        ]
      : paint.stops
  if (type === 'linear') return { type, stops, angle: 180, ...base }
  if (type === 'radial') return { type, stops, center: { x: 0.5, y: 0.5 }, ...base }
  return { type, stops, angle: 0, center: { x: 0.5, y: 0.5 }, ...base }
}

export function FillSection(p: SectionProps) {
  const { list, write } = useList<Paint>(p, 'fills')
  const text = p.nodes.every((n) => n.type === 'text')
  const fresh: Paint = {
    type: 'solid',
    color: text ? '#000000' : '#d9d9d9',
    opacity: 1,
    visible: true,
  }
  const commit = (build: (items: Paint[], n: CanvasNode) => Paint[]) =>
    void p.ed.commit(write(build), 'fill').catch(ignore)
  const items = list === 'mixed' ? [] : list
  return (
    <ListSection
      title="Fill"
      addLabel="Add fill"
      mixedNote={
        // One text layer seen as several ranges (textStyle.ts): its characters differ in colour.
        new Set(p.nodes.map((n) => n.id)).size === 1 && p.nodes.length > 1
          ? 'The text has more than one color. Press + to give it one fill.'
          : 'The selected layers differ. Press + to give them all one fill.'
      }
      full={fullAt(p, 'fills', MAX_FILLS, 'fills')}
      disabled={p.disabled}
      mixed={list === 'mixed'}
      empty={items.length === 0}
      onAdd={() => commit((fills) => (list === 'mixed' ? [fresh] : [...fills, fresh]))}
    >
      {items
        .map((paint, i) => ({ paint, i }))
        .reverse()
        .map(({ paint, i }, k) => {
          const name = itemName('Fill', k, items.length)
          const at = (change: (f: Paint) => Paint) =>
            write((fills) => fills.map((f, j) => (j === i ? change(f) : f)))
          const tools = (
            <RowTools
              name={name}
              visible={paint.visible !== false}
              disabled={p.disabled}
              onToggle={() =>
                void p.ed
                  .commit(
                    at((f) => ({ ...f, visible: f.visible === false })),
                    'fill',
                  )
                  .catch(ignore)
              }
              onRemove={() => commit((fills) => fills.filter((_, j) => j !== i))}
            />
          )
          // The paint type lives in the popover, like Figma: the row stays one line.
          const type = (
            <Segmented
              label={`${name} type`}
              hideLabel
              options={PAINT_TYPES}
              value={paint.type}
              disabled={p.disabled}
              onChange={(next) =>
                void p.ed
                  .commit(
                    at((f) => convert(f, next)),
                    'fill',
                  )
                  .catch(ignore)
              }
            />
          )
          if (paint.type === 'solid') {
            return (
              <ColorField
                key={i}
                label={name}
                color={paint.color}
                opacity={paint.opacity ?? 1}
                disabled={p.disabled}
                trailing={tools}
                pickerTop={type}
                onPreview={(v) => p.ed.preview(at((f) => applyColor(f as typeof paint, v)))}
                onCancel={() => p.ed.cancel()}
                onCommit={(v) =>
                  void p.ed
                    .commit(
                      at((f) => applyColor(f as typeof paint, v)),
                      'fill',
                    )
                    .catch(ignore)
                }
              />
            )
          }
          // A gradient: its opacity in the row; its stops and angle in the popover.
          const withOpacity = (v: ColorFieldValue) =>
            at((f) => (v.opacity === 'mixed' ? f : { ...f, opacity: v.opacity }))
          return (
            <ColorField
              key={i}
              label={name}
              color={firstColor(paint)}
              opacity={paint.opacity ?? 1}
              disabled={p.disabled}
              trailing={tools}
              pickerTop={type}
              swatch={paintBackground(paint)}
              valueLabel={PAINT_NAMES[paint.type]}
              panel={<GradientEditor {...p} paint={paint} index={i} name={name} at={at} />}
              onPreview={(v) => p.ed.preview(withOpacity(v))}
              onCancel={() => p.ed.cancel()}
              onCommit={(v) => void p.ed.commit(withOpacity(v), 'fill').catch(ignore)}
            />
          )
        })}
    </ListSection>
  )
}

type Gradient = Exclude<Paint, { type: 'solid' }>

function GradientEditor({
  paint,
  index,
  name,
  at,
  ...p
}: SectionProps & {
  paint: Gradient
  index: number
  name: string
  at: (change: (f: Paint) => Paint) => Change
}) {
  const stops = (f: Paint) => (f.type === 'solid' ? [] : f.stops)
  const withStops = (f: Paint, next: GradientStop[]): Paint =>
    f.type === 'solid' ? f : { ...f, stops: next }
  const commit = (change: (f: Paint) => Paint) => void p.ed.commit(at(change), 'fill').catch(ignore)
  return (
    <div className={s.gradient}>
      {paint.type !== 'radial' ? (
        <FieldsRow>
          <Num
            {...p}
            handle={<RotateCw size={14} aria-hidden />}
            label={`${name} angle`}
            unit="°"
            what="fill"
            min={-360}
            max={360}
            read={(n) => {
              const f = n.fills?.[index] ?? paint
              return f.type === 'linear' || f.type === 'angular' ? f.angle : 0
            }}
            write={(n, angle) =>
              at((f) => (f.type === 'linear' || f.type === 'angular' ? { ...f, angle } : f))(n)
            }
          />
        </FieldsRow>
      ) : null}
      {paint.stops.map((stop, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: stops have no ids; their position is their identity here.
        <div key={i} className={s.stop}>
          <Num
            {...p}
            handle="%"
            label={`${name} stop ${i + 1} position`}
            what="fill"
            min={0}
            max={100}
            precision={0}
            read={(n) => {
              const f = n.fills?.[index] ?? paint
              return Math.round((stops(f)[i]?.position ?? 0) * 100)
            }}
            write={(n, v) =>
              at((f) =>
                withStops(
                  f,
                  stops(f).map((x, j) => (j === i ? { ...x, position: v / 100 } : x)),
                ),
              )(n)
            }
          />
          <ColorField
            label={`${name} stop ${i + 1}`}
            color={stop.color}
            opacity={stop.opacity ?? 1}
            disabled={p.disabled}
            pickable={false}
            onPreview={(v) =>
              p.ed.preview(
                at((f) =>
                  withStops(
                    f,
                    stops(f).map((x, j) => (j === i ? applyColor(x, v) : x)),
                  ),
                ),
              )
            }
            onCancel={() => p.ed.cancel()}
            onCommit={(v) =>
              commit((f) =>
                withStops(
                  f,
                  stops(f).map((x, j) => (j === i ? applyColor(x, v) : x)),
                ),
              )
            }
          />
          <IconButton
            label={`Remove stop ${i + 1}`}
            disabled={p.disabled || paint.stops.length <= 2}
            onClick={() =>
              commit((f) =>
                withStops(
                  f,
                  stops(f).filter((_, j) => j !== i),
                ),
              )
            }
          >
            <Minus size={16} aria-hidden />
          </IconButton>
        </div>
      ))}
      <Button
        disabled={p.disabled || paint.stops.length >= 16}
        onClick={() => commit((f) => withStops(f, withStopAdded(stops(f))))}
      >
        <Plus size={14} aria-hidden /> Add stop
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------- Stroke

const ALIGNS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
]
const SIDES = ['Top', 'Right', 'Bottom', 'Left']

export function StrokeSection(p: SectionProps) {
  const { list, write } = useList<Stroke>(p, 'strokes')
  const fresh: Stroke = { color: '#000000', opacity: 1, width: 1, align: 'inside', visible: true }
  const items = list === 'mixed' ? [] : list
  const commit = (change: Change) => void p.ed.commit(change, 'stroke').catch(ignore)
  return (
    <ListSection
      title="Stroke"
      addLabel="Add stroke"
      mixedNote="The selected layers differ. Press + to give them all one stroke."
      full={fullAt(p, 'strokes', MAX_STROKES, 'strokes')}
      disabled={p.disabled}
      mixed={list === 'mixed'}
      empty={items.length === 0}
      onAdd={() => commit(write((strokes) => (list === 'mixed' ? [fresh] : [...strokes, fresh])))}
    >
      {items
        .map((stroke, i) => ({ stroke, i }))
        .reverse()
        .map(({ stroke, i }, k) => {
          const name = itemName('Stroke', k, items.length)
          const at = (change: (x: Stroke) => Stroke) =>
            write((all) => all.map((x, j) => (j === i ? change(x) : x)))
          const strokeOf = (n: CanvasNode) => n.strokes?.[i] ?? stroke
          return (
            <div key={i} className={s.item}>
              <ColorField
                label={name}
                color={stroke.color}
                opacity={stroke.opacity ?? 1}
                disabled={p.disabled}
                trailing={
                  <RowTools
                    name={name}
                    visible={stroke.visible !== false}
                    disabled={p.disabled}
                    onToggle={() => commit(at((x) => ({ ...x, visible: x.visible === false })))}
                    onRemove={() => commit(write((all) => all.filter((_, j) => j !== i)))}
                  />
                }
                onPreview={(v) => p.ed.preview(at((x) => applyColor(x, v)))}
                onCancel={() => p.ed.cancel()}
                onCommit={(v) => commit(at((x) => applyColor(x, v)))}
              />
              {/* Spec 17 §B / Penpot stroke_row: [position][width][each side][dashed]; the last
                  sits in the trailing lane, under the colour row's minus. */}
              <div className={s.strokeRow}>
                <Select
                  label={`${name} position`}
                  hideLabel
                  value={stroke.align ?? 'inside'}
                  disabled={p.disabled}
                  options={ALIGNS}
                  onChange={(align) =>
                    commit(at((x) => ({ ...x, align: align as Stroke['align'] })))
                  }
                />
                {stroke.sides ? (
                  <span className={s.cell}>Each side</span>
                ) : (
                  <Num
                    {...p}
                    handle="W"
                    label={`${name} width`}
                    what="stroke"
                    min={0}
                    max={1000}
                    read={(n) => strokeOf(n).width}
                    write={(n, width) => at((x) => ({ ...x, width }))(n)}
                  />
                )}
                <IconButton
                  label="Width for each side"
                  aria-pressed={!!stroke.sides}
                  disabled={p.disabled}
                  onClick={() =>
                    commit(
                      at((x) => {
                        const { sides: _, ...rest } = x
                        return x.sides
                          ? rest
                          : { ...rest, sides: [x.width, x.width, x.width, x.width] }
                      }),
                    )
                  }
                >
                  <Scan size={16} aria-hidden />
                </IconButton>
                <IconButton
                  label="Dashed"
                  aria-pressed={!!stroke.dash}
                  disabled={p.disabled}
                  onClick={() =>
                    commit(
                      at((x) => {
                        const { dash: _, ...rest } = x
                        return x.dash ? rest : { ...rest, dash: [4, 4] }
                      }),
                    )
                  }
                >
                  <SquareDashed size={16} aria-hidden />
                </IconButton>
              </div>
              {/* Each side as 2×2 (Penpot / open-pencil), on the same grid as the rows above. */}
              {stroke.sides
                ? [SIDES.slice(0, 2), SIDES.slice(2)].map((pair, row) => (
                    <FieldsRow key={pair[0]}>
                      {pair.map((side, k) => {
                        const j = row * 2 + k
                        return (
                          <Num
                            key={side}
                            {...p}
                            handle={side[0] as string}
                            label={`${name} ${side.toLowerCase()} width`}
                            what="stroke"
                            min={0}
                            max={1000}
                            read={(n) => strokeOf(n).sides?.[j] ?? 0}
                            write={(n, v) =>
                              at((x) => {
                                const sides = [
                                  ...(x.sides ?? [x.width, x.width, x.width, x.width]),
                                ] as [number, number, number, number]
                                sides[j] = v
                                return { ...x, sides }
                              })(n)
                            }
                          />
                        )
                      })}
                    </FieldsRow>
                  ))
                : null}
            </div>
          )
        })}
    </ListSection>
  )
}

// ---------------------------------------------------------------- Effects

const EFFECT_TYPES = [
  { value: 'dropShadow', label: 'Drop shadow' },
  { value: 'innerShadow', label: 'Inner shadow' },
  { value: 'layerBlur', label: 'Layer blur' },
  { value: 'backgroundBlur', label: 'Background blur' },
]

function convertEffect(e: Effect, type: Effect['type']): Effect {
  if (e.type === type) return e
  const visible = e.visible ?? true
  if (type === 'layerBlur' || type === 'backgroundBlur') {
    return {
      type,
      radius: e.type === 'layerBlur' || e.type === 'backgroundBlur' ? e.radius : 8,
      visible,
    }
  }
  const shadow = e.type === 'dropShadow' || e.type === 'innerShadow' ? e : null
  return {
    type,
    x: shadow?.x ?? 0,
    y: shadow?.y ?? 4,
    blur: shadow?.blur ?? 8,
    spread: shadow?.spread ?? 0,
    color: shadow?.color ?? '#00000040',
    visible,
  }
}

export function EffectsSection(p: SectionProps) {
  const { list, write } = useList<Effect>(p, 'effects')
  const fresh: Effect = {
    type: 'dropShadow',
    x: 0,
    y: 4,
    blur: 8,
    spread: 0,
    color: '#00000040',
    visible: true,
  }
  const items = list === 'mixed' ? [] : list
  const commit = (change: Change) => void p.ed.commit(change, 'effect').catch(ignore)
  return (
    <ListSection
      title="Effects"
      addLabel="Add effect"
      mixedNote="The selected layers differ. Press + to give them all one effect."
      full={fullAt(p, 'effects', MAX_EFFECTS, 'effects')}
      disabled={p.disabled}
      mixed={list === 'mixed'}
      empty={items.length === 0}
      onAdd={() => commit(write((all) => (list === 'mixed' ? [fresh] : [...all, fresh])))}
    >
      {items
        .map((effect, i) => ({ effect, i }))
        .reverse()
        .map(({ effect, i }, k) => {
          const name = itemName('Effect', k, items.length)
          const at = (change: (x: Effect) => Effect) =>
            write((all) => all.map((x, j) => (j === i ? change(x) : x)))
          const effectOf = (n: CanvasNode) => n.effects?.[i] ?? effect
          const num = (
            key: 'x' | 'y' | 'blur' | 'spread' | 'radius',
            handle: string,
            label: string,
            // The schema's limits: offsets ±1,000,000, blur and spread too; a blur effect's radius 1,000.
            min = -COORD_LIMIT,
            max = COORD_LIMIT,
          ) => (
            <Num
              {...p}
              handle={handle}
              label={`${name} ${label}`}
              what="effect"
              min={min}
              max={max}
              read={(n) =>
                ((effectOf(n) as Record<string, unknown>)[key] as number | undefined) ?? 0
              }
              write={(n, v) => at((x) => ({ ...x, [key]: v }) as Effect)(n)}
            />
          )
          return (
            <div key={i} className={s.item}>
              {/* open-pencil effect row: [type select][eye][minus]; its fields below on the grid. */}
              <div className={s.itemRow}>
                <Select
                  hideLabel
                  label={`${name} type`}
                  value={effect.type}
                  disabled={p.disabled}
                  options={EFFECT_TYPES}
                  onChange={(type) => commit(at((x) => convertEffect(x, type as Effect['type'])))}
                />
                <RowTools
                  name={name}
                  visible={effect.visible !== false}
                  disabled={p.disabled}
                  onToggle={() => commit(at((x) => ({ ...x, visible: x.visible === false })))}
                  onRemove={() => commit(write((all) => all.filter((_, j) => j !== i)))}
                />
              </div>
              {effect.type === 'dropShadow' || effect.type === 'innerShadow' ? (
                <>
                  <FieldsRow>
                    {num('x', 'X', 'x offset')}
                    {num('y', 'Y', 'y offset')}
                  </FieldsRow>
                  <FieldsRow>
                    {num('blur', 'B', 'blur', 0)}
                    {num('spread', 'S', 'spread')}
                  </FieldsRow>
                  <FieldsRow columns={1}>
                    <ColorField
                      label={name}
                      color={withAlpha(effect.color, 1)}
                      opacity={alphaOf(effect.color)}
                      disabled={p.disabled}
                      onPreview={(v) => p.ed.preview(at((x) => withShadowColor(x, v)))}
                      onCancel={() => p.ed.cancel()}
                      onCommit={(v) => commit(at((x) => withShadowColor(x, v)))}
                    />
                  </FieldsRow>
                </>
              ) : (
                <FieldsRow>{num('radius', 'R', 'blur radius', 0, 1000)}</FieldsRow>
              )}
            </div>
          )
        })}
    </ListSection>
  )
}

function withShadowColor(e: Effect, v: ColorFieldValue): Effect {
  if (e.type !== 'dropShadow' && e.type !== 'innerShadow') return e
  const color = v.color === 'mixed' ? e.color : v.color
  const opacity = v.opacity === 'mixed' ? alphaOf(e.color) : v.opacity
  // The alpha lives in the colour itself; only that part changes, in the colour's own notation
  // (oklch and display-p3 stay wide-gamut).
  return { ...e, color: withAlpha(color, opacity) }
}
