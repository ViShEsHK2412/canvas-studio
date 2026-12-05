import type { CanvasNode, Font, NodeProps } from '@canvas/schema'
import { DEFAULT_SIZE, sizeKeyDelta, stepSize } from './fontSize.ts'
import type { RunStyle, StylePatch } from './runs.ts'

/**
 * Figma's text keys (research 19 §Text), as pure steps shared by typing (text/textEdit.ts) and by
 * selected text layers (ui/textKeys.ts):
 *
 * | Keys                     | Step                                                         |
 * |--------------------------|--------------------------------------------------------------|
 * | Ctrl+Shift+> / <         | font size ±1 (also Ctrl+= / Ctrl+- while typing; fontSize.ts) |
 * | Ctrl+Alt+> / <           | font weight: next heavier / lighter weight the font has      |
 * | Alt+Shift+> / <          | line height ±1px (Auto starts from 1.2 × size)               |
 * | Alt+> / <                | letter spacing ±1% (0.01em)                                  |
 * | Ctrl+Alt+L / T / R / J   | align left / center / right / justify                        |
 *
 * `>` and `<` are the Period and Comma keys, with or without Shift. AltGr (Ctrl+Alt on many
 * Windows layouts) types characters, so a press reporting AltGraph is never a shortcut.
 */

export type Align = 'left' | 'center' | 'right' | 'justify'

export type TextKey =
  | { kind: 'size'; delta: number }
  | { kind: 'weight'; dir: 1 | -1 }
  | { kind: 'lineHeight'; dir: 1 | -1 }
  | { kind: 'letterSpacing'; dir: 1 | -1 }
  | { kind: 'align'; value: Align }

type KeyLike = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> & {
  getModifierState?: (key: string) => boolean
}

const ALIGN_KEYS: Record<string, Align> = {
  KeyL: 'left',
  KeyT: 'center',
  KeyR: 'right',
  KeyJ: 'justify',
}

/** The text key a press asks for, or null. `typing`: Ctrl+= / Ctrl+- also size (fontSize.ts). */
export function textKeyOf(e: KeyLike, typing: boolean): TextKey | null {
  if (e.getModifierState?.('AltGraph')) return null
  const delta = sizeKeyDelta(e, typing)
  if (delta) return { kind: 'size', delta }
  const mod = e.ctrlKey || e.metaKey
  const dir = e.code === 'Period' ? 1 : e.code === 'Comma' ? -1 : 0
  if (!e.altKey) return null
  if (mod && dir) return { kind: 'weight', dir }
  if (mod && !e.shiftKey && ALIGN_KEYS[e.code])
    return { kind: 'align', value: ALIGN_KEYS[e.code] as Align }
  if (!mod && dir) return e.shiftKey ? { kind: 'lineHeight', dir } : { kind: 'letterSpacing', dir }
  return null
}

/** Is it a key for characters (true) or for the whole paragraph (line height, align)? */
export const isRunKey = (key: TextKey) =>
  key.kind === 'size' || key.kind === 'weight' || key.kind === 'letterSpacing'

export const ALL_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const

/** The next weight in `dir` among `available` (the font's own, or all nine); stays put at the end. */
export function stepWeight(
  from: number,
  dir: 1 | -1,
  available?: readonly number[] | null,
): number {
  const list = available?.length ? [...available].sort((a, b) => a - b) : [...ALL_WEIGHTS]
  const next = dir > 0 ? list.find((w) => w > from) : [...list].reverse().find((w) => w < from)
  return next ?? from
}

/** Letter spacing in em, ±0.01 (1%), kept inside the schema's −1…5. */
export function stepLetterSpacing(from: number | undefined, dir: 1 | -1): number {
  const next = Math.round(((from ?? 0) + dir * 0.01) * 10000) / 10000
  return Math.min(5, Math.max(-1, next))
}

/**
 * Line height ±1px. Values up to 4 are multipliers (codec css.ts), so a multiplier or Auto (≈1.2)
 * becomes pixels first; the result stays above 4 so it keeps meaning pixels.
 */
export function stepLineHeight(from: number | undefined, size: number, dir: 1 | -1): number {
  const px =
    from === undefined ? Math.round(size * 1.2) : from <= 4 ? Math.round(size * from) : from
  return Math.min(1000, Math.max(5, Math.round(px) + dir))
}

/** What a run key does to one style (a run's, laid over the layer's font). */
export function runPatch(
  key: TextKey,
  style: RunStyle | null,
  base: Font,
  weights?: readonly number[] | null,
): StylePatch {
  const value = <K extends keyof RunStyle & keyof Font>(k: K) => style?.[k] ?? base[k]
  switch (key.kind) {
    case 'size':
      return { size: stepSize(value('size') ?? DEFAULT_SIZE, key.delta) }
    case 'weight':
      return { weight: stepWeight(value('weight') ?? 400, key.dir, weights) }
    case 'letterSpacing':
      return { letterSpacing: stepLetterSpacing(value('letterSpacing'), key.dir) }
    default:
      return {}
  }
}

/**
 * The layer-wide change for a key on a text layer outside typing. Run keys move the layer's value
 * and every run that sets its own (Figma moves mixed sizes and weights together). Null for other
 * layers or when nothing would change.
 */
export function textKeyChange(
  n: CanvasNode,
  key: TextKey,
  weights?: readonly number[] | null,
): { set: Partial<NodeProps> } | null {
  if (n.type !== 'text') return null
  const font: Font = n.font ?? {}
  const set: Partial<NodeProps> = {}
  if (key.kind === 'align') {
    if ((font.align ?? 'left') === key.value) return null
    set.font = key.value === 'left' ? withoutKey(font, 'align') : { ...font, align: key.value }
    return { set }
  }
  if (key.kind === 'lineHeight') {
    set.font = {
      ...font,
      lineHeight: stepLineHeight(font.lineHeight, font.size ?? DEFAULT_SIZE, key.dir),
    }
    return set.font.lineHeight === font.lineHeight ? null : { set }
  }
  const nextFont = { ...font, ...runPatch(key, null, font, weights) } as Font
  let changed = JSON.stringify(nextFont) !== JSON.stringify(font)
  set.font = nextFont
  const field = key.kind === 'letterSpacing' ? 'letterSpacing' : key.kind
  const text = n.text
  if (text?.runs.some((r) => r.style[field] !== undefined)) {
    set.text = {
      ...text,
      runs: text.runs.map((r) => {
        if (r.style[field] === undefined) return r
        const style = { ...r.style, ...runPatch(key, r.style, font, weights) } as RunStyle
        if (style[field] !== r.style[field]) changed = true
        return { ...r, style }
      }),
    }
  }
  return changed ? { set } : null
}

function withoutKey(font: Font, key: keyof Font): Font {
  const next = { ...font }
  delete next[key]
  return next
}
