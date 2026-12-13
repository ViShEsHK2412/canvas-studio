import { X } from 'lucide-react'
import {
  type ComponentPropsWithoutRef,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { alphaOf, withAlpha } from '../color.ts'
import type { HintElement } from '../cssEffect.ts'
import type { HintNames } from '../cssNames.ts'
import { colorAt, fontAt, pickableRanges } from '../cssValueAt.ts'
import { RulerNeedle } from '../icons.ts'
import {
  type ScrubKnob,
  scrubClamp,
  scrubFormat,
  scrubKnobs,
  scrubWrite,
  splitDeclaration,
} from '../scrub.ts'
import s from './code.module.css'
import { ColorPicker } from './color.tsx'
import { FontPicker } from './font.tsx'
import { CssHintList, useCssHints } from './hints.tsx'

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

/**
 * A mono tag naming an element, selector or size (scootch `.sc-tag` / `.sc-el`). `accent` is the
 * filled tag that sits on a picked element on the canvas; `neutral` names it inside a panel. It cuts
 * off with an ellipsis at its parent's width; string children get the full text as a tooltip.
 */
export function Tag({
  tone = 'neutral',
  title,
  children,
  className,
  ref,
  ...props
}: {
  tone?: 'neutral' | 'accent'
  /** Full text, for when the tag is cut off. Defaults to the children when they are a string. */
  title?: string
  children: ReactNode
  ref?: Ref<HTMLSpanElement>
} & Omit<ComponentPropsWithoutRef<'span'>, 'children' | 'title'>) {
  return (
    <span
      ref={ref}
      {...props}
      className={cx(s.tag, className)}
      data-tone={tone}
      title={title ?? (typeof children === 'string' ? children : undefined)}
    >
      {children}
    </span>
  )
}

export interface CssDeclaration {
  property: string
  value: string
  /** Replaced by a later rule: struck through. */
  overridden?: boolean
  /** Its line in the file, when known: a rule written on one line keeps one number. */
  line?: number
}

export interface CssRule {
  selector: string
  /** File the rule lives in, e.g. "styles.css". */
  file: string
  /** Line of the selector; declarations follow on the next lines. 0 = no line (style="", unparsed). */
  line: number
  declarations: readonly CssDeclaration[]
  /**
   * A state rule on the element (`:hover`, `:active`, `:focus`): shown read-only after the own rule,
   * never strikes it. On the canvas it applies only while the card is in use (press Alt).
   */
  state?: boolean
  /** At-rule conditions around the rule, outermost first, e.g. "@media (min-width: 600px)". */
  at?: readonly string[]
  /** How many other elements the rule also styles: shown after the selector ("also styles 4 others"). */
  others?: number
  /** It can become the edited rule: a click on it calls onEditRule (it lives in a stylesheet file). */
  editable?: boolean
}

/** `property: value;` per line: the text the editable rule shows and parses. */
export const ruleText = (declarations: readonly CssDeclaration[]) =>
  declarations.map((d) => `${d.property}: ${d.value};`).join('\n')

// var(--name) in a value gets the token colour; everything else is the value colour.
function Tokens({ value }: { value: string }) {
  const parts = value.split(/(var\(\s*--[\w-]+\s*(?:,[^)]*)?\))/g)
  return parts.map((p, i) =>
    p.startsWith('var(') ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of one string, never reordered
      <span key={i} className={s.token}>
        {p}
      </span>
    ) : (
      p
    ),
  )
}

// A value, with the parts a picker opens on (`marks`, offsets into the value) dotted-underlined.
function Value({ value, marks = [] }: { value: string; marks?: readonly [number, number][] }) {
  if (!marks.length)
    return (
      <span className={s.value}>
        <Tokens value={value} />
      </span>
    )
  const out: React.ReactNode[] = []
  let at = 0
  for (const [a, b] of marks) {
    if (a > at) out.push(<Tokens key={`t${at}`} value={value.slice(at, a)} />)
    out.push(
      <span key={`m${a}`} className={s.pickable}>
        <Tokens value={value.slice(a, b)} />
      </span>,
    )
    at = b
  }
  if (at < value.length) out.push(<Tokens key={`t${at}`} value={value.slice(at)} />)
  return <span className={s.value}>{out}</span>
}

// One line of the own rule, coloured the way read-only and scrub lines are. Drawn under the
// transparent textarea, so the same text keeps the same colours in every mode.
function Highlight({ line }: { line: string }) {
  const d = splitDeclaration(line)
  if (!d) return <span className={s.value}>{line || ' '}</span>
  // Colours and font families open a picker on click: a dotted underline says so.
  const start = d.lead.length + d.prop.length + d.colon.length
  const marks = pickableRanges(line)
    .map(([a, b]) => [a - start, b - start] as [number, number])
    .filter(([a, b]) => a >= 0 && b <= d.value.length)
  return (
    <>
      {d.lead}
      <span className={s.property}>{d.prop}</span>
      <span className={s.punctuation}>{d.colon}</span>
      <Value value={d.value} marks={marks} />
      <span className={s.punctuation}>{d.end}</span>
    </>
  )
}

