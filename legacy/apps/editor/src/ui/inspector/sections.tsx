import { inFlow, isAutoLayout } from '@canvas/codec'
import { DEG, rotate, round2 } from '@canvas/geometry'
import {
  type CanvasNode,
  COORD_LIMIT,
  isSpread,
  type Layout,
  type NodeProps,
  type Sizing,
} from '@canvas/schema'
import {
  AnchorGrid,
  type AnchorValue,
  Button,
  Captioned,
  Checkbox,
  FieldGroup,
  FieldMenu,
  type FieldMenuOption,
  FieldsRow,
  IconButton,
  Section,
  Segmented,
  Select,
  Wide,
} from '@canvas/ui'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  Blend,
  LayoutGrid,
  Link2,
  Minus,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RotateCw,
  RotateCwSquare,
  Scan,
  SeparatorHorizontal,
  SeparatorVertical,
  Squircle,
  Trash2,
  Unlink2,
  WrapText,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { constrainedChildren, constraintOps } from '../../canvas/constraints.ts'
import { isTopLevel, measureNode } from '../../canvas/measure.ts'
import { reparentOps } from '../../canvas/reparent.ts'
import { editLocked } from '../../canvas/selection.ts'
import { applyOps, deleteNodes } from '../../state/actions.ts'
import { type Services, useDocVersion, useServices, useUi } from '../../state/app.ts'
import { announce } from '../announce.tsx'
import { typeName } from '../typeName.ts'
import { addAutoLayout, removeAutoLayout } from './autoLayout.ts'
import { type Change, shared } from './edit.ts'
import { Num, type SectionProps } from './fields.tsx'
import s from './inspector.module.css'
import { FRAME_PRESETS, presetFor } from './presets.ts'

/*
 * Properties panel sections, laid out per docs/research/17-merged-ui-spec.md §A–§C. Every layout
 * rule and control names the reference it was ported from; nothing here is invented.
 */

const ignore = () => {}
const MIXED = { value: 'mixed', label: 'Mixed' }
/** Options for a select, with "Mixed" shown (but not choosable) when the selection disagrees. */
const withMixed = (options: { value: string; label: string }[], value: string) =>
  value === 'mixed' ? [MIXED, ...options] : options

function parentOf(services: Services, n: CanvasNode) {
  return n.parentId ? services.store.get(n.parentId) : undefined
}

/**
 * The size a layer renders at (Hug and Fill aren't stored). Null when it isn't on screen and has no
 * stored size to fall back on: the field shows empty rather than a made-up 0.
 */
function measured(services: Services, n: CanvasNode, axis: 'width' | 'height'): number | null {
  const box = measureNode(services.store, services.frames, n.id)?.box
  return box ? box[axis] : (n[axis]?.value ?? null)
}

