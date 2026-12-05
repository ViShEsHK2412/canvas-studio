import { frameSize } from '@canvas/codec'
import { layoutGridSections } from '@canvas/geometry'
import { type CanvasNode, COORD_LIMIT, type LayoutGrid, MAX_LAYOUT_GRIDS } from '@canvas/schema'
import {
  Captioned,
  ColorField,
  type ColorFieldValue,
  FieldsRow,
  IconButton,
  Section,
  Select,
} from '@canvas/ui'
import {
  ArrowDownToLine,
  ArrowRightToLine,
  Columns3,
  Eye,
  EyeOff,
  Hash,
  LayoutGrid as LayoutGridIcon,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Rows3,
  SeparatorHorizontal,
  SeparatorVertical,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { measureNode } from '../../canvas/measure.ts'
import { useServices } from '../../state/app.ts'
import { type Change, shared } from './edit.ts'
import { Num, type SectionProps } from './fields.tsx'
import s from './inspector.module.css'

/*
 * Properties → "Layout guide" (research 20 §3.3). Ported from open-pencil LayoutGridSection.vue
 * (MIT): rows newest first, a settings button that expands one guide at a time, a pattern select
 * that reads as a summary ("5 columns", "Grid 10px"), eye and minus in the lane; Count · Type,
 * Width/Height · Margin/Offset, Gutter; Size for a grid; a solid colour with its opacity. Captions
 * follow Figma's help ("Margin" while stretched, "Offset" when fixed).
 */

const ignore = () => {}

type Stripes = Extract<LayoutGrid, { pattern: 'columns' | 'rows' }>
type Alignment = Stripes['alignment']

/** Figma's new layout guide: a 10px grid in #FF0000 at 10% (open-pencil `defaultGrid`). */
const freshGrid = (): LayoutGrid => ({
  pattern: 'grid',
  sectionSize: 10,
  color: '#ff0000',
  opacity: 0.1,
  visible: true,
})
/** Figma's count for new columns or rows (open-pencil DEFAULT_COUNT). */
const DEFAULT_COUNT = 5

const PATTERNS = [
  { value: 'grid', label: 'Grid' },
  { value: 'columns', label: 'Columns' },
  { value: 'rows', label: 'Rows' },
] as const

const alignments = (pattern: 'columns' | 'rows') => [
  { value: 'start', label: pattern === 'rows' ? 'Top' : 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'end', label: pattern === 'rows' ? 'Bottom' : 'Right' },
  { value: 'stretch', label: 'Stretch' },
]

/** What the row's select reads (open-pencil `summary`): "Grid 10px", "5 columns", "Rows (40px)". */
export function gridSummary(g: LayoutGrid): string {
  if (g.pattern === 'grid') return `Grid ${g.sectionSize}px`
  const noun = g.pattern === 'rows' ? 'row' : 'column'
  const text =
    g.count === null
      ? g.pattern === 'rows'
        ? 'Rows'
        : 'Columns'
      : `${g.count} ${noun}${g.count === 1 ? '' : 's'}`
  return g.alignment === 'stretch' ? text : `${text} (${g.sectionSize ?? 0}px)`
}

/** Switch a guide's pattern, giving it what the new one needs (open-pencil `changePattern`). */
export function withPattern(g: LayoutGrid, pattern: LayoutGrid['pattern']): LayoutGrid {
  if (g.pattern === pattern) return g
  const paint = { color: g.color, opacity: g.opacity, visible: g.visible }
  if (pattern === 'grid') return { pattern, sectionSize: g.sectionSize ?? 10, ...paint }
  if (g.pattern !== 'grid') return { ...g, pattern }
  return {
    pattern,
    count: DEFAULT_COUNT,
    alignment: 'stretch',
    gutterSize: 20,
    offset: 0,
    sectionSize: g.sectionSize,
    ...paint,
  }
}

/**
 * Change the alignment (open-pencil `changeAlignment`): stretching an Auto count gets Figma's 5.
 * A fixed alignment needs a width; one that has none takes the width its sections have now in
 * `frame` (our call: the schema requires it, and the guide then looks the same).
 */
export function withAlignment(
  g: Stripes,
  alignment: Alignment,
  frame: { width: number; height: number },
): Stripes {
  const next: Stripes = { ...g, alignment }
  if (alignment === 'stretch' && g.count === null) next.count = DEFAULT_COUNT
  if (alignment !== 'stretch' && g.sectionSize === undefined) {
    const first = layoutGridSections(frame, g)[0]
    next.sectionSize = Math.max(1, Math.round(first ? first.end - first.start : 10))
  }
  return next
}

const gridName = (k: number, count: number) =>
  count > 1 ? `Layout guide ${k + 1}` : 'Layout guide'

export function LayoutGridSection(p: SectionProps) {
  const services = useServices()
  const [expanded, setExpanded] = useState<number | null>(null)
  /** A frame's size as drawn (read when an alignment changes, not while rendering). */
  const size = (n: CanvasNode) => {
    const m = measureNode(services.store, services.frames, n.id)
    return m ? { width: m.box.width, height: m.box.height } : frameSize(n)
  }
  const frames = p.nodes.filter((n) => n.type === 'frame')
  if (frames.length !== p.nodes.length) return null
  const fp = { ...p, nodes: frames }
  const list = shared(frames, (n) => n.layoutGrids ?? [])
  const items = list === 'mixed' ? [] : list
  const write =
    (build: (all: LayoutGrid[], n: CanvasNode) => LayoutGrid[]): Change =>
    (n) => {
      const next = build([...(n.layoutGrids ?? [])], n)
      return next.length === 0 ? { unset: ['layoutGrids'] } : { set: { layoutGrids: next } }
    }
  // Several frames edit as one undo step (open-pencil `eachTarget`).
  const commit = (change: Change) => void p.ed.commit(change, 'layout guide').catch(ignore)
  const full = frames.some((n) => (n.layoutGrids?.length ?? 0) >= MAX_LAYOUT_GRIDS)
  return (
    <Section
      title="Layout guide"
      collapsible={false}
      empty={items.length === 0 && list !== 'mixed'}
      add={{
        label: 'Add layout guide',
        // While the frames' guides differ, + replaces them all (open-pencil `add`).
        onAdd: () =>
          commit(write((all) => (list === 'mixed' ? [freshGrid()] : [...all, freshGrid()]))),
        disabled: p.disabled || full,
        ...(full ? { title: `Up to ${MAX_LAYOUT_GRIDS} layout guides` } : {}),
      }}
    >
      {list === 'mixed' ? (
        <p className={s.note}>
          The selected frames differ. Press + to give them all one layout guide.
        </p>
      ) : (
        items
          .map((grid, i) => ({ grid, i }))
          // Figma lists the newest guide first (open-pencil `rows … .reverse()`).
          .reverse()
          .map(({ grid, i }, k) => {
            const name = gridName(k, items.length)
            const at = (change: (g: LayoutGrid, n: CanvasNode) => LayoutGrid) =>
              write((all, n) => all.map((g, j) => (j === i ? change(g, n) : g)))
            const open = expanded === i
            const Icon =
              grid.pattern === 'columns'
                ? Columns3
                : grid.pattern === 'rows'
                  ? Rows3
                  : LayoutGridIcon
            return (
              <div key={i} className={s.item}>
                <div className={s.itemRow}>
                  <div className={s.gridHead}>
                    <IconButton
                      label={`${name} settings`}
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : i)}
                    >
                      <Icon size={16} aria-hidden />
                    </IconButton>
                    <Select
                      hideLabel
                      label={`${name} pattern`}
                      value={grid.pattern}
                      display={gridSummary(grid)}
                      disabled={p.disabled}
                      options={PATTERNS}
                      onChange={(v) =>
                        commit(at((g) => withPattern(g, v as LayoutGrid['pattern'])))
                      }
                    />
                  </div>
                  <IconButton
                    label={`Hide ${name.toLowerCase()}`}
                    aria-pressed={!grid.visible}
                    disabled={p.disabled}
                    onClick={() => commit(at((g) => ({ ...g, visible: !g.visible })))}
                  >
                    {grid.visible ? (
                      <Eye size={16} aria-hidden />
                    ) : (
                      <EyeOff size={16} aria-hidden />
                    )}
                  </IconButton>
                  <IconButton
                    label={`Remove ${name.toLowerCase()}`}
                    disabled={p.disabled}
                    onClick={() => {
                      setExpanded(null)
                      commit(write((all) => all.filter((_, j) => j !== i)))
                    }}
                  >
                    <Minus size={16} aria-hidden />
                  </IconButton>
                </div>
                {open ? (
                  <GridSettings
                    {...fp}
                    grid={grid}
                    index={i}
                    name={name}
                    at={at}
                    commit={commit}
                    size={size}
                  />
                ) : null}
              </div>
            )
          })
      )}
    </Section>
  )
}

