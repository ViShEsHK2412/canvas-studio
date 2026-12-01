# Phase 0 interface review

Reviewed 2026-12-01 with `better-interface`. Read-only: no source was changed.

## Scope and coverage

**Scope.** The editor shell and the shared UI kit:

- `apps/editor/src/ui/Editor.tsx`, `ui/editor.module.css`, `ui/shortcuts.ts`
- `apps/editor/src/state/*`: `app.ts`, `connection.ts` and `connection.machine.ts`. Only the user-facing copy and the toast timing were in scope.
- `packages/ui/src/components/{controls,fields,panel}.tsx`, `controls.module.css`, `panel.module.css`, `packages/ui/src/tokens.css`

States covered: connecting, server-down (offline), version-mismatch (fatal error), lost-while-editing, new-project (empty), typical, many-frames, long-names, frame-selected, only-page-selected, notice-info, notice-errors and the component playground. Widths checked: 1536, 800×260, 768×320 (about 200% zoom) and 320.

**Stack.** React 19 with CSS Modules in cascade layers (`reset, tokens, base, components, app`), native elements and Lucide icons. Despite what DESIGN.md says, Base UI is not used yet. Tokens live in `packages/ui/src/tokens.css`. Vite serves the dev build on `127.0.0.1:5173`.

**Convention documents.** `DESIGN.md` and `PLAN.md` §3. There is no CONTRIBUTING, AGENTS or CLAUDE file. These DESIGN.md choices are deliberate and were not reported: monochrome, dark only, minimal motion, 28px rows, 12px control text, low-contrast fills, no shadows. The same goes for the 1.1:1 field-fill boundary, because each field is still identified by its label letter.

**Boundary.** Server-sent notice text is covered only through the strings the state fixtures and source contain. The real canvas does not exist yet (it arrives in Phase 1).

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | Every focusable in frame-selected and the playground (focus ring check), the accessibility attributes in all components, NumberField invalid path (runtime), live regions, shortcuts, disabled reasons, target sizes | 5 findings |
| Layout | Grid shell and 760px breakpoint. Header at 320px in every connection state, 768×320, 800×260, overflow scans | 1 finding |
| Writing | Every string in Editor.tsx, connection.ts, connection.machine.ts, the States fixtures and the playground | 3 findings |
| Typography | tokens.css type ramp, `document.fonts`, empty-state and toast text styles, tabular numbers | 2 findings |
| Colors | Computed pairs for labels, units, icons, the switch thumb and fills. Token tiers checked against DESIGN.md §3 | 1 finding |
| UI | Transitions (properties, durations), the reduced-motion and reduced-transparency token overrides, hover queries, overscroll, icon `currentColor` | Clear |

## Findings

| Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| HIGH | Accessibility | `packages/ui/src/components/fields.tsx:94-99, 214-215` (NumberField); `fields.tsx:274-286, 297-300, 319-323` (TextField); `packages/ui/src/numberField.machine.ts:120-125` | NumberField: invalid input (`abc` + Enter) goes to `idle`, discards the draft and shows the old value (`0`) with `aria-invalid="true"`. There is no message and no `aria-describedby`. TextField: `updateDraft(null)` runs before `validate`, and the reason lives only in a `visually-hidden` span plus `title` | Keep the draft on invalid: return `[{ ...state }, { type: 'invalid' }]` instead of `idle`, and in TextField validate before clearing the draft. Render the reason visibly under the row with the `circle-alert` icon (DESIGN §3.4) and point `aria-describedby` at it, e.g. "Enter a number, or a sum like 12*2" | Trigger: an error that names no way to recover (WCAG 3.3.1, 3.3.3). Sighted users see only a 1px underline under a value they did not type, and what they typed is lost. Also note: `validName` (`Editor.tsx:286`) can never fire, because `maxLength={200}` already stops the 201st character |
| HIGH | Layout | `apps/editor/src/ui/Editor.tsx:43-44`; `editor.module.css:5, 145`; `packages/ui/src/components/controls.module.css:76-89` | `case 'failed': return { kind: 'stopped', label: state.reason }`. This puts a full sentence in a fixed `40px` header row, and `.iconButton` has no `flex: none` | Status label: `'Disconnected'` for `failed` (the full reason already appears in the canvas `<h1>`/`<p>`). Add `flex: none` to `.iconButton`. Change the row to `grid-template-rows: minmax(40px, auto) …` | Trigger: content clipped at 320px. At runtime, with version-mismatch at 320px, the status spans 54px in a 40px header (top at −7px, bottom overlapping the panel), Undo/Redo shrink to 16px and "Canvas Studio" is truncated. When offline the buttons shrink to 23px |
| HIGH | Colors | `packages/ui/src/components/controls.module.css:166` (`.handle`), `:205` (`.unit`); spec at `DESIGN.md` §9.3 | `color: var(--fg-subtle)`, i.e. `#737373` on the rendered field fill `rgb(32 32 32)` = **3.42:1** (measured) | `.handle { color: var(--fg-muted) }` (≈6.3:1) with hover going to `--fg`. Set `.unit` to `--fg-icon` (≈5.0:1). Update DESIGN §9.3 to match its own §3.3 rule ("labels never go below `--fg-muted`") | Trigger: control text that fails 4.5:1 (1.4.3). The X/Y/W/H/% letters are each field's only visible label, and `°` is the only unit cue |
| HIGH | Writing | `apps/editor/src/state/app.ts:113`; `Editor.tsx:328`; `shortcuts.ts:208`; source strings at `state/connection.ts:178, 234` | `toast({ level: 'error', message: (error as Error).message })` shows raw server or internal text: "conflict: hero changed since your base revision", "connection closed", "unknown error" | Add one `describeFailure(error)` in `app.ts`, keyed on `CommandFailed.code`. Examples: `conflict` → "Hero changed somewhere else, so your edit wasn't applied. Try it again."; `offline` → "You're offline. Reconnect, then try again." Use it at all three call sites | Trigger: an error that names no way to recover. Lowercase internal codes mislead the user and give no next step |
| MEDIUM | Accessibility | `apps/editor/src/ui/Editor.tsx:303-309` | `<Button disabled={… onlyPage} title="A project needs at least one page">` | Show the reason as visible text under the button (`<p className={s.hint}>`). Or use `aria-disabled="true"` with `aria-describedby` and block the click in code | A `title` on a natively disabled button cannot be reached by keyboard or touch, so the reason is invisible to most users (1.3.1, 4.1.2) |
| MEDIUM | Accessibility | `apps/editor/src/ui/shortcuts.ts:195` | `if (e.code === 'KeyF' && !e.shiftKey && !e.repeat) return 'newFrame'`, active anywhere outside text fields | Scope single-key shortcuts to focus inside the canvas/editor surface (Phase 1), or add a setting to turn them off. Until then, drop the bare `F` and keep the visible "New frame" buttons | WCAG 2.1.4 (A). A bare character key fires from any focused button, and speech-input users trigger it by accident |
| MEDIUM | Accessibility | `apps/editor/src/state/app.ts:35` | `if (notice.level !== 'error') setTimeout(() => get().dismiss(id), TOAST_MS)`. Warnings vanish after 4s with no pause on hover, which DESIGN §9.18 requires | `if (notice.level === 'info') …`, so warnings stay until dismissed like errors. Pause the timer on hover/focus-within as DESIGN specifies | 2.2.1. Warnings such as "Ignored invalid edit to …hero.json: node r1 lists child r9…" are 100+ characters and report dropped data, which can't be read in 4s |
| MEDIUM | Writing | `apps/editor/src/ui/Editor.tsx:71-75` | Left panel shows `Loading…` in the fatal `failed` state (version-mismatch) | `{ready ? <Navigator …/> : connection.kind === 'failed' ? null : <p className={s.hint}>Loading…</p>}` | Misleading status: the app says it is loading while the canvas says "Cannot open the project" |
| MEDIUM | Typography | `packages/ui/src/tokens.css:82` (no `@font-face` anywhere) | `--font-sans: Inter, system-ui, …`, but `document.fonts` is empty at runtime, so it renders in Segoe UI on Windows | Add the `@font-face` from DESIGN §12 and ship `InterVariable.ttf` in `apps/editor/public/fonts/` (PLAN Phase 0: "Inter + Lucide") | The type system (weights 500/600/650, `tabular-nums` on values, 12px metrics) was designed for Inter, and Phase 0 lists it as delivered |
| LOW | Accessibility | `packages/ui/src/components/panel.tsx:244-255` | `<section aria-label={title}>` with a `<button>` header. Every panel section becomes a named region landmark (6 on frame-selected) and there are no headings | Delete `aria-label`. Wrap the toggle in `<h2>` (APG accordion pattern): `<h2 className={s.heading}><button …>` | Landmark noise. Screen-reader users can't jump between sections by heading (APG convention, not a WCAG failure) |
| LOW | Accessibility | `packages/ui/src/components/controls.tsx:161-162` | `type="checkbox" role="switch" aria-checked={checked}` | Delete `aria-checked`, because the native `checked` state already maps to it | First rule of ARIA: redundant state can drift from the native one |
| LOW | Writing | `apps/editor/src/ui/Editor.tsx:248, 259` | "Start it with npm run dev." / `` `${count} ${count === 1 ? 'frame' : 'frames'} on ${page?.name}` `` | "Start the server with npm run dev. This page reconnects by itself." Build the count with `Intl.PluralRules`, or accept it as English-only and note that | Unclear referent ("it"). The plural is assembled from fragments |
| LOW | Typography | `apps/editor/src/ui/editor.module.css:72` | `line-height: 22px` on the empty-state `<h1>` (it wraps to 2 lines at 768px) | `line-height: 1.2` | Fixed line-height does not scale with text resize |

