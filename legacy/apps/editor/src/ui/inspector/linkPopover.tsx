import { IconButton, Popover, TextField } from '@canvas/ui'
import { ExternalLink, Unlink } from 'lucide-react'
import { type KeyboardEvent, useRef, useSyncExternalStore } from 'react'
import { useServices } from '../../state/app.ts'
import { LINK_HINT, linkFromInput } from '../../text/links.ts'
import s from './inspector.module.css'

/*
 * Links in text (research 21 §2.4). The field is open-pencil `LinkField.vue` (an input that
 * commits on Enter and blur and reverts on Escape, with an Unlink button), plus an "Open link"
 * button: the canvas never follows a link (frames are iframes), so this is the one way to open it.
 */

/** Open a link outside the editor, with no opener and no referrer. */
export const openLink = (url: string) => void window.open(url, '_blank', 'noopener,noreferrer')

const validate = (v: string) => (linkFromInput(v) === undefined ? LINK_HINT : null)

/**
 * The link input with Open and Remove: in the Ctrl+K popover and in the Typography popover.
 * `url` is the link shown (null = none); `onChange` gets the new link, or null to remove it.
 */
export function LinkField({
  url,
  disabled = false,
  onChange,
}: {
  url: string | null
  disabled?: boolean
  onChange: (url: string | null) => void
}) {
  return (
    <div className={s.linkRow}>
      <TextField
        label="Link"
        placeholder="Paste or type a link"
        value={url ?? ''}
        maxLength={2048}
        allowEmpty
        disabled={disabled}
        validate={validate}
        onCommit={(v) => {
          const next = linkFromInput(v)
          if (next !== undefined) onChange(next)
        }}
      />
      {url ? (
        <>
          <IconButton label="Open link" onClick={() => openLink(url)}>
            <ExternalLink size={16} aria-hidden />
          </IconButton>
          <IconButton label="Remove link" disabled={disabled} onClick={() => onChange(null)}>
            <Unlink size={16} aria-hidden />
          </IconButton>
        </>
      ) : null}
    </div>
  )
}

/**
 * Ctrl+K while typing: a small popover under the selected characters (Figma shows one at the
 * text, [verify]). Enter or blur sets the link, Escape closes without changing it, and either way
 * focus and the selection go back to the text.
 */
export function LinkPopover() {
  const { textEdit } = useServices()
  const target = useSyncExternalStore(textEdit.subscribe, () => textEdit.linkTarget)
  const anchor = useRef<HTMLSpanElement>(null)
  const onKeyDown = (e: KeyboardEvent) => {
    // The field has already reverted its draft; Escape also closes (open-pencil LinkField).
    if (e.key === 'Escape') textEdit.closeLink()
  }
  const r = target?.rect
  return (
    <>
      <span
        ref={anchor}
        aria-hidden
        className={s.linkAnchor}
        style={r ? { left: r.left, top: r.top, width: r.width, height: r.height } : undefined}
      />
      <Popover
        open={!!target}
        onClose={() => {
          // A press outside commits what was typed (blur commits, open-pencil LinkField) before
          // the field goes away.
          const active = document.activeElement
          if (active instanceof HTMLElement) active.blur()
          textEdit.closeLink()
        }}
        anchor={anchor}
        label="Link"
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape from the field inside. */}
        <div className={s.linkPopover} onKeyDown={onKeyDown}>
          <LinkField
            url={target?.url ?? null}
            onChange={(url) => {
              textEdit.setLink(url)
              textEdit.closeLink()
            }}
          />
        </div>
      </Popover>
    </>
  )
}