// The mono face sits low in its line box, so the caret band is moved by the font's own metrics to
// centre on the glyphs (between the x-height and cap-height middles: code is mostly lowercase).
// The line height is read from the element (`size-code-line`), never typed here.
function bandOffset(el: HTMLElement) {
  const cs = getComputedStyle(el)
  const line = Number.parseFloat(cs.lineHeight) || 0
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx || !line) return 0
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const m = ctx.measureText('Hg')
  const baseline =
    (line - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent
  const xh = ctx.measureText('x').actualBoundingBoxAscent
  const cap = ctx.measureText('H').actualBoundingBoxAscent
  return Math.round((baseline - (xh + cap) / 4 - line / 2) * 2) / 2
}

export type CssRuleBlockMode = 'code' | 'scrub'

/**
 * The picked element's CSS as stylesheet lines (Phase 4, decided on the canvas in rounds 3–9).
 * A blue header names the file and line; under it, every rule that matches the element in cascade
 * order with line numbers. Earlier rules are read-only and their beaten lines struck through. The
 * element's own rule (the last one) is typed into: while typing, one full-width band marks the
 * caret's line and only that line's number turns accent.
 *
 * The header switch (RulerNeedle) turns the own rule's numbers into sliders ("Scrub numbers", plan
 * 11): drag one and its line becomes an InlineRuler. `onValueChange` fires on every change, so the
 * canvas updates live; `onValueCommit` fires once per finished edit (a drag let go, a key step, the
 * textarea losing focus), which is where an undo step belongs.
 */
