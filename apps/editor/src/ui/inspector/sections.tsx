import { inFlow, isAutoLayout } from '@canvas/codec'
import { round2, toLocal } from '@canvas/geometry'
import type { CanvasNode, Layout, NodeProps, Op, Sizing } from '@canvas/schema'
import {
  AnchorGrid,
  type AnchorValue,
  Button,
  FieldsRow,
  IconButton,
  Section,
  Segmented,
  Select,
  Switch,
} from '@canvas/ui'
import { Maximize2, Minus, Plus, RotateCw, Scan, SquareDashed, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { constrainedChildren, constraintOps } from '../../canvas/constraints.ts'
import { isTopLevel, measureNode } from '../../canvas/measure.ts'
import { editLocked } from '../../canvas/selection.ts'
import { deleteNodes } from '../../state/actions.ts'
import { type Services, useDocVersion, useServices, useUi } from '../../state/app.ts'
import { typeName } from '../typeName.ts'
import { type Extra, shared } from './edit.ts'
import { Num, type SectionProps, Slider } from './fields.tsx'
import s from './inspector.module.css'

const ignore = () => {}
const MIXED = { value: 'mixed', label: 'Mixed' }
/** Options for a select, with "Mixed" shown (but not choosable) when the selection disagrees. */
const withMixed = (options: { value: string; label: string }[], value: string) =>
  value === 'mixed' ? [MIXED, ...options] : options

function parentOf(services: Services, n: CanvasNode) {
  return n.parentId ? services.store.get(n.parentId) : undefined
}

/** The size a layer renders at (Hug and Fill aren't stored). */
function measured(services: Services, n: CanvasNode) {
  const box = measureNode(services.store, services.frames, n.id)?.box
  if (box) return { width: box.width, height: box.height }
  return { width: n.width?.value ?? 0, height: n.height?.value ?? 0 }
}

// ---------------------------------------------------------------- Position

const H_CONSTRAINTS = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'leftRight', label: 'Left and right' },
  { value: 'center', label: 'Center' },
  { value: 'scale', label: 'Scale' },
]
const V_CONSTRAINTS = [
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'topBottom', label: 'Top and bottom' },
  { value: 'center', label: 'Center' },
  { value: 'scale', label: 'Scale' },
]

export function PositionSection(p: SectionProps) {
  const services = useServices()
  const { store } = services
  const flowing = p.nodes.every((n) => !isTopLevel(store, n) && inFlow(n, parentOf(services, n)))
  const anyTop = p.nodes.some((n) => isTopLevel(store, n))
  const free = !anyTop && p.nodes.every((n) => !inFlow(n, parentOf(services, n)))
  // X and Y edit the layers auto layout doesn't place; the others keep their slot.
  const placed = (n: CanvasNode) => !isTopLevel(store, n) && inFlow(n, parentOf(services, n))
  const unplaced = p.nodes.filter((n) => !placed(n))
  const xy = { ...p, nodes: unplaced.length > 0 ? unplaced : p.nodes }
  const h = shared(p.nodes, (n) => n.constraints?.h ?? 'left')
  const v = shared(p.nodes, (n) => n.constraints?.v ?? 'top')
  const setConstraint = (axis: 'h' | 'v', value: string) => {
    if (value === 'mixed') return
    void p.ed
      .commit(
        (n) => ({
          set: {
            constraints: {
              h: n.constraints?.h ?? 'left',
              v: n.constraints?.v ?? 'top',
              [axis]: value,
            } as NodeProps['constraints'],
          },
        }),
        'constraints',
      )
      .catch(ignore)
  }
  return (
    <Section title="Position">
      <FieldsRow>
        <Num
          {...xy}
          handle="X"
          label="X position"
          what="position"
          min={-1_000_000}
          max={1_000_000}
          disabled={p.disabled || flowing}
          read={(n) => n.x ?? 0}
          write={(n, x) => (placed(n) ? null : { set: { x } })}
        />
        <Num
          {...xy}
          handle="Y"
          label="Y position"
          what="position"
          min={-1_000_000}
          max={1_000_000}
          disabled={p.disabled || flowing}
          read={(n) => n.y ?? 0}
          write={(n, y) => (placed(n) ? null : { set: { y } })}
        />
      </FieldsRow>
      {anyTop ? null : (
        <FieldsRow>
          <Num
            {...p}
            handle={<RotateCw size={14} aria-hidden />}
            label="Rotation"
            unit="°"
            what="rotation"
            min={-360}
            max={360}
            read={(n) => n.rotation ?? 0}
            write={(_, rotation) =>
              rotation === 0 ? { unset: ['rotation'] } : { set: { rotation } }
            }
          />
        </FieldsRow>
      )}
      {flowing ? (
        <p className={s.note}>
          Placed by auto layout. Drag it, or press the arrow keys on the canvas, to change its
          order.
        </p>
      ) : null}
      {free ? (
        <>
          <Select
            label="Horizontal"
            value={h}
            disabled={p.disabled}
            options={withMixed(H_CONSTRAINTS, h)}
            onChange={(value) => setConstraint('h', value)}
          />
          <Select
            label="Vertical"
            value={v}
            disabled={p.disabled}
            options={withMixed(V_CONSTRAINTS, v)}
            onChange={(value) => setConstraint('v', value)}
          />
        </>
      ) : null}
    </Section>
  )
}