function GridSettings({
  grid,
  index,
  name,
  at,
  commit,
  size,
  ...p
}: SectionProps & {
  grid: LayoutGrid
  index: number
  name: string
  at: (change: (g: LayoutGrid, n: CanvasNode) => LayoutGrid) => Change
  commit: (change: Change) => void
  size: (n: CanvasNode) => { width: number; height: number }
}) {
  const gridOf = (n: CanvasNode) => n.layoutGrids?.[index] ?? grid
  const num = (
    key: 'count' | 'sectionSize' | 'gutterSize' | 'offset',
    label: string,
    handle: ReactNode,
    opts: { min: number; max: number; precision?: number; disabled?: boolean; auto?: boolean },
  ) => (
    <Num
      {...p}
      disabled={p.disabled || !!opts.disabled}
      handle={handle}
      label={`${name} ${label.toLowerCase()}`}
      what="layout guide"
      min={opts.min}
      max={opts.max}
      precision={opts.precision ?? 2}
      {...(opts.auto ? { placeholder: 'Auto' } : {})}
      read={(n) => {
        const g = gridOf(n) as Record<string, unknown>
        if (opts.disabled) return null
        const v = g[key]
        return typeof v === 'number' ? v : null
      }}
      write={(n, v) => at((g) => ({ ...g, [key]: v }) as LayoutGrid)(n)}
      {...(key === 'count' && grid.pattern !== 'grid' && grid.alignment !== 'stretch'
        ? {
            // "Auto" fits as many as the frame holds (Figma; open-pencil placeholder "Auto").
            parseText: (text: string) =>
              /^\s*auto\s*$/i.test(text)
                ? { commit: () => commit(at((g) => ({ ...g, count: null }) as LayoutGrid)) }
                : null,
          }
        : {})}
    />
  )
  const colorField = (
    <FieldsRow columns={1}>
      <ColorField
        label={`${name} color`}
        color={grid.color}
        opacity={grid.opacity}
        disabled={p.disabled}
        onPreview={(v) => p.ed.preview(at((g) => withColor(g, v)))}
        onCancel={() => p.ed.cancel()}
        onCommit={(v) => commit(at((g) => withColor(g, v)))}
      />
    </FieldsRow>
  )
  if (grid.pattern === 'grid') {
    return (
      <>
        <FieldsRow>
          <Captioned caption="Size">
            {num('sectionSize', 'Size', <LayoutGridIcon size={14} aria-hidden />, {
              min: 1,
              max: 10_000,
            })}
          </Captioned>
        </FieldsRow>
        {colorField}
      </>
    )
  }
  const rows = grid.pattern === 'rows'
  const stretch = grid.alignment === 'stretch'
  return (
    <>
      <FieldsRow>
        <Captioned caption="Count">
          {num('count', 'Count', <Hash size={14} aria-hidden />, {
            min: 1,
            max: 1000,
            precision: 0,
            auto: true,
          })}
        </Captioned>
        <Select
          label="Type"
          value={grid.alignment}
          disabled={p.disabled}
          options={alignments(grid.pattern)}
          onChange={(v) =>
            commit(
              at((g, n) => (g.pattern === 'grid' ? g : withAlignment(g, v as Alignment, size(n)))),
            )
          }
        />
      </FieldsRow>
      <FieldsRow>
        <Captioned caption={rows ? 'Height' : 'Width'}>
          {num(
            'sectionSize',
            rows ? 'Height' : 'Width',
            rows ? (
              <MoveVertical size={14} aria-hidden />
            ) : (
              <MoveHorizontal size={14} aria-hidden />
            ),
            // Stretched sections fill the frame: the field is off and reads "Auto" (Figma).
            { min: 1, max: COORD_LIMIT, disabled: stretch, auto: true },
          )}
        </Captioned>
        <Captioned caption={stretch ? 'Margin' : 'Offset'}>
          {num(
            'offset',
            stretch ? 'Margin' : 'Offset',
            rows ? (
              <ArrowDownToLine size={14} aria-hidden />
            ) : (
              <ArrowRightToLine size={14} aria-hidden />
            ),
            { min: 0, max: COORD_LIMIT },
          )}
        </Captioned>
      </FieldsRow>
      <FieldsRow>
        <Captioned caption="Gutter">
          {num(
            'gutterSize',
            'Gutter',
            rows ? (
              <SeparatorHorizontal size={14} aria-hidden />
            ) : (
              <SeparatorVertical size={14} aria-hidden />
            ),
            { min: 0, max: COORD_LIMIT },
          )}
        </Captioned>
      </FieldsRow>
      {colorField}
    </>
  )
}

/** A solid colour with its opacity (open-pencil ColorInput + %); mixed parts stay as they were. */
function withColor(g: LayoutGrid, v: ColorFieldValue): LayoutGrid {
  return {
    ...g,
    ...(v.color === 'mixed' ? {} : { color: v.color }),
    ...(v.opacity === 'mixed' ? {} : { opacity: v.opacity }),
  }
}