export function CssRuleBlock({
  label,
  rules,
  value,
  defaultValue,
  onValueChange,
  onValueCommit,
  mode: modeProp,
  defaultMode = 'code',
  onModeChange,
  documentFonts,
  readOnly = false,
  onHeadPointerDown,
  hintNames,
  hintElement,
  editIndex,
  onEditRule,
  onOpenFile,
  onClose,
  onOnlyThis,
  className,
  ref,
  ...props
}: {
  /** Accessible name, e.g. "CSS of a.card__cta". */
  label: string
  /** Matching rules in cascade order; the last one is the element's own and is editable. */
  rules: readonly CssRule[]
  /** The own rule's text, when controlled. */
  value?: string
  /** Starting text when uncontrolled; defaults to the own rule's declarations. Resets when the own rule changes. */
  defaultValue?: string
  onValueChange?: (text: string) => void
  /** Once per finished edit: a drag let go, a key step, the textarea blurred. */
  onValueCommit?: (text: string) => void
  /** `code` or `scrub`, when controlled. */
  mode?: CssRuleBlockMode
  /** Starting mode when uncontrolled. Code is the default. */
  defaultMode?: CssRuleBlockMode
  onModeChange?: (mode: CssRuleBlockMode) => void
  /** Font families the document already uses, offered first in the font picker. */
  documentFonts?: readonly string[]
  /**
   * The own rule can't be written (it lives in index.html, or the browser made it): it shows like
   * the others, and the scrub switch is off.
   */
  readOnly?: boolean
  /** Makes the blue header a drag handle (the switch inside it still clicks). */
  onHeadPointerDown?: (e: React.PointerEvent<HTMLElement>) => void
  /** Names the object defines (keyframes, custom properties…): offered where a property takes one. */
  hintNames?: HintNames
  /** The picked element's layout: property hints that can't affect it are tagged "no effect". */
  hintElement?: HintElement | null
  /** Which rule is edited (an index into rules). Default: the element's own, the last non-state rule. */
  editIndex?: number
  /** A click on another editable rule asks to edit it instead (remount the block with its editIndex). */
  onEditRule?: (index: number) => void
  /** The header's file:line becomes a link that opens the whole file there (DevTools' source link). */
  onOpenFile?: (file: string, line: number) => void
  /** Adds a close button at the right of the header (the block also closes on Esc). */
  onClose?: () => void
  /** The edited rule styles other elements too: offer a new rule for this element alone. */
  onOnlyThis?: () => void
  ref?: Ref<HTMLElement>
} & Omit<ComponentPropsWithoutRef<'section'>, 'children' | 'defaultValue'>) {
  const own =
    (editIndex !== undefined ? rules[editIndex] : undefined) ?? rules.findLast((r) => !r.state)
  const initial = () => defaultValue ?? (own ? ruleText(own.declarations) : '')
  const [inner, setInner] = useState(initial)
  const text = value ?? inner
  const latest = useRef(text)
  latest.current = text
  const [innerMode, setInnerMode] = useState(defaultMode)
  const mode = modeProp ?? innerMode
  const [caret, setCaret] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  // Visual rows per text line: a long line wraps, its number stays on its first row.
  const [rows, setRows] = useState<readonly number[]>([])
  // The picker open on a value in the own rule: where that value sits now, and the value to put
  // back on Esc (as it was when the picker opened, or at its last commit).
  const [picker, setPickerState] = useState<{
    kind: 'color' | 'font'
    from: number
    to: number
    orig: string
    /** What the range holds now: the range is re-found by it if the text moved under the picker. */
    cur: string
  } | null>(null)
  const pickerRef = useRef(picker)
  const setPicker = (p: typeof picker) => {
    pickerRef.current = p
    setPickerState(p)
  }
  // Where the picker sits: beside the block (right, else left), else below it; top kept on screen.
  const [place, setPlace] = useState<{ side: 'right' | 'left' | 'below'; top: number }>({
    side: 'right',
    top: 0,
  })
  const section = useRef<HTMLElement | null>(null)
  const pickerBox = useRef<HTMLDivElement>(null)
  const ta = useRef<HTMLTextAreaElement | null>(null)
  // The textarea element as state too: the hints hook re-attaches when it remounts (mode switch).
  const [taEl, setTaEl] = useState<HTMLTextAreaElement | null>(null)
  const hl = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  // Enter on a scrubbed number goes back to the code with the caret after that line's colon.
  const jump = useRef<number | null>(null)
  // Ranges are fixed the first time a number is seen, so the ruler never rescales under the pointer.
  const ranges = useRef(new Map<string, ScrubKnob>())

  // A new element (a different own rule) starts from its own text and fresh ranges.
  const id = own ? `${own.file}:${own.line}:${own.selector}` : ''
  const [seen, setSeen] = useState(id)
  if (seen !== id) {
    setSeen(id)
    setInner(initial())
    ranges.current = new Map()
  }

  // Each highlight line wraps exactly like the textarea (same font, width and padding), so its
  // height says how many rows that line takes.
  const measure = () => {
    const box = hl.current
    if (!box) return
    const lh = Number.parseFloat(getComputedStyle(box).lineHeight) || 18
    const next = [...box.children].map((d) =>
      Math.max(1, Math.round((d as HTMLElement).offsetHeight / lh)),
    )
    setRows((prev) =>
      prev.length === next.length && prev.every((r, i) => r === next[i]) ? prev : next,
    )
  }
  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
    measure()
    if (jump.current === null) return
    const L = el.value.split('\n')
    const i = Math.min(jump.current, L.length - 1)
    const pos = L.slice(0, i).join('\n').length + (i ? 1 : 0) + (L[i]?.indexOf(':') ?? -1) + 2
    jump.current = null
    el.focus()
    el.setSelectionRange(pos, pos)
  })
  const measureLatest = useRef(measure)
  measureLatest.current = measure
  // biome-ignore lint/correctness/useExhaustiveDependencies: the textarea remounts when the mode changes
  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    setOffset(bandOffset(el))
    const ro = new ResizeObserver(() => measureLatest.current())
    ro.observe(el)
    return () => ro.disconnect()
  }, [mode])
  // The picker sits 8px beside the block, level with its top: right, else left, else below. Its
  // real size is measured, its top kept on screen, and it re-places on resize.
  const open = !!picker
  useLayoutEffect(() => {
    if (!open) return
    const placeIt = () => {
      const sec = section.current
      const box = pickerBox.current
      if (!sec || !box) return
      const r = sec.getBoundingClientRect()
      const W = document.documentElement.clientWidth
      const H = document.documentElement.clientHeight
      const w = box.offsetWidth
      const h = box.offsetHeight
      const side = r.right + 8 + w <= W - 8 ? 'right' : r.left - 8 - w >= 8 ? 'left' : 'below'
      const top =
        side === 'below' ? r.height + 8 : Math.max(8 - r.top, Math.min(0, H - 8 - h - r.top))
      setPlace((p) => (p.side === side && p.top === top ? p : { side, top }))
    }
    placeIt()
    const ro = new ResizeObserver(placeIt)
    if (pickerBox.current) ro.observe(pickerBox.current)
    if (section.current) ro.observe(section.current)
    window.addEventListener('resize', placeIt)
    window.addEventListener('scroll', placeIt, true)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', placeIt)
      window.removeEventListener('scroll', placeIt, true)
    }
  }, [open])
  // Property and value hints while typing in the own rule (cssHints). A picker owns its value: no
  // hints while one is open, and Ctrl+Space on a colour or a font family opens its picker instead.
  const hints = useCssHints({
    textarea: taEl,
    text,
    onText: (next) => write(next),
    others: rules.filter((r) => r !== own).flatMap((r) => r.declarations),
    ...(hintNames ? { names: hintNames } : {}),
    ...(hintElement ? { element: hintElement } : {}),
    isBlocked: (_prop, at) => {
      if (pickerRef.current) return true
      if (!at.explicit) return false
      const c = ta.current?.selectionStart ?? at.from
      return !!(fontAt(latest.current, c) || colorAt(latest.current, c))
    },
  })

  if (!own) return null
  const lines = text.split('\n')
  const rowOf = (i: number) => rows.slice(0, i).reduce((a, b) => a + b, 0)
  const trackCaret = () => {
    const el = ta.current
    if (el) setCaret(el.value.slice(0, el.selectionStart).split('\n').length - 1)
  }
  const write = (next: string) => {
    latest.current = next
    if (value === undefined) setInner(next)
    onValueChange?.(next)
  }
  const commit = () => onValueCommit?.(latest.current)
  // What the caret is on: a font family (font picker) or a colour (colour picker).
  const valueAt = (t: string, c: number) => {
    const font = fontAt(t, c)
    if (font) return { kind: 'font' as const, ...font }
    const color = colorAt(t, c)
    return color ? { kind: 'color' as const, ...color } : null
  }
  // A click on a colour or a font family opens its picker; a click elsewhere closes it (keeping
  // the value). Ctrl+Space / Alt+Down does the same from the keyboard and moves focus into it.
  const pickAt = (focus = false) => {
    const el = ta.current
    if (!el || el.selectionStart !== el.selectionEnd) return false
    const at = valueAt(el.value, el.selectionStart)
    const p = pickerRef.current
    if (!at) {
      if (p) closePicker()
      return false
    }
    if (!p || p.from !== at.from || p.kind !== at.kind)
      setPicker({
        kind: at.kind,
        from: at.from,
        to: at.to,
        orig: el.value.slice(at.from, at.to),
        cur: el.value.slice(at.from, at.to),
      })
    if (focus)
      requestAnimationFrame(() =>
        pickerBox.current
          ?.querySelector<HTMLElement>('[data-autofocus], [tabindex="0"], input, button')
          ?.focus(),
      )
    return true
  }
  const closePicker = () => {
    if (!pickerRef.current) return
    setPicker(null)
    commit()
  }
  // The picker's range in the current text. The text can change under an open picker (a save, a
  // rematch, an edit by Claude): find the value it holds nearest to where it was, or give up.
  const pickerRange = (t: string, p: NonNullable<typeof picker>) => {
    if (t.slice(p.from, p.to) === p.cur) return p.from
    let best = -1
    for (let i = t.indexOf(p.cur); i >= 0; i = t.indexOf(p.cur, i + 1))
      if (best < 0 || Math.abs(i - p.from) < Math.abs(best - p.from)) best = i
    return best
  }
  // Writes into the picker's value; the range follows the new length.
  const pickerWrite = (v: string) => {
    const p = pickerRef.current
    if (!p) return
    const t = latest.current
    const from = pickerRange(t, p)
    if (from < 0) {
      setPicker(null)
      return
    }
    write(t.slice(0, from) + v + t.slice(from + p.cur.length))
    setPicker({ ...p, from, to: from + v.length, cur: v })
  }
  // Puts back the picker's own value (never the rest of the rule, which may have changed since).
  const pickerRestore = () => {
    const p = pickerRef.current
    if (!p) return
    const t = latest.current
    const from = pickerRange(t, p)
    if (from < 0) {
      setPicker(null)
      return
    }
    write(t.slice(0, from) + p.orig + t.slice(from + p.cur.length))
    setPicker({ ...p, from, to: from + p.orig.length, cur: p.orig })
  }
  const pickerCommit = (v: string) => {
    pickerWrite(v)
    commit()
    const p = pickerRef.current
    if (p) setPicker({ ...p, orig: v })
  }
  // Focus back to the code only when it was in the picker (Enter, Esc, a row click), never on blur.
  const refocus = () => {
    if (section.current?.contains(document.activeElement)) ta.current?.focus()
  }
  // After typing: the picker follows its value if the caret is still on it, else closes.
  const followTyping = (el: HTMLTextAreaElement) => {
    const p = pickerRef.current
    if (!p) return
    const at = valueAt(el.value, el.selectionStart)
    if (!at || at.kind !== p.kind) return setPicker(null)
    setPicker({ ...p, from: at.from, to: at.to })
  }
  const pickerValue = picker ? text.slice(picker.from, picker.to) : ''
  const setMode = (m: CssRuleBlockMode) => {
    // Leaving code mode keeps a picked value and closes the picker and the hints.
    closePicker()
    hints.close()
    if (modeProp === undefined) setInnerMode(m)
    onModeChange?.(m)
  }
  const back = (line: number) => {
    jump.current = line
    setMode('code')
  }
  let file = ''
  // Lines added to (or removed from) the own rule push later rules in the same file down (or up).
  const shift = lines.length - own.declarations.length
  const lineOf = (r: CssRule) =>
    r.file === own.file && r.line > own.line ? r.line + shift : r.line
  // Gutter numbers are the file's lines: from each declaration's own line when known, so a one-line
  // rule never shows invented 2, 3, 4. No line (style="", a sheet that doesn't parse): no numbers.
  const declLine = (r: CssRule, at: number, i: number) => {
    if (r.line <= 0) return ''
    const d = r.declarations[i]
    return d?.line ? d.line + at - r.line : at + 1 + i
  }
  const braceLine = (r: CssRule, at: number, count: number, edited: boolean) => {
    if (r.line <= 0) return ''
    const last = r.declarations.at(-1)?.line
    if (edited || !last) return at + 1 + count
    return (last === r.line ? last : last + 1) + at - r.line
  }
  const where = own.line > 0 ? `:${own.line}` : ''
  const slash = own.file.lastIndexOf('/') + 1
  // Long paths give way from the middle: the folder first, then the name; the line always shows.
  const fileLabel = (
    <>
      {slash ? <span className={s.blockDir}>{own.file.slice(0, slash)}</span> : null}
      <span className={s.blockBase}>{own.file.slice(slash)}</span>
      {where ? <span className={s.blockLine}>{where}</span> : null}
    </>
  )

  return (
    <section
      ref={(el) => {
        section.current = el
        if (typeof ref === 'function') ref(el)
        else if (ref) (ref as { current: HTMLElement | null }).current = el
      }}
      aria-label={label}
      {...props}
      className={cx(s.block, className)}
    >
      {own.others && !readOnly && onOnlyThis ? (
        // Webflow's shared-class notice: say that an edit reaches other elements, offer the way out.
        <div className={s.shared} role="note">
          <p className={s.sharedText}>
            Also changes {own.others} other {own.others === 1 ? 'element' : 'elements'}.
          </p>
          <button type="button" className={s.sharedAction} onClick={onOnlyThis}>
            Only this one
          </button>
        </div>
      ) : null}
      <header
        className={s.blockHead}
        data-movable={onHeadPointerDown ? '' : undefined}
        onPointerDown={
          onHeadPointerDown
            ? (e) => {
                if (e.button !== 0 || (e.target as Element).closest('button')) return
                onHeadPointerDown(e)
              }
            : undefined
        }
      >
        <button
          ref={toggle}
          type="button"
          className={s.scrubSwitch}
          aria-pressed={mode === 'scrub'}
          disabled={readOnly}
          aria-label="Scrub numbers"
          title="Scrub numbers"
          onClick={() => setMode(mode === 'code' ? 'scrub' : 'code')}
        >
          <RulerNeedle size={14} aria-hidden />
        </button>
        {onOpenFile ? (
          <button
            type="button"
            className={`${s.blockFile} ${s.blockFileLink}`}
            title={`Open ${own.file}${own.line > 0 ? ` at line ${own.line}` : ''} (Ctrl+Shift+E)`}
            onClick={() => onOpenFile(own.file, Math.max(1, own.line))}
          >
            {fileLabel}
          </button>
        ) : (
          <span className={s.blockFile} title={`${own.file}${where}`}>
            {fileLabel}
          </span>
        )}
        {onClose ? (
          <button
            type="button"
            className={s.blockClose}
            aria-label="Close"
            title="Close (Esc)"
            onClick={onClose}
          >
            <X size={14} aria-hidden />
          </button>
        ) : null}
      </header>
      <div className={s.blockBody}>
        {rules.map((r, index) => {
          const showFile = r.file !== file
          file = r.file
          const mine = r === own && !readOnly
          const switchable = !mine && !!r.editable && !!onEditRule
          const count = mine ? lines.length : r.declarations.length
          const at = lineOf(r)
          return (
            <div
              key={`${r.file}:${r.line}:${r.selector}`}
              className={s.rule}
              data-state={r.state || undefined}
              data-switchable={switchable || undefined}
              {...(switchable
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `Edit ${r.selector} (${r.file}:${r.line})`,
                    onClick: () => {
                      // Selecting text to copy it is not a request to edit.
                      if (!window.getSelection()?.toString()) onEditRule?.(index)
                    },
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onEditRule?.(index)
                      }
                    },
                  }
                : {})}
            >
              {showFile ? <div className={s.file}>{r.file}</div> : null}
              <div className={s.row}>
                <span className={s.ln}>{at > 0 ? at : ''}</span>
                <code className={s.code}>
                  {r.at?.length ? <span className={s.at}>{r.at.join(' ')} </span> : null}
                  <span className={s.selector}>{r.selector}</span>
                  <span className={s.punctuation}> {'{'}</span>
                  {r.others ? (
                    <span className={s.others}>
                      {' '}
                      also styles {r.others.toLocaleString()} {r.others === 1 ? 'other' : 'others'}
                    </span>
                  ) : null}
                </code>
              </div>
              {mine && mode === 'scrub' ? (
                lines.map((l, i) => (
                  <ScrubLine
                    // biome-ignore lint/suspicious/noArrayIndexKey: a line's position is its identity while scrubbing
                    key={i}
                    n={
                      lines.length === r.declarations.length
                        ? Number(declLine(r, at, i)) || 0
                        : r.line > 0
                          ? at + 1 + i
                          : 0
                    }
                    line={l}
                    ranges={ranges.current}
                    id={i}
                    onLine={(next) =>
                      write(
                        latest.current
                          .split('\n')
                          .map((x, j) => (j === i ? next : x))
                          .join('\n'),
                      )
                    }
                    onCommit={commit}
                    onBack={() => back(i)}
                  />
                ))
              ) : mine ? (
                <div
                  className={s.edit}
                  style={
                    {
                      '--caret': rowOf(caret ?? 0),
                      '--caret-rows': rows[caret ?? 0] ?? 1,
                      '--band-offset': `${offset}px`,
                    } as React.CSSProperties
                  }
                  data-editing={caret !== null || undefined}
                >
                  <span className={s.band} aria-hidden />
                  <span className={s.gutter} aria-hidden>
                    {lines.map((_, i) => (
                      <span
                        // biome-ignore lint/suspicious/noArrayIndexKey: a gutter number is its line
                        key={i}
                        data-current={i === caret || undefined}
                        style={{ '--rows': rows[i] ?? 1 } as React.CSSProperties}
                      >
                        {lines.length === r.declarations.length ? declLine(r, at, i) : at + 1 + i}
                      </span>
                    ))}
                  </span>
                  <div className={s.editText}>
                    <div ref={hl} className={s.highlight} aria-hidden>
                      {lines.map((l, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: line positions
                        <div key={i}>
                          <Highlight line={l} />
                        </div>
                      ))}
                    </div>
                    {hints.listProps ? <CssHintList {...hints.listProps} /> : null}
                    <textarea
                      ref={(el) => {
                        ta.current = el
                        setTaEl(el)
                      }}
                      className={s.input}
                      aria-label={`${r.selector} rule`}
                      value={text}
                      rows={1}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoComplete="off"
                      onChange={(e) => {
                        write(e.target.value)
                        trackCaret()
                        followTyping(e.target)
                      }}
                      onClick={() => pickAt()}
                      onSelect={(e) => {
                        trackCaret()
                        // The caret leaving the picker's value closes it (keeping the value).
                        const p = pickerRef.current
                        const c = e.currentTarget.selectionStart
                        if (p && (c < p.from || c > p.to)) closePicker()
                      }}
                      onFocus={trackCaret}
                      onBlur={(e) => {
                        setCaret(null)
                        // Focus moving into the picker keeps it open; anywhere else closes it.
                        if (!section.current?.contains(e.relatedTarget as Node)) setPicker(null)
                        commit()
                      }}
                      onKeyDown={(e) => {
                        // Leave the editor without dropping focus on the page: it goes to the switch.
                        // Ctrl+Space (Alt+Down) on a colour or a font family opens its picker, focused.
                        if ((e.ctrlKey && e.key === ' ') || (e.altKey && e.key === 'ArrowDown')) {
                          if (pickAt(true)) {
                            e.preventDefault()
                            return
                          }
                        }
                        // Escape with a picker open puts its value back and closes it; the caret stays.
                        if (e.key === 'Escape' && pickerRef.current) {
                          e.preventDefault()
                          pickerRestore()
                          setPicker(null)
                          return
                        }
                        // The font list takes the arrow keys: focus moves into its search field.
                        if (
                          picker?.kind === 'font' &&
                          (e.key === 'ArrowDown' || e.key === 'ArrowUp')
                        ) {
                          e.preventDefault()
                          section.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
                          return
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          toggle.current?.focus()
                        }
                      }}
                    />
                  </div>
                </div>
              ) : (
                r.declarations.map((d, i) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: a property can repeat in one rule; position is its identity
                    key={`${d.property}:${i}`}
                    className={s.row}
                    data-overridden={d.overridden || undefined}
                  >
                    <span className={s.ln}>{declLine(r, at, i)}</span>
                    <code className={`${s.code} ${s.indent}`}>
                      <span className={s.property}>{d.property}</span>
                      <span className={s.punctuation}>: </span>
                      <Value value={d.value} />
                      <span className={s.punctuation}>;</span>
                    </code>
                    {d.overridden ? <span className="visually-hidden">(overridden)</span> : null}
                  </div>
                ))
              )}
              <div className={s.row}>
                <span className={s.ln}>
                  {braceLine(r, at, count, mine && lines.length !== r.declarations.length)}
                </span>
                <code className={s.code}>
                  <span className={s.punctuation}>{'}'}</span>
                </code>
              </div>
            </div>
          )
        })}
      </div>
      {picker ? (
        <div
          ref={pickerBox}
          className={s.picker}
          data-side={place.side}
          style={{ top: place.top }}
          role="dialog"
          aria-label={`${picker.kind === 'font' ? 'Font' : 'Color'} of ${own.selector}`}
          onKeyDown={(e) => {
            // FontPicker handles its own Escape (and marks it); otherwise put the value back here.
            if (e.key !== 'Escape' || e.defaultPrevented) return
            e.preventDefault()
            pickerRestore()
            setPicker(null)
            ta.current?.focus()
          }}
          onBlur={(e) => {
            // Focus leaving the block and the picker: keep the value, close.
            if (!section.current?.contains(e.relatedTarget as Node)) closePicker()
          }}
        >
          {picker.kind === 'font' ? (
            <FontPicker
              key={picker.from}
              value={pickerValue}
              documentFonts={documentFonts ?? []}
              onPreview={pickerWrite}
              onCommit={(v) => {
                pickerCommit(v)
                refocus()
                setPicker(null)
              }}
              onCancel={() => {
                pickerRestore()
                refocus()
                setPicker(null)
              }}
            />
          ) : (
            <ColorPicker
              key={picker.from}
              color={pickerValue.replace(/\s*\/\s*[\d.]+%?\s*\)$/, ')')}
              opacity={alphaOf(pickerValue)}
              onPreview={(v) =>
                pickerWrite(v.opacity < 1 ? withAlpha(v.color, v.opacity) : v.color)
              }
              onCommit={(v) =>
                pickerCommit(v.opacity < 1 ? withAlpha(v.color, v.opacity) : v.color)
              }
              // A cancelled drag (or a step that changed nothing) puts the value back; the picker stays.
              onCancel={pickerRestore}
            />
          )}
        </div>
      ) : null}
    </section>
  )
}

