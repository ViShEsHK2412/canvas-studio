// The skill-flow panel (planning 14, design: canvas object-120 "Flow 6 · Box F diagram"). Pure view:
// everything it shows comes in through props, every edit goes out through `onChange`. SkillFlow.tsx
// feeds it from the server; the states workbench feeds it fixtures.

import { Button, Checkbox, IconButton, Popover, Switch } from '@canvas/ui'
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleMinus,
  ClipboardPaste,
  Columns2,
  Copy,
  GitBranchPlus,
  LayoutTemplate,
  Lock,
  MessageSquareText,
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
  SkillRule,
  SkipAsk,
  StepWeek,
  TaskKind,
} from '../state/api.ts'
import s from './flow.module.css'
import {
  addBeside,
  addChild,
  addPrompt,
  addRoot,
  ago,
  alikeRange,
  alikeRuns,
  append,
  blocksOf,
  graft,
  insertRoot,
  isPrompt,
  KINDS,
  kids,
  kindsLabel,
  kindsOf,
  type Lint,
  lintLabel,
  lintOf,
  nameOf,
  onCard,
  PHASES,
  type Phase,
  PROMPTS_MAX,
  promptChars,
  removeAll,
  rows,
  STATUS_LABEL,
  type Status,
  setPrompt,
  setText,
  stepStatus,
  toggleKind,
} from './model.ts'
import { TemplateMenu } from './TemplateMenu.tsx'

type Added = { steps: FlowStep[]; step: FlowStep | null }
/** Adds a step with this skill where a + or toolbar button points; the result is committed after. */
type Make = (steps: FlowStep[], skill: string) => Added
/** Adds an empty prompt where a top-level + points. */
type MakePrompt = (steps: FlowStep[]) => Added

export type FlowData =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; flow: FlowView; skills: SkillInfo[] }

