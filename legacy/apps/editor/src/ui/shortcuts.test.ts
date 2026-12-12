import { describe, expect, it } from 'vitest'
import { useUi } from '../state/app.ts'
import { matchesFilter } from './ShortcutsDialog.tsx'
import { COMMANDS, matchShortcut, notePointerFocus, toggleHand } from './shortcuts.ts'

const key = (code: string, target: EventTarget | null, extra: Partial<KeyboardEvent> = {}) =>
  matchShortcut({
    code,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    target,
    ...extra,
  })

/** A panel control: not the canvas, not a typing target. */
const control = () => {
  const el = {
    tagName: 'BUTTON',
    closest: (selector: string) => (selector.includes('button') ? el : null),
    contains: (other: unknown) => other === el,
  }
  return el as unknown as EventTarget
}

describe('canvas keys after a pointer edit in a panel (tldraw)', () => {
  it('work while a clicked button keeps focus, except the keys the button uses', () => {
    const button = control()
    notePointerFocus(button)
    expect(key('KeyR', button)).toBe('tool.rect')
    expect(key('Delete', button)).toBe('delete')
    expect(key('Enter', button)).toBeNull()
    expect(key('ArrowLeft', button)).toBeNull()
  })
  it('stay off for a control the keyboard focused (WCAG 2.1.4)', () => {
    const button = control()
    notePointerFocus(null)
    expect(key('KeyR', button)).toBeNull()
    notePointerFocus(control()) // a different control was pressed
    expect(key('KeyR', button)).toBeNull()
  })
})

describe('tool lock and plain paste', () => {
  it('Q toggles the lock; Ctrl+Shift+V is paste as plain text', () => {
    expect(key('KeyQ', null)).toBe('tool.lock')
    expect(key('KeyV', null, { ctrlKey: true, shiftKey: true })).toBe('pastePlain')
  })
})

describe('shortcut sheet filter', () => {
  const command = (id: string) => COMMANDS.find((c) => c.id === id) as (typeof COMMANDS)[number]
  it('matches the name or the keys, every word', () => {
    expect(matchesFilter(command('duplicate'), 'dup')).toBe(true)
    expect(matchesFilter(command('duplicate'), 'ctrl d')).toBe(true)
    expect(matchesFilter(command('duplicate'), 'Ctrl+D')).toBe(true)
    expect(matchesFilter(command('duplicate'), 'ctrl z')).toBe(false)
    expect(matchesFilter(command('undo'), 'ctrl d')).toBe(false)
    expect(matchesFilter(command('undo'), 'ctrl')).toBe(true)
    expect(matchesFilter(command('undo'), '')).toBe(true)
  })
})

describe('Phase 2g keys (Figma)', () => {
  it('z-order, frame / group / ungroup, flip, hide / lock, copy / paste properties, palette', () => {
    const ctrl = { ctrlKey: true }
    expect(key('BracketRight', null, ctrl)).toBe('bringForward')
    expect(key('BracketRight', null, { ctrlKey: true, altKey: true })).toBe('bringToFront')
    expect(key('BracketLeft', null, ctrl)).toBe('sendBackward')
    expect(key('BracketLeft', null, { ctrlKey: true, altKey: true })).toBe('sendToBack')
    expect(key('KeyG', null, { ctrlKey: true, altKey: true })).toBe('frameSelection')
    expect(key('KeyG', null, ctrl)).toBe('group')
    expect(key('KeyG', null, { ctrlKey: true, shiftKey: true })).toBe('ungroup')
    expect(key('KeyH', null, { shiftKey: true })).toBe('flipHorizontal')
    expect(key('KeyV', null, { shiftKey: true })).toBe('flipVertical')
    expect(key('KeyH', null)).toBe('tool.hand')
    expect(key('KeyH', null, { ctrlKey: true, shiftKey: true })).toBe('toggleHidden')
    expect(key('KeyL', null, { ctrlKey: true, shiftKey: true })).toBe('toggleLocked')
    expect(key('KeyV', null, { ctrlKey: true, altKey: true })).toBe('pasteProperties')
    expect(key('KeyK', null, ctrl)).toBe('palette')
  })
  it('no two commands share a chord', () => {
    const seen = new Map<string, string>()
    for (const c of COMMANDS)
      for (const k of c.keys) {
        expect(seen.get(k), `${k} is used by ${seen.get(k)} and ${c.id}`).toBeUndefined()
        seen.set(k, c.id)
      }
  })
})

describe('hand tool (Excalidraw)', () => {
  it('H again goes back to the tool used before the hand', () => {
    useUi.getState().setTool('rect')
    toggleHand()
    expect(useUi.getState().tool).toBe('hand')
    toggleHand()
    expect(useUi.getState().tool).toBe('rect')
    useUi.getState().setTool('select')
  })
})

describe('view toggles (research 20)', () => {
  it('Shift+R is rulers and Shift+G layout guides; R and Ctrl+Shift+G keep their commands', () => {
    expect(key('KeyR', null, { shiftKey: true })).toBe('toggleRulers')
    expect(key('KeyG', null, { shiftKey: true })).toBe('toggleLayoutGuides')
    expect(key('KeyR', null)).toBe('tool.rect')
    expect(key('KeyG', null, { ctrlKey: true, shiftKey: true })).toBe('ungroup')
  })
})