// ---------------------------------------------------------------- Size

type Axis = 'width' | 'height'
const mode = (size: Sizing | undefined) =>
  size?.mode ?? (size?.value !== undefined ? 'fixed' : 'hug')

export function SizeSection(p: SectionProps) {
  const services = useServices()
  const { store, frames } = services
  // Hug and Fill sizes change with the content: re-read them on every document change.
  useDocVersion()
  const [limits, setLimits] = useState(false)
  const anyTop = p.nodes.some((n) => isTopLevel(store, n))
  const size = (n: CanvasNode, axis: Axis) =>
    mode(n[axis]) === 'fixed' ? (n[axis]?.value ?? 0) : measured(services, n)[axis]
  /** Frames' constrained children follow the new size (from the panel as from the handles). */
  const follow =
    (axis: Axis) => (value: (n: CanvasNode) => number) => (nodes: readonly CanvasNode[]) =>
      nodes.flatMap((n) => {
        if (n.type !== 'frame') return []
        const from = measured(services, n)
        return constraintOps(constrainedChildren(store, frames, n.id), from, {
          ...from,
          [axis]: value(n),
        })
      })
  const modeOptions = (axis: Axis) => {
    const hug = p.nodes.every((n) => n.type === 'text' || (n.type === 'frame' && isAutoLayout(n)))
    const fill = p.nodes.every((n) => inFlow(n, parentOf(services, n)))
    return [
      { value: 'fixed', label: 'Fixed' },
      ...(hug
        ? [
            {
              value: 'hug',
              label: axis === 'width' && p.nodes[0]?.type === 'text' ? 'Auto width' : 'Hug',
            },
          ]
        : []),
      ...(fill ? [{ value: 'fill', label: 'Fill' }] : []),
    ]
  }
  const setMode = (axis: Axis, value: string) => {
    if (value === 'mixed') return
    void p.ed
      .commit((n) => {
        const current = n[axis]
        const next: Sizing = { ...current, mode: value as Sizing['mode'] }
        if (value === 'fixed') next.value = Math.round(size(n, axis) * 100) / 100
        else delete next.value
        return { set: { [axis]: next } }
      }, `${axis} sizing`)
      .catch(ignore)
  }
  const field = (axis: Axis) => (
    <Num
      {...p}
      handle={axis === 'width' ? 'W' : 'H'}
      label={axis === 'width' ? 'Width' : 'Height'}
      what={axis}
      min={1}
      max={100_000}
      read={(n) => size(n, axis)}
      write={(n, value) => ({ set: { [axis]: { ...n[axis], mode: 'fixed', value } } })}
      extra={follow(axis)}
    />
  )
  const limit = (axis: Axis, key: 'min' | 'max') => (
    <Num
      {...p}
      handle={key === 'min' ? 'Min' : 'Max'}
      label={`${key === 'min' ? 'Minimum' : 'Maximum'} ${axis} (0 for none)`}
      what={`${key} ${axis}`}
      min={0}
      max={100_000}
      read={(n) => n[axis]?.[key] ?? 0}
      write={(n, value) => {
        const next: Sizing = { mode: mode(n[axis]), ...n[axis] }
        if (value > 0) next[key] = value
        else delete next[key]
        return { set: { [axis]: next } }
      }}
    />
  )
  return (
    <Section
      title="Size"
      actions={
        anyTop ? null : (
          <IconButton
            label="Minimum and maximum size"
            size="small"
            aria-pressed={limits}
            onClick={() => setLimits(!limits)}
          >
            <Maximize2 size={14} aria-hidden />
          </IconButton>
        )
      }
    >
      <FieldsRow>
        {field('width')}
        {field('height')}
      </FieldsRow>
      {anyTop ? null : (
        <FieldsRow>
          {(['width', 'height'] as const).map((axis) => {
            const value = shared(p.nodes, (n) => mode(n[axis]))
            return (
              <Select
                key={axis}
                label={axis === 'width' ? 'Width' : 'Height'}
                aria-label={`${axis === 'width' ? 'Width' : 'Height'} sizing`}
                value={value}
                disabled={p.disabled}
                options={withMixed(modeOptions(axis), value)}
                onChange={(v) => setMode(axis, v)}
              />
            )
          })}
        </FieldsRow>
      )}
      {limits && !anyTop ? (
        <>
          <FieldsRow>
            {limit('width', 'min')}
            {limit('width', 'max')}
          </FieldsRow>
          <FieldsRow>
            {limit('height', 'min')}
            {limit('height', 'max')}
          </FieldsRow>
        </>
      ) : null}
    </Section>
  )
}

