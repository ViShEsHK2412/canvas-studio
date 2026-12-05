import type { CanvasNode, NodeProps, PropKey } from '@canvas/schema'
import type { SectionReset } from '@canvas/ui'
import { useRef } from 'react'
import { fromLines, type TextContent, type TextRun, toLines } from '../../text/runs.ts'
import type { Editor } from './edit.ts'

/*
 * Reset per section (Scootch `Heading` `onReset` + `SECTION_PROPS`): each section owns a set of
 * props; once any of them differs from how the layers were when they were selected, the section
 * header shows Reset, which puts just those props back in one undo step.
 */

/** Which props each section edits, by the section's title. */
export const SECTION_PROPS: Record<string, readonly PropKey[]> = {
  // Flip (Shift+H / Shift+V) rewrites x, y and rotation too, so its flags reset with them
  // (break 2g M6: otherwise Reset leaves the layer mirrored and turned the old way).
  Position: ['x', 'y', 'rotation', 'constraints', 'position', 'flipX', 'flipY'],
  Size: ['width', 'height'],
  'Auto layout': ['layout', 'clip'],
  Appearance: ['opacity', 'blend', 'radius', 'cornerSmoothing'],
  Fill: ['fills'],
  Stroke: ['strokes'],
  Effects: ['effects'],
  Typography: ['font'],
  Image: ['image'],
  Layer: ['tag', 'hidden', 'locked'],
}

/**
 * The per-range styles a section also owns (break 2g M6). A layer-wide panel edit clears the
 * edited key from every run (`textStyle.ts` `wholeLayer`), so Typography's reset must bring back
 * the type keys of the runs and Fill's reset their colours. Only while the characters are
 * unchanged: a reset never undoes typing.
 */
type RunPart = 'type' | 'color'
const SECTION_RUNS: Record<string, RunPart> = { Typography: 'type', Fill: 'color' }

/** The part of each run a section owns; runs left with no style are dropped. */
function runPart(runs: readonly TextRun[], part: RunPart): TextRun[] {
  const out: TextRun[] = []
  for (const r of runs) {
    const { color, ...type } = r.style
    const style = part === 'color' ? (color === undefined ? {} : { color }) : type
    if (Object.values(style).some((v) => v !== undefined)) out.push({ ...r, style })
  }
  return out
}

export function runsDiffer(now: CanvasNode, was: CanvasNode, part: RunPart): boolean {
  const a = now.text
  const b = was.text
  if (!a || !b || a.characters !== b.characters || a.runs === b.runs) return false
  return !same(runPart(a.runs, part), runPart(b.runs, part))
}

/** `now`'s text with `part` of every run taken from `was` (same characters). */
export function restoreRuns(now: TextContent, was: TextContent, part: RunPart): TextContent {
  const other: RunPart = part === 'type' ? 'color' : 'type'
  // The two parts use different keys, so toLines' "later run wins per key" just unions them.
  const runs = [...runPart(now.runs, other), ...runPart(was.runs, part)]
  return fromLines(toLines({ characters: now.characters, runs }), now.paragraphs)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The reset lookup for the panel. The baseline is the selected layers as they were the first time
 * this selection was shown; a new selection takes a new baseline.
 */
export function useSectionReset(nodes: readonly CanvasNode[], ed: Editor) {
  const key = nodes.map((n) => n.id).join(',')
  const baseline = useRef<{ key: string; nodes: Map<string, CanvasNode> }>({
    key: '',
    nodes: new Map(),
  })
  if (baseline.current.key !== key)
    baseline.current = { key, nodes: new Map(nodes.map((n) => [n.id, n])) }
  const base = baseline.current.nodes
  return (title: string): SectionReset | null => {
    const props = SECTION_PROPS[title]
    if (!props) return null
    const part = SECTION_RUNS[title]
    const changed = nodes.some((n) => {
      const was = base.get(n.id)
      if (!was) return false
      return props.some((k) => !same(n[k], was[k])) || (!!part && runsDiffer(n, was, part))
    })
    if (!changed) return null
    return {
      onReset: () =>
        void ed
          .commit((n) => {
            const was = base.get(n.id)
            if (!was) return null
            const set: Partial<NodeProps> = {}
            const unset: PropKey[] = []
            for (const k of props) {
              if (same(n[k], was[k])) continue
              if (was[k] === undefined) unset.push(k)
              else (set as Record<string, unknown>)[k] = was[k]
            }
            if (part && n.text && was.text && runsDiffer(n, was, part)) {
              set.text = restoreRuns(n.text, was.text, part)
            }
            return { set, unset }
          }, title.toLowerCase())
          .catch(() => {}),
    }
  }
}
