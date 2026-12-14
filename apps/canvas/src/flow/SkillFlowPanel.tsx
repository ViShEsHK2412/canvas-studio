// The skill-flow panel (planning 14, design: canvas object-120 "Flow 6 · Box F diagram"). Pure view:
// everything it shows comes in through props, every edit goes out through `onChange`. SkillFlow.tsx
// feeds it from the server; the states workbench feeds it fixtures.

import { Button, IconButton, Popover } from '@canvas/ui'
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  ClipboardPaste,
  Columns2,
  Copy,
  GitBranchPlus,
  LayoutTemplate,
  Lock,
  Plus,
  Scissors,
  Search,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type {
  FlowRun,
  FlowStep,
  FlowTemplate,
  FlowTemplates,
  FlowView,
  SkillInfo,
} from '../state/api.ts'
import s from './flow.module.css'
import {
  addBeside,
  addChild,
  addRoot,
  ago,
  append,
  blocksOf,
  graft,
  insertRoot,
  kids,
  onCard,
  PHASES,
  type Phase,
  removeAll,
  rows,
  STATUS_LABEL,
  type Status,
  setText,
  stepStatus,
} from './model.ts'
import { TemplateMenu } from './TemplateMenu.tsx'

type Added = { steps: FlowStep[]; step: FlowStep | null }
/** Adds a step with this skill where a + or toolbar button points; the result is committed after. */
type Make = (steps: FlowStep[], skill: string) => Added

export type FlowData =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; flow: FlowView; skills: SkillInfo[] }

export interface SkillFlowPanelProps {
  data: FlowData
  onChange: (steps: FlowStep[]) => void
  /** Steps were removed or replaced: the host offers Undo (puts `before` back). */
  onRemoved?: (message: string, before: FlowStep[]) => void
  /** The user's saved flows (null while loading). Leave out to hide the Templates menu. */
  templates?: FlowTemplates | null
  /** Rejects with the reason when the server refuses; the menu shows it. */
  onSaveTemplate?: (name: string, steps: FlowStep[]) => Promise<void>
  onDeleteTemplate?: (t: FlowTemplate) => void
  onRetry: () => void
  onClose: () => void
  /** For "4 min ago"; the workbench pins it. */
  now?: number
}

const WIDTH_KEY = 'canvas.skillFlow.width'
const MIN_W = 400
const DEFAULT_W = 608
const maxWidth = () => Math.max(MIN_W, window.innerWidth - 32)

/** The panel's width: dragged from its left edge like the files panel, kept between sessions. */
function useWidth() {
  const [width, set] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_W)
  const clamp = (w: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_W, w)))
  const setWidth = (w: number) => {
    const v = clamp(w)
    set(v)
    localStorage.setItem(WIDTH_KEY, String(v))
  }
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startW = width
    const move = (m: PointerEvent) => setWidth(startW + (startX - m.clientX))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16
    // It grows to the left: ArrowLeft widens it.
    const next =
      e.key === 'ArrowLeft'
        ? width + step
        : e.key === 'ArrowRight'
          ? width - step
          : e.key === 'Home'
            ? maxWidth()
            : e.key === 'End'
              ? MIN_W
              : null
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    setWidth(next)
  }
  return { width: clamp(width), drag, key, reset: () => setWidth(DEFAULT_W) }
}

const ICON: Record<Status, typeof CircleCheck> = {
  ran: CircleCheck,
  skipped: CircleMinus,
  user_only: Lock,
  waiting: CircleDashed,
  unreached: CircleDashed,
  none: CircleDashed,
  missing: CircleAlert,
}