/** Stored rotation is counter-clockwise degrees in (-180, 180] (canvas/gestures rotateOps). */
const normalizeDegrees = (d: number) => {
  const r = round2(((((d + 180) % 360) + 360) % 360) - 180)
  return r === -180 ? 180 : r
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
  /**
   * Turn a layer to `degrees` about its centre, like the canvas rotate handle (gestures.ts
   * rotateOps): the box pivots on its top-left, so x/y move to keep the centre still. Stored in
   * (-180, 180]. Shared by the Rotation field and Rotate 90° (break 2f L5), so both turn the same way.
   * Auto layout places in-flow layers itself, so only their rotation changes.
   */
  const turnTo = (n: CanvasNode, degrees: number) => {
    const from = n.rotation ?? 0
    const to = normalizeDegrees(degrees)
    const rotation = to === 0 ? { unset: ['rotation' as const] } : { set: { rotation: to } }
    const width = measured(services, n, 'width')
    const height = measured(services, n, 'height')
    if (placed(n) || width === null || height === null) return rotation
    const half = { x: width / 2, y: height / 2 }
    const c0 = rotate(half, -from * DEG)
    const c1 = rotate(half, -to * DEG)
    const at = { x: round2((n.x ?? 0) + c0.x - c1.x), y: round2((n.y ?? 0) + c0.y - c1.y) }
    return { ...rotation, set: { ...rotation.set, ...at } }
  }
  // open-pencil PositionSection: rotate 90°.
  const rotateQuarter = () =>
    void p.ed.commit((n) => turnTo(n, (n.rotation ?? 0) + 90), 'rotation').catch(ignore)
  /*
   * Rotating a layer that auto layout places (break 2f M6): Figma and Penpot size the slot from
   * the rotated bounds, but our renderer rotates with a CSS transform that flex layout ignores, and
   * a Hug or Fill size can't be turned into a slot size in CSS. Until the renderer can do that, the
   * panel treats rotation like X/Y for these layers (disabled, with the reason as text below). A
   * layer that is already rotated keeps the field, so it can be set back to 0.
   */
  const rotationLocked = flowing && p.nodes.every((n) => !n.rotation)
  /*
   * Ignore auto layout (Figma; open-pencil PositionSection header action, icon `scan`, shown when
   * every selected layer's parent has auto layout; on when all are absolute; a click on a mixed
   * selection makes them all absolute). Going absolute keeps each layer where it is on screen
   * (canvas/reparent.ts, as Ctrl-drag does); coming back puts it in the flow at its place in order.
   */
  const inLayout = p.nodes.every(
    (n) => !isTopLevel(store, n) && isAutoLayout(parentOf(services, n)),
  )
  const allAbsolute = p.nodes.every((n) => n.position === 'absolute')
  // Review 2g #7: some absolute, some not reads "mixed" (APG toggle button tri-state).
  const pressed = allAbsolute
    ? true
    : p.nodes.some((n) => n.position === 'absolute')
      ? ('mixed' as const)
      : false
  const toggleAbsolute = () => {
    if (allAbsolute) {
      void p.ed.commit(() => ({ unset: ['position'] }), 'auto layout position').catch(ignore)
      return
    }
    const ops = p.nodes
      .filter((n) => n.position !== 'absolute')
      .flatMap((n) => {
        const parent = parentOf(services, n)
        if (!parent) return []
        const at = parent.children.indexOf(n.id)
        return reparentOps(services, [n.id], parent.id, parent.children[at + 1] ?? null, {
          absolute: true,
        })
      })
    void applyOps(services, ops, 'Ignore auto layout')
  }
  return (
    <Section
      title="Position"
      collapsible={false}
      actions={
        inLayout ? (
          <IconButton
            label="Ignore auto layout"
            size="small"
            aria-pressed={pressed}
            disabled={p.disabled}
            onClick={toggleAbsolute}
          >
            <Scan size={14} aria-hidden />
          </IconButton>
        ) : null
      }
    >
      {/* open-pencil PositionSection: X and Y carry their own letters under the "Position" title, so
          no second "Position" caption (review 2f #8; spec 17 §A: number fields need no caption). */}
      <FieldGroup>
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
      </FieldGroup>
      {anyTop ? null : (
        // open-pencil PositionSection: [rotation][transform buttons]. Flip H / flip V are left out:
        // the schema has no flip or scale, so they can't be done honestly yet.
        <FieldGroup caption="Rotation">
          <FieldsRow>
            <Num
              {...p}
              disabled={p.disabled || rotationLocked}
              handle={<RotateCw size={14} aria-hidden />}
              label="Rotation"
              unit="°"
              what="rotation"
              min={-360}
              max={360}
              read={(n) => n.rotation ?? 0}
              write={turnTo}
            />
            <span aria-hidden />
            <IconButton
              label="Rotate 90°"
              disabled={p.disabled}
              unavailable={rotationLocked ? 'not available inside auto layout' : undefined}
              onClick={rotateQuarter}
            >
              <RotateCwSquare size={16} aria-hidden />
            </IconButton>
          </FieldsRow>
        </FieldGroup>
      )}
      {flowing ? (
        <p className={s.note}>
          {rotationLocked
            ? "Placed by auto layout, so it can't be moved or rotated here."
            : 'Placed by auto layout.'}{' '}
          Drag it, or press the arrow keys on the canvas, to change its order.
        </p>
      ) : null}
      {free ? (
        // Spec 17 §B: Horizontal | Vertical as two half-width selects under one caption.
        <FieldGroup caption="Constraints">
          <FieldsRow>
            <Select
              label="Horizontal constraint"
              hideLabel
              value={h}
              disabled={p.disabled}
              options={withMixed(H_CONSTRAINTS, h)}
              onChange={(value) => setConstraint('h', value)}
            />
            <Select
              label="Vertical constraint"
              hideLabel
              value={v}
              disabled={p.disabled}
              options={withMixed(V_CONSTRAINTS, v)}
              onChange={(value) => setConstraint('v', value)}
            />
          </FieldsRow>
        </FieldGroup>
      ) : null}
    </Section>
  )
}

// ---------------------------------------------------------------- Size

type Axis = 'width' | 'height'
const mode = (size: Sizing | undefined) =>
  size?.mode ?? (size?.value !== undefined ? 'fixed' : 'hug')
const MODE_NAMES: Record<string, string> = {
  fixed: 'Fixed',
  hug: 'Hug',
  fill: 'Fill',
  mixed: 'Mixed',
}

/**
 * The W/H lock, per selection (panel UI state). Penpot keeps `proportion-lock` on the shape; our
 * schema has no such prop, so the lock lives in the panel and is remembered for each selection.
 */
const ratioLocks = new Map<string, boolean>()