// ---------------------------------------------------------------- Auto layout

/** Removing auto layout: a Hug size has nothing left to hug, so it becomes Fixed at its size. */
function fixedHug(services: Services, n: CanvasNode): Partial<NodeProps> {
  const set: Partial<NodeProps> = {}
  // Not on screen yet (never rendered): leave the size alone rather than guess.
  const size = measureNode(services.store, services.frames, n.id)?.box
  if (!size) return set
  for (const axis of ['width', 'height'] as const)
    if (mode(n[axis]) === 'hug')
      set[axis] = { ...n[axis], mode: 'fixed', value: round2(size[axis]) }
  return set
}

/**
 * ...and the children stay where the layout put them (Figma): measured x/y, Fill becomes Fixed
 * (outside a flow it would mean 100%), and the absolute flag no longer means anything.
 */
const stayPut =
  ({ store, frames }: Services): Extra =>
  (nodes) =>
    nodes.flatMap((frame) => {
      const parentBox = measureNode(store, frames, frame.id)?.box
      if (!parentBox) return []
      return frame.children.flatMap((id): Op[] => {
        const child = store.get(id)
        const box = measureNode(store, frames, id)?.box
        if (!child || !box) return []
        const at = toLocal(parentBox, box.origin)
        const set: Record<string, unknown> = { x: round2(at.x), y: round2(at.y) }
        for (const axis of ['width', 'height'] as const) {
          const m = mode(child[axis])
          // Text keeps hugging its words; a Hug frame without auto layout has nothing to hug.
          if (m === 'fill' || (m === 'hug' && child.type !== 'text'))
            set[axis] = { ...child[axis], mode: 'fixed', value: round2(box[axis]) }
        }
        const unset = child.position === 'absolute' ? { unset: ['position'] } : {}
        return [{ op: 'update', id, set, ...unset } as Op]
      })
    })

type Direction = 'row' | 'column' | 'wrap' | 'grid'
const DIRECTIONS = [
  { value: 'row', label: 'Row' },
  { value: 'column', label: 'Column' },
  { value: 'wrap', label: 'Wrap' },
  { value: 'grid', label: 'Grid' },
] as const
const directionOf = (l: Layout | undefined): Direction | 'none' =>
  !l || l.mode === 'none' ? 'none' : l.mode === 'row' && l.wrap ? 'wrap' : l.mode

const toAnchor = (v: string | undefined): AnchorValue['x'] =>
  v === 'center' ? 'center' : v === 'end' ? 'end' : 'start'

