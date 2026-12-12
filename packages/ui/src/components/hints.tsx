import {
  type CSSProperties,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  applyHint,
  type CssHint,
  type FindHintOptions,
  findHint,
  type HintDeclaration,
  hintParts,
  hintReason,
  hintTag,
  isColorProperty,
  previewHint,
} from '../cssHints.ts'
import s from './hints.module.css'

/** Where a text position sits, in viewport pixels (the list is fixed, above every scroller). */
export interface CaretPoint {
  x: number
  /** Top of the line. */
  y: number
  /** Height of the line. */
  height: number
}

export interface UseCssHintsOptions {
  /**
   * The textarea holding one rule's declarations (the element, so a remounted textarea, e.g. after a
   * mode switch, gets the listeners again). Listeners and ARIA go on it.
   */
  textarea: HTMLTextAreaElement | null
  /** Its current text (controlled). */
  text: string
  /** The hook writes previews, picks and restores through this; the host keeps its own onChange. */
  onText: (next: string) => void
  /** Declarations in the rest of the stylesheet: their values join each property's list. */
  others?: readonly HintDeclaration[]
  /** A colour or font picker owns this spot: the list stays shut there. */
  isBlocked?: FindHintOptions['isBlocked']
  /** Names the object defines (its keyframes, custom properties, containers, grid areas…). */
  names?: FindHintOptions['names']
  /** The element the rule is for: property names that can't affect it are tagged "no effect". */
  element?: FindHintOptions['element']
}

interface OpenState {
  hint: CssHint
  index: number
  /** Text as typed (no preview in it) and its caret: Escape goes back to these. */
  base: string
  baseCaret: number
  anchor: CaretPoint
}

export interface CssHintListProps {
  id: string
  hint: CssHint
  index: number
  anchor: CaretPoint
  onHighlight: (index: number) => void
  onPick: (index: number) => void
  /**
   * Render in place (a static example) instead of fixed to the viewport. Then `anchor` is in the
   * parent's pixels.
   */
  inline?: boolean
}

export interface CssHints {
  /** The list is showing. */
  open: boolean
  /** Spread on <CssHintList> while open; null when shut. */
  listProps: CssHintListProps | null
  /** Shut without writing; the typed text comes back if a value was previewed. */
  close: () => void
}

let mirror: HTMLDivElement | null = null
const MIRRORED = [
  'whiteSpace',
  'overflowWrap',
  'wordBreak',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'textIndent',
  'textTransform',
  'tabSize',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
] as const

/** Where text position `pos` sits: a hidden copy that wraps exactly like the textarea. */
export function caretPoint(ta: HTMLTextAreaElement, pos: number): CaretPoint {
  if (!mirror) {
    mirror = document.createElement('div')
    mirror.setAttribute('aria-hidden', 'true')
    Object.assign(mirror.style, {
      position: 'absolute',
      left: '-9999px',
      top: '0',
      visibility: 'hidden',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
      boxSizing: 'border-box',
      border: '0',
    })
  }
  if (!mirror.isConnected) document.body.append(mirror)
  const cs = getComputedStyle(ta)
  for (const p of MIRRORED) mirror.style[p] = cs[p]
  mirror.style.width = `${ta.clientWidth}px`
  mirror.textContent = ta.value.slice(0, pos)
  const mark = document.createElement('span')
  mark.textContent = '​'
  mirror.append(mark)
  const r = ta.getBoundingClientRect()
  return {
    x: r.left + ta.clientLeft + mark.offsetLeft - ta.scrollLeft,
    y: r.top + ta.clientTop + mark.offsetTop - ta.scrollTop,
    height: mark.offsetHeight,
  }
}

const OPEN_KEYS = (e: KeyboardEvent) =>
  (e.ctrlKey && (e.key === ' ' || e.code === 'Space')) || (e.altKey && e.key === 'ArrowDown')
const PAGE = 7

