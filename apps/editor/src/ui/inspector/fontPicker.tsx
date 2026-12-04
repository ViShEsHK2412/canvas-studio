import { Combobox } from '@base-ui/react/combobox'
import { useReadOnly } from '@canvas/ui'
import { Check, ChevronDown } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import s from './fontPicker.module.css'

/**
 * Font family picker: a searchable list with a live preview of each family (Penpot font selector:
 * search field + rows rendered in their own font; Figma UI3 font picker: type to filter, arrows
 * to move, hover/arrow previews on the canvas, Enter picks). Behaviour is Base UI Combobox
 * (`@base-ui/react`, MIT): listbox ARIA, keyboard, filtering, positioning.
 *
 * Lists: families the document already uses, a default list, then the computer's own fonts
 * (Chrome Local Font Access `queryLocalFonts`, asked for the first time the list opens). A name
 * that isn't listed can still be typed and applied with Enter (a CSS font stack such as
 * "Inter, sans-serif").
 */

/** Families most systems have, plus the CSS generic families (always available). */
export const DEFAULT_FAMILIES = [
  'system-ui',
  'sans-serif',
  'serif',
  'monospace',
  'Arial',
  'Helvetica',
  'Inter',
  'Roboto',
  'Segoe UI',
  'Georgia',
  'Times New Roman',
  'Verdana',
  'Tahoma',
  'Trebuchet MS',
  'Courier New',
] as const

/** The schema's family rule (Font.family): letters and digits in any script, spaces, , ' " - _. */
export const FAMILY = /^[\p{L}\p{M}\p{N}_\s,'"-]{1,120}$/u

/** Rows shown at once: the list filters as you type, so a long local list stays fast. */
const LIMIT = 200

/**
 * Break 2g L7: local families the schema can't store (vendor names with `.`, `&`, `+`, `(` or `@`,
 * such as "Font Awesome 6 Free (Solid)" or `@`-prefixed vertical CJK faces) are left out of the
 * list, so picking one never ends in "That value isn't allowed". The rule stays narrow because the
 * family is written into CSS.
 */
export function usableFamilies(families: Iterable<string>): string[] {
  return [...new Set(families)].filter((f) => FAMILY.test(f)).sort((a, b) => a.localeCompare(b))
}

let localFamilies: Promise<string[]> | null = null
/** Local fonts (Chrome asks for permission the first time; elsewhere or refused: none). */
export function loadLocalFamilies(): Promise<string[]> {
  const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> })
    .queryLocalFonts
  if (!query) return Promise.resolve([])
  localFamilies ??= query()
    .then((fonts) => usableFamilies(fonts.map((f) => f.family)))
    .catch(() => {
      localFamilies = null
      return []
    })
  return localFamilies
}

interface Group {
  value: string
  items: string[]
}

/** Groups without repeats: a family is listed once, in its first group. */
export function fontGroups(used: readonly string[], local: readonly string[]): Group[] {
  const seen = new Set<string>()
  const take = (list: readonly string[]) =>
    list.filter((f) => {
      const key = f.toLowerCase()
      if (!f || seen.has(key)) return false
      seen.add(key)
      return true
    })
  return [
    { value: 'In this file', items: take(used) },
    { value: 'Default', items: take(DEFAULT_FAMILIES) },
    { value: 'On this computer', items: take(local) },
  ].filter((g) => g.items.length > 0)
}

