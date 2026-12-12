/**
 * Chords like `Mod+Shift+KeyZ`, matched on `event.code` (the physical key, so shortcuts stay put
 * on AZERTY, Dvorak, Cyrillic, …). `Mod` is Ctrl, or Cmd on a Mac keyboard. Modifiers must match
 * exactly: `Mod+KeyZ` does not fire on Ctrl+Shift+Z.
 *
 * Why not tinykeys: it matches `event.key` as well as `event.code` (layout-dependent false hits),
 * maps `$mod` to Meta only on macOS (we accept Ctrl or Cmd everywhere), and our real rules (typing
 * targets, shortcut surface, key repeat) would still sit in every handler. This is the 40 lines
 * we actually need, and it is a pure function we can test.
 */

export type KeyEventLike = Pick<
  KeyboardEvent,
  'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'target'
>

export interface Chord {
  code: string
  mod: boolean
  shift: boolean
  alt: boolean
}

export function parseChord(text: string): Chord {
  const parts = text.split('+')
  const code = parts.pop() ?? ''
  const chord = { code, mod: false, shift: false, alt: false }
  for (const part of parts) {
    if (part === 'Mod') chord.mod = true
    else if (part === 'Shift') chord.shift = true
    else if (part === 'Alt') chord.alt = true
    else throw new Error(`unknown modifier ${part} in ${text}`)
  }
  return chord
}

export function chordMatches(chord: Chord, e: KeyEventLike): boolean {
  return (
    e.code === chord.code &&
    (e.ctrlKey || e.metaKey) === chord.mod &&
    e.shiftKey === chord.shift &&
    e.altKey === chord.alt
  )
}

const KEY_NAMES: Record<string, string> = {
  Escape: 'Esc',
  Delete: 'Del',
  Backspace: 'Backspace',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Space: 'Space',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Slash: '/',
  Backslash: '\\',
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Quote: "'",
}

/** Key caps for display: `Mod+Shift+KeyZ` → ["Ctrl", "Shift", "Z"]; `Shift+Slash` → ["?"]. */
export function chordKeys(text: string): string[] {
  const { code, mod, shift, alt } = parseChord(text)
  const keys: string[] = []
  if (mod) keys.push('Ctrl')
  if (alt) keys.push('Alt')
  if (shift && code === 'Slash') return [...keys, '?']
  // Figma writes the font size keys as the shifted characters: Ctrl Shift > / <.
  if (shift && code === 'Period') return [...keys, 'Shift', '>']
  if (shift && code === 'Comma') return [...keys, 'Shift', '<']
  if (shift) keys.push('Shift')
  keys.push(KEY_NAMES[code] ?? code.replace(/^(Key|Digit|Numpad)/, ''))
  return keys
}

const NON_TEXT_INPUTS = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
])

type TargetLike = {
  tagName?: unknown
  isContentEditable?: boolean
  type?: string
  closest?: (selector: string) => unknown
} | null

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as TargetLike
  if (!el || typeof el.tagName !== 'string') return false
  if (el.isContentEditable) return true
  const tag = el.tagName.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has(el.type ?? 'text')
}

/**
 * Single-key shortcuts (F, Delete) fire only when focus is on the page itself or inside the canvas
 * (WCAG 2.1.4): never while a button, list or panel control has focus.
 */
export function isShortcutSurface(target: EventTarget | null): boolean {
  const el = target as TargetLike
  if (!el || typeof el.tagName !== 'string') return true
  const tag = el.tagName.toUpperCase()
  if (tag === 'BODY' || tag === 'HTML') return true
  return !!el.closest?.('[data-shortcut-scope]')
}

/** Focus is on the canvas viewport (not the page body or a panel). */
export function inCanvas(target: EventTarget | null): boolean {
  const el = target as TargetLike
  return !!el?.closest?.('[aria-roledescription="canvas"]')
}

/** Focus is inside an open dialog: the dialog owns the keyboard. */
export function inDialog(target: EventTarget | null): boolean {
  const el = target as TargetLike
  return typeof el?.closest === 'function' && !!el.closest('dialog[open]')
}