export function LayoutSection(p: SectionProps) {
  const services = useServices()
  const [individual, setIndividual] = useState(false)
  const frames = p.nodes.filter((n) => n.type === 'frame')
  if (frames.length !== p.nodes.length) return null
  const fp = { ...p, nodes: frames }
  const direction = shared(frames, (n) => directionOf(n.layout))
  const on = direction !== 'none' && frames.every((n) => isAutoLayout(n))
  const layout = (n: CanvasNode): Layout => n.layout ?? { mode: 'row' }
  const setLayout = (what: string, build: (l: Layout, n: CanvasNode) => Layout) =>
    void p.ed.commit((n) => ({ set: { layout: build(layout(n), n) } }), what).catch(ignore)
  const autoGap = shared(frames, (n) => n.layout?.justify === 'space-between')
  const clip = shared(frames, (n) => n.clip ?? true)

  const anchor = shared(frames, (n): AnchorValue => {
    const l = layout(n)
    const main = toAnchor(l.justify)
    const cross = toAnchor(l.align)
    return l.mode === 'column' ? { x: cross, y: main } : { x: main, y: cross }
  })
  const pad = (i: number, label: string) => (
    <Num
      {...fp}
      handle={label[0] as string}
      label={`${label} padding`}
      what="padding"
      min={0}
      max={10_000}
      read={(n) => layout(n).padding?.[i] ?? 0}
      write={(n, v) => {
        const next = [...(layout(n).padding ?? [0, 0, 0, 0])] as [number, number, number, number]
        next[i] = v
        return { set: { layout: { ...layout(n), padding: next } } }
      }}
    />
  )
  const padPair = (axis: 'horizontal' | 'vertical') => {
    const [a, b] = axis === 'horizontal' ? [3, 1] : [0, 2]
    return (
      <Num
        {...fp}
        handle={
          axis === 'horizontal' ? (
            <Scan size={14} aria-hidden />
          ) : (
            <SquareDashed size={14} aria-hidden />
          )
        }
        label={`${axis === 'horizontal' ? 'Horizontal' : 'Vertical'} padding`}
        what="padding"
        min={0}
        max={10_000}
        read={(n) => {
          const pd = layout(n).padding ?? [0, 0, 0, 0]
          return pd[a] === pd[b] ? (pd[a] ?? 0) : Number.NaN
        }}
        write={(n, v) => {
          const next = [...(layout(n).padding ?? [0, 0, 0, 0])] as [number, number, number, number]
          next[a] = v
          next[b] = v
          return { set: { layout: { ...layout(n), padding: next } } }
        }}
        writeEach={(n, apply) => {
          const next = [...(layout(n).padding ?? [0, 0, 0, 0])] as [number, number, number, number]
          next[a] = apply(next[a] as number)
          next[b] = apply(next[b] as number)
          return { set: { layout: { ...layout(n), padding: next } } }
        }}
      />
    )
  }
  return (
    <Section
      title="Auto layout"
      actions={
        on ? (
          <IconButton
            label="Remove auto layout"
            size="small"
            disabled={p.disabled}
            onClick={() =>
              void p.ed
                .commit(
                  (n) => ({ unset: ['layout'], set: fixedHug(services, n) }),
                  'auto layout',
                  stayPut(services),
                )
                .catch(ignore)
            }
          >
            <Minus size={14} aria-hidden />
          </IconButton>
        ) : (
          <IconButton
            label="Add auto layout"
            size="small"
            disabled={p.disabled}
            onClick={() =>
              void p.ed
                .commit(
                  () => ({ set: { layout: { mode: 'row', gap: 8, align: 'start' } } }),
                  'auto layout',
                )
                .catch(ignore)
            }
          >
            <Plus size={14} aria-hidden />
          </IconButton>
        )
      }
    >
      {on ? (
        <>
          <Segmented
            label="Direction"
            disabled={p.disabled}
            options={DIRECTIONS}
            value={direction === 'mixed' ? null : direction}
            onChange={(d) =>
              setLayout('direction', (l) => ({
                ...l,
                mode: d === 'wrap' ? 'row' : d,
                wrap: d === 'wrap' ? true : undefined,
              }))
            }
          />
          <FieldsRow trailing>
            <Num
              {...fp}
              handle="Gap"
              label="Gap between items"
              what="gap"
              min={0}
              max={10_000}
              disabled={p.disabled || autoGap === true}
              read={(n) => layout(n).gap ?? 0}
              write={(n, gap) => ({ set: { layout: { ...layout(n), gap } } })}
            />
            <Button
              aria-pressed={autoGap === true}
              disabled={p.disabled}
              onClick={() =>
                setLayout('gap', (l) => ({
                  ...l,
                  justify: autoGap === true ? 'start' : 'space-between',
                }))
              }
            >
              Auto
            </Button>
          </FieldsRow>
          {direction === 'wrap' || direction === 'grid' ? (
            <FieldsRow>
              <Num
                {...fp}
                handle="Row"
                label="Gap between rows"
                what="row gap"
                min={0}
                max={10_000}
                read={(n) => layout(n).rowGap ?? layout(n).gap ?? 0}
                write={(n, rowGap) => ({ set: { layout: { ...layout(n), rowGap } } })}
              />
              {direction === 'grid' ? (
                <Num
                  {...fp}
                  handle="Cols"
                  label="Grid columns"
                  what="columns"
                  min={1}
                  max={48}
                  precision={0}
                  read={(n) => layout(n).columns ?? 2}
                  write={(n, columns) => ({ set: { layout: { ...layout(n), columns } } })}
                />
              ) : null}
            </FieldsRow>
          ) : null}
          <div className={s.split}>
            <AnchorGrid
              label="Alignment"
              value={anchor === 'mixed' ? null : anchor}
              disabled={p.disabled}
              onChange={(a) =>
                setLayout('alignment', (l) => {
                  const [main, cross] = l.mode === 'column' ? [a.y, a.x] : [a.x, a.y]
                  return {
                    ...l,
                    justify: l.justify === 'space-between' ? 'space-between' : main,
                    align: cross,
                  }
                })
              }
            />
            <div className={s.stack}>
              {individual ? (
                <>
                  <FieldsRow>
                    {pad(0, 'Top')}
                    {pad(1, 'Right')}
                  </FieldsRow>
                  <FieldsRow>
                    {pad(2, 'Bottom')}
                    {pad(3, 'Left')}
                  </FieldsRow>
                </>
              ) : (
                <>
                  {padPair('horizontal')}
                  {padPair('vertical')}
                </>
              )}
              <Button aria-pressed={individual} onClick={() => setIndividual(!individual)}>
                Padding for each side
              </Button>
            </div>
          </div>
        </>
      ) : (
        <p className={s.note}>
          Add auto layout to stack the contents in a row, a column or a grid.
        </p>
      )}
      <Switch
        label="Clip content"
        checked={clip === true}
        disabled={p.disabled}
        onChange={(checked) =>
          void p.ed.commit(() => ({ set: { clip: checked } }), 'clipping').catch(ignore)
        }
      />
    </Section>
  )
}

