import { useSyncExternalStore } from 'react'

/**
 * The fonts installed on this computer (the user chose installed fonts only: no web catalogue).
 *
 * - Families and their styles come from Chrome's Local Font Access API (`queryLocalFonts`), the
 *   source Figma's desktop font helper and Penpot's local fonts give. Each family's weights come
 *   from its style names ("SemiBold Italic" → 600), so the Weight menu lists only weights the font
 *   has (Figma lists a family's own styles).
 * - Without that permission, `isInstalled` measures text in the family against two fallbacks (the
 *   classic width test), so the picker still hides common fonts you don't have and can warn when
 *   a layer's font is missing (Figma's missing-font warning).
 * - Recent fonts: the last few you picked (Figma and Penpot both list them first). Kept per
 *   browser in localStorage: a convenience, never document state.
 */

/** The schema's family rule (Font.family): letters and digits in any script, spaces, , ' " - _. */
export const FAMILY = /^[\p{L}\p{M}\p{N}_\s,'"-]{1,120}$/u

/** CSS generic families: always available, never "missing". */
export const GENERIC_FAMILIES = ['system-ui', 'sans-serif', 'serif', 'monospace'] as const
const GENERIC = new Set<string>([...GENERIC_FAMILIES, 'cursive', 'fantasy', 'ui-sans-serif'])

/** Common families, listed (when installed) before font access is allowed. */
export const COMMON_FAMILIES = [
  'Arial',
  'Calibri',
  'Cambria',
  'Consolas',
  'Courier New',
  'Georgia',
  'Helvetica',
  'Helvetica Neue',
  'Inter',
  'Roboto',
  'Segoe UI',
  'SF Pro Display',
  'SF Pro Text',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
] as const

/**
 * Local families the schema can't store (vendor names with `.`, `&`, `+`, `(` or `@`, such as
 * "Font Awesome 6 Free (Solid)" or `@`-prefixed vertical CJK faces) are left out (break 2g L7).
 */
export function usableFamilies(families: Iterable<string>): string[] {
  return [...new Set(families)].filter((f) => FAMILY.test(f)).sort((a, b) => a.localeCompare(b))
}

/**
 * A style name's weight, by the OpenType / CSS Fonts weight names. Checked longest first, so
 * "ExtraBold" isn't read as "Bold". Unknown names are Regular.
 */
export function weightOfStyle(style: string): number {
  const s = style.toLowerCase().replace(/[\s_-]+/g, '')
  if (/(extra|ultra)black/.test(s)) return 900
  if (/black|heavy/.test(s)) return 900
  if (/(extra|ultra)bold/.test(s)) return 800
  if (/(semi|demi)bold/.test(s)) return 600
  if (/bold/.test(s)) return 700
  if (/medium/.test(s)) return 500
  if (/(extra|ultra)light/.test(s)) return 200
  if (/thin|hairline/.test(s)) return 100
  if (/light/.test(s)) return 300
  return 400
}

interface FontData {
  family: string
  style: string
}

/** Families (usable ones, sorted) and each family's weights, from the API's face list. */
export function indexFonts(faces: readonly FontData[]): {
  families: string[]
  weights: Map<string, number[]>
} {
  const byFamily = new Map<string, Set<number>>()
  for (const face of faces) {
    if (!FAMILY.test(face.family)) continue
    const set = byFamily.get(face.family) ?? new Set<number>()
    set.add(weightOfStyle(face.style))
    byFamily.set(face.family, set)
  }
  const weights = new Map<string, number[]>()
  for (const [family, set] of byFamily)
    weights.set(
      family,
      [...set].sort((a, b) => a - b),
    )
  return { families: usableFamilies(byFamily.keys()), weights }
}

export type LocalStatus = 'idle' | 'loading' | 'ready' | 'denied' | 'unsupported'

export interface LocalFonts {
  status: LocalStatus
  families: readonly string[]
  /** Lower-cased family → its weights. */
  weights: ReadonlyMap<string, readonly number[]>
}

type QueryLocalFonts = () => Promise<FontData[]>
const query = (): QueryLocalFonts | undefined =>
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts?.bind(window)

let local: LocalFonts = {
  status: query() ? 'idle' : 'unsupported',
  families: [],
  weights: new Map(),
}
const listeners = new Set<() => void>()
const emit = (next: LocalFonts) => {
  local = next
  for (const l of listeners) l()
}

/**
 * Ask for the installed fonts. Chrome shows its permission prompt the first time, so call it from
 * a click or key press (opening the font list). Once granted, later calls are silent.
 */
export function loadLocalFonts(): Promise<void> {
  const q = query()
  if (!q || local.status === 'ready' || local.status === 'loading') return Promise.resolve()
  emit({ ...local, status: 'loading' })
  return q()
    .then((faces) => {
      const { families, weights } = indexFonts(faces)
      const lower = new Map<string, number[]>()
      for (const [f, w] of weights) lower.set(f.toLowerCase(), w)
      installed.clear()
      emit({ status: 'ready', families, weights: lower })
    })
    .catch(async () => {
      // Refused without a real click, or the prompt was dismissed: 'idle' keeps the "Show all
      // installed fonts" button; only a blocked permission says so.
      const state = await navigator.permissions
        ?.query({ name: 'local-fonts' as PermissionName })
        .then((p) => p.state)
        .catch(() => 'prompt')
      emit({ ...local, status: state === 'denied' ? 'denied' : 'idle' })
    })
}

// Already allowed in an earlier visit: load now, without a prompt, so weights are right at once.
if (typeof navigator !== 'undefined' && query()) {
  void navigator.permissions
    ?.query({ name: 'local-fonts' as PermissionName })
    .then((p) => {
      if (p.state === 'granted') void loadLocalFonts()
    })
    .catch(() => {})
}

/** The installed fonts as known right now (for key handlers outside React). */
export const localFonts = (): LocalFonts => local

export function useLocalFonts(): LocalFonts {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => local,
  )
}