/** A CSS font-family value that previews `family` (quoted unless it is a stack or generic). */
const previewFamily = (family: string) =>
  /[,"']/.test(family) || /^(system-ui|sans-serif|serif|monospace|cursive|fantasy)$/.test(family)
    ? family
    : `"${family}", system-ui`

export interface FontPickerProps {
  /** The family shown; 'mixed' when the selection disagrees; '' = the default font. */
  value: string
  /** Families the document already uses (listed first), read when the list opens. */
  used: () => readonly string[]
  disabled?: boolean
  onChange: (family: string) => void
  /** Show this family on the canvas while it is highlighted (Figma hover preview). */
  onPreview?: (family: string) => void
  /** The list closed without a choice: drop the preview. */
  onPreviewEnd?: () => void
}

export function FontPicker({
  value,
  used,
  disabled,
  onChange,
  onPreview,
  onPreviewEnd,
}: FontPickerProps) {
  const readOnly = useReadOnly()
  const id = useId()
  const [local, setLocal] = useState<string[]>([])
  const [inFile, setInFile] = useState<readonly string[]>([])
  const [query, setQuery] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const highlighted = useRef<string | undefined>(undefined)
  const previewing = useRef(false)
  const picked = useRef(false)
  const mixed = value === 'mixed'
  const groups = fontGroups(inFile, local)
  const shown = query ?? (mixed ? '' : value)

  const pick = (family: string) => {
    picked.current = true
    previewing.current = false
    setQuery(null)
    setError(false)
    if (family !== value) onChange(family)
  }

  return (
    <Combobox.Root<string>
      items={groups}
      value={mixed || !value ? null : value}
      inputValue={shown}
      limit={LIMIT}
      autoHighlight
      modal={false}
      disabled={(disabled && !readOnly) ?? false}
      readOnly={readOnly}
      onInputValueChange={(next, details) => {
        // Typing filters; a choice or closing puts the value back.
        if (details.reason === 'input-change' || details.reason === 'input-clear') {
          setQuery(next)
          setError(false)
        }
      }}
      onValueChange={(next) => {
        if (typeof next === 'string') pick(next)
      }}
      onItemHighlighted={(item, details) => {
        highlighted.current = item
        if (!onPreview || details.reason === 'none' || !item) return
        previewing.current = true
        onPreview(item)
      }}
      onOpenChange={(open) => {
        if (open) {
          picked.current = false
          setInFile(used())
          void loadLocalFamilies().then(setLocal)
          return
        }
        setQuery(null)
        if (!picked.current && previewing.current) onPreviewEnd?.()
        previewing.current = false
      }}
    >
      <div className={s.stack}>
        <label className={s.caption} htmlFor={id}>
          Font
        </label>
        <Combobox.InputGroup
          className={s.field}
          data-invalid={error || undefined}
          data-readonly={readOnly || undefined}
        >
          <Combobox.Input
            id={id}
            className={s.input}
            placeholder={mixed ? 'Mixed' : 'System default'}
            title={!mixed && value ? value : undefined}
            aria-invalid={error || undefined}
            spellCheck={false}
            autoComplete="off"
            // Figma / Penpot: a press on the field selects the name, so typing replaces it.
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              // A name that isn't listed: Enter applies what was typed (it must be a valid family).
              if (e.key !== 'Enter' || query === null || highlighted.current) return
              const typed = query.trim()
              if (!typed) return
              e.preventDefault()
              if (FAMILY.test(typed)) pick(typed)
              else setError(true)
            }}
          />
          <Combobox.Trigger className={s.trigger} aria-label="Show fonts">
            <ChevronDown size={16} aria-hidden />
          </Combobox.Trigger>
        </Combobox.InputGroup>
        {error ? (
          <p className={s.error} role="alert">
            Use letters, numbers, spaces, commas, quotes or hyphens.
          </p>
        ) : null}
      </div>
      <Combobox.Portal>
        <Combobox.Positioner
          className={s.positioner}
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          positionMethod="fixed"
        >
          <Combobox.Popup className={s.popup} aria-label="Fonts">
            <Combobox.Empty className={s.empty}>
              No font matches. Press Enter to use the name as typed.
            </Combobox.Empty>
            <Combobox.List className={s.list}>
              {(group: Group) => (
                <Combobox.Group key={group.value} items={group.items} className={s.group}>
                  <Combobox.GroupLabel className={s.groupLabel}>{group.value}</Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(family: string) => (
                      <Combobox.Item key={family} value={family} className={s.item}>
                        <Combobox.ItemIndicator className={s.check} keepMounted>
                          <Check size={16} aria-hidden />
                        </Combobox.ItemIndicator>
                        {/* Penpot: each row set in its own font (28px rows). */}
                        <span
                          className={s.preview}
                          style={{ fontFamily: previewFamily(family) }}
                          title={family}
                        >
                          {family}
                        </span>
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