export function SkillFlowPanel({
  data,
  onChange,
  onRemoved,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onRetry,
  onClose,
  now = Date.now(),
}: SkillFlowPanelProps) {
  const [tplOpen, setTplOpen] = useState(false)
  const tplButton = useRef<HTMLButtonElement | null>(null)
  // Selected steps: a click selects one, Shift (or Ctrl/Cmd) + click adds to or takes from the set.
  const [sel, setSelected] = useState<ReadonlySet<string>>(new Set())
  const setSel = (id: string | null) => setSelected(new Set(id ? [id] : []))
  const [picker, setPicker] = useState<{ label: string; make: Make } | null>(null)
  // The copied or cut block (a step with everything under it); pasted through any + or Ctrl+V.
  const [clip, setClip] = useState<FlowStep[][] | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const size = useWidth()
  // A tree wider than the panel opens centred on its trunk, not scrolled to the far left.
  const isReady = data.state === 'ready'
  useLayoutEffect(() => {
    const b = body.current
    // A multiple of 4px is a whole device pixel at 100–200% zoom, so the cards stay sharp.
    if (isReady && b) b.scrollLeft = Math.round((b.scrollWidth - b.clientWidth) / 8) * 4
  }, [isReady])
  const body = useRef<HTMLDivElement>(null)

  const ready = data.state === 'ready' ? data : null
  const steps = ready?.flow.steps ?? []
  const run = ready?.flow.run ?? null
  const broken = ready?.flow.broken
  const known = useMemo(
    () => new Map((ready?.skills ?? []).map((k) => [k.name, k])),
    [ready?.skills],
  )
  const statusOf = (step: FlowStep) => stepStatus(steps, run, known, step)

  const focusStep = (id: string) =>
    requestAnimationFrame(() =>
      body.current
        ?.querySelector<HTMLElement>(`[data-step="${CSS.escape(id)}"]`)
        // A new step takes focus for Delete/typing, without the keyboard ring a click never asked for.
        ?.focus({ focusVisible: false } as FocusOptions),
    )
  const commit = (out: Added) => {
    onChange(out.steps)
    if (!out.step) return
    setSel(out.step.id)
    focusStep(out.step.id)
  }
  const pick = (el: HTMLElement, label: string, make: Make) => {
    anchor.current = el
    setPicker({ label, make })
  }
  /**
   * Adds the copied blocks where `make` adds a step, one after another: in sequence at a + between or
   * after steps, side by side under or beside a step.
   */
  const paste = (make: Make) => {
    if (!clip?.length) return
    let out: Added = { steps, step: null }
    const heads: string[] = []
    for (const block of clip) {
      const head = block[0]
      if (!head) continue
      out = graft(make(out.steps, head.skill), block)
      if (out.step) heads.push(out.step.id)
    }
    onChange(out.steps)
    setSelected(new Set(heads))
    if (heads[0]) focusStep(heads[0])
  }
  /** The steps an action on `id` covers: the whole selection when `id` is in it, else just `id`. */
  const targets = (id: string) => (sel.has(id) ? sel : new Set([id]))
  const removeSteps = (ids: ReadonlySet<string>, verb = 'Removed') => {
    const first = steps.find((x) => ids.has(x.id))
    if (!first) return
    const out = removeAll(steps, ids)
    setSel(null)
    onChange(out.steps)
    const others = out.removed - 1
    onRemoved?.(
      others > 0 ? `${verb} ${first.skill} and ${others} more` : `${verb} ${first.skill}`,
      steps,
    )
  }

  const card = (step: FlowStep) => (
    <StepCard
      key={step.id}
      step={step}
      steps={steps}
      st={statusOf(step)}
      selected={sel.has(step.id)}
      onSelect={(on, add) => {
        if (!add) return setSel(on ? step.id : null)
        setSelected((prev) => {
          const next = new Set(prev)
          if (on) next.add(step.id)
          else next.delete(step.id)
          return next
        })
      }}
      onText={(field, text) => onChange(setText(steps, step.id, field, text))}
      onRemove={() => removeSteps(targets(step.id))}
      onCopy={() => setClip(blocksOf(steps, targets(step.id)))}
      onCut={() => {
        setClip(blocksOf(steps, targets(step.id)))
        removeSteps(targets(step.id), 'Cut')
      }}
      onPaste={clip ? () => paste((cur, skill) => addChild(cur, step.id, skill)) : undefined}
      onBeside={(el) =>
        pick(el, `Add a step beside ${step.skill}`, (cur, skill) => addBeside(cur, step.id, skill))
      }
      onBranch={(el) =>
        pick(el, `Add a branch under ${step.skill}`, (cur, skill) => addChild(cur, step.id, skill))
      }
    />
  )
  const addButton = (label: string, make: Make) => (
    <AddButton
      label={label}
      expanded={picker?.label === label}
      onPick={(el) => pick(el, label, make)}
    />
  )
  const branchCol = (step: FlowStep) => {
    const under = kids(steps, step.id)
    return (
      <div key={step.id} className={s.branch}>
        <div className={s.wire} />
        {card(step)}
        {under.length ? (
          <>
            <div className={s.wire} />
            {split(under)}
          </>
        ) : (
          <>
            <div className={s.end} />
            {addButton(`Add a step under ${step.skill}`, (cur, skill) =>
              addChild(cur, step.id, skill),
            )}
          </>
        )}
        <div className={s.tail} />
      </div>
    )
  }
  const split = (under: FlowStep[]) => (
    <div className={s.split} data-one={under.length === 1 || undefined}>
      {under.map(branchCol)}
    </div>
  )
  // The line into a top-level step carries a + that inserts a step there (React Flow's edge button).
  const gap = (p: Phase, before: FlowStep) => {
    const label = `Add a step before ${before.skill}`
    return (
      <div className={s.gap}>
        <AddButton
          label={label}
          expanded={picker?.label === label}
          onPick={(el) => pick(el, label, (cur, skill) => insertRoot(cur, skill, p, before.id))}
        />
      </div>
    )
  }
  const phase = (p: Phase, name: string) => (
    <section key={p} className={s.phase} aria-label={name}>
      <span className={s.pill}>{name}</span>
      {rows(steps, p).map((row) => {
        const step = row[0] as FlowStep
        if (row.length > 1)
          return (
            <div key={step.id} className={s.root}>
              {gap(p, step)}
              {split(row)}
            </div>
          )
        const under = kids(steps, step.id)
        return (
          <div key={step.id} className={s.root}>
            {gap(p, step)}
            {card(step)}
            {under.length > 0 && (
              <>
                <div className={s.wire} />
                {split(under)}
              </>
            )}
          </div>
        )
      })}
      <div className={s.end} />
      {addButton(`Add a step ${name.toLowerCase()}`, (cur, skill) => addRoot(cur, skill, p))}
    </section>
  )

  return (
    <section
      className={s.panel}
      style={{ width: size.width }}
      aria-label="Skill flow"
      data-chrome
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) onClose()
      }}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a window splitter is a focusable separator (APG); <hr> can't take focus or a value */}
      <div
        className={s.divider}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the skill flow"
        aria-valuenow={size.width}
        aria-valuemin={MIN_W}
        aria-valuemax={maxWidth()}
        tabIndex={0}
        onPointerDown={size.drag}
        onKeyDown={size.key}
        onDoubleClick={size.reset}
      />
      <header className={s.head}>
        <h2 className={s.title}>Skill flow</h2>
        {onSaveTemplate && ready && !broken && (
          <IconButton
            ref={tplButton}
            label="Templates"
            shape="panel"
            aria-expanded={tplOpen}
            onClick={() => setTplOpen((o) => !o)}
          >
            <LayoutTemplate size={14} aria-hidden />
          </IconButton>
        )}
        <IconButton label="Close skill flow" shape="panel" onClick={onClose}>
          <X size={14} aria-hidden />
        </IconButton>
      </header>
      {ready && !broken && <Summary steps={steps} run={run} now={now} statusOf={statusOf} />}
      {data.state === 'loading' ? (
        <p className={s.note} role="status">
          Reading the skill flow…
        </p>
      ) : data.state === 'error' ? (
        <div className={s.note} role="alert">
          <p>Couldn't load the skill flow.</p>
          <p className={s.hint}>{data.message}</p>
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : broken ? (
        <div className={s.note} role="alert">
          <TriangleAlert className={s.warn} size={14} aria-hidden />
          <p>.canvas/flow.json can't be read.</p>
          <p className={s.code}>{broken}</p>
          <p className={s.hint}>
            Fix the file and the flow comes back. Editing is off so nothing overwrites it.
          </p>
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : (
        <div
          ref={body}
          className={s.body}
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest('[data-step]') && !e.shiftKey) setSel(null)
          }}
        >
          {ready?.flow.problems.some((p) => !onCard(p)) && (
            <ul className={s.problems}>
              {ready.flow.problems
                .filter((p) => !onCard(p))
                .map((p) => (
                  <li key={p}>{p}</li>
                ))}
            </ul>
          )}
          <div className={s.flow}>{PHASES.map(({ id, name }) => phase(id, name))}</div>
        </div>
      )}
      {onSaveTemplate && ready && (
        <Popover
          open={tplOpen}
          onClose={() => setTplOpen(false)}
          anchor={tplButton}
          label="Templates"
        >
          {tplOpen && (
            <TemplateMenu
              list={templates ?? null}
              steps={steps}
              onSave={(name) => onSaveTemplate(name, steps)}
              onDelete={(t) => onDeleteTemplate?.(t)}
              onUse={(t, how) => {
                setTplOpen(false)
                setSel(null)
                if (how === 'add') return onChange(append(steps, t.steps))
                onChange(append([], t.steps))
                if (steps.length) onRemoved?.(`Replaced the flow with “${t.name}”`, steps)
              }}
            />
          )}
        </Popover>
      )}
      {ready && (
        <Popover
          open={!!picker}
          onClose={() => setPicker(null)}
          anchor={anchor}
          label={picker?.label ?? 'Add a step'}
        >
          {picker && (
            <Picker
              skills={ready.skills}
              used={new Set(steps.map((x) => x.skill))}
              clip={clip}
              onPaste={() => {
                const make = picker.make
                setPicker(null)
                paste(make)
              }}
              onPick={(skill) => {
                const make = picker.make
                setPicker(null)
                commit(make(steps, skill))
              }}
              onClose={() => setPicker(null)}
            />
          )}
        </Popover>
      )}
    </section>
  )
}