// One line of the own rule in scrub mode: the code as it is, each number a slider. Dragging one lays
// an InlineRuler over the line until you let go; the number stays in place (and keeps focus) under it.
function ScrubLine({
  n,
  line,
  id,
  ranges,
  onLine,
  onCommit,
  onBack,
}: {
  n: number
  line: string
  id: number
  ranges: Map<string, ScrubKnob>
  onLine: (next: string) => void
  onCommit: () => void
  onBack: () => void
}) {
  const [held, setHeld] = useState<number | null>(null)
  const d = splitDeclaration(line)
  if (!d) {
    return (
      <div className={`${s.row} ${s.scrubRow}`}>
        <span className={s.ln}>{n > 0 ? n : ''}</span>
        <code className={`${s.code} ${s.indent}`}>{line}</code>
      </div>
    )
  }
  const knobs = scrubKnobs(d.prop, d.value).map((kn) => {
    const key = `${id}|${d.prop}|${kn.k}`
    const fixed = ranges.get(key) ?? kn
    if (!ranges.has(key)) ranges.set(key, kn)
    return {
      ...kn,
      min: Math.min(fixed.min, kn.num),
      max: Math.max(fixed.max, kn.num),
      step: fixed.step,
    }
  })
  const set = (kn: ScrubKnob, v: number) => {
    const value = scrubWrite(d.prop, d.value, kn, v)
    if (value !== d.value) onLine(d.lead + d.prop + d.colon + value + d.end)
  }
  const parts: ReactNode[] = []
  let at = 0
  for (const kn of knobs) {
    parts.push(<Value key={`t${kn.k}`} value={d.value.slice(at, kn.at)} />)
    parts.push(
      <ScrubNumber
        key={`n${kn.k}`}
        knob={kn}
        onValue={(v) => set(kn, v)}
        onHold={(on) => setHeld(on ? kn.k : null)}
        onCommit={onCommit}
        onBack={onBack}
      />,
    )
    at = kn.at + kn.text.length
  }
  parts.push(<Value key="end" value={d.value.slice(at)} />)
  const heldKnob = held === null ? null : knobs[held]
  return (
    <div className={`${s.row} ${s.scrubRow}`}>
      <span className={s.ln}>{n}</span>
      <code className={`${s.code} ${s.indent}`}>
        <span className={s.property}>{d.prop}</span>
        <span className={s.punctuation}>: </span>
        {parts}
        <span className={s.punctuation}>;</span>
      </code>
      {heldKnob ? (
        <InlineRuler
          label={heldKnob.name}
          value={heldKnob.num}
          unit={heldKnob.unit}
          min={heldKnob.min}
          max={heldKnob.max}
          step={heldKnob.step}
        />
      ) : null}
    </div>
  )
}