export interface SkillFlowPanelProps {
  /** Makes a rule that only warns hold a build again. */
  onHold: (rule: string) => void
  data: FlowData
  onChange: (steps: FlowStep[]) => void
  /** The rules the canvas read from a step's skill. */
  loadRules: (step: string) => Promise<{ file: string; rules: SkillRule[]; week: StepWeek }>
  /** The user's answer to a skip Claude asked for. */
  onSkip: (ask: SkipAsk, allow: boolean) => void
  /** Steps were removed or replaced: the host offers Undo (puts `before` back). */
  onRemoved?: (message: string, before: FlowStep[]) => void
  /** The user's saved flows (null while loading). Leave out to hide the Templates menu. */
  templates?: FlowTemplates | null
  /** Rejects with the reason when the server refuses; the menu shows it. */
  onSaveTemplate?: (name: string, steps: FlowStep[]) => Promise<void>
  onDeleteTemplate?: (t: FlowTemplate) => void
  onRetry: () => void
  onClose: () => void
  /** Turns "Other skills by name only" on or off (planning 20 C11). Leave out to hide the switch. */
  onHideOthers?: (on: boolean) => void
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

const PLURAL = new Intl.PluralRules('en')
/** Panel width where the alike note (84px at least) fits beside its bracket inside the body. */
const NOTE_ROOM = 532

const ICON: Record<Status, typeof CircleCheck> = {
  asked: CircleHelp,
  unmatched: CircleMinus,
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
  loadRules,
  onSkip,
  onHold,
  onRemoved,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onRetry,
  onClose,
  onHideOthers,
  now = Date.now(),
}: SkillFlowPanelProps) {
  const [tplOpen, setTplOpen] = useState(false)
  const tplButton = useRef<HTMLButtonElement | null>(null)
  // Selected steps: a click selects one, Shift (or Ctrl/Cmd) + click adds to or takes from the set.
  const [sel, setSelected] = useState<ReadonlySet<string>>(new Set())
  const setSel = (id: string | null) => setSelected(new Set(id ? [id] : []))
  const [picker, setPicker] = useState<{
    label: string
    make: Make
    prompt?: MakePrompt | undefined
  } | null>(null)
  /** The step whose kinds of work are being picked. */
  const [kindsFor, setKindsFor] = useState<string | null>(null)
  /** The step whose rules are open; `rules` is null until they arrive. */
  const [rulesFor, setRulesFor] = useState<{
    skill: string
    rules: SkillRule[] | null
    week?: StepWeek
    error?: string
  } | null>(null)
  const openRules = (step: FlowStep, el: HTMLElement) => {
    anchor.current = el
    const mine = { skill: step.skill, rules: null }
    setRulesFor(mine)
    // A slow answer must not replace what was opened, or closed, since.
    const set = (next: { rules: SkillRule[] | null; week?: StepWeek; error?: string }) =>
      setRulesFor((cur) => (cur === mine ? { ...mine, ...next } : cur))
    loadRules(step.id).then(
      ({ rules, week }) => set({ rules, week }),
      (e: Error) => set({ rules: null, error: e.message }),
    )
  }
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
  const lint = ready?.flow.lint ?? []
  const hideOn = ready?.flow.hideOthers === true
  const hideLine = !hideOn
    ? null
    : !steps.some((x) => !isPrompt(x))
      ? 'Every skill keeps its description until the flow has a step.'
      : `${ready?.flow.hidden ?? 0} ${PLURAL.select(ready?.flow.hidden ?? 0) === 'one' ? 'skill outside the flow reaches' : 'skills outside the flow reach'} Claude by name only, from its next session.`
  const statusOf = (step: FlowStep) => stepStatus(steps, run, known, step, ready?.flow.asks)
  const kindsStep = steps.find((x) => x.id === kindsFor)
  const runsOn = (step: FlowStep) => kindsOf(step, ready?.flow.runsOn[step.id])

  /** What no card shows: problems with the flow, and what the last build left open. */
  const notes = ready
    ? [
        ...ready.flow.problems.filter((p) => !onCard(p)),
        ...(ready.flow.score?.edited?.length
          ? [`The log was changed by hand: ${ready.flow.score.edited.join(', ')}`]
          : []),
        ...(run && !run.live
          ? [
              ...(run.tampered ?? [])
                .filter((t) => !t.startsWith('the flow file'))
                .map((t) => `Last build: ${t}`),
              ...(run.incomplete ?? [])
                .filter((x) => !steps.some((st) => x === `${st.id} ${st.skill}`))
                .map((x) => `Left open: ${x.replace(/^f\d+ /, '')}`),
            ]
          : []),
      ]
    : []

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
    const id = out.step.id
    setSel(id)
    if (!isPrompt(out.step)) return focusStep(id)
    // A new prompt opens for typing.
    requestAnimationFrame(() =>
      body.current
        ?.querySelector<HTMLElement>(`[data-step="${CSS.escape(id)}"] [role="textbox"]`)
        ?.focus(),
    )
  }
  const pick = (el: HTMLElement, label: string, make: Make, prompt?: MakePrompt) => {
    anchor.current = el
    setPicker({ label, make, prompt })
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
      others > 0 ? `${verb} ${nameOf(first)} and ${others} more` : `${verb} ${nameOf(first)}`,
      steps,
    )
  }

  const card = (step: FlowStep, run: readonly string[] = []) => (
    <StepCard
      key={step.id}
      step={step}
      lint={lintOf(lint, step.id, run)}
      steps={steps}
      st={statusOf(step)}
      ask={ready?.flow.asks.find((a) => a.step === step.id)}
      onSkip={onSkip}
      kinds={runsOn(step)}
      kindsOpen={kindsFor === step.id}
      onKinds={(el) => {
        anchor.current = el
        setKindsFor(step.id)
      }}
      onRules={(el) => openRules(step, el)}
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
      onPrompt={(text) => onChange(setPrompt(steps, step.id, text))}
      promptsSize={promptChars(steps)}
      onRemove={() => removeSteps(targets(step.id))}
      onCopy={() => setClip(blocksOf(steps, targets(step.id)))}
      onCut={() => {
        setClip(blocksOf(steps, targets(step.id)))
        removeSteps(targets(step.id), 'Cut')
      }}
      onPaste={clip ? () => paste((cur, skill) => addChild(cur, step.id, skill)) : undefined}
      onBeside={(el) =>
        pick(
          el,
          `Add a step beside ${step.skill}`,
          (cur, skill) => addBeside(cur, step.id, skill),
          (cur) => addBeside(cur, step.id, '', true),
        )
      }
      onBranch={(el) =>
        pick(
          el,
          `Add a branch under ${step.skill}`,
          (cur, skill) => addChild(cur, step.id, skill),
          (cur) => addChild(cur, step.id, '', true),
        )
      }
    />
  )
  const addButton = (label: string, make: Make, prompt?: MakePrompt) => (
    <AddButton
      label={label}
      expanded={picker?.label === label}
      onPick={(el) => pick(el, label, make, prompt)}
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
        ) : isPrompt(step) ? null : (
          <>
            <div className={s.end} />
            {addButton(
              `Add a step under ${nameOf(step)}`,
              (cur, skill) => addChild(cur, step.id, skill),
              (cur) => addChild(cur, step.id, '', true),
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
    const label = `Add a step before ${nameOf(before)}`
    return (
      <div className={s.gap}>
        <AddButton
          label={label}
          expanded={picker?.label === label}
          onPick={(el) =>
            pick(
              el,
              label,
              (cur, skill) => insertRoot(cur, skill, p, before.id),
              (cur) => addPrompt(cur, p, before.id),
            )
          }
        />
      </div>
    )
  }
  const phase = (p: Phase, name: string) => {
    const all = rows(steps, p)
    // Only lone cards with nothing under them can share a bracket: next to each other in one column.
    // Under NOTE_ROOM the note has no room beside them, so each card says "Like sN" instead (C2).
    const runs =
      size.width < NOTE_ROOM
        ? []
        : alikeRuns(
            all.map((row, i) => {
              const one = row[0] as FlowStep
              return row.length === 1 && !isPrompt(one) && !kids(steps, one.id).length
                ? one.id
                : `#${i}`
            }),
            lint,
          )
    const inRun = new Set(runs.flat())
    return (
      <section key={p} className={s.phase} aria-label={name}>
        <span className={s.pill}>{name}</span>
        {all.map((row) => {
          const step = row[0] as FlowStep
          const run = runs.find((r) => r[0] === step.id)
          if (run)
            return (
              <div key={step.id} className={s.alike}>
                {run.map((id) => {
                  const one = steps.find((x) => x.id === id) as FlowStep
                  return (
                    <div key={id} className={s.root}>
                      {gap(p, one)}
                      {card(one, run)}
                    </div>
                  )
                })}
                <div className={s.bracket} aria-hidden />
                <p className={s.alikeNote}>
                  <span>{run.length} steps alike</span>
                  <span>
                    <span className={s.nw}>{alikeRange(run, lint)}</span> similar. Keep one, or keep{' '}
                    {run.length === 2 ? 'both' : 'them'} on purpose.
                  </span>
                </p>
              </div>
            )
          if (inRun.has(step.id)) return null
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
        {addButton(
          `Add a step ${name.toLowerCase()}`,
          (cur, skill) => addRoot(cur, skill, p),
          (cur) => addPrompt(cur, p, null),
        )}
      </section>
    )
  }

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
        {onHideOthers && ready && !broken && (
          <Switch label="Other skills by name only" checked={hideOn} onChange={onHideOthers} />
        )}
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
      {ready && !broken && (
        <Summary steps={steps} run={run} score={ready.flow.score} now={now} statusOf={statusOf} />
      )}
      {onHideOthers && ready && !broken && (
        <>
          <div role="status">
            {hideLine && !ready.flow.hideError && <p className={s.info}>{hideLine}</p>}
          </div>
          {ready.flow.hideError && (
            <p className={s.info} data-error role="alert">
              <TriangleAlert size={12} strokeWidth={2.5} aria-hidden />
              <span>{ready.flow.hideError}</span>
            </p>
          )}
        </>
      )}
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
          {notes.length > 0 && (
            <ul className={s.problems}>
              {notes.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {!!ready?.flow.softened?.length && (
            <ul className={s.softened} aria-label="Rules that only warn">
              {ready.flow.softened.map(({ rule, reasons }) => (
                <li key={rule}>
                  <div>
                    <p>
                      <code>{rule}</code> only warns now
                    </p>
                    {reasons.slice(-3).map((r) => (
                      <p key={r} className={s.ruleMeta}>
                        {r}
                      </p>
                    ))}
                  </div>
                  <Button aria-label={`Hold again: ${rule}`} onClick={() => onHold(rule)}>
                    Hold again
                  </Button>
                </li>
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
      <Popover
        open={!!rulesFor}
        onClose={() => setRulesFor(null)}
        anchor={anchor}
        label={`Rules of ${rulesFor?.skill ?? 'the skill'}`}
      >
        {/* One box through loading and the list, so focus goes in at once and stays. */}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scroller the keyboard has to reach */}
        <div className={s.rules} tabIndex={0} data-autofocus>
          {rulesFor?.week && <Week week={rulesFor.week} />}
          {rulesFor?.rules?.length ? (
            <ul>
              {rulesFor.rules.map((r) => (
                <li key={r.id}>
                  <span>{r.text}</span>
                  <span className={`num ${s.ruleMeta}`}>
                    Line {r.line}
                    {r.check && ' · checked by the canvas'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status">
              {rulesFor?.error
                ? `Couldn't read the rules: ${rulesFor.error}`
                : rulesFor?.rules
                  ? 'This skill lists no rules'
                  : 'Reading the skill…'}
            </p>
          )}
        </div>
      </Popover>
      <Popover
        open={!!kindsStep}
        onClose={() => setKindsFor(null)}
        anchor={anchor}
        label={`What ${kindsStep?.skill ?? 'the step'} runs on`}
      >
        {kindsStep && (
          <div className={s.kinds}>
            {KINDS.map((k) => {
              const on = runsOn(kindsStep)
              return (
                <Checkbox
                  key={k.id}
                  label={k.name}
                  checked={on.includes(k.id)}
                  disabled={on.length === 1 && on[0] === k.id}
                  onChange={() => onChange(toggleKind(steps, kindsStep.id, k.id, on))}
                />
              )
            })}
          </div>
        )}
      </Popover>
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
              onPrompt={
                picker.prompt
                  ? () => {
                      const make = picker.prompt as MakePrompt
                      setPicker(null)
                      commit(make(steps))
                    }
                  : undefined
              }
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

/** A step's last seven days. Nothing for a step that had no build to run in. */
function Week({ week: w }: { week: StepWeek }) {
  if (!w.ran && !w.skipped) return null
  const parts = [
    `ran ${w.ran}`,
    w.skipped && `skipped ${w.skipped}`,
    w.fixed && `fixed ${w.fixed}`,
    w.waived && `waived ${w.waived}`,
    w.made && `kept ${w.kept} of ${w.made} designs`,
  ].filter(Boolean)
  return <p className={`num ${s.week}`}>Last 7 days: {parts.join(' · ')}</p>
}

function Summary({
  steps,
  run,
  score,
  now,
  statusOf,
}: {
  steps: FlowStep[]
  run: FlowRun | null
  score: FlowView['score']
  now: number
  statusOf: (step: FlowStep) => { status: Status }
}) {
  if (!run || !steps.some((x) => !isPrompt(x))) return null
  const c = { asked: 0, ran: 0, skipped: 0, user_only: 0, missing: 0, unmatched: 0, other: 0 }
  for (const step of steps) {
    if (isPrompt(step)) continue
    const k = statusOf(step).status
    if (k in c) c[k as keyof typeof c]++
    else c.other++
  }
  const parts = [
    [c.asked, 'to answer'],
    [c.ran, 'ran'],
    [c.skipped, 'skipped'],
    [c.user_only, 'only you'],
    [c.missing, 'not found'],
    [c.unmatched, 'not needed'],
    [c.other, run.live ? 'waiting' : 'not run'],
  ]
    .filter(([n]) => n)
    .map(([n, l]) => `${n} ${l}`)
    .join(' · ')
  return (
    <div className={s.sub}>
      <p>
        <span>
          {run.live ? 'Building now' : `Last build · ${ago(run.at, now)}`}
          {!run.live && run.incomplete && <span className={s.waiting}> · Not finished</span>}
        </span>
        <span className="num">{parts}</span>
      </p>
      {!!score?.turns && (
        <p>
          <span>Builds that did every step</span>
          <span className="num">
            {score.clean.toLocaleString('en')} of {score.turns.toLocaleString('en')}
          </span>
        </p>
      )}
    </div>
  )
}

function StepCard({
  step,
  lint,
  steps,
  st,
  ask,
  onSkip,
  kinds,
  kindsOpen,
  onKinds,
  onRules,
  selected,
  onSelect,
  onText,
  onPrompt,
  promptsSize,
  onRemove,
  onCopy,
  onCut,
  onPaste,
  onBeside,
  onBranch,
}: {
  step: FlowStep
  /** What the skill lint found on this step (C10). */
  lint: Lint[]
  steps: FlowStep[]
  st: { status: Status; reason: string }
  /** A skip Claude waits for the user's answer on. */
  ask: SkipAsk | undefined
  onSkip: (ask: SkipAsk, allow: boolean) => void
  /** The kinds of work it runs on. */
  kinds: TaskKind[]
  kindsOpen: boolean
  onKinds: (el: HTMLElement) => void
  onRules: (el: HTMLElement) => void
  selected: boolean
  /** `add`: Shift/Ctrl/Cmd was held, so the rest of the selection stays. */
  onSelect: (on: boolean, add?: boolean) => void
  onText: (field: 'when' | 'note', text: string) => void
  onPrompt: (text: string) => void
  /** Characters all the prompts take, against PROMPTS_MAX. */
  promptsSize: number
  onRemove: () => void
  onCopy: () => void
  onCut: () => void
  /** Pastes the copied block under this step; absent when nothing is copied. */
  onPaste?: (() => void) | undefined
  onBeside: (el: HTMLElement) => void
  onBranch: (el: HTMLElement) => void
}) {
  const prompt = isPrompt(step)
  const Icon = prompt ? MessageSquareText : ICON[st.status]
  const isBranch = steps.some((x) => x.next?.includes(step.id))
  const pre = isBranch ? 'If' : 'When'
  // A skip waiting on the user, or a skill that isn't there, outranks the lint.
  const warn = st.status === 'asked' || st.status === 'missing' ? null : lintLabel(lint, step.id)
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
      aria-label={`${prompt ? `Prompt, ${isBranch ? 'followed when the step above ran' : 'given to Claude every turn'}` : `${step.skill}, ${STATUS_LABEL[st.status]}${warn ? `, ${warn}` : ''}`}${selected ? ', selected' : ''}`}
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
          aria-label={`${nameOf(step)} actions`}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {!prompt && (
            <>
              <IconButton label="Add a step beside" onClick={(e) => onBeside(e.currentTarget)}>
                <Columns2 size={14} aria-hidden />
              </IconButton>
              <IconButton label="Add a branch" onClick={(e) => onBranch(e.currentTarget)}>
                <GitBranchPlus size={14} aria-hidden />
              </IconButton>
            </>
          )}
          <IconButton label="Copy" shortcut="Ctrl+C" onClick={onCopy}>
            <Copy size={14} aria-hidden />
          </IconButton>
          <IconButton label="Cut" shortcut="Ctrl+X" onClick={onCut}>
            <Scissors size={14} aria-hidden />
          </IconButton>
          {onPaste && !prompt && (
            <IconButton label="Paste under" shortcut="Ctrl+V" onClick={onPaste}>
              <ClipboardPaste size={14} aria-hidden />
            </IconButton>
          )}
          <IconButton
            label={prompt ? 'Remove prompt' : 'Remove step'}
            shortcut="Delete"
            onClick={onRemove}
          >
            <Trash2 size={14} aria-hidden />
          </IconButton>
        </div>
      }
      {prompt ? (
        <>
          <header className={s.cardHead}>
            <span className={s.kind}>Prompt</span>
            <span
              className={s.status}
              title={
                isBranch
                  ? 'Claude follows it only when the step above it ran'
                  : 'Claude gets it with every message you send'
              }
            >
              <Icon size={12} strokeWidth={2.5} aria-hidden />
              {isBranch ? 'If parent ran' : 'Every turn'}
            </span>
          </header>
          <div className={s.well}>
            <PromptText value={step.text ?? ''} onCommit={onPrompt} />
          </div>
          {promptsSize > PROMPTS_MAX * 0.8 && (
            <p className={`num ${s.size}`} data-over={promptsSize > PROMPTS_MAX || undefined}>
              {promptsSize > PROMPTS_MAX ? 'Too long: ' : 'All prompts: '}
              {promptsSize.toLocaleString('en')} / {PROMPTS_MAX.toLocaleString('en')} characters
            </p>
          )}
        </>
      ) : (
        <>
          <header className={s.cardHead}>
            <span className={s.skill} title={`/${step.skill}`}>
              /{step.skill}
            </span>
            {warn ? (
              <span className={`num ${s.status}`} data-lint title={STATUS_LABEL[st.status]}>
                <TriangleAlert size={12} strokeWidth={2.5} aria-hidden />
                {warn}
              </span>
            ) : (
              <span className={s.status} data-status={st.status} title={st.reason}>
                <Icon size={12} strokeWidth={2.5} aria-hidden />
                {STATUS_LABEL[st.status]}
              </span>
            )}
          </header>
          {selected && lint.length > 0 && (
            <ul className={s.why}>
              {lint.map((f) => (
                <li key={f.kind + f.steps.join()}>
                  <TriangleAlert size={12} strokeWidth={2.5} aria-hidden />
                  {f.text}
                </li>
              ))}
            </ul>
          )}
          {ask && (
            // Focus and clicks stay here: selecting the card adds rows, which would move the buttons.
            // biome-ignore lint/a11y/useSemanticElements: a fieldset would need a legend the header already gives
            <div
              className={s.ask}
              role="group"
              aria-label={`Claude asks to skip ${step.skill}`}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              onFocus={(e) => e.stopPropagation()}
            >
              <p>{ask.reason}</p>
              <div className={s.answers}>
                <Button onClick={() => onSkip(ask, true)}>Allow skip</Button>
                <Button onClick={() => onSkip(ask, false)}>Run it</Button>
              </div>
            </div>
          )}
          <div className={s.well}>
            <Field
              label={pre}
              value={step.when ?? ''}
              placeholder="Always"
              name={`${pre} for ${step.skill}`}
              onCommit={(t) => onText('when', t)}
            />
            {(selected || kindsOpen || kinds.length < KINDS.length) && (
              <div className={s.row}>
                <span className={s.k}>Runs on</span>
                <button
                  type="button"
                  className={s.pickKinds}
                  aria-label={`Runs on ${kindsLabel(kinds)}, ${step.skill}`}
                  aria-haspopup="dialog"
                  aria-expanded={kindsOpen}
                  onFocus={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    onKinds(e.currentTarget)
                  }}
                >
                  {kindsLabel(kinds)}
                </button>
              </div>
            )}
            <Field
              label="Note"
              value={step.note ?? ''}
              placeholder="Add a note"
              name={`Note for ${step.skill}`}
              hidden={!step.note && !selected}
              onCommit={(t) => onText('note', t)}
            />
            {selected && (
              <div className={s.row}>
                <span className={s.k}>Rules</span>
                <button
                  type="button"
                  className={s.pickKinds}
                  aria-label={`See the rules of ${step.skill}`}
                  aria-haspopup="dialog"
                  onClick={(e) => {
                    e.stopPropagation()
                    onRules(e.currentTarget)
                  }}
                >
                  See the list
                </button>
              </div>
            )}
          </div>
        </>
      )}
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

/** A prompt's text: several lines, Enter makes a new line; saved when it loses focus. */
function PromptText({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: wraps and grows with the card like the other step text; a textarea can't size to its text
    <span
      key={value}
      className={`${s.v} ${s.prompt}`}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      tabIndex={0}
      role="textbox"
      aria-multiline
      aria-label="Prompt text"
      data-ph="What Claude should always do"
      spellCheck={false}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={(e) => {
        const t = e.currentTarget.textContent ?? ''
        if (t.trim() !== value.trim()) onCommit(t)
      }}
    >
      {value}
    </span>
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
  onPrompt,
  onPaste,
  onPick,
  onClose,
}: {
  skills: SkillInfo[]
  used: Set<string>
  /** The copied block, offered first so any + can paste it. */
  clip: FlowStep[][] | null
  /** Adds a prompt here instead of a skill; absent where a prompt can't go (under a step). */
  onPrompt?: (() => void) | undefined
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
      {onPrompt && (
        <button type="button" className={s.promptRow} onClick={onPrompt}>
          <MessageSquareText size={14} aria-hidden />
          Add a prompt
        </button>
      )}
      {clip?.[0]?.[0] && (
        <button type="button" className={s.pasteRow} onClick={onPaste}>
          <ClipboardPaste size={14} aria-hidden />
          <span className={s.optName}>
            {clip.length > 1
              ? `Paste ${clip.length} steps`
              : isPrompt(clip[0][0])
                ? 'Paste the prompt'
                : `Paste /${clip[0][0].skill}`}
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