function Summary({
  steps,
  run,
  now,
  statusOf,
}: {
  steps: FlowStep[]
  run: FlowRun | null
  now: number
  statusOf: (step: FlowStep) => { status: Status }
}) {
  if (!run || !steps.length) return null
  const c = { ran: 0, skipped: 0, user_only: 0, missing: 0, other: 0 }
  for (const step of steps) {
    const k = statusOf(step).status
    if (k === 'ran' || k === 'skipped' || k === 'user_only' || k === 'missing') c[k]++
    else c.other++
  }
  const parts = [
    [c.ran, 'ran'],
    [c.skipped, 'skipped'],
    [c.user_only, 'only you'],
    [c.missing, 'not found'],
    [c.other, run.live ? 'waiting' : 'not run'],
  ]
    .filter(([n]) => n)
    .map(([n, l]) => `${n} ${l}`)
    .join(' · ')
  return (
    <p className={s.sub}>
      <span>{run.live ? 'Building now' : `Last build · ${ago(run.at, now)}`}</span>
      <span className="num">{parts}</span>
    </p>
  )
}

function StepCard({
  step,
  steps,
  st,
  selected,
  onSelect,
  onText,
  onRemove,
  onCopy,
  onCut,
  onPaste,
  onBeside,
  onBranch,
}: {
  step: FlowStep
  steps: FlowStep[]
  st: { status: Status; reason: string }
  selected: boolean
  /** `add`: Shift/Ctrl/Cmd was held, so the rest of the selection stays. */
  onSelect: (on: boolean, add?: boolean) => void
  onText: (field: 'when' | 'note', text: string) => void
  onRemove: () => void
  onCopy: () => void
  onCut: () => void
  /** Pastes the copied block under this step; absent when nothing is copied. */
  onPaste?: (() => void) | undefined
  onBeside: (el: HTMLElement) => void
  onBranch: (el: HTMLElement) => void
}) {
  const Icon = ICON[st.status]
  const isBranch = steps.some((x) => x.next?.includes(step.id))
  const pre = isBranch ? 'If' : 'When'
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(!selected)
    } else if ((e.ctrlKey || e.metaKey) && ['c', 'x', 'v'].includes(e.key.toLowerCase())) {
      const k = e.key.toLowerCase()
      if (k === 'v' && !onPaste) return
      e.preventDefault()
      if (k === 'c') onCopy()
      else if (k === 'x') onCut()
      else onPaste?.()
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      onRemove()
    } else if (e.key === 'Escape' && selected) {
      e.stopPropagation()
      onSelect(false)
    }
  }
  return (
    <article
      className={s.card}
      data-step={step.id}
      data-selected={selected || undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a step is selected and removed from the keyboard (Enter, Delete), like a node in React Flow
      tabIndex={0}
      aria-label={`${step.skill}, ${STATUS_LABEL[st.status]}${selected ? ', selected' : ''}`}
      onKeyDown={onKey}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('[contenteditable]')) return
        onSelect(!selected, e.shiftKey || e.ctrlKey || e.metaKey)
      }}
      onMouseDown={(e) => {
        // Shift-click adds the step; without this the browser also selects the text in between.
        if (e.shiftKey && !(e.target as HTMLElement).closest('[contenteditable]'))
          e.preventDefault()
      }}
      onFocus={(e) => {
        if (e.target !== e.currentTarget && !selected) onSelect(true)
      }}
    >
      {
        // React Flow's NodeToolbar: the step's actions, above it, shown on hover or keyboard focus.
        <div
          className={s.toolbar}
          role="toolbar"
          aria-label={`${step.skill} actions`}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <IconButton label="Add a step beside" onClick={(e) => onBeside(e.currentTarget)}>
            <Columns2 size={14} aria-hidden />
          </IconButton>
          <IconButton label="Add a branch" onClick={(e) => onBranch(e.currentTarget)}>
            <GitBranchPlus size={14} aria-hidden />
          </IconButton>
          <IconButton label="Copy" shortcut="Ctrl+C" onClick={onCopy}>
            <Copy size={14} aria-hidden />
          </IconButton>
          <IconButton label="Cut" shortcut="Ctrl+X" onClick={onCut}>
            <Scissors size={14} aria-hidden />
          </IconButton>
          {onPaste && (
            <IconButton label="Paste under" shortcut="Ctrl+V" onClick={onPaste}>
              <ClipboardPaste size={14} aria-hidden />
            </IconButton>
          )}
          <IconButton label="Remove step" shortcut="Delete" onClick={onRemove}>
            <Trash2 size={14} aria-hidden />
          </IconButton>
        </div>
      }
      <header className={s.cardHead}>
        <span className={s.skill} title={`/${step.skill}`}>
          /{step.skill}
        </span>
        <span className={s.status} data-status={st.status} title={st.reason}>
          <Icon size={12} strokeWidth={2.5} aria-hidden />
          {STATUS_LABEL[st.status]}
        </span>
      </header>
      <div className={s.well}>
        <Field
          label={pre}
          value={step.when ?? ''}
          placeholder="Always"
          name={`${pre} for ${step.skill}`}
          onCommit={(t) => onText('when', t)}
        />
        <Field
          label="Note"
          value={step.note ?? ''}
          placeholder="Add a note"
          name={`Note for ${step.skill}`}
          hidden={!step.note && !selected}
          onCommit={(t) => onText('note', t)}
        />
      </div>
    </article>
  )
}

