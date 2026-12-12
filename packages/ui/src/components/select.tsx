import { Menu as BaseMenu } from '@base-ui/react/menu'
import { Select as BaseSelect } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import c from './controls.module.css'
import { cx, Kbd, useReadOnly } from './controls.tsx'
import s from './select.module.css'

/*
 * Dropdowns (DESIGN §9.6 Select, §9.11 Menu). Behaviour — keyboard, typeahead, focus, ARIA,
 * positioning, dismissal — is Base UI's (`@base-ui/react` Select and Menu, MIT; recommended in
 * docs/research/00 §3.8). The look is Penpot's custom select (`ds/controls/select`): a 28px field
 * trigger, a `--surface-1` popup with an inset hairline, 28px rows with a check on the chosen one.
 * Popups fade in over 100ms and close instantly; nothing else moves.
 */

/** The value a multi-selection shows when the layers disagree; shown on the trigger, never listed. */
const MIXED = 'mixed'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  /**
   * A heading the option is listed under; consecutive options with the same group share one
   * (open-pencil FramePresetSelect: Phone, Tablet, Desktop…).
   */
  group?: string
  /** Quiet text at the row's end, e.g. a preset's "402 × 874" (open-pencil, Penpot presets). */
  detail?: string
}

export interface SelectProps {
  /** The caption on top (DESIGN §9.0) and the trigger's accessible name. */
  label: string
  options: readonly SelectOption[]
  value: string
  onChange: (value: string) => void
  /** Keep the label for assistive tech only (a caption above or the value says enough). */
  hideLabel?: boolean
  disabled?: boolean
  id?: string
  /**
   * Called with each option the pointer or keyboard highlights while the list is open, to show it
   * on the canvas before choosing (Penpot `set-preview-blend-mode`).
   */
  onPreview?: (value: string) => void
  /** The list closed without a new choice: drop what `onPreview` showed. */
  onPreviewEnd?: () => void
  /**
   * Text the trigger shows instead of the chosen option's label (open-pencil AppSelect
   * `display-label`: a layout guide row reads "5 columns" while its choice is "Columns").
   */
  display?: string
}

/** Runs of options under the same heading, in list order. */
function groupsOf(options: readonly SelectOption[]) {
  const runs: { group: string | undefined; items: SelectOption[] }[] = []
  for (const o of options) {
    const last = runs.at(-1)
    if (last && last.group === o.group) last.items.push(o)
    else runs.push({ group: o.group, items: [o] })
  }
  return runs
}

/** Shows a value too long for its box in full as a tooltip (nothing clipped without one). */
function useOverflowTitle(text: string) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.scrollWidth > el.clientWidth) el.title = text
    else el.removeAttribute('title')
  })
  return ref
}

/**
 * A choice from a short list (Base UI Select). The caption sits on top; the trigger is a 28px field
 * with the value and a 16px chevron; the list opens below it (Penpot), at least as wide.
 */