// ---------------------------------------------------------------- Appearance

const BLENDS = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
].map((value) => ({
  value,
  label: value[0]?.toUpperCase() + value.slice(1).replace('-', ' '),
}))

const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left']

export function AppearanceSection(p: SectionProps) {
  const [corners, setCorners] = useState(false)
  const blend = shared(p.nodes, (n) => n.blend ?? 'normal')
  const shaped = p.nodes.every((n) => n.type !== 'text')
  const radius = (n: CanvasNode) => n.radius ?? [0, 0, 0, 0]
  return (
    <Section title="Appearance">
      <Slider
        {...p}
        label="Opacity"
        unit="%"
        min={0}
        max={100}
        what="opacity"
        read={(n) => Math.round((n.opacity ?? 1) * 100)}
        write={(_, v) => (v >= 100 ? { unset: ['opacity'] } : { set: { opacity: v / 100 } })}
      />
      <Select
        label="Blend"
        value={blend}
        disabled={p.disabled}
        options={withMixed(BLENDS, blend)}
        onChange={(value) => {
          if (value === 'mixed') return
          void p.ed
            .commit(
              () =>
                value === 'normal'
                  ? { unset: ['blend'] }
                  : { set: { blend: value as NodeProps['blend'] } },
              'blend mode',
            )
            .catch(ignore)
        }}
      />
      {shaped ? (
        <>
          <FieldsRow trailing>
            {corners ? (
              <span className={s.note}>Corner radius</span>
            ) : (
              <Num
                {...p}
                handle="R"
                label="Corner radius"
                what="corner radius"
                min={0}
                max={10_000}
                read={(n) => {
                  const r = radius(n)
                  return r.every((v) => v === r[0]) ? r[0] : Number.NaN
                }}
                write={(_, v) =>
                  v === 0 ? { unset: ['radius'] } : { set: { radius: [v, v, v, v] } }
                }
                writeEach={(n, apply) => ({
                  set: { radius: radius(n).map(apply) as [number, number, number, number] },
                })}
              />
            )}
            <IconButton
              label="Radius for each corner"
              size="small"
              aria-pressed={corners}
              onClick={() => setCorners(!corners)}
            >
              <Scan size={14} aria-hidden />
            </IconButton>
          </FieldsRow>
          {corners ? (
            <FieldsRow columns={2}>
              {CORNERS.map((name, i) => (
                <Num
                  key={name}
                  {...p}
                  handle={name
                    .split(' ')
                    .map((w) => w[0])
                    .join('')}
                  label={`${name} radius`}
                  what="corner radius"
                  min={0}
                  max={10_000}
                  read={(n) => radius(n)[i] ?? 0}
                  write={(n, v) => {
                    const next = [...radius(n)] as [number, number, number, number]
                    next[i] = v
                    return { set: { radius: next } }
                  }}
                />
              ))}
            </FieldsRow>
          ) : null}
          <Slider
            {...p}
            label="Corner smoothing"
            unit="%"
            min={0}
            max={100}
            what="corner smoothing"
            read={(n) => Math.round((n.cornerSmoothing ?? 0) * 100)}
            write={(_, v) =>
              v === 0 ? { unset: ['cornerSmoothing'] } : { set: { cornerSmoothing: v / 100 } }
            }
          />
        </>
      ) : null}
    </Section>
  )
}