export function SizeSection(p: SectionProps) {
  const services = useServices()
  const { store, frames } = services
  // Hug and Fill sizes change with the content: re-read them on every document change.
  useDocVersion()
  const selectionKey = p.nodes.map((n) => n.id).join(',')
  const [, rerender] = useState(0)
  const anyTop = p.nodes.some((n) => isTopLevel(store, n))
  const size = (n: CanvasNode, axis: Axis) =>
    mode(n[axis]) === 'fixed' ? (n[axis]?.value ?? 0) : measured(services, n, axis)
  const widths = shared(p.nodes, (n) => size(n, 'width'))
  const heights = shared(p.nodes, (n) => size(n, 'height'))
  // Penpot measures.cljs: the lock is disabled when the selection's sizes differ.
  const canLock = widths !== 'mixed' && heights !== 'mixed' && !!widths && !!heights
  const lockReason =
    widths === 'mixed' || heights === 'mixed'
      ? 'the selected sizes differ'
      : 'needs a width and height'
  const locked = canLock && ratioLocks.get(selectionKey) === true
  /** Break 2f L7: a Hug side keeps hugging its content; the lock only scales a sized side. */
  const scalesWith = (n: CanvasNode, axis: Axis) => mode(n[axis]) !== 'hug'
  /** Frames' constrained children follow the new size (from the panel as from the handles). */
  const follow =
    (axes: Axis[]) =>
    (value: (n: CanvasNode, axis: Axis) => number) =>
    (nodes: readonly CanvasNode[]) =>
      nodes.flatMap((n) => {
        if (n.type !== 'frame') return []
        const width = measured(services, n, 'width')
        const height = measured(services, n, 'height')
        // Not measurable (not on screen): nothing to scale the children from.
        if (width === null || height === null) return []
        const from = { width, height }
        const to = { ...from }
        for (const axis of axes) to[axis] = value(n, axis)
        return constraintOps(constrainedChildren(store, frames, n.id), from, to)
      })
  /** The other side when the ratio is locked: this layer's own ratio, rounded like a typed value. */
  const otherSide = (n: CanvasNode, axis: Axis, value: number) => {
    const other: Axis = axis === 'width' ? 'height' : 'width'
    const a = size(n, axis)
    const b = size(n, other)
    return a && b ? round2((value * b) / a) : null
  }
  const modeOptions = (axis: Axis): FieldMenuOption[] => {
    const hug = p.nodes.every((n) => n.type === 'text' || (n.type === 'frame' && isAutoLayout(n)))
    const fill = p.nodes.every((n) => inFlow(n, parentOf(services, n)))
    // FigCraft: Hug only for auto-layout frames and text; Fill only inside auto layout.
    return [
      { value: 'fixed', label: 'Fixed' },
      ...(hug
        ? [
            {
              value: 'hug',
              label: axis === 'width' && p.nodes[0]?.type === 'text' ? 'Hug (auto width)' : 'Hug',
            },
          ]
        : []),
      ...(fill ? [{ value: 'fill', label: 'Fill' }] : []),
    ]
  }
  const setMode = (axis: Axis, value: string) => {
    void p.ed
      .commit((n) => {
        const current = n[axis]
        const next: Sizing = { ...current, mode: value as Sizing['mode'] }
        if (value === 'fixed') {
          // Fixed keeps the size on screen; a layer that can't be measured is left as it is.
          const at = size(n, axis)
          if (at === null) return null
          next.value = Math.round(at * 100) / 100
        } else delete next.value
        return { set: { [axis]: next } }
      }, `${axis} sizing`)
      .catch(ignore)
  }
  /** open-pencil SizeAxisField menu: add or remove a min / max limit (added at the current size). */
  const setLimit = (axis: Axis, key: 'min' | 'max', add: boolean) =>
    void p.ed
      .commit((n) => {
        const next: Sizing = { mode: mode(n[axis]), ...n[axis] }
        if (add) {
          const at = size(n, axis)
          if (at === null) return null
          next[key] = Math.max(0, Math.round(at * 100) / 100)
        } else delete next[key]
        return { set: { [axis]: next } }
      }, `${key} ${axis}`)
      .catch(ignore)
  const hasLimit = (axis: Axis, key: 'min' | 'max') =>
    p.nodes.some((n) => n[axis]?.[key] !== undefined)
  const menu = (axis: Axis) => {
    const value = shared(p.nodes, (n) => mode(n[axis]))
    const noun = axis === 'width' ? 'width' : 'height'
    const limits: FieldMenuOption[] = (['min', 'max'] as const).map((key, i) => {
      const on = hasLimit(axis, key)
      const word = key === 'min' ? 'minimum' : 'maximum'
      return {
        value: `${on ? 'remove' : 'add'}-${key}`,
        label: `${on ? 'Remove' : 'Add'} ${word} ${noun}`,
        separated: i === 0,
        // Commands, not choices: plain menu items under a separator (open-pencil SizeAxisField).
        action: true,
      }
    })
    return (
      <FieldMenu
        label={`${axis === 'width' ? 'Width' : 'Height'} sizing`}
        value={value}
        // Mixed modes say nothing here: the field already reads "Mixed", and two of them cut it off.
        text={value === 'fixed' || value === 'mixed' ? '' : (MODE_NAMES[value] ?? value)}
        disabled={p.disabled}
        options={[...(value === 'mixed' ? [MIXED] : []), ...modeOptions(axis), ...limits]}
        onChange={(v) => {
          if (v === 'mixed') return
          const [verb, key] = v.split('-') as [string, 'min' | 'max' | undefined]
          if (key) setLimit(axis, key, verb === 'add')
          else setMode(axis, v)
        }}
      />
    )
  }
  /** A typed width or height: Fixed at `value`, the other side too while the ratio is locked. */
  const writeSize =
    (axis: Axis) =>
    (n: CanvasNode, value: number): ReturnType<Change> => {
      const other: Axis = axis === 'width' ? 'height' : 'width'
      const set: Partial<NodeProps> = { [axis]: { ...n[axis], mode: 'fixed', value } }
      const b = locked && scalesWith(n, other) ? otherSide(n, axis, value) : null
      if (b !== null) set[other] = { ...n[other], mode: 'fixed', value: Math.max(1, b) }
      return { set }
    }
  const extraSize = (axis: Axis) => (value: (n: CanvasNode) => number) =>
    follow(locked ? ['width', 'height'] : [axis])((n, a) =>
      a === axis
        ? value(n)
        : ((scalesWith(n, a) ? otherSide(n, axis, value(n)) : null) ?? size(n, a) ?? 0),
    )
  /** The parent's content size along `axis` (its size less padding: what CSS `%` is a share of). */
  const parentContent = (n: CanvasNode, axis: Axis): number | null => {
    const parent = parentOf(services, n)
    if (!parent || parent.type === 'page') return null
    const outer = measured(services, parent, axis)
    if (outer === null) return null
    const [t, r, b, l] = parent.layout?.padding ?? [0, 0, 0, 0]
    return Math.max(0, outer - (axis === 'width' ? r + l : t + b))
  }
  /*
   * Scootch SizeField takes any CSS size typed into W/H. Here each maps to what the schema has:
   * `100px` → Fixed 100; `fit-content` / `auto` / `max-content` → Hug; `fill` / `stretch` / `100%`
   * in an auto layout → Fill; any other `N%` → Fixed at N% of the parent's content size.
   */
  const parseSize = (axis: Axis) => (raw: string) => {
    const text = raw.toLowerCase()
    const px = /^(\d*\.?\d+)\s*px$/.exec(text)
    if (px) {
      const v = Math.min(COORD_LIMIT, Math.max(1, round2(Number(px[1]))))
      return {
        commit: () =>
          p.ed.commit(
            (n) => writeSize(axis)(n, v),
            locked ? 'size' : axis,
            extraSize(axis)(() => v),
          ),
      }
    }
    const options = modeOptions(axis).map((o) => o.value)
    if (/^(fit-content|auto|max-content|hug)$/.test(text)) {
      if (!options.includes('hug'))
        // Review 2g #1: each error names the way out (better-writing: errors say how to fix).
        return {
          error:
            'Hug works on text and auto layout frames. Add auto layout (Shift+A), or type a number.',
        }
      return { commit: () => setMode(axis, 'hug') }
    }
    const fillWord = /^(fill|stretch|-webkit-fill-available)$/.test(text)
    if ((fillWord || text === '100%') && options.includes('fill'))
      return { commit: () => setMode(axis, 'fill') }
    if (fillWord)
      return {
        error: 'Fill works inside an auto layout frame. Type a number, or move the layer into one.',
      }
    const pct = /^(\d*\.?\d+)\s*%$/.exec(text)
    if (pct) {
      const share = Number(pct[1]) / 100
      if (p.nodes.some((n) => parentContent(n, axis) === null))
        return {
          error: 'A % size needs its parent frame on screen. Scroll to it, or type a number.',
        }
      const at = (n: CanvasNode) =>
        Math.min(COORD_LIMIT, Math.max(1, round2((parentContent(n, axis) ?? 0) * share)))
      return {
        commit: () =>
          p.ed.commit(
            (n) => writeSize(axis)(n, at(n)),
            locked ? 'size' : axis,
            extraSize(axis)(at),
          ),
      }
    }
    return null
  }
  const field = (axis: Axis) => (
    <Num
      {...p}
      handle={axis === 'width' ? 'W' : 'H'}
      label={axis === 'width' ? 'Width' : 'Height'}
      what={locked ? 'size' : axis}
      min={1}
      max={COORD_LIMIT}
      read={(n) => size(n, axis)}
      write={writeSize(axis)}
      extra={extraSize(axis)}
      parseText={parseSize(axis)}
      invalidText="Enter a size, such as 120, 50%, fit-content or fill"
      {...(anyTop ? {} : { trailing: menu(axis) })}
    />
  )
  // Presets and orientation are for frames (open-pencil FramePresetSelect, Penpot measures).
  const framesOnly = p.nodes.every((n) => n.type === 'frame')
  const sizes = p.nodes.map((n) => ({ w: size(n, 'width'), h: size(n, 'height') }))
  const presetValue = shared(p.nodes, (n) => {
    const w = size(n, 'width')
    const h = size(n, 'height')
    const preset = w !== null && h !== null ? presetFor(w, h) : null
    return preset ? `${preset.width}x${preset.height}` : 'custom'
  })
  // Penpot `size-vertical` / `size-horizontal`: landscape when wider than tall.
  const orientation = shared(p.nodes, (n) => {
    const w = size(n, 'width') ?? 0
    const h = size(n, 'height') ?? 0
    return w > h ? 'landscape' : 'portrait'
  })
  /** Set both sides Fixed (open-pencil "Resize frame to preset"); constrained children follow. */
  const resize = (to: (n: CanvasNode) => { width: number; height: number } | null) =>
    void p.ed
      .commit(
        (n) => {
          const t = to(n)
          if (!t) return null
          return {
            set: {
              width: { ...n.width, mode: 'fixed', value: t.width },
              height: { ...n.height, mode: 'fixed', value: t.height },
            },
          }
        },
        'size',
        follow(['width', 'height'])((n, a) => to(n)?.[a] ?? size(n, a) ?? 0),
      )
      .catch(ignore)
  const unmeasured = sizes.some((z) => z.w === null || z.h === null)
  const presetsRow = framesOnly ? (
    <FieldGroup caption="Size presets">
      <FieldsRow>
        <Select
          label="Size presets"
          hideLabel
          value={presetValue === 'custom' ? 'Custom' : presetValue}
          disabled={p.disabled || unmeasured}
          options={withMixed(
            FRAME_PRESETS.map((preset) => ({
              value: `${preset.width}x${preset.height}`,
              label: preset.name,
              group: preset.group,
              detail: `${preset.width} × ${preset.height}`,
            })),
            presetValue,
          )}
          onChange={(value) => {
            const preset = FRAME_PRESETS.find((f) => `${f.width}x${f.height}` === value)
            if (preset) resize(() => ({ width: preset.width, height: preset.height }))
          }}
        />
        <Segmented
          label="Orientation"
          hideLabel
          disabled={p.disabled || unmeasured}
          value={orientation === 'mixed' ? null : orientation}
          options={[
            {
              value: 'portrait',
              label: 'Portrait',
              icon: <RectangleVertical size={16} aria-hidden />,
            },
            {
              value: 'landscape',
              label: 'Landscape',
              icon: <RectangleHorizontal size={16} aria-hidden />,
            },
          ]}
          // Penpot change-orientation-modifiers: landscape = max × min, portrait = min × max.
          onChange={(o) =>
            resize((n) => {
              const w = size(n, 'width')
              const h = size(n, 'height')
              if (w === null || h === null) return null
              const [long, short] = [Math.max(w, h), Math.min(w, h)]
              return o === 'landscape'
                ? { width: long, height: short }
                : { width: short, height: long }
            })
          }
        />
      </FieldsRow>
    </FieldGroup>
  ) : null
  const limit = (axis: Axis, key: 'min' | 'max') => (
    <Num
      key={`${axis}-${key}`}
      {...p}
      handle={`${key === 'min' ? 'Min' : 'Max'} ${axis === 'width' ? 'W' : 'H'}`}
      label={`${key === 'min' ? 'Minimum' : 'Maximum'} ${axis}`}
      what={`${key} ${axis}`}
      min={0}
      max={COORD_LIMIT}
      read={(n) => n[axis]?.[key] ?? null}
      write={(n, value) => {
        const next: Sizing = { mode: mode(n[axis]), ...n[axis] }
        if (value > 0) next[key] = value
        else delete next[key]
        return { set: { [axis]: next } }
      }}
    />
  )
  // open-pencil: the min / max fields show only once a limit is set (added from the W/H menu).
  const limits = anyTop
    ? []
    : (['width', 'height'] as const).flatMap((axis) =>
        (['min', 'max'] as const).filter((key) => hasLimit(axis, key)).map((k) => limit(axis, k)),
      )
  const pairs = limits.flatMap((_, i) => (i % 2 === 0 ? [limits.slice(i, i + 2)] : []))
  return (
    <Section title="Size" collapsible={false}>
      {presetsRow}
      <FieldGroup caption="Dimensions">
        <FieldsRow>
          {field('width')}
          {field('height')}
          {/* Penpot measures: the ratio lock in the trailing lane, disabled when sizes differ. */}
          <IconButton
            label="Lock aspect ratio"
            aria-pressed={locked}
            disabled={p.disabled}
            // Focusable with its reason (review 2f #4), not a natively disabled button.
            unavailable={canLock ? undefined : lockReason}
            onClick={() => {
              ratioLocks.set(selectionKey, !locked)
              rerender((x) => x + 1)
            }}
          >
            {locked ? <Link2 size={16} aria-hidden /> : <Unlink2 size={16} aria-hidden />}
          </IconButton>
        </FieldsRow>
        {pairs.map((pair) => (
          <FieldsRow key={pair.map((f) => f.key).join()}>{pair}</FieldsRow>
        ))}
      </FieldGroup>
    </Section>
  )
}

