import { z } from 'zod'
import { CanvasNode, NodeId, RunStyle, TextContent, TextRun } from './node.ts'

/**
 * Bump when the on-disk shape changes, and add a migration below.
 * 1: 2f and earlier, text run styles were any `Record<string, string | number>`.
 * 2: 2g, run styles are the strict `RunStyle` (family, size, weight, italic, letterSpacing,
 *    decoration, color).
 */
export const FORMAT_VERSION = 3

export const CanvasFile = z.strictObject({
  formatVersion: z.literal(FORMAT_VERSION),
  /** Page nodes in order; each page's `children` lists its frame ids in order. */
  pages: z.array(CanvasNode).min(1),
})
export type CanvasFile = z.infer<typeof CanvasFile>

export const FrameFile = z.strictObject({
  formatVersion: z.literal(FORMAT_VERSION),
  frameId: NodeId,
  /** The frame node first, then its descendants. */
  nodes: z.array(CanvasNode).min(1),
})
export type FrameFile = z.infer<typeof FrameFile>

type Migration = (data: Record<string, unknown>) => Record<string, unknown>

/** migrations[n] upgrades a file from version n to n + 1. */
const migrations: Record<number, Migration> = {
  // v1 → v2: free-form run styles → RunStyle. Canvas files hold only pages, so only frame files'
  // nodes change.
  1: (data) => (Array.isArray(data.nodes) ? { ...data, nodes: data.nodes.map(upgradeNode) } : data),
  // v2 → v3: only additions (auto layout around / evenly / reverse, and later text lists, links,
  // OpenType, guides, layout grids). The bump makes an older app say "update the app" instead of
  // rejecting unknown keys as a damaged file (research 21 §5).
  2: (data) => data,
}

type Loose = Record<string, unknown>
const isObject = (v: unknown): v is Loose =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function upgradeNode(node: unknown): unknown {
  if (!isObject(node) || !isObject(node.text)) return node
  const font = isObject(node.font) ? node.font : {}
  const size = typeof font.size === 'number' ? font.size : undefined
  return { ...node, text: upgradeTextRuns(node.text, size) }
}

/**
 * Upgrade a text content's runs written before 2g. Each style's keys are mapped to RunStyle
 * (CSS-style names such as `fontWeight` and RunStyle names are both accepted), values that don't
 * fit RunStyle are dropped, and runs left with no style are removed (the node's font styles that
 * text anyway). Used by the v1 → v2 file migration and by journal replay, which has no version.
 */
export function upgradeTextRuns(text: unknown, nodeFontSize?: number): unknown {
  if (!isObject(text) || !Array.isArray(text.runs)) return text
  const runs: unknown[] = []
  for (const run of text.runs) {
    if (!isObject(run)) continue
    if (!isObject(run.style)) {
      runs.push(run)
      continue
    }
    const style = upgradeRunStyle(run.style, nodeFontSize)
    if (Object.keys(style).length > 0) runs.push({ ...run, style })
  }
  return { ...text, runs }
}

const num = (v: unknown): number | undefined => {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return undefined
  const n = Number.parseFloat(v)
  return Number.isFinite(n) ? n : undefined
}

const WEIGHT_WORDS: Record<string, number> = { normal: 400, bold: 700, lighter: 300, bolder: 700 }

/** Map one old run style to RunStyle; anything that doesn't validate is left out. */
export function upgradeRunStyle(old: Loose, nodeFontSize?: number): RunStyle {
  const pick = (...keys: string[]) => keys.map((k) => old[k]).find((v) => v !== undefined)
  const draft: Loose = {}
  const family = pick('family', 'fontFamily')
  if (typeof family === 'string') draft.family = family.trim()
  const size = num(pick('size', 'fontSize'))
  if (size !== undefined) draft.size = size
  const weight = pick('weight', 'fontWeight')
  draft.weight =
    typeof weight === 'string' && weight in WEIGHT_WORDS ? WEIGHT_WORDS[weight] : num(weight)
  const italic = pick('italic', 'fontStyle')
  if (typeof italic === 'boolean') draft.italic = italic
  else if (typeof italic === 'string') draft.italic = italic === 'italic' || italic === 'oblique'
  const spacing = pick('letterSpacing')
  if (typeof spacing === 'number') draft.letterSpacing = spacing
  else if (typeof spacing === 'string') {
    // RunStyle letter spacing is em. A px value is divided by the run's (or node's) size.
    const n = num(spacing)
    const px = spacing.trim().endsWith('px')
    const base = size ?? nodeFontSize ?? 16
    if (n !== undefined) draft.letterSpacing = px ? n / base : n
  }
  const decoration = pick('decoration', 'textDecoration', 'textDecorationLine')
  if (typeof decoration === 'string') {
    draft.decoration = decoration === 'line-through' ? 'strike' : decoration
  }
  const color = pick('color', 'fill')
  if (typeof color === 'string') draft.color = color.trim()

  const out: Loose = {}
  for (const [key, value] of Object.entries(draft)) {
    if (value === undefined) continue
    const field = RunStyle.shape[key as keyof typeof RunStyle.shape]
    if (field?.safeParse(value).success) out[key] = value
  }
  return out as RunStyle
}

/**
 * Second line of defence when loading a frame: a text run that still doesn't validate (written
 * by hand or by an agent) is dropped with a warning, so one bad run can't cost the whole frame.
 * Returns the repaired file data and one warning per dropped run.
 */
export function dropInvalidRuns(data: Loose): { data: Loose; dropped: string[] } {
  const dropped: string[] = []
  if (!Array.isArray(data.nodes)) return { data, dropped }
  const nodes = data.nodes.map((node) => {
    if (!isObject(node) || !isObject(node.text)) return node
    let text = node.text
    if (Array.isArray(text.runs)) {
      const runs = text.runs.filter((run, i) => {
        const ok = TextRun.safeParse(run).success
        if (!ok) dropped.push(`node ${String(node.id)}: dropped text run ${i} (invalid style)`)
        return ok
      })
      if (runs.length !== text.runs.length) text = { ...text, runs }
    }
    // Bad list state (hand-edited, or more entries than paragraphs) costs the lists, not the frame.
    if (text.paragraphs !== undefined && typeof text.characters === 'string') {
      const probe = { characters: text.characters, paragraphs: text.paragraphs }
      if (!TextContent.safeParse(probe).success) {
        dropped.push(`node ${String(node.id)}: dropped list styles (invalid paragraphs)`)
        const { paragraphs: _, ...rest } = text
        text = rest
      }
    }
    return text === node.text ? node : { ...node, text }
  })
  return { data: { ...data, nodes }, dropped }
}

export class FormatError extends Error {
  override name = 'FormatError'
}

/** Upgrade a parsed file object to FORMAT_VERSION. Refuses files from a newer app. */
export function migrate(data: unknown): Record<string, unknown> {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new FormatError('file is not a JSON object')
  }
  let current = data as Record<string, unknown>
  let version = current.formatVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new FormatError('missing or invalid formatVersion')
  }
  if (version > FORMAT_VERSION) {
    throw new FormatError(
      `file uses formatVersion ${version}, this app supports up to ${FORMAT_VERSION}; update the app`,
    )
  }
  while (version < FORMAT_VERSION) {
    const step = migrations[version]
    if (!step) throw new FormatError(`no migration from formatVersion ${version}`)
    current = { ...step(current), formatVersion: version + 1 }
    version += 1
  }
  return current
}

/** JSON with sorted object keys and 2-space indent, so files diff cleanly in git. */
export function stableStringify(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[key]
      if (v !== undefined) out[key] = sortKeys(v)
    }
    return out
  }
  return value
}