// ---------------------------------------------------------------- Layer

const FRAME_TAGS = [
  'div',
  'section',
  'header',
  'footer',
  'nav',
  'main',
  'article',
  'aside',
  'button',
  'a',
  'ul',
  'li',
  'form',
]
const TEXT_TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'label', 'li', 'a', 'button']

export function LayerSection(p: SectionProps) {
  const services = useServices()
  const busy = useUi((u) => u.busy)
  const types = new Set(p.nodes.map((n) => n.type))
  const only = types.size === 1 ? [...types][0] : null
  const tags = only === 'frame' ? FRAME_TAGS : only === 'text' ? TEXT_TAGS : null
  const fallback = only === 'text' ? 'p' : 'div'
  const tag = shared(p.nodes, (n) => n.tag ?? fallback)
  const hidden = shared(p.nodes, (n) => n.hidden ?? false)
  const locked = shared(p.nodes, (n) => n.locked ?? false)
  const only1 = p.nodes.length === 1 ? (p.nodes[0] as CanvasNode) : null
  const name = !only1
    ? `${p.nodes.length} layers`
    : only1.type === 'text'
      ? 'text layer'
      : typeName(only1.type).toLowerCase()
  const get = (id: string) => services.store.get(id)
  const deletable = p.nodes.filter((n) => !editLocked(get, n.id))
  return (
    <Section title="Layer">
      {tags ? (
        <Select
          label="HTML tag"
          value={tag}
          disabled={p.disabled}
          options={withMixed(
            tags.map((t) => ({ value: t, label: `<${t}>` })),
            tag,
          )}
          onChange={(value) => {
            if (value === 'mixed') return
            void p.ed
              .commit(
                () => (value === fallback ? { unset: ['tag'] } : { set: { tag: value } }),
                'tag',
              )
              .catch(ignore)
          }}
        />
      ) : null}
      <Switch
        label="Hidden"
        checked={hidden === true}
        disabled={p.disabled}
        onChange={(checked) =>
          void p.ed
            .commit(
              () => (checked ? { set: { hidden: true } } : { unset: ['hidden'] }),
              'visibility',
            )
            .catch(ignore)
        }
      />
      <Switch
        label="Locked"
        checked={locked === true}
        disabled={p.disabled}
        onChange={(checked) =>
          void p.ed
            .commit(() => (checked ? { set: { locked: true } } : { unset: ['locked'] }), 'lock')
            .catch(ignore)
        }
      />
      <div className={s.actions}>
        <Button
          disabled={p.disabled || busy !== null || deletable.length === 0}
          onClick={() =>
            deleteNodes(
              services,
              deletable.map((n) => n.id),
            )
          }
        >
          <Trash2 size={14} aria-hidden /> Delete {name}
        </Button>
      </div>
    </Section>
  )
}