/** Inline editable text (DESIGN: no fill; lighter on hover, the caret while editing). */
function Field({
  label,
  value,
  placeholder,
  name,
  hidden,
  onCommit,
}: {
  label: string
  value: string
  placeholder: string
  name: string
  hidden?: boolean
  onCommit: (text: string) => void
}) {
  const ref = useRef<HTMLSpanElement>(null)
  if (hidden) return null
  return (
    <div className={s.row}>
      <span className={s.k}>{label}</span>
      {/* biome-ignore lint/a11y/useSemanticElements: inline text that wraps to two lines; an input can't */}
      <span
        // Re-mount on an outside change so the uncontrolled text follows the file.
        key={value}
        ref={ref}
        className={s.v}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        tabIndex={0}
        role="textbox"
        aria-label={name}
        data-ph={placeholder}
        title={value || undefined}
        spellCheck={false}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.currentTarget.textContent = value
            e.currentTarget.blur()
          }
        }}
        onBlur={(e) => {
          const t = (e.currentTarget.textContent ?? '').replace(/\s+/g, ' ').trim()
          if (t !== value) onCommit(t)
          else e.currentTarget.textContent = value
        }}
      >
        {value}
      </span>
    </div>
  )
}

function AddButton({
  label,
  expanded,
  onPick,
}: {
  label: string
  expanded: boolean
  onPick: (el: HTMLElement) => void
}) {
  return (
    <button
      type="button"
      className={s.add}
      aria-label={label}
      aria-expanded={expanded}
      title={label}
      onClick={(e) => onPick(e.currentTarget)}
    >
      <Plus size={12} strokeWidth={2.5} aria-hidden />
    </button>
  )
}