const PX_PER_STEP = 6

interface Drag {
  x: number
  y: number
  last: number
  /** Pointer travel since the drag began, with Shift's ×10 applied per move (not retroactively). */
  acc: number
  base: number
  drag: boolean
  thr: number
}

// A number you can drag: past 3px (10px on touch) a press becomes a drag at 6px a step; Shift moves
// ×10 from wherever it's pressed. Escape, a cancelled touch or a lost pointer put the value back.
// Arrows step (Shift ×10), Page Up/Down step 10, Home/End jump to the range's ends, Enter goes back
// to the code on this line.
function ScrubNumber({
  knob,
  onValue,
  onHold,
  onCommit,
  onBack,
}: {
  knob: ScrubKnob
  onValue: (v: number) => void
  onHold: (on: boolean) => void
  onCommit: () => void
  onBack: () => void
}) {
  const g = useRef<Drag | null>(null)
  const esc = useRef<((e: KeyboardEvent) => void) | null>(null)
  // The Escape listener outlives this render; it must write through today's line, not the one the
  // drag started on, or putting the old value back compares against stale text and does nothing.
  const cb = useRef({ onValue, onHold, onCommit })
  cb.current = { onValue, onHold, onCommit }
  const text = scrubFormat(knob.num, knob.step) + knob.unit
  const finish = (keep: boolean) => {
    const p = g.current
    g.current = null
    if (esc.current) window.removeEventListener('keydown', esc.current, true)
    esc.current = null
    if (!p?.drag) return
    if (!keep) cb.current.onValue(p.base)
    cb.current.onHold(false)
    if (keep) cb.current.onCommit()
  }
  const down = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    g.current = {
      x: e.clientX,
      y: e.clientY,
      last: e.clientX,
      acc: 0,
      base: knob.num,
      drag: false,
      thr: e.pointerType === 'mouse' ? 3 : 10,
    }
  }
  const move = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const p = g.current
    if (!p) return
    if (!p.drag && Math.hypot(e.clientX - p.x, e.clientY - p.y) < p.thr) return
    if (!p.drag) {
      p.drag = true
      onHold(true)
      esc.current = (k: KeyboardEvent) => {
        if (k.key !== 'Escape') return
        k.preventDefault()
        k.stopPropagation()
        finish(false)
      }
      window.addEventListener('keydown', esc.current, true)
    }
    p.acc += (e.clientX - p.last) * (e.shiftKey ? 10 : 1)
    p.last = e.clientX
    onValue(p.base + (p.acc / PX_PER_STEP) * knob.step)
  }
  return (
    <span
      className={s.scrubNumber}
      role="slider"
      tabIndex={0}
      aria-label={knob.name}
      aria-valuemin={knob.min}
      aria-valuemax={knob.max}
      aria-valuenow={knob.num}
      aria-valuetext={text}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(false)}
      onLostPointerCapture={() => finish(false)}
      onKeyDown={(e) => {
        const st = knob.step * (e.shiftKey ? 10 : 1)
        const to: Record<string, number> = {
          ArrowRight: knob.num + st,
          ArrowUp: knob.num + st,
          ArrowLeft: knob.num - st,
          ArrowDown: knob.num - st,
          PageUp: knob.num + knob.step * 10,
          PageDown: knob.num - knob.step * 10,
          Home: knob.min,
          End: knob.max,
        }
        const v = to[e.key]
        if (v !== undefined) {
          e.preventDefault()
          onValue(v)
          onCommit()
        } else if (e.key === 'Enter') {
          e.preventDefault()
          onBack()
        }
      }}
    >
      {text}
    </span>
  )
}