// ---------------------------------------------------------------- Auto layout

type Flow = 'row' | 'column' | 'grid'
/** What the Direction control shows: the mode, plus Penpot's reversed row and column. */
type FlowChoice = Flow | 'row-reverse' | 'column-reverse'
// open-pencil LayoutFlowControl / FigCraft: direction as icons; wrap is a separate toggle.
// Penpot layout_container.cljs `direction-row-flex`: row, row reverse, column, column reverse.
const FLOWS = [
  { value: 'row', label: 'Horizontal', icon: <ArrowRight size={16} aria-hidden /> },
  {
    value: 'row-reverse',
    label: 'Horizontal, reversed',
    icon: <ArrowLeft size={16} aria-hidden />,
  },
  { value: 'column', label: 'Vertical', icon: <ArrowDown size={16} aria-hidden /> },
  { value: 'column-reverse', label: 'Vertical, reversed', icon: <ArrowUp size={16} aria-hidden /> },
  { value: 'grid', label: 'Grid', icon: <LayoutGrid size={16} aria-hidden /> },
] as const
const flowOf = (l: Layout | undefined): Flow | 'none' => (!l || l.mode === 'none' ? 'none' : l.mode)
const choiceOf = (l: Layout | undefined): FlowChoice | 'none' => {
  const f = flowOf(l)
  return f !== 'none' && f !== 'grid' && l?.reverse ? `${f}-reverse` : f
}