/**
 * Property and value hints for a textarea holding one CSS rule's declarations.
 *
 * Wiring: the hook attaches its own listeners (keydown in capture, input, click, keyup, scroll, blur)
 * and the combobox ARIA to `taRef.current`, so the host only renders the list:
 *
 *   const [el, setEl] = useState<HTMLTextAreaElement | null>(null)
 *   const hints = useCssHints({ textarea: el, text, onText: setText, others })
 *   <div style={{ position: 'relative' }}>
 *     <textarea ref={setEl} value={text} onChange={(e) => setText(e.target.value)} />
 *     {hints.listProps && <CssHintList {...hints.listProps} />}
 *   </div>
 *
 * The list is portalled to the body and fixed to the viewport, so no scroller clips it.
 * While open its keys win: they stop before React's onKeyDown on the textarea.
 */
export function useCssHints({
  textarea,
  text,
  onText,
  others,
  isBlocked,
  names,
  element,
}: UseCssHintsOptions): CssHints {
  const taRef = useRef(textarea)
  taRef.current = textarea
  const listId = useId()
  const [view, setView] = useState<OpenState | null>(null)
  const openRef = useRef<OpenState | null>(null)
  // Options read by the listeners, always the latest render's.
  const opts = useRef({ onText, others, isBlocked, names, element })
  opts.current = { onText, others, isBlocked, names, element }
  // The text the hook last saw or wrote; anything else arriving means the host replaced it.
  const known = useRef(text)
  const pendingCaret = useRef<{ text: string; caret: number } | null>(null)

  const set = useCallback((next: OpenState | null) => {
    openRef.current = next
    setView(next)
  }, [])

  const write = useCallback((ta: HTMLTextAreaElement, next: string, caret: number) => {
    known.current = next
    if (ta.value !== next) ta.value = next
    ta.setSelectionRange(caret, caret)
    pendingCaret.current = { text: next, caret }
    opts.current.onText(next)
  }, [])

  const find = useCallback((ta: HTMLTextAreaElement, explicit: boolean) => {
    if (ta.selectionStart !== ta.selectionEnd) return null
    const { others: o, isBlocked: b, names: n, element: el } = opts.current
    return findHint(ta.value, ta.selectionStart, {
      explicit,
      ...(o ? { others: o } : {}),
      ...(b ? { isBlocked: b } : {}),
      ...(n ? { names: n } : {}),
      ...(el ? { element: el } : {}),
    })
  }, [])

  // Shows `hint` for the text as it stands; keeps the highlighted row when the list is the same one.
  const show = useCallback(
    (ta: HTMLTextAreaElement, hint: CssHint) => {
      const was = openRef.current
      const keep =
        was && was.hint.kind === hint.kind && was.hint.prop === hint.prop
          ? was.hint.items[was.index]
          : undefined
      const i = hint.items.indexOf(keep ?? hint.current ?? hint.typed)
      known.current = ta.value
      set({
        hint,
        index: Math.max(i, 0),
        base: ta.value,
        baseCaret: ta.selectionStart,
        anchor: caretPoint(ta, hint.from),
      })
    },
    [set],
  )

  // Shut. restore: put the typed text back (drops a previewed value), mapping the caret past it.
  const shut = useCallback(
    (restore: boolean) => {
      const o = openRef.current
      if (!o) return
      set(null)
      const ta = taRef.current
      if (!restore || !ta || ta.value === o.base) return
      const p = ta.selectionStart
      const shown = ta.value.length - o.base.length
      const end = o.hint.to + shown
      write(ta, o.base, p > end ? p - shown : Math.min(p, o.hint.to))
    },
    [set, write],
  )

  const move = useCallback(
    (index: number) => {
      const o = openRef.current
      const ta = taRef.current
      if (!o || !ta) return
      set({ ...o, index })
      // Values preview in the text (the host applies it live); property names don't.
      const item = o.hint.items[index]
      if (o.hint.kind === 'value' && item !== undefined)
        write(ta, previewHint(o.base, o.hint, item), o.hint.from + item.length)
    },
    [set, write],
  )

  // A property writes `: ` and its values open next; a value writes `;`.
  const pick = useCallback(
    (index: number) => {
      const o = openRef.current
      const ta = taRef.current
      const item = o?.hint.items[index]
      if (!o || !ta || item === undefined) return
      const r = applyHint(o.base, o.hint, item)
      set(null)
      write(ta, r.text, r.caret)
      const next = find(ta, false)
      if (next) show(ta, next)
    },
    [find, set, show, write],
  )

  useEffect(() => {
    const ta = textarea
    if (!ta) return
    // After the host's own onChange has taken the keystroke (the next task: microtasks run between
    // listeners, before React's root one). A state update here first would
    // re-render the controlled textarea with the old text and drop the typed character.
    const onInput = () => setTimeout(inputNow)
    const inputNow = () => {
      const h = find(ta, false)
      if (h) show(ta, h)
      else if (openRef.current) {
        known.current = ta.value
        set(null)
      }
    }
    // Moving the caret off the word closes (and drops a preview).
    const onMoved = () => {
      const o = openRef.current
      if (!o) return
      const p = ta.selectionStart
      const end = o.hint.to + (ta.value.length - o.base.length)
      if (p < o.hint.from || p > end || ta.selectionEnd !== p) shut(true)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) onMoved()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return
      const o = openRef.current
      if (!o) {
        if (!OPEN_KEYS(e)) return
        const h = find(ta, true)
        if (!h) return
        e.preventDefault()
        show(ta, h)
        return
      }
      const n = o.hint.items.length
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
        move((o.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n)
      else if (e.key === 'PageDown' || e.key === 'PageUp')
        move(Math.max(0, Math.min(n - 1, o.index + (e.key === 'PageDown' ? PAGE : -PAGE))))
      else if (e.key === 'Enter' || e.key === 'Tab') pick(o.index)
      else if (e.key === 'Escape') shut(true)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    const onScroll = () => {
      const o = openRef.current
      if (o) set({ ...o, anchor: caretPoint(ta, o.hint.from) })
    }
    const onBlur = () => shut(true)
    ta.addEventListener('input', onInput)
    ta.addEventListener('click', onMoved)
    ta.addEventListener('keyup', onKeyUp)
    ta.addEventListener('keydown', onKeyDown, true)
    ta.addEventListener('scroll', onScroll)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    ta.addEventListener('blur', onBlur)
    return () => {
      ta.removeEventListener('input', onInput)
      ta.removeEventListener('click', onMoved)
      ta.removeEventListener('keyup', onKeyUp)
      ta.removeEventListener('keydown', onKeyDown, true)
      ta.removeEventListener('scroll', onScroll)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
      ta.removeEventListener('blur', onBlur)
    }
  }, [find, move, pick, set, show, shut, textarea])

  // The host replaced the text (another element picked, an outside edit): shut, restore nothing.
  useEffect(() => {
    if (text === known.current) return
    known.current = text
    if (openRef.current) set(null)
  }, [text, set])

  // A controlled re-render puts the caret at the end; put it back where the hook left it (every commit).
  useLayoutEffect(() => {
    const ta = taRef.current
    const want = pendingCaret.current
    if (!ta || !want || ta.value !== want.text) return
    pendingCaret.current = null
    if (ta.selectionStart !== want.caret || ta.selectionEnd !== want.caret)
      ta.setSelectionRange(want.caret, want.caret)
  })

  // Combobox ARIA on the textarea.
  useEffect(() => {
    const ta = textarea
    if (!ta) return
    ta.setAttribute('role', 'combobox')
    ta.setAttribute('aria-autocomplete', 'list')
    ta.setAttribute('aria-expanded', String(!!view))
    if (view) {
      ta.setAttribute('aria-controls', listId)
      ta.setAttribute('aria-activedescendant', `${listId}-${view.index}`)
    } else {
      ta.removeAttribute('aria-controls')
      ta.removeAttribute('aria-activedescendant')
    }
  }, [view, listId, textarea])
  useEffect(() => {
    const ta = textarea
    return () => {
      for (const a of [
        'role',
        'aria-autocomplete',
        'aria-expanded',
        'aria-controls',
        'aria-activedescendant',
      ])
        ta?.removeAttribute(a)
    }
  }, [textarea])

  const close = useCallback(() => shut(true), [shut])

  return {
    open: !!view,
    listProps: view
      ? {
          id: listId,
          hint: view.hint,
          index: view.index,
          anchor: view.anchor,
          onHighlight: move,
          onPick: pick,
        }
      : null,
    close,
  }
}

const canSwatch = (v: string) =>
  v !== 'currentColor' &&
  v !== 'transparent' &&
  typeof CSS !== 'undefined' &&
  CSS.supports('color', v)

/**
 * The hint list: rows with the typed part marked, a swatch for colours, a quiet tag. Render it as a
 * sibling of the textarea; it lines its text up under the typed word, above when there's no room.
 */
export function CssHintList({
  id,
  hint,
  index,
  anchor,
  onHighlight,
  onPick,
  inline = false,
}: CssHintListProps) {
  const ref = useRef<HTMLDivElement>(null)
  const lastPointer = useRef<{ x: number; y: number } | null>(null)
  const swatches = hint.kind === 'value' && isColorProperty(hint.prop)
  const fonts = hint.prop === 'font-family'

  // Under the text it replaces, lined up with it; above when there's no room; never past the edge.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new item list changes the list's size
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const box = inline ? (el.offsetParent as HTMLElement | null) : document.documentElement
    if (!box) return
    const W = box.clientWidth
    const H = box.clientHeight
    const w = el.offsetWidth
    const h = el.offsetHeight
    // List padding 4 + row padding 8 (+ swatch 10 and gap 8) before the text.
    let x = anchor.x - 12 - (swatches ? 18 : 0)
    let y = anchor.y + anchor.height + 2
    if (y + h > H - 8 && anchor.y - h - 2 >= 8) y = anchor.y - h - 2
    y = Math.min(Math.max(8, y), Math.max(8, H - h - 8))
    x = Math.min(Math.max(8, x), Math.max(8, W - w - 8))
    el.style.left = `${Math.round(x)}px`
    el.style.top = `${Math.round(y)}px`
  }, [anchor, swatches, hint, inline])

  // Keep the highlighted row in view.
  useLayoutEffect(() => {
    const el = ref.current
    const o = el?.children[index] as HTMLElement | undefined
    if (!el || !o) return
    if (o.offsetTop < el.scrollTop) el.scrollTop = o.offsetTop - 4
    else if (o.offsetTop + o.offsetHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = o.offsetTop + o.offsetHeight - el.clientHeight + 4
  }, [index])

  const list = (
    <div
      ref={ref}
      id={id}
      role="listbox"
      aria-label={hint.kind === 'prop' ? 'Properties' : `${hint.prop} values`}
      className={s.list}
      data-inline={inline || undefined}
      // A press keeps the caret in the code.
      onMouseDown={(e) => e.preventDefault()}
      // Only a mouse that moved highlights, not one the list opened under.
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse') return
        const last = lastPointer.current
        lastPointer.current = { x: e.clientX, y: e.clientY }
        if (!last || (last.x === e.clientX && last.y === e.clientY)) return
        const row = (e.target as HTMLElement).closest<HTMLElement>('[data-k]')
        const k = row ? Number(row.dataset.k) : -1
        if (k >= 0 && k !== index) onHighlight(k)
      }}
    >
      {hint.items.map((v, k) => {
        const parts = hintParts(v, hint.typed)
        const tag = hintTag(hint, v)
        const color = swatches && canSwatch(v)
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled on the textarea (combobox)
          <div
            key={v}
            id={`${id}-${k}`}
            role="option"
            tabIndex={-1}
            aria-selected={k === index}
            data-k={k}
            className={s.option}
            style={fonts ? { fontFamily: v } : undefined}
            onClick={() => onPick(k)}
          >
            {swatches && (
              <i
                className={s.swatch}
                data-none={color ? undefined : ''}
                style={color ? ({ '--swatch': v } as CSSProperties) : undefined}
                aria-hidden="true"
              />
            )}
            <span className={s.text}>
              {parts.before}
              {parts.match && <mark>{parts.match}</mark>}
              {parts.after}
            </span>
            {tag && (
              <span
                className={s.tag}
                data-no-effect={tag === 'no effect' ? '' : undefined}
                title={hintReason(hint, v) ?? undefined}
              >
                {tag}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
  return inline ? list : createPortal(list, document.body)
}
