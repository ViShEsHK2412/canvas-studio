// What a live screen shows while its page can't load (planning 17 C2, object-314): a card over the
// dimmed last picture for not running, failed and not trusted (a plain HTML repo included); the dev server's own log, filling the
// frame, while it starts. Plain DOM: the engine owns object elements.
import type { DevStatus } from '../state/api.ts'

const LOG_LINES = 12
const WELL_LINES = 6

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** "It stopped (exit 1)." reads as "it stopped (exit 1)" after "Failed · ". */
const clause = (s: string) => s.charAt(0).toLowerCase() + s.slice(1).replace(/\.$/, '')

function button(label: string, run: () => void) {
  // ds-allow raw-element: the engine builds object chrome as plain DOM, outside React
  const b = el('button', 'live-btn', label)
  b.type = 'button'
  // The canvas starts a drag or a selection on pointerdown; this press is the button's alone.
  b.addEventListener('pointerdown', (e) => e.stopPropagation())
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    b.disabled = true
    run()
  })
  return b
}

function command(s: DevStatus) {
  const c = el('code', 'live-cmd', s.command ?? '')
  if (s.command) c.title = s.command
  return c
}

export function liveStateView(
  s: DevStatus,
  trusted: boolean,
  start: (trust: boolean) => void,
): HTMLDivElement {
  const root = el('div', 'live-state')
  root.dataset.state = s.state

  if (s.state === 'starting') {
    const term = el('div', 'live-term')
    const st = el('span', 'live-st')
    st.setAttribute('role', 'status')
    st.append(el('i', 'live-dot'), 'Starting')
    const lines = (s.log ?? []).slice(-LOG_LINES)
    term.append(st, el('pre', 'live-log', lines.length ? lines.join('\n') : (s.command ?? '')))
    root.append(term)
    return root
  }

  const card = el('div', 'live-card')
  card.setAttribute('role', 'status')
  const title = el('p', 'live-title')
  card.append(title)
  // A plain HTML repo's pages run its scripts too, so it waits for trust like a dev server.
  const untrusted =
    !trusted && (s.state === 'stopped' || s.state === 'failed' || s.state === 'static')
  if (untrusted) {
    title.append(el('span', 'live-warn', 'Not trusted'), ' · this repo runs its own code')
    // A plain HTML repo has nothing to start: trusting it shows its pages.
    const go = button(s.state === 'static' ? 'Trust this repo' : 'Trust and start', () =>
      start(true),
    )
    card.append(...(s.command ? [command(s), foot(go)] : [foot(go)]))
  } else if (s.state === 'failed') {
    card.classList.add('wide')
    title.append(el('span', 'live-bad', 'Failed'), ` · ${clause(s.error ?? 'It stopped.')}`)
    // The tail is where the error is.
    const lines = (s.log ?? []).slice(-WELL_LINES)
    if (lines.length) card.append(el('pre', 'live-well live-log', lines.join('\n')))
    card.append(
      foot(
        button('Retry', () => start(false)),
        command(s),
      ),
    )
  } else if (s.state === 'stopped') {
    title.textContent = 'The dev server is not running'
    card.append(command(s), foot(button('Start', () => start(false))))
  } else {
    title.textContent = 'No dev server found in this repo'
  }
  root.append(card)
  return root
}

/** The button sits at the end; a command beside it (failed) takes the room left and truncates. */
function foot(btn: HTMLButtonElement, cmd?: HTMLElement) {
  const f = el('div', 'live-foot')
  if (cmd) f.append(cmd)
  f.append(btn)
  return f
}
