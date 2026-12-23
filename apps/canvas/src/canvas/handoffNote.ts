// "Use this one" (planning 17 C7, object-320 "F"): a note under the variant, in the code block's
// shared-note style, that follows the handoff from Ready to Built. Plain DOM: the engine owns object
// elements. Differences drop from the note in their own list.
import type { Comment } from '../state/api.ts'

export type HandoffAction =
  | { kind: 'use'; object: string }
  | { kind: 'cancel'; id: string }
  | { kind: 'prompt'; id: string }
  | { kind: 'fixes'; id: string }
  | { kind: 'open'; object: string }

export type NoteState =
  | { kind: 'ready'; object: string; route?: string }
  | { kind: 'handoff'; c: Comment }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const SVG = 'http://www.w3.org/2000/svg'
function icon(d: string) {
  const s = document.createElementNS(SVG, 'svg')
  s.setAttribute('viewBox', '0 0 24 24')
  s.setAttribute('aria-hidden', 'true')
  s.classList.add('hn-icon')
  const p = document.createElementNS(SVG, 'path')
  p.setAttribute('d', d)
  s.append(p)
  return s
}
const CHECK = 'M20 6 9 17l-5-5'
const WARN =
  'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'

function action(label: string, run: (b: HTMLButtonElement) => void) {
  // ds-allow raw-element: the engine builds object chrome as plain DOM, outside React
  const b = el('button', 'hn-action', label)
  b.type = 'button'
  // The canvas starts a drag or a selection on pointerdown; this press is the button's alone.
  b.addEventListener('pointerdown', (e) => e.stopPropagation())
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    if (b.getAttribute('aria-disabled') === 'true') return
    run(b)
  })
  return b
}

const route = (r: string) => {
  const m = el('span', 'hn-mono', r)
  m.title = r
  return m
}

/**
 * The note for one object. `open` holds the comment ids whose differences are shown; `act` runs an
 * action and may return a promise (the button waits on it).
 */
export function handoffNote(
  s: NoteState,
  open: Set<string>,
  act: (a: HandoffAction) => Promise<unknown> | undefined,
): HTMLDivElement {
  const root = el('div', 'handoff')
  // Enter and Space on its buttons are theirs; the canvas would read Enter as "enter the object".
  root.dataset.ownKeys = ''
  const note = el('div', 'hn-note')
  const text = el('p', 'hn-text')
  const acts = el('div', 'hn-acts')
  note.append(text, acts)
  root.append(note)
  const busy = (b: HTMLButtonElement, p: Promise<unknown> | undefined) => {
    if (!p) return
    // aria-disabled, not disabled: a disabled button drops focus, and the next state's action
    // should get it.
    b.setAttribute('aria-disabled', 'true')
    p.finally(() => b.removeAttribute('aria-disabled')).catch(() => {})
  }

  if (s.kind === 'ready') {
    text.append(el('span', 'hn-clip', s.route ? 'Builds into' : 'Builds into this repo'))
    if (s.route) text.append(route(s.route))
    acts.append(action('Use this one', (b) => busy(b, act({ kind: 'use', object: s.object }))))
    return root
  }

  const c = s.c
  const h = c.handoff
  const dot = (pulse: boolean) => el('i', pulse ? 'hn-dot pulse' : 'hn-dot')
  if (!h) return root

  if (c.status === 'sent' && c.delivery === 'missed') {
    text.classList.add('warn')
    text.append(icon(WARN), el('span', 'hn-clip', 'No agent picked it up'))
    acts.append(copyPrompt(c.id, act))
  } else if (c.status === 'sent') {
    text.append(dot(false), el('span', 'hn-clip', 'Sent to Claude Code'))
    acts.append(action('Cancel', (b) => busy(b, act({ kind: 'cancel', id: c.id }))))
  } else if (c.status === 'working') {
    text.append(dot(true), el('span', 'hn-clip', 'Claude Code is building'))
    if (h.route) text.append(route(h.route))
  } else if (c.couldNotDo) {
    text.classList.add('warn')
    text.append(icon(WARN), el('span', 'hn-clip', 'Claude Code could not build it'))
    acts.append(copyPrompt(c.id, act))
    if (c.note) root.append(reason(c.note))
  } else if (!h.check) {
    text.append(dot(true), el('span', 'hn-clip', 'Built · checking against the design'))
  } else if ('error' in h.check) {
    text.classList.add('warn')
    text.append(icon(WARN), el('span', 'hn-clip', 'Built · not checked'))
    root.append(reason(h.check.error))
  } else if (!h.check.differences.length) {
    text.classList.add('ok')
    text.append(icon(CHECK), el('span', 'hn-clip', 'Built, matches this design'))
    const built = h.check.built
    if (h.route)
      acts.append(action(`Open ${h.route}`, () => void act({ kind: 'open', object: built })))
  } else {
    const diffs = h.check.differences
    text.append(
      el(
        'span',
        'hn-clip',
        `Built with ${diffs.length} difference${diffs.length === 1 ? '' : 's'}`,
      ),
    )
    const list = el('ul', 'hn-list')
    list.id = `hn-list-${c.id}`
    for (const d of diffs) {
      const li = el('li', 'hn-row')
      const where = el('span', 'hn-mono', d.where)
      where.title = d.where
      const name = el('b', 'hn-name', d.name)
      name.title = d.name
      li.append(name, el('span', 'hn-num', `${d.design} → ${d.built}`), where)
      list.append(li)
    }
    const shown = open.has(c.id)
    list.classList.toggle('closed', !shown)
    const toggle = action(shown ? 'Hide' : 'Show', () => {
      const now = !open.has(c.id)
      if (now) open.add(c.id)
      else open.delete(c.id)
      list.classList.toggle('closed', !now)
      toggle.textContent = now ? 'Hide' : 'Show'
      toggle.setAttribute('aria-expanded', String(now))
    })
    toggle.setAttribute('aria-expanded', String(shown))
    toggle.setAttribute('aria-controls', list.id)
    acts.append(
      toggle,
      action('Send fixes', (b) => busy(b, act({ kind: 'fixes', id: c.id }))),
    )
    root.append(list)
  }
  // A note narrower than its words still names the whole state on hover.
  text.title ||= text.textContent ?? ''
  return root
}

function reason(words: string) {
  const box = el('div', 'hn-list')
  box.append(el('p', 'hn-reason', words))
  return box
}

function copyPrompt(id: string, act: (a: HandoffAction) => Promise<unknown> | undefined) {
  const b = action('Copy prompt', () => {
    const p = act({ kind: 'prompt', id })
    if (!p) return
    p.then(() => {
      b.textContent = 'Copied'
      setTimeout(() => {
        b.textContent = 'Copy prompt'
      }, 1500)
    }).catch(() => {})
  })
  return b
}