/** The weights `family` has on this computer, or null when unknown (no font access, generic). */
export function weightsOf(fonts: LocalFonts, family: string): readonly number[] | null {
  if (fonts.status !== 'ready' || !family) return null
  return fonts.weights.get(family.toLowerCase()) ?? null
}

/** The first family of a CSS stack, unquoted ("'Inter', sans-serif" → Inter). */
export function primaryFamily(family: string): string {
  return (family.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '')
}

const installed = new Map<string, boolean>()
let measure: CanvasRenderingContext2D | null | undefined

/** Text width in `family` falling back to `fallback` (equal to the fallback's = not installed). */
function width(ctx: CanvasRenderingContext2D, font: string): number {
  ctx.font = font
  return ctx.measureText('mmmmmmmmmmlli1WQ@#ÅÉgjy').width
}

/**
 * Is `family` (or a stack's first family) available here? Generic families always are. With font
 * access, the installed list decides; otherwise the width test does (cached).
 */
export function isInstalled(family: string, fonts: LocalFonts = local): boolean {
  const name = primaryFamily(family)
  if (!name || GENERIC.has(name.toLowerCase())) return true
  if (fonts.status === 'ready') return fonts.weights.has(name.toLowerCase())
  const key = name.toLowerCase()
  const known = installed.get(key)
  if (known !== undefined) return known
  if (measure === undefined) {
    measure =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  }
  if (!measure) return true
  const ctx = measure
  const found = ['monospace', 'serif'].some(
    (fallback) => width(ctx, `72px "${name}", ${fallback}`) !== width(ctx, `72px ${fallback}`),
  )
  installed.set(key, found)
  return found
}

const RECENT_KEY = 'canvas-studio:recent-fonts'
const RECENT_MAX = 6

export function recentFonts(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(list)
      ? list
          .filter((f): f is string => typeof f === 'string' && FAMILY.test(f))
          .slice(0, RECENT_MAX)
      : []
  } catch {
    return []
  }
}

export function addRecentFont(family: string): void {
  if (!family || !FAMILY.test(family)) return
  const next = [family, ...recentFonts().filter((f) => f.toLowerCase() !== family.toLowerCase())]
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_MAX)))
  } catch {
    // Private window or blocked storage: recents just don't persist.
  }
}
