import type { CanvasNode, Effect, GradientStop, Paint, Stroke } from '@canvas/schema'
import {
  alphaOf,
  ColorField,
  type ColorFieldValue,
  FieldsRow,
  hexOf,
  IconButton,
  Section,
  Select,
  Switch,
} from '@canvas/ui'
import { Eye, EyeOff, Minus, Plus, RotateCw } from 'lucide-react'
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

/** Header and row chrome shared by the three lists. */
function ListSection({
  title,
  addLabel,
  mixedNote,
  full,
  onAdd,
  mixed,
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
  disabled: boolean
  children: ReactNode
}) {
  return (
    <Section
      title={title}
      actions={
        <IconButton
          label={addLabel}
          title={full ?? addLabel}
          size="small"
          disabled={disabled || !!full}
          onClick={onAdd}
        >
          <Plus size={14} aria-hidden />
        </IconButton>
      }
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
        size="small"
        aria-pressed={!visible}
        disabled={disabled}
        onClick={onToggle}
      >
        {visible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
      </IconButton>
      <IconButton
        label={`Remove ${name.toLowerCase()}`}
        size="small"
        disabled={disabled}
        onClick={onRemove}
      >
        <Minus size={14} aria-hidden />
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
]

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
      mixedNote="The selected layers differ. Press + to give them all one fill."
      full={fullAt(p, 'fills', MAX_FILLS, 'fills')}
      disabled={p.disabled}
      mixed={list === 'mixed'}
      onAdd={() => commit((fills) => (list === 'mixed' ? [fresh] : [...fills, fresh]))}
    >
      {items
        .map((paint, i) => ({ paint, i }))
        .reverse()
        .map(({ paint, i }, k) => {
          const name = itemName('Fill', k, items.length)
          const at = (change: (f: Paint) => Paint) =>
            write((fills) => fills.map((f, j) => (j === i ? change(f) : f)))
          return (
            <div key={i} className={s.item}>
              <div className={s.itemHead}>
                <Select
                  label="Type"
                  aria-label={`${name} type`}
                  value={paint.type}
                  disabled={p.disabled}
                  options={PAINT_TYPES}
                  onChange={(type) =>
                    void p.ed
                      .commit(
                        at((f) => convert(f, type as Paint['type'])),
                        'fill',
                      )
                      .catch(ignore)
                  }
                />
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
              </div>
              {paint.type === 'solid' ? (
                <ColorField
                  label={name}
                  color={paint.color}
                  opacity={paint.opacity ?? 1}
                  disabled={p.disabled}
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
              ) : (
                <GradientEditor {...p} paint={paint} index={i} name={name} at={at} />
              )}
            </div>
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
    <>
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
            size="small"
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
            <Minus size={14} aria-hidden />
          </IconButton>
        </div>
      ))}
      <IconButton
        label={`Add a stop to ${name.toLowerCase()}`}
        size="small"
        disabled={p.disabled || paint.stops.length >= 16}
        onClick={() => commit((f) => withStops(f, withStopAdded(stops(f))))}
      >
        <Plus size={14} aria-hidden />
      </IconButton>
    </>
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
              <div className={s.itemHead}>
                <ColorField
                  label={name}
                  color={stroke.color}
                  opacity={stroke.opacity ?? 1}
                  disabled={p.disabled}
                  onPreview={(v) => p.ed.preview(at((x) => applyColor(x, v)))}
                  onCancel={() => p.ed.cancel()}
                  onCommit={(v) => commit(at((x) => applyColor(x, v)))}
                />
                <RowTools
                  name={name}
                  visible={stroke.visible !== false}
                  disabled={p.disabled}
                  onToggle={() => commit(at((x) => ({ ...x, visible: x.visible === false })))}
                  onRemove={() => commit(write((all) => all.filter((_, j) => j !== i)))}
                />
              </div>
              <FieldsRow>
                {stroke.sides ? (
                  <span className={s.note}>Per side</span>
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
                <Select
                  label="Align"
                  aria-label={`${name} position`}
                  value={stroke.align ?? 'inside'}
                  disabled={p.disabled}
                  options={ALIGNS}
                  onChange={(align) =>
                    commit(at((x) => ({ ...x, align: align as Stroke['align'] })))
                  }
                />
              </FieldsRow>
              <Switch
                label="Each side"
                checked={!!stroke.sides}
                disabled={p.disabled}
                onChange={(on) =>
                  commit(
                    at((x) => {
                      const { sides: _, ...rest } = x
                      return on ? { ...rest, sides: [x.width, x.width, x.width, x.width] } : rest
                    }),
                  )
                }
              />
              {stroke.sides ? (
                <FieldsRow>
                  {SIDES.map((side, j) => (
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
                          const sides = [...(x.sides ?? [x.width, x.width, x.width, x.width])] as [
                            number,
                            number,
                            number,
                            number,
                          ]
                          sides[j] = v
                          return { ...x, sides }
                        })(n)
                      }
                    />
                  ))}
                </FieldsRow>
              ) : null}
              <Switch
                label="Dashed"
                checked={!!stroke.dash}
                disabled={p.disabled}
                onChange={(on) =>
                  commit(
                    at((x) => {
                      const { dash: _, ...rest } = x
                      return on ? { ...rest, dash: [4, 4] } : rest
                    }),
                  )
                }
              />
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

/** Shadow colours keep their alpha in the colour itself (#rrggbbaa). */
function shadowColor(color: string, opacity: number) {
  const hex = hexOf(color)
  if (opacity >= 1) return hex
  return `${hex}${Math.round(opacity * 255)
    .toString(16)
    .padStart(2, '0')}`
}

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
            min = -10_000,
          ) => (
            <Num
              {...p}
              handle={handle}
              label={`${name} ${label}`}
              what="effect"
              min={min}
              max={10_000}
              read={(n) =>
                ((effectOf(n) as Record<string, unknown>)[key] as number | undefined) ?? 0
              }
              write={(n, v) => at((x) => ({ ...x, [key]: v }) as Effect)(n)}
            />
          )
          return (
            <div key={i} className={s.item}>
              <div className={s.itemHead}>
                <Select
                  label="Type"
                  aria-label={`${name} type`}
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
                  <ColorField
                    label={name}
                    color={hexOf(effect.color)}
                    opacity={alphaOf(effect.color)}
                    disabled={p.disabled}
                    onPreview={(v) => p.ed.preview(at((x) => withShadowColor(x, v)))}
                    onCancel={() => p.ed.cancel()}
                    onCommit={(v) => commit(at((x) => withShadowColor(x, v)))}
                  />
                </>
              ) : (
                <FieldsRow>{num('radius', 'R', 'blur radius', 0)}</FieldsRow>
              )}
            </div>
          )
        })}
    </ListSection>
  )
}

function withShadowColor(e: Effect, v: ColorFieldValue): Effect {
  if (e.type !== 'dropShadow' && e.type !== 'innerShadow') return e
  const color = v.color === 'mixed' ? hexOf(e.color) : v.color
  const opacity = v.opacity === 'mixed' ? alphaOf(e.color) : v.opacity
  return { ...e, color: shadowColor(color, opacity) }
}