/** Gap modes: Figma's Fixed and Auto (space between), plus Penpot's around and evenly. */
type GapMode = 'fixed' | 'space-between' | 'space-around' | 'space-evenly'
const GAP_MODES: { value: GapMode; label: string; short: string }[] = [
  { value: 'fixed', label: 'Fixed', short: '' },
  { value: 'space-between', label: 'Auto (space between)', short: 'Auto' },
  { value: 'space-around', label: 'Space around', short: 'Around' },
  { value: 'space-evenly', label: 'Space evenly', short: 'Evenly' },
]
const gapModeOf = (l: Layout | undefined): GapMode =>
  l && isSpread(l.justify) ? (l.justify as GapMode) : 'fixed'

/** A reversed layout runs right-to-left (or up): the alignment grid mirrors its main axis. */
const mirror = (a: AnchorValue['x']): AnchorValue['x'] =>
  a === 'start' ? 'end' : a === 'end' ? 'start' : a

const toAnchor = (v: string | undefined): AnchorValue['x'] =>
  v === 'center' ? 'center' : v === 'end' ? 'end' : 'start'

type Padding = [number, number, number, number]

export function LayoutSection(p: SectionProps) {
  const services = useServices()
  const [individual, setIndividual] = useState(false)
  // Figma auto layout guide: Ctrl/Cmd-click a padding field to edit padding on all sides. Lasts
  // until that field loses focus (after its commit).
  const [allSides, setAllSides] = useState(false)
  const frames = p.nodes.filter((n) => n.type === 'frame')
  if (frames.length !== p.nodes.length) return null
  const fp = { ...p, nodes: frames }
  const flow = shared(frames, (n) => flowOf(n.layout))
  const on = flow !== 'none' && frames.every((n) => isAutoLayout(n))
  const layout = (n: CanvasNode): Layout => n.layout ?? { mode: 'row' }
  const change =
    (build: (l: Layout, n: CanvasNode) => Layout): Change =>
    (n) => ({ set: { layout: build(layout(n), n) } })
  const setLayout = (what: string, build: (l: Layout, n: CanvasNode) => Layout) =>
    void p.ed.commit(change(build), what).catch(ignore)
  const wrap = shared(frames, (n) => !!n.layout?.wrap)
  const gapModeShared = shared(frames, (n) => gapModeOf(n.layout))
  const clip = shared(frames, (n) => n.clip ?? true)
  const withFlow = (l: Layout, choice: FlowChoice): Layout => {
    const f = choice.replace('-reverse', '') as Flow
    const next: Layout = { ...l, mode: f, wrap: f === 'row' ? l.wrap : undefined }
    if (choice.endsWith('-reverse')) next.reverse = true
    else delete next.reverse
    return next
  }

  const anchor = shared(frames, (n): AnchorValue => {
    const l = layout(n)
    const main = l.reverse ? mirror(toAnchor(l.justify)) : toAnchor(l.justify)
    const cross = toAnchor(l.align)
    return l.mode === 'column' ? { x: cross, y: main } : { x: main, y: cross }
  })
  const padOf = (n: CanvasNode): Padding => [...(layout(n).padding ?? [0, 0, 0, 0])] as Padding
  const everySide = (n: CanvasNode, v: number): ReturnType<Change> => ({
    set: { layout: { ...layout(n), padding: [v, v, v, v] } },
  })
  /** A padding field that Ctrl/Cmd-click turns into "all sides" (Figma). */
  const linked = (field: ReactNode, key: string) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: display: contents wrapper; the field inside is the control and keeps its own keyboard path (the "each side" toggle).
    <span
      key={key}
      className={s.linked}
      onPointerDownCapture={(e) => {
        if (!(e.ctrlKey || e.metaKey) || allSides) return
        setAllSides(true)
        announce('Padding applies to all sides')
      }}
      onInputCapture={(e) => {
        // Review 2g #10: while linked, what is typed previews on every side (canvas and the other
        // padding fields), so no field shows a number that is about to be replaced. After the
        // field's own input handling, so its draft is kept.
        if (!allSides || !(e.target instanceof HTMLInputElement)) return
        const text = e.target.value.trim()
        const v = Number(text)
        queueMicrotask(() => {
          if (text !== '' && Number.isFinite(v) && v >= 0 && v <= 10_000)
            p.ed.preview((n) => everySide(n, v))
          else p.ed.cancel()
        })
      }}
      onBlur={() => setAllSides(false)}
    >
      {field}
    </span>
  )
  const pad = (i: number, label: string) =>
    linked(
      <Num
        {...fp}
        handle={label[0] as string}
        label={`${label} padding`}
        what="padding"
        min={0}
        max={10_000}
        read={(n) => padOf(n)[i] ?? 0}
        write={(n, v) => {
          if (allSides) return everySide(n, v)
          const next = padOf(n)
          next[i] = v
          return { set: { layout: { ...layout(n), padding: next } } }
        }}
      />,
      label,
    )
  // open-pencil PaddingControls / Penpot: a horizontal · vertical pair by default.
  const padPair = (axis: 'horizontal' | 'vertical') => {
    const [a, b] = axis === 'horizontal' ? [3, 1] : [0, 2]
    return linked(
      <Num
        {...fp}
        handle={
          axis === 'horizontal' ? (
            <SeparatorVertical size={14} aria-hidden />
          ) : (
            <SeparatorHorizontal size={14} aria-hidden />
          )
        }
        label={`${axis === 'horizontal' ? 'Horizontal' : 'Vertical'} padding`}
        what="padding"
        min={0}
        max={10_000}
        read={(n) => {
          const pd = padOf(n)
          return pd[a] === pd[b] ? (pd[a] ?? 0) : Number.NaN
        }}
        write={(n, v) => {
          if (allSides) return everySide(n, v)
          const next = padOf(n)
          next[a] = v
          next[b] = v
          return { set: { layout: { ...layout(n), padding: next } } }
        }}
        writeEach={(n, apply) => {
          const next = padOf(n)
          next[a] = apply(next[a] as number)
          next[b] = apply(next[b] as number)
          return { set: { layout: { ...layout(n), padding: next } } }
        }}
      />,
      axis,
    )
  }
  const flowValue = flow === 'mixed' || flow === 'none' ? null : flow
  const choice = shared(frames, (n) => choiceOf(n.layout))
  const choiceValue = choice === 'mixed' || choice === 'none' ? null : choice
  const gapMode = gapModeShared
  const gapShort = GAP_MODES.find((m) => m.value === gapMode)?.short || 'Auto'
  return (
    <Section
      title="Auto layout"
      collapsible={false}
      actions={
        on ? (
          <IconButton
            label="Remove auto layout"
            size="small"
            disabled={p.disabled}
            shortcut="Shift+A"
            onClick={() => void removeAutoLayout(services).catch(ignore)}
          >
            <Minus size={14} aria-hidden />
          </IconButton>
        ) : (
          <IconButton
            label="Add auto layout"
            size="small"
            disabled={p.disabled}
            shortcut="Shift+A"
            onClick={() => void addAutoLayout(services).catch(ignore)}
          >
            <Plus size={14} aria-hidden />
          </IconButton>
        )
      }
    >
      {on ? (
        <>
          {/* FigCraft layout_panel.rs: direction fills the row, the wrap toggle in the lane. */}
          <FieldGroup caption="Direction">
            <FieldsRow>
              <Wide>
                <Segmented
                  label="Direction"
                  hideLabel
                  disabled={p.disabled}
                  options={FLOWS}
                  value={choiceValue}
                  onPreview={(f) => p.ed.preview(change((l) => withFlow(l, f)))}
                  onCancel={() => p.ed.cancel()}
                  onChange={(f) => setLayout('direction', (l) => withFlow(l, f))}
                />
              </Wide>
              <IconButton
                label="Wrap"
                aria-pressed={wrap === true}
                disabled={p.disabled}
                // Focusable with its reason (review 2f #4), not a natively disabled button.
                unavailable={flowValue === 'row' ? undefined : 'horizontal layouts only'}
                onClick={() =>
                  setLayout('wrap', (l) => ({ ...l, wrap: wrap === true ? undefined : true }))
                }
              >
                <WrapText size={16} aria-hidden />
              </IconButton>
            </FieldsRow>
          </FieldGroup>
          <FieldGroup caption="Gap">
            <FieldsRow>
              {/* open-pencil FlexGapField: the field reads "Auto" for space-between; its menu
                  switches Fixed / Auto; typing a number makes it fixed again. */}
              <Num
                {...fp}
                handle={
                  flowValue === 'column' ? (
                    <BetweenVerticalStart size={14} aria-hidden />
                  ) : (
                    <BetweenHorizontalStart size={14} aria-hidden />
                  )
                }
                label="Gap between items"
                what="gap"
                min={0}
                max={10_000}
                placeholder={gapShort}
                read={(n) => (isSpread(layout(n).justify) ? null : (layout(n).gap ?? 0))}
                write={(n, gap) => {
                  const l = layout(n)
                  return {
                    set: {
                      layout: { ...l, gap, justify: isSpread(l.justify) ? 'start' : l.justify },
                    },
                  }
                }}
                trailing={
                  <FieldMenu
                    label="Gap mode"
                    value={gapMode}
                    text={gapMode === 'mixed' ? 'Mixed' : ''}
                    disabled={p.disabled}
                    options={[
                      ...(gapMode === 'mixed' ? [MIXED] : []),
                      ...GAP_MODES.map(({ value, label }) => ({ value, label })),
                    ]}
                    onChange={(m) => {
                      if (m === 'mixed') return
                      setLayout('gap', (l) => ({
                        ...l,
                        justify:
                          m === 'fixed'
                            ? isSpread(l.justify)
                              ? 'start'
                              : l.justify
                            : (m as Layout['justify']),
                      }))
                    }}
                  />
                }
              />
              {wrap === true || flowValue === 'grid' ? (
                // open-pencil: a second (counter-axis) gap field once items wrap.
                <Num
                  {...fp}
                  handle={<BetweenVerticalStart size={14} aria-hidden />}
                  label="Gap between rows"
                  what="row gap"
                  min={0}
                  max={10_000}
                  read={(n) => layout(n).rowGap ?? layout(n).gap ?? 0}
                  write={(n, rowGap) => ({ set: { layout: { ...layout(n), rowGap } } })}
                />
              ) : null}
            </FieldsRow>
            {flowValue === 'grid' ? (
              <FieldsRow>
                <Num
                  {...fp}
                  handle={<LayoutGrid size={14} aria-hidden />}
                  label="Grid columns"
                  what="columns"
                  min={1}
                  max={48}
                  precision={0}
                  read={(n) => layout(n).columns ?? 2}
                  write={(n, columns) => ({ set: { layout: { ...layout(n), columns } } })}
                />
              </FieldsRow>
            ) : null}
          </FieldGroup>
          <FieldGroup caption="Alignment and padding">
            {/* open-pencil FlexControls: the 3×3 pad beside the padding fields; the "each side"
                toggle in the lane (Onlook / open-pencil PaddingControls). */}
            <div className={s.split}>
              <AnchorGrid
                label="Alignment"
                value={anchor === 'mixed' ? null : anchor}
                disabled={p.disabled}
                {...(flowValue === 'row' || flowValue === 'column' ? { direction: flowValue } : {})}
                onChange={(a) =>
                  setLayout('alignment', (l) => {
                    const [shown, cross] = l.mode === 'column' ? [a.y, a.x] : [a.x, a.y]
                    // The grid shows a reversed main axis mirrored; store it in flex terms.
                    const main = l.reverse ? mirror(shown) : shown
                    return { ...l, justify: isSpread(l.justify) ? l.justify : main, align: cross }
                  })
                }
              />
              <div className={`${individual ? s.pads : s.stack} ${allSides ? s.allSides : ''}`}>
                {individual ? (
                  <>
                    {pad(0, 'Top')}
                    {pad(1, 'Right')}
                    {pad(2, 'Bottom')}
                    {pad(3, 'Left')}
                  </>
                ) : (
                  <>
                    {padPair('horizontal')}
                    {padPair('vertical')}
                  </>
                )}
              </div>
              <IconButton
                label="Padding for each side"
                aria-pressed={individual}
                onClick={() => setIndividual(!individual)}
              >
                <Scan size={16} aria-hidden />
              </IconButton>
            </div>
          </FieldGroup>
        </>
      ) : (
        <p className={s.note}>
          Add auto layout to stack the contents in a row, a column or a grid.
        </p>
      )}
      {/* Spec 17 §B: Clip content as a checkbox row (open-pencil LayoutSection). */}
      <Checkbox
        label="Clip content"
        checked={clip === true}
        mixed={clip === 'mixed'}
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

const blendChange =
  (value: string): Change =>
  () =>
    value === 'normal' ? { unset: ['blend'] } : { set: { blend: value as NodeProps['blend'] } }

export function AppearanceSection(p: SectionProps) {
  const [corners, setCorners] = useState(false)
  const blend = shared(p.nodes, (n) => n.blend ?? 'normal')
  const shaped = p.nodes.every((n) => n.type !== 'text')
  const radius = (n: CanvasNode) => n.radius ?? [0, 0, 0, 0]
  const opacity = {
    read: (n: CanvasNode) => Math.round((n.opacity ?? 1) * 100),
    write: (_: CanvasNode, v: number): ReturnType<Change> =>
      v >= 100 ? { unset: ['opacity'] } : { set: { opacity: v / 100 } },
  }
  return (
    <Section title="Appearance" collapsible={false}>
      {/* open-pencil AppearanceSection row 1 / Penpot layer menu: [blend select][opacity field],
          captions on top, on the shared `1fr 1fr 28px` grid. Opacity is one number field whose
          icon is its scrub handle (Figma UI3, open-pencil): no separate slider track. */}
      <FieldsRow>
        <Select
          label="Blend mode"
          value={blend}
          disabled={p.disabled}
          options={withMixed(BLENDS, blend)}
          // Penpot: hovering a blend mode shows it on the canvas; closing without a choice restores.
          onPreview={(value) => p.ed.preview(blendChange(value))}
          onPreviewEnd={() => p.ed.cancel()}
          onChange={(value) => {
            if (value === 'mixed') return
            void p.ed.commit(blendChange(value), 'blend mode').catch(ignore)
          }}
        />
        <Captioned caption="Opacity">
          <Num
            {...p}
            {...opacity}
            handle={<Blend size={14} aria-hidden />}
            label="Opacity"
            unit="%"
            what="opacity"
            min={0}
            max={100}
            precision={0}
          />
        </Captioned>
      </FieldsRow>
      {shaped ? (
        // open-pencil / Penpot border_radius: [R][smoothing] + an "each corner" toggle → 2×2.
        <FieldGroup caption="Corner radius">
          <FieldsRow>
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
                set: { radius: radius(n).map(apply) as Padding },
              })}
            />
            <Num
              {...p}
              handle={<Squircle size={14} aria-hidden />}
              label="Corner smoothing"
              unit="%"
              what="corner smoothing"
              min={0}
              max={100}
              precision={0}
              read={(n) => Math.round((n.cornerSmoothing ?? 0) * 100)}
              write={(_, v) =>
                v === 0 ? { unset: ['cornerSmoothing'] } : { set: { cornerSmoothing: v / 100 } }
              }
            />
            <IconButton
              label="Radius for each corner"
              aria-pressed={corners}
              onClick={() => setCorners(!corners)}
            >
              <Scan size={16} aria-hidden />
            </IconButton>
          </FieldsRow>
          {corners
            ? [CORNERS.slice(0, 2), CORNERS.slice(2)].map((pair, row) => (
                <FieldsRow key={pair[0]}>
                  {pair.map((name, j) => {
                    const i = row * 2 + j
                    return (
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
                          const next = [...radius(n)] as Padding
                          next[i] = v
                          return { set: { radius: next } }
                        }}
                      />
                    )
                  })}
                </FieldsRow>
              ))
            : null}
        </FieldGroup>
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
  const get = (id: string) => services.store.get(id)
  const deletable = p.nodes.filter((n) => !editLocked(get, n.id))
  // Named after what will actually go: locked layers are skipped, and the label says so.
  const skipped = p.nodes.length - deletable.length
  const only1 = p.nodes.length === 1 ? (p.nodes[0] as CanvasNode) : null
  const deleteLabel = only1
    ? `Delete ${only1.type === 'text' ? 'text layer' : typeName(only1.type).toLowerCase()}${skipped ? ' (locked)' : ''}`
    : `Delete ${deletable.length === 0 ? 'layers' : deletable.length === 1 ? '1 layer' : `${deletable.length} layers`}${skipped ? ` (${skipped} locked)` : ''}`
  return (
    <Section title="Layer" collapsible={false}>
      {tags ? (
        <FieldsRow columns={1}>
          <Select
            label="HTML tag"
            value={tag}
            disabled={p.disabled}
            options={withMixed(
              // A tag set outside this list (by code or an import) is shown as it is, not as the first.
              (tag === 'mixed' || tags.includes(tag) ? tags : [...tags, tag]).map((t) => ({
                value: t,
                label: `<${t}>`,
              })),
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
        </FieldsRow>
      ) : null}
      {/* Spec 17 §B: Hidden / Locked as checkbox rows. */}
      <div className={s.checks}>
        <Checkbox
          label="Hidden"
          checked={hidden === true}
          mixed={hidden === 'mixed'}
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
        <Checkbox
          label="Locked"
          checked={locked === true}
          mixed={locked === 'mixed'}
          disabled={p.disabled}
          onChange={(checked) =>
            void p.ed
              .commit(() => (checked ? { set: { locked: true } } : { unset: ['locked'] }), 'lock')
              .catch(ignore)
          }
        />
      </div>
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
          <Trash2 size={14} aria-hidden /> {deleteLabel}
        </Button>
      </div>
    </Section>
  )
}
