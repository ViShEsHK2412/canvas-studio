import type { CanvasNode, Paint, Stroke } from '@canvas/schema'
import {
  alphaOf,
  Button,
  ColorField,
  type ColorFieldValue,
  type ColorValue,
  hexOf,
  IconButton,
  Section,
  withAlpha,
} from '@canvas/ui'
import { SquareMousePointer } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDocVersion, useServices, useUi } from '../../state/app.ts'
import type { DocStore } from '../../state/docStore.ts'
import { fromLines, toLines } from '../../text/runs.ts'
import { announce } from '../announce.tsx'
import type { Change } from './edit.ts'
import type { SectionProps } from './fields.tsx'
import s from './inspector.module.css'

const ignore = () => {}

/*
 * Selection colours (Figma; open-pencil core/editor/selection/colors.ts + SelectionColorsSection;
 * Penpot menus/color_selection.cljs). Every visible solid fill and stroke colour of the selected
 * layers and everything inside them, most used first; editing one recolours every use of it in one
 * undo step. Gradients, effects and colours of hidden paints are left out (open-pencil). A text
 * range's own colour (`runs[].style.color`) counts too, as Figma lists mixed text colours (break
 * 2g L3).
 */

/** open-pencil's key: the colour as RGB plus its alpha in whole percent (paint opacity × colour alpha). */
export function colorKey(color: string, opacity = 1): string {
  return `${hexOf(color).toUpperCase()}|${Math.round(opacity * alphaOf(color) * 100)}`
}

interface Group {
  key: string
  /** The first use, as written (shown in the field). */
  color: string
  opacity: number
  count: number
}

type Solid = Extract<Paint, { type: 'solid' }>
const isSolid = (p: Paint): p is Solid => p.type === 'solid'