export function Select({
  label,
  options,
  value,
  onChange,
  hideLabel,
  disabled,
  id,
  onPreview,
  onPreviewEnd,
  display,
}: SelectProps) {
  const readOnly = useReadOnly()
  // While the list is open, the chosen value stays the one it opened with: a preview changes the
  // document, but the check and the trigger keep showing what is actually chosen.
  const [held, setHeld] = useState<string | null>(null)
  const shown = held ?? value
  const listed = options.filter((o) => o.value !== MIXED)
  const current = options.find((o) => o.value === shown)
  const text = shown === MIXED ? 'Mixed' : (display ?? current?.label ?? shown)
  const valueRef = useOverflowTitle(text)
  // Whether the open list ended in a choice, so a preview is only dropped when it didn't.
  const picked = useRef(false)
  const previewing = useRef<string | null>(null)
  const preview = (v: string) => {
    if (!onPreview || previewing.current === v) return
    previewing.current = v
    if (v === shown) onPreviewEnd?.()
    else onPreview(v)
  }
  return (
    <BaseSelect.Root
      {...(id ? { id } : {})}
      value={shown}
      disabled={(disabled && !readOnly) ?? false}
      readOnly={readOnly}
      // Not modal: no scroll lock (which would add a scrollbar gutter and move the layout) and
      // the canvas stays visible for the preview.
      modal={false}
      onValueChange={(v) => {
        if (typeof v !== 'string' || v === MIXED) return
        picked.current = true
        previewing.current = null
        onChange(v)
      }}
      onOpenChange={(open) => {
        if (open) {
          picked.current = false
          previewing.current = null
          setHeld(value)
          return
        }
        setHeld(null)
        if (!picked.current && previewing.current !== null) onPreviewEnd?.()
        previewing.current = null
      }}
    >
      <div className={s.stack}>
        {hideLabel ? null : <BaseSelect.Label className={s.caption}>{label}</BaseSelect.Label>}
        <BaseSelect.Trigger
          className={s.trigger}
          aria-label={hideLabel ? label : undefined}
          data-readonly={readOnly || undefined}
        >
          <span ref={valueRef} className={s.value} data-mixed={shown === MIXED || undefined}>
            {text}
          </span>
          <BaseSelect.Icon className={s.chevron}>
            <ChevronDown size={16} aria-hidden />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>
      </div>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          className={s.positioner}
          // Below the trigger, never over it (Penpot), flipped and kept inside the viewport.
          alignItemWithTrigger={false}
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          positionMethod="fixed"
        >
          <BaseSelect.Popup
            className={cx(s.popup, s.list)}
            // WAI-ARIA APG select-only combobox: Tab chooses the highlighted option and moves on
            // (Base UI closes without choosing; focus still moves on as usual).
            onKeyDown={(e) => {
              if (e.key !== 'Tab') return
              const v = e.currentTarget
                .querySelector('[data-highlighted]')
                ?.getAttribute('data-value')
              if (v == null || v === shown || readOnly) return
              picked.current = true
              previewing.current = null
              onChange(v)
            }}
          >
            <BaseSelect.List className={s.scroll} aria-label={label}>
              {groupsOf(listed).map(({ group, items }) => {
                const rows = items.map((o) => (
                  <BaseSelect.Item
                    key={o.value}
                    value={o.value}
                    label={o.label}
                    disabled={o.disabled ?? false}
                    className={s.item}
                    data-value={o.value}
                    onFocus={() => preview(o.value)}
                    onPointerMove={() => preview(o.value)}
                  >
                    <BaseSelect.ItemIndicator className={s.check} keepMounted>
                      <Check size={16} aria-hidden />
                    </BaseSelect.ItemIndicator>
                    <BaseSelect.ItemText className={s.text}>{o.label}</BaseSelect.ItemText>
                    {o.detail ? <span className={s.detail}>{o.detail}</span> : null}
                  </BaseSelect.Item>
                ))
                return group ? (
                  <BaseSelect.Group key={`g-${group}`} className={s.group}>
                    <BaseSelect.GroupLabel className={s.groupLabel}>{group}</BaseSelect.GroupLabel>
                    {rows}
                  </BaseSelect.Group>
                ) : (
                  <Fragment key={`g-${items[0]?.value}`}>{rows}</Fragment>
                )
              })}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}

export interface MenuOption {
  value: string
  label: string
  /** Starts a new group under a divider (e.g. "Add minimum width" after Fixed / Hug / Fill). */
  separated?: boolean
  /** A command ("Add minimum width"), not one of the choices: a plain menu item, no check. */
  action?: boolean
  disabled?: boolean
  /** Shown as a Kbd at the row's end (DESIGN §9.12). */
  shortcut?: string
}

/** @deprecated Use MenuOption. */
export type FieldMenuOption = MenuOption

export interface MenuButtonProps {
  /** Accessible name of the trigger, e.g. "Width sizing". */
  label: string
  /** What the trigger shows. */
  children: ReactNode
  /** The checked choice among the non-action items, if any. */
  value?: string
  options: readonly MenuOption[]
  onChange: (value: string) => void
  disabled?: boolean
  className?: string | undefined
}

/**
 * A button that opens a menu (Base UI Menu): choices are radio items with a check, commands are
 * plain items, groups are split by separators (DESIGN §9.11).
 */
export function MenuButton({
  label,
  children,
  value,
  options,
  onChange,
  disabled,
  className,
}: MenuButtonProps) {
  const readOnly = useReadOnly()
  const listed = options.filter((o) => o.value !== MIXED)
  const row = (o: MenuOption) => (
    <>
      <span className={s.text}>{o.label}</span>
      {o.shortcut ? <Kbd>{o.shortcut}</Kbd> : null}
    </>
  )
  return (
    <BaseMenu.Root modal={false} disabled={(disabled || readOnly) ?? false}>
      <BaseMenu.Trigger
        // A trigger with no styles of its own looks like a Button (it was a bare browser button).
        className={className ?? c.button}
        aria-label={label}
        data-readonly={readOnly || undefined}
      >
        {children}
      </BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          className={s.positioner}
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          positionMethod="fixed"
        >
          <BaseMenu.Popup className={cx(s.popup, s.menu)}>
            <BaseMenu.RadioGroup
              value={value ?? null}
              onValueChange={(v) => {
                if (typeof v === 'string' && v !== value) onChange(v)
              }}
            >
              {listed.map((o, i) => (
                <Fragment key={o.value}>
                  {o.separated && i > 0 ? <BaseMenu.Separator className={s.separator} /> : null}
                  {o.action ? (
                    <BaseMenu.Item
                      className={s.item}
                      disabled={o.disabled ?? false}
                      onClick={() => onChange(o.value)}
                    >
                      <span className={s.check} />
                      {row(o)}
                    </BaseMenu.Item>
                  ) : (
                    <BaseMenu.RadioItem
                      className={s.item}
                      value={o.value}
                      disabled={o.disabled ?? false}
                      closeOnClick
                    >
                      <BaseMenu.RadioItemIndicator className={s.check} keepMounted>
                        <Check size={16} aria-hidden />
                      </BaseMenu.RadioItemIndicator>
                      {row(o)}
                    </BaseMenu.RadioItem>
                  )}
                </Fragment>
              ))}
            </BaseMenu.RadioGroup>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}

/**
 * A text trigger inside a field that opens a short menu (open-pencil SizeAxisField: Fixed / Hug /
 * Fill, then add or remove a minimum / maximum).
 */
export function FieldMenu({
  label,
  value,
  text,
  options,
  onChange,
  disabled,
}: {
  /** Accessible name, e.g. "Width sizing". */
  label: string
  value: string
  /**
   * What the trigger shows besides its chevron, e.g. "Hug". Empty for the default choice: the
   * trigger is then the 20px chevron slot of open-pencil's number field.
   */
  text?: string
  options: readonly MenuOption[]
  onChange: (value: string) => void
  disabled?: boolean
}) {
  return (
    <MenuButton
      label={label}
      value={value}
      options={options}
      onChange={onChange}
      className={s.fieldMenu}
      {...(disabled === undefined ? {} : { disabled })}
    >
      {text ? <span aria-hidden>{text}</span> : null}
      <ChevronDown size={12} aria-hidden />
    </MenuButton>
  )
}