// The needle sits this far right of centre, so the label on the left keeps its room.
const NEEDLE_RIGHT_OF_CENTRE = 40

/**
 * The ruler a CSS line turns into while one of its numbers is dragged (decided on the canvas as
 * "57 Tidy"): a raised box over the line with the property's name on the left, ticks along the
 * bottom (one per step, a long one every 10, counted from 0 so they land on round numbers), the value
 * in a blue pill on the needle, and the stretch past the range shaded. Decorative: the number being
 * dragged is the slider screen readers hear. One code line tall (`size-code-line`), full width.
 */
export function InlineRuler({
  label,
  value,
  unit = '',
  min,
  max,
  step,
  pxPerStep = PX_PER_STEP,
}: {
  /** What the number is, e.g. "padding inline". */
  label: string
  value: number
  unit?: string
  min: number
  max: number
  step: number
  pxPerStep?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLElement>(null)
  const name = useRef<HTMLElement>(null)
  const [w, setW] = useState(0)
  const [pillW, setPillW] = useState(0)
  const [nameW, setNameW] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setW(el.clientWidth)
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The pill and label change width with their text; measured so everything lands on whole pixels.
  useLayoutEffect(() => {
    if (pill.current && pill.current.offsetWidth !== pillW) setPillW(pill.current.offsetWidth)
    if (name.current && name.current.offsetWidth !== nameW) setNameW(name.current.offsetWidth)
  })
  const c = Math.round(w / 2 + NEEDLE_RIGHT_OF_CENTRE)
  const at = (v: number) => c + ((v - value) / step) * pxPerStep
  return (
    <div
      ref={box}
      className={s.ruler}
      aria-hidden
      style={
        {
          '--z': `${at(0)}px`,
          '--px': `${pxPerStep}px`,
          '--name-w': `${nameW}px`,
        } as React.CSSProperties
      }
    >
      <div className={s.rulerScale}>
        <div className={s.rulerTape} />
        <div className={s.rulerOut} style={{ left: 0, width: Math.max(0, at(min)) }} />
        <div className={s.rulerOut} style={{ left: Math.min(w, at(max)), right: 0 }} />
      </div>
      <b ref={name} className={s.rulerName}>
        {label}
      </b>
      <b ref={pill} className={s.rulerValue} style={{ left: c - Math.round(pillW / 2) }}>
        {scrubFormat(scrubClamp({ min, max, step }, value), step)}
        {unit}
      </b>
      <i className={s.rulerNeedle} style={{ left: c - 1 }} />
    </div>
  )
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The dotted funnel from a picked element to its CssRuleBlock (decided on the canvas, object 79
 * "Funnel, dotted"): the element's two near corners join the block's two near corners, a faint
 * accent fill between them, and the block edged to match, so it reads as the element opened up.
 * `from` is the element's box, `to` the block's, both in the coordinates of the positioned parent
 * it is drawn in. It opens toward whichever side the block is on (right, left or below).
 * Decorative: hidden from screen readers and from the pointer.
 */
export function Funnel({
  from: e,
  to: b,
  head = 26,
}: {
  from: Rect
  to: Rect
  /** Height of the block's blue header: the dotted edge starts under it, never on the bar. */
  head?: number
}) {
  // One pixel out from both boxes, so the dots sit just outside the selection ring and the block.
  const E = { l: e.x - 1, r: e.x + e.width + 1, t: e.y - 1, b: e.y + e.height + 1 }
  // The block's dots sit inside its edge (half the 1.5px stroke), flush with the blue header's sides.
  const B = { l: b.x + 0.75, r: b.x + b.width - 0.75, t: b.y, b: b.y + b.height - 0.75 }
  const overlapX = !(B.l >= E.r || B.r <= E.l)
  const below = B.t >= E.b && overlapX
  const above = B.b <= E.t && overlapX
  const right = B.l >= E.r
  // Two edges, each from an element corner to the matching block corner.
  const [p1, p2, q1, q2] = below
    ? [
        [E.l, E.b],
        [E.r, E.b],
        [B.l, B.t],
        [B.r, B.t],
      ]
    : above
      ? [
          [E.l, E.t],
          [E.r, E.t],
          [B.l, B.b],
          [B.r, B.b],
        ]
      : right
        ? [
            [E.r, E.t],
            [E.r, E.b],
            [B.l, B.t],
            [B.l, B.b],
          ]
        : [
            [E.l, E.t],
            [E.l, E.b],
            [B.r, B.t],
            [B.r, B.b],
          ]
  const pt = (p: number[]) => `${p[0]} ${p[1]}`
  // Nothing of the join is drawn over the block itself (it can be dragged over the element): the
  // fill, lines and element pins are masked out of the block's box; its own edge and pins stay.
  const mask = `funnel-${useId().replace(/:/g, '')}`
  return (
    <svg className={s.funnel} aria-hidden focusable="false">
      <defs>
        <mask
          id={mask}
          maskUnits="userSpaceOnUse"
          x="-100000"
          y="-100000"
          width="200000"
          height="200000"
        >
          <rect x="-100000" y="-100000" width="200000" height="200000" fill="white" />
          <rect x={b.x} y={b.y} width={b.width} height={b.height} fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${mask})`}>
        <path className={s.funnelFill} d={`M${pt(p1)}L${pt(q1)}L${pt(q2)}L${pt(p2)}Z`} />
        <path className={s.funnelLine} d={`M${pt(p1)}L${pt(q1)}M${pt(p2)}L${pt(q2)}`} />
        {[p1, p2].map((c) => (
          <rect
            key={pt(c)}
            className={s.funnelPin}
            x={(c[0] ?? 0) - 2}
            y={(c[1] ?? 0) - 2}
            width={4}
            height={4}
          />
        ))}
      </g>
      {/* A 4px square pin at each block end of both lines (the old Leader's pins, smaller). */}
      {[q1, q2].map((c) => (
        <rect
          key={pt(c)}
          className={s.funnelPin}
          x={(c[0] ?? 0) - 2}
          y={(c[1] ?? 0) - 2}
          width={4}
          height={4}
        />
      ))}
      <path
        className={s.funnelLine}
        d={`M${B.l} ${b.y + head}L${B.l} ${B.b}L${B.r} ${B.b}L${B.r} ${b.y + head}`}
      />
    </svg>
  )
}