/** The visible solid colours of `nodes`, grouped and sorted (most used, then hex). */
export function collectColors(nodes: Iterable<CanvasNode>): Group[] {
  const groups = new Map<string, Group>()
  const add = (color: string, opacity = 1) => {
    const key = colorKey(color, opacity)
    const g = groups.get(key)
    if (g) g.count++
    else groups.set(key, { key, color, opacity, count: 1 })
  }
  for (const n of nodes) {
    if (n.type === 'page') continue
    for (const p of n.fills ?? []) if (isSolid(p) && p.visible !== false) add(p.color, p.opacity)
    for (const st of n.strokes ?? []) if (st.visible !== false) add(st.color, st.opacity)
    for (const r of n.text?.runs ?? []) if (r.length > 0 && r.style.color) add(r.style.color)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

/** The whole document's colours for the picker's "Document colors" row. */
export function documentColors(store: DocStore): ColorValue[] {
  return collectColors(store.doc.nodes.values()).map((g) => ({
    color: g.color,
    opacity: g.opacity,
  }))
}

/** True when the layer uses the colour `key` in a visible fill or stroke, or a text range. */
function usesColor(n: CanvasNode, key: string): boolean {
  return (
    [...(n.fills ?? []).filter(isSolid), ...(n.strokes ?? [])].some(
      (c) => c.visible !== false && colorKey(c.color, c.opacity) === key,
    ) || (n.text?.runs ?? []).some((r) => r.style.color && colorKey(r.style.color) === key)
  )
}

/** Replace every use of `key` in a layer's fills, strokes and text ranges; null when it has none. */
export function recolor(key: string, v: ColorFieldValue): Change {
  const apply = <T extends { color: string; opacity?: number }>(item: T): T =>
    colorKey(item.color, item.opacity) === key
      ? {
          ...item,
          ...(v.color === 'mixed' ? {} : { color: v.color }),
          ...(v.opacity === 'mixed' ? {} : { opacity: v.opacity }),
        }
      : item
  return (n) => {
    const fills = n.fills?.map((p) => (isSolid(p) && p.visible !== false ? apply(p) : p))
    const strokes = n.strokes?.map((st: Stroke) => (st.visible !== false ? apply(st) : st))
    const set: { fills?: Paint[]; strokes?: Stroke[]; text?: NonNullable<CanvasNode['text']> } = {}
    if (fills?.some((p, i) => p !== n.fills?.[i])) set.fills = fills
    if (strokes?.some((st, i) => st !== n.strokes?.[i])) set.strokes = strokes
    const text = n.text
    if (text?.runs.some((r) => r.style.color && colorKey(r.style.color) === key)) {
      // A run colour has no separate opacity: the field's opacity goes into the colour's alpha.
      const runs = text.runs.map((r) => {
        const was = r.style.color
        if (!was || colorKey(was) !== key) return r
        const base = v.color === 'mixed' ? was : v.color
        const alpha = v.opacity === 'mixed' ? alphaOf(was) : v.opacity * alphaOf(base)
        return { ...r, style: { ...r.style, color: withAlpha(base, alpha) } }
      })
      set.text = fromLines(toLines({ characters: text.characters, runs }), text.paragraphs)
    }
    return set.fills || set.strokes || set.text ? { set } : null
  }
}

/** Penpot color_selection.cljs: the first three, then "More colors" shows the rest. */
const FIRST = 3
/**
 * Break 2g L4: 334 colours mounted at once took 676 ms. "Show more" reveals them in steps of 50
 * (Figma lists the top colours and a count rather than every one at once).
 */
const STEP = 50

/**
 * open-pencil `selectionColorsShown`: only when it adds something the Fill and Stroke sections
 * don't show — a selected layer has children, or the selected layers' colours differ.
 */
function worthShowing(nodes: readonly CanvasNode[]) {
  if (nodes.some((n) => n.children.length > 0)) return true
  if (nodes.length < 2) return false
  const sig = (n: CanvasNode) => JSON.stringify([n.fills ?? [], n.strokes ?? []])
  return nodes.some((n) => sig(n) !== sig(nodes[0] as CanvasNode))
}

export function SelectionColorsSection(p: SectionProps) {
  const { store } = useServices()
  // Colours inside the selection change without the selected layers changing.
  const version = useDocVersion()
  const selection = p.nodes.map((n) => n.id).join(',')
  // How many rows show; a new selection starts again at the first three.
  const [shownFor, setShown] = useState({ selection, limit: FIRST })
  const limit = shownFor.selection === selection ? shownFor.limit : FIRST
  const list = useRef<HTMLDivElement>(null)
  // After "Show more", focus the first new row (WCAG 2.4.3: the button that had focus is gone).
  const focusRow = useRef<number | null>(null)
  // Break 2g L4: walk the subtree only when the document or selection changes, not every render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is the document's change signal.
  const { inside, groups } = useMemo(() => {
    const seen = new Set<string>()
    const inside: CanvasNode[] = []
    for (const n of p.nodes)
      for (const d of store.doc.subtree(n.id))
        if (!seen.has(d.id)) {
          seen.add(d.id)
          inside.push(d)
        }
    return { inside, groups: collectColors(inside) }
  }, [version, selection, store])
  // Penpot color_selection "select-only": the layers that use a colour.
  const usersOf = (key: string) => inside.filter((n) => usesColor(n, key)).map((n) => n.id)
  const byKey = new Map(groups.map((g) => [g.key, g]))
  useEffect(() => {
    const at = focusRow.current
    if (at === null) return
    focusRow.current = null
    const row = list.current?.children[at]
    row?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')?.focus()
  })
  /*
   * open-pencil: the list order is frozen while a colour is being edited, so the row being edited
   * never jumps or disappears under the picker. Rows keep their place for this selection; a row's
   * key follows its own edits; rows that vanish (undo, another edit) drop out, new ones go last.
   */
  const frozen = useRef<{ selection: string; keys: string[] }>({ selection: '', keys: [] })
  if (frozen.current.selection !== selection) {
    frozen.current = { selection, keys: groups.map((g) => g.key) }
  } else {
    // Two rows may briefly name one colour (an edit landed on another row's colour): both stay
    // until the selection changes, so the row under the picker never vanishes.
    const kept = frozen.current.keys.filter((k) => byKey.has(k))
    frozen.current.keys = [...kept, ...groups.map((g) => g.key).filter((k) => !kept.includes(k))]
  }
  const keys = frozen.current.keys
  if (keys.length === 0 || !worthShowing(p.nodes)) return null
  const shown = keys.slice(0, limit)
  const hidden = keys.length - shown.length
  const next = Math.min(STEP, hidden)
  const showMore = () => {
    const nextLimit = limit + next
    focusRow.current = limit
    setShown({ selection, limit: nextLimit })
    announce(`Showing ${Math.min(nextLimit, keys.length)} of ${keys.length} colors`)
  }
  // The row at `i` now stands for `key` (its own preview, commit or cancel).
  const follow = (i: number, key: string) => {
    frozen.current.keys[i] = key
  }
  return (
    <Section title="Selection colors" collapsible={false}>
      <div className={s.colors} ref={list}>
        {shown.map((key, i) => (
          <ColorRow
            // biome-ignore lint/suspicious/noArrayIndexKey: the slot is the identity — a row keeps its picker open while its own colour (and so its key) changes.
            key={`${selection}-${i}`}
            index={i}
            group={byKey.get(key) as Group}
            disabled={p.disabled}
            onPreview={(from, v, to) => {
              follow(i, to)
              p.ed.preview(recolor(from, v), undefined, true)
            }}
            onCancel={(from) => {
              follow(i, from)
              p.ed.cancel()
            }}
            onCommit={(from, v, to) => {
              follow(i, to)
              void p.ed.commit(recolor(from, v), 'selection color', undefined, true).catch(ignore)
            }}
            onSelect={() => {
              const ids = usersOf(key)
              if (ids.length) useUi.getState().setSelection(ids)
            }}
          />
        ))}
        {hidden > 0 ? (
          <Button variant="ghost" onClick={showMore}>
            {hidden === next
              ? `Show all ${keys.length} colors`
              : `Show ${next} more of ${hidden} colors`}
          </Button>
        ) : null}
      </div>
    </Section>
  )
}

function ColorRow({
  index,
  group,
  disabled,
  onPreview,
  onCancel,
  onCommit,
  onSelect,
}: {
  index: number
  group: Group
  disabled: boolean
  onPreview: (from: string, v: ColorFieldValue, to: string) => void
  onCancel: (from: string) => void
  onCommit: (from: string, v: ColorFieldValue, to: string) => void
  onSelect: () => void
}) {
  // The colour this row stood for when an edit began: previews replace it, not the preview.
  const origin = useRef<string | null>(null)
  const from = () => origin.current ?? group.key
  const target = (v: ColorFieldValue) =>
    colorKey(
      v.color === 'mixed' ? group.color : v.color,
      v.opacity === 'mixed' ? group.opacity : v.opacity,
    )
  return (
    <ColorField
      label={`Selection color ${index + 1}`}
      color={group.color}
      opacity={group.opacity}
      disabled={disabled}
      trailing={
        <IconButton
          label={`Select layers using selection color ${index + 1}`}
          title="Select the layers that use this color"
          onClick={onSelect}
        >
          <SquareMousePointer size={16} aria-hidden />
        </IconButton>
      }
      onPreview={(v) => {
        origin.current ??= group.key
        onPreview(from(), v, target(v))
      }}
      onCancel={() => {
        const start = from()
        origin.current = null
        onCancel(start)
      }}
      onCommit={(v) => {
        const start = from()
        origin.current = null
        onCommit(start, v, target(v))
      }}
    />
  )
}
