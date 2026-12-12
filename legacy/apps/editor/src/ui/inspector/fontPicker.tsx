import { Combobox } from '@base-ui/react/combobox'
import { useReadOnly } from '@canvas/ui'
import { Check, ChevronDown, TriangleAlert } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import s from './fontPicker.module.css'
import {
  addRecentFont,
  COMMON_FAMILIES,
  FAMILY,
  GENERIC_FAMILIES,
  isInstalled,
  type LocalStatus,
  loadLocalFonts,
  recentFonts,
  useLocalFonts,
} from './fonts.ts'

/**
 * Font family picker: a searchable list with a live preview of each family (Penpot font selector:
 * search field + rows rendered in their own font; Figma UI3 font picker: type to filter, arrows
 * to move, hover/arrow previews on the canvas, Enter picks). Behaviour is Base UI Combobox
 * (`@base-ui/react`, MIT): listbox ARIA, keyboard, filtering, positioning.
 *
 * Installed fonts only (fonts.ts). Groups, as Figma and Penpot order them: Recent, In this file,
 * then every font on this computer (or, until font access is allowed, the common ones you have),
 * then the CSS generic families. A layer whose font isn't installed shows Figma's missing-font
 * warning. A name that isn't listed can still be typed and applied with Enter.
 */

interface Group {
  value: string
  items: string[]
}

/** Groups without repeats: a family is listed once, in its first group. */
export function fontGroups(lists: readonly (readonly [string, readonly string[]])[]): Group[] {
  const seen = new Set<string>()
  return lists
    .map(([value, list]) => ({
      value,
      items: list.filter((f) => {
        const key = f.toLowerCase()
        if (!f || seen.has(key)) return false
        seen.add(key)
        return true
      }),
    }))
    .filter((g) => g.items.length > 0)
}

/** A CSS font-family value that previews `family` (quoted unless it is a stack or generic). */
const previewFamily = (family: string) =>
  /[,"']/.test(family) || /^(system-ui|sans-serif|serif|monospace|cursive|fantasy)$/.test(family)
    ? family
    : `"${family}", system-ui`

/** Rows shown at once: the list filters as you type, so a long local list stays fast. */
const LIMIT = 300

const ACCESS_NOTE: Partial<Record<LocalStatus, string>> = {
  denied:
    "Font access is blocked. Allow it in Chrome's site settings to list every installed font.",
  unsupported: "This browser can't list installed fonts. Type a font name and press Enter.",
}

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
  const fonts = useLocalFonts()
  const [inFile, setInFile] = useState<readonly string[]>([])
  const [recent, setRecent] = useState<readonly string[]>([])
  const [query, setQuery] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const highlighted = useRef<string | undefined>(undefined)
  const previewing = useRef(false)
  const picked = useRef(false)
  const mixed = value === 'mixed'
  const ready = fonts.status === 'ready'
  const groups = fontGroups([
    ['Recent', recent],
    ['In this file', inFile],
    ready
      ? ['On this computer', fonts.families]
      : ['Common fonts', COMMON_FAMILIES.filter((f) => isInstalled(f, fonts))],
    ['Generic', GENERIC_FAMILIES],
  ])
  const missing = !mixed && !!value && !isInstalled(value, fonts)
  const note = ACCESS_NOTE[fonts.status]
  const shown = query ?? (mixed ? '' : value)

  const pick = (family: string) => {
    picked.current = true
    previewing.current = false
    setQuery(null)
    setError(false)
    addRecentFont(family)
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
          setRecent(recentFonts())
          // Opening the list is a click or key press, so Chrome may show its one-time prompt.
          void loadLocalFonts()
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
          {missing ? (
            // Figma's missing-font warning: the layer keeps the name, the canvas shows a fallback.
            <span
              className={s.missing}
              role="img"
              aria-label="Font not installed"
              title="Not installed on this computer. The canvas shows a fallback font."
            >
              <TriangleAlert size={14} aria-hidden />
            </span>
          ) : null}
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
                        {/* Penpot / Figma: each row set in its own font. */}
                        <span
                          className={s.preview}
                          style={{ fontFamily: previewFamily(family) }}
                          title={family}
                        >
                          {family}
                        </span>
                        {group.value === 'In this file' && !isInstalled(family, fonts) ? (
                          <span className={s.tag}>Missing</span>
                        ) : null}
                      </Combobox.Item>
                    )}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
            {fonts.status === 'loading' ? (
              <p className={s.note}>Loading installed fonts…</p>
            ) : fonts.status === 'idle' ? (
              <div className={s.note}>
                <button
                  type="button"
                  className={s.access}
                  // Keep focus in the search field; the click itself is what Chrome needs.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void loadLocalFonts()}
                >
                  Show all installed fonts
                </button>
              </div>
            ) : note ? (
              <p className={s.note}>{note}</p>
            ) : null}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