## Verification

All browser checks ran through `javascript_tool` in a new tab. Screenshots timed out because the window was occluded, so every rendered claim below comes from computed styles, geometry or DOM state, not from pixels. Narrow widths were tested in a same-origin iframe of the given size.

**Passed (runtime)**
- Focus rings: every enabled `button`/`input`/`select` in frame-selected and in the playground was focused, and each one matched `:focus-visible` and drew a 2px `--focus` outline, on itself or on its field wrapper. None was missing.
- The New page/New frame small-button outline (offset 2px + 2px width) stays inside the panel: 4.8px clearance from the scrollport edge.
- Contrast passes: small icon buttons `#737373` on `#171717` 3.78:1 (icons, 1.4.11). Switch thumb on its row 3.42:1, and the on state is inverse white. List text and icons pass.
- Live regions: the polite `status` and `alert` regions are mounted empty before toasts arrive. Error toasts stay until dismissed.
- Layout: no horizontal overflow at 320px in lost-while-editing, long-names or connecting. At 768×320 and 800×260 the main content fits (scrollHeight = clientHeight) and both panels scroll internally.
- Long names: no ellipsis-truncated text in the playground. Truncated page and frame names are reachable in full through the inspector name field once selected.
- Target size: the 20×20 small icon buttons meet the 2.5.8 spacing exception (4px+ from the neighbouring toggle).
- `lang="en"`, `<title>`, `color-scheme: dark`, and no `user-scalable=no`.

**Failed (runtime)**: NumberField invalid path (finding 1), the header at 320px (finding 2), axis-letter contrast 3.42:1 (finding 3), raw error copy in notice-errors (finding 4), the disabled Delete page title (finding 5), "Loading…" in version-mismatch (finding 8) and the empty `document.fonts` (finding 9).

**From source only**: TextField error rendering (the 200-character limit makes it unreachable in the app), the `F` shortcut scope, the toast timer, `aria-checked` redundancy, the section landmarks, and `prefers-reduced-motion` / `prefers-reduced-transparency` zeroing `--dur-*` and glass (tokens.css:105-117). All transitions name `color` or `background-color`, and the only keyframe (toast fade) is opacity-only and runs on `--dur-fade`.

**Not verified**
- Visual rendering of any state (no screenshots).
- Real screen-reader output.
- Behaviour of a focused field when the connection drops mid-edit, i.e. whether the draft survives `disabled`.
- Forced-colors mode.
- Actual browser zoom at 200%; it was approximated by the viewport size.

## Verdict

**Block.** 4 HIGH findings remain: invisible validation errors that discard input, the header clipped at 320px, axis-letter contrast and raw error copy. The cap excluded none. Every domain was inspected; none is `Not reviewed`.