function Picker({
  skills,
  used,
  clip,
  onPaste,
  onPick,
  onClose,
}: {
  skills: SkillInfo[]
  used: Set<string>
  /** The copied block, offered first so any + can paste it. */
  clip: FlowStep[][] | null
  onPaste: () => void
  onPick: (skill: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return skills
    return skills
      .filter((x) => x.name.includes(t) || x.description.toLowerCase().includes(t))
      .sort((a, b) => Number(b.name.includes(t)) - Number(a.name.includes(t)))
  }, [q, skills])
  const firstOk = (from: number, dir: 1 | -1) => {
    for (let n = 0, i = from; n < list.length; n++, i = (i + dir + list.length) % list.length)
      if (!list[i]?.userOnly) return i
    return -1
  }
  const cur = list[active]?.userOnly ? firstOk(active, 1) : active
  const move = (dir: 1 | -1) => {
    const i = firstOk((cur + dir + list.length) % list.length, dir)
    if (i >= 0) {
      setActive(i)
      document.getElementById(`${listId}-${i}`)?.scrollIntoView({ block: 'nearest' })
    }
  }
  return (
    <div className={s.picker}>
      <label className={s.search}>
        <Search size={14} aria-hidden />
        <input
          // biome-ignore lint/a11y/noAutofocus: the picker opens to type into
          autoFocus
          className={s.searchInput}
          placeholder="Find a skill"
          aria-label="Find a skill"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={cur >= 0 && list.length ? `${listId}-${cur}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setActive(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              move(e.key === 'ArrowDown' ? 1 : -1)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              const it = list[cur]
              if (it && !it.userOnly) onPick(it.name)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
      </label>
      {clip?.[0]?.[0] && (
        <button type="button" className={s.pasteRow} onClick={onPaste}>
          <ClipboardPaste size={14} aria-hidden />
          <span className={s.optName}>
            {clip.length > 1 ? `Paste ${clip.length} steps` : `Paste /${clip[0][0].skill}`}
          </span>
          {clip.flat().length > clip.length && (
            <span className={s.optTag}>+{clip.flat().length - clip.length} under them</span>
          )}
        </button>
      )}
      <div className={s.options} id={listId} role="listbox" aria-label="Skills">
        {list.length === 0 ? (
          <p className={s.noMatch}>
            {skills.length ? `No skill matches “${q.trim()}”` : 'No skills in your skills folders'}
          </p>
        ) : (
          list.map((x, i) => (
            <div
              key={x.name}
              id={`${listId}-${i}`}
              role="option"
              tabIndex={-1}
              className={s.option}
              aria-selected={i === cur}
              aria-disabled={x.userOnly || undefined}
              title={x.userOnly ? `Only you can run /${x.name}` : x.description}
              onPointerMove={() => i !== cur && !x.userOnly && setActive(i)}
              onClick={() => !x.userOnly && onPick(x.name)}
              onKeyDown={() => {}}
            >
              <span className={s.optName}>{x.name}</span>
              <span className={s.optTag}>
                {x.userOnly ? 'Only you' : used.has(x.name) ? 'In flow' : ''}
              </span>
              <span className={s.optDesc}>{x.description}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
