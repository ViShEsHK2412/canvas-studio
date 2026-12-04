# Phase 2f interface review (spec-17 redesign: Properties panel, toolbar, Layers, shortcuts, text, images, clipboard)

This was a read-only review. No source was edited and nothing was committed. No server was started or stopped.

## Scope and coverage

**Scope:** the Phase 2f work and the spec-17 redesign.

- **Properties panel:** `apps/editor/src/ui/inspector/*` and the shared controls in `packages/ui/src/components/*` (fields, controls, color, slider, popover, panel, dialog, tooltip).
- **Toolbar:** `apps/editor/src/canvas/Toolbar.tsx` and `toolbar.module.css`, with the shape menu and tooltips (`packages/ui/src/components/tooltip.tsx`).
- **Layers panel:** `apps/editor/src/ui/layers/*`.
- **Shortcuts sheet:** `apps/editor/src/ui/ShortcutsDialog.tsx` and `shortcuts.module.css`.
- **Text editing:** `apps/editor/src/text/*`.
- **Insert tools and images:** `apps/editor/src/canvas/insert.ts`.
- **Clipboard:** `apps/editor/src/clipboard/*`.

**Stack:** React 19 with CSS Modules (`@layer app` and `@layer components`) and the `@canvas/ui` controls. The theme is dark-only monochrome, using the `DESIGN.md` §12 tokens. The only hue is the canvas selection blue `#0D99FF`. A grep confirmed that it appears only in `canvas/overlay.ts` and never in the UI chrome.

**Specs of record:**

- `docs/research/17-merged-ui-spec.md` (§A to §G), where every rule cites a reference repo.
- `DESIGN.md` §1 to §13, in full.
- The format of `docs/reviews/phase-2de-interface.md`.
- The user's rules: extremely minimal, dark only, blue only on the canvas, a square minimal toolbar, and labels on top of controls (Figma UI3).

The repo has no CONTRIBUTING, AGENTS or CLAUDE.md interface guidance.

**Boundary:**

- `better-interface` hands change reviews to `interface-review`, which is user-invoked. This review therefore covers the files the caller named.
- `stageshow` was used only for its eye on whether a surface reads as a real product. Screenshots worked this time (see Verification).
- The editor shell at 320px and 200% zoom is still out of scope.
- The workbench fixtures are dev-only. Findings are reported against product code.

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | Accessible names of every control in 4 inspector states, read live. Tooltip timing, dismissal and hoverability. Toolbar roving and shape-menu keyboard, checked live (Escape returns focus to the trigger). Disabled-control explanations. Target sizes of the flyout and the layer tools. Popover `focusin` close. Inline field errors, checked live | 3 findings |
| Layout | The six-check audit across all 77 workbench states (below). Shortcuts dialog geometry at 1536×695 and 1280×720. Caption, gap and section geometry measured against spec 17 §A | 1 finding. All 6 audit checks are **Clear** apart from by-design and editable-input cases |
| Writing | Every toast and error in `insert.ts`, `clipboard.ts`, `textEdit.ts` and `state/app.ts describeFailure`. Section titles, captions and field names. Shortcuts copy | 5 findings |
| Typography | Caption 11/500 and title 12/600 (computed live), tabular numbers, truncation of names and font families | 1 finding |
| Colors | Computed contrast of every rendered text node, inputs and placeholders included, with alpha fills and the `opacity` chain composited, in all 77 states. Shortcuts sheet text | 2 findings |
| UI polish and motion | Toolbar geometry (40×40 hit area, `::after` inset 2, square, gap 0, 1×20 dividers), shape menu, tooltip surface, slider, Layers row states, motion tokens | 3 findings. Motion is **Clear** |

## Findings

| # | Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | HIGH | Writing | `apps/editor/src/canvas/insert.ts:259-266` | `if (tooBig) { ui.toast({ level: 'error', message: `${tooBig.name} is larger than 20 MB, so it wasn't added.` }); return }`. One oversized file in a drop of several aborts the whole batch, but the message says only that file was skipped | Either filter it out and continue (`images = images.filter(f => f.size <= ASSET_MAX_BYTES)`, which keeps the current message true), or keep the abort and say so: "No images were added: “{name}” is larger than 20 MB. Make it smaller, or add the others without it." | Escalation trigger: the message misleads. The user waits for images that never arrive, and nothing tells them the rest were dropped |
| 2 | HIGH | Colors | `apps/editor/src/ui/shortcuts.module.css:69-73` (`.or`) | `color: var(--fg-subtle)` at 11px. It renders as `rgb(115,115,115)`, read live, on the dialog's `--surface-2` #222222, which gives **3.35:1** | `color: var(--fg-muted)` (#a3a3a3), which gives **6.3:1** on #222 | Escalation trigger: text below 4.5:1 (WCAG 1.4.3). DESIGN §3.2 and §13 forbid `--fg-subtle` for text. "or" carries meaning: it says that either chord works |
| 3 | HIGH | Writing | `apps/editor/src/clipboard/clipboard.ts:336`, `:377` | `"That SVG couldn't be read."` | "That SVG couldn't be read. Copy it again from its source, or save it as a .svg file and drop it on the canvas." | Escalation trigger: an error that names no way to recover. Compare the clipboard's own `:413`, which already names its fix |
| 4 | MEDIUM | Accessibility | `apps/editor/src/ui/inspector/sections.tsx:647-650` (Wrap), `:429-432` (Lock aspect ratio); the tooltip path in `packages/ui/src/components/controls.tsx:62` | The reason exists only as the hover tooltip of a natively `disabled` button: `title={... 'Wrap (horizontal layouts only)'}`, `disabled={... flowValue !== 'row'}`. Seen live: hover shows "Wrap (horizontal layouts only)". The button is out of the Tab order, so keyboard users and screen readers get "Wrap, dimmed" with no reason | Use `aria-disabled="true"` (the IconButton stays focusable, its tooltip shows on `:focus-visible`, and the click handler returns early) and add the reason to its description. Alternatively, hide Wrap when the direction isn't horizontal, as Figma does | better-accessibility "Tooltip on a natively disabled control". WCAG 1.3.1 and 3.3.2: the reason is pointer-only |
| 5 | MEDIUM | Accessibility | `apps/editor/src/canvas/toolbar.module.css:99-113` (`.flyout` 16×16), `Toolbar.tsx:251-275` | Measured live: a 16×16 "Shape tools" button sits inside the 40×40 Rectangle button, overlapping 16×16, in all 9 shell states that render the toolbar. It is the only pointer path to Ellipse. It has no tooltip either, so focusing it with the keyboard shows nothing | Give the flyout a 24×24 hit area in the same corner (`width: 24px; height: 24px; padding: 4px; place-items: end`), so the 6px chevron is still drawn 4px from the visible square's corner. Give it a tooltip "Shape tools" through `useTooltip` | WCAG 2.5.8. A 16px target fails the minimum, and the spacing exception cannot apply because its 24px circle covers the Rectangle target. The "equivalent" exception does not apply, because the O key is not a control |
| 6 | MEDIUM | Accessibility | `packages/ui/src/components/tooltip.module.css:192` (`pointer-events: none`), `tooltip.tsx:132-135` (`onPointerLeave` hides) | The pointer cannot move onto the tooltip: it hides as soon as the pointer leaves the trigger, and the tooltip ignores the pointer | Drop `pointer-events: none`. On leave, hide after a short grace period, and cancel it on `pointerenter` of the tooltip. Keep the instant hide on pointer-down, Escape, scroll and blur | WCAG 1.4.13 (hoverable). For icon-only buttons the tooltip is the only visible name. Users of screen magnifiers move the pointer onto it to read it |
| 7 | MEDIUM | Colors | `packages/ui/src/components/controls.module.css:151` (`.field[data-disabled] { opacity: 0.5 }`), `:301-302` (field menu `--fg-faint`), `color.module.css:39`, `slider.module.css:28`, `controls.module.css:451`; triggered by `Inspector.tsx:481` (`disabled: !online`) | Offline, the panel shows the selection's real values at 4.26:1 (values), 2.04:1 (paint opacity), 2.27:1 (X, Y, W, H and the % handles), 1.41:1 ("Hug") and 4.42:1 (the Hidden and Locked labels). Measured in `offline-reconnecting`, `offline-connecting`, `offline-failed` and shell `lost-while-editing` | Offline, render the fields `readOnly` rather than `disabled` (values keep `--fg-2`; fills drop to `--fill-control` with no hover), so values stay readable and copyable while edits are blocked. Keep `opacity: 0.5` for controls that are genuinely unavailable | WCAG exempts inactive controls, so this is not a trigger. But while the server is away, inspecting values is the only task left, and 1.4:1 to 2.3:1 makes them unreadable |
| 8 | MEDIUM | Writing | `apps/editor/src/ui/inspector/Inspector.tsx:488` with `text.tsx:149`; `sections.tsx:153-155` | Selecting a text layer gives two sections, each titled "Text" (an `<h2>` read live): `typeName(only.type)`, then `<Section title="Text">`. The Position section opens with a "Position" caption right under its "Position" title (screenshot) | Title the name section by the role it has: "Text layer", "Frame" and "Rectangle" (typeName plus " layer" only for text), or drop the type section's title and use the name field's caption "Name". Drop the redundant "Position" caption, as spec 17 §A pairs share one caption, and here the section title is that caption | One vocabulary. Screen-reader heading navigation lands on two identical "Text" headings, and sighted users see a heading stutter |
| 9 | MEDIUM | Layout | `packages/ui/src/components/dialog.module.css:3-15` (`max-height: calc(100vh - 32px); overflow: auto` on the whole dialog) used by `ShortcutsDialog.tsx:64-126` | At 1280×720 the dialog scrolls as one block (827 of 685px). At 1536×695 (screenshot) "Done" sits 82px below the fold, and scrolling moves the title and the filter field out of view | Make the dialog a column: header, filter and actions stay; only `.groups` scrolls (`display: flex; flex-direction: column` on the dialog, `min-height: 0; overflow-y: auto; overscroll-behavior: contain` on the body) | The filter is the sheet's main tool. Losing it while scrolling, and having the only action off-screen, harms efficiency on common laptop heights |
| 10 | MEDIUM | Writing | `apps/editor/src/text/textEdit.ts:202-210` | `'The text layer you were typing in was deleted elsewhere.'` is an `info` toast. What the user typed in that session is gone, and the toast offers nothing | Say what was lost and what to do: "“{name}” was deleted elsewhere, so your typing wasn't saved. Undo there to restore the layer." Use `level: 'error'` so it stays until dismissed, as error toasts already do (`state/app.ts:67`) | Data loss told with no next step, in a toast that disappears after 4s |
| 11 | LOW | Writing | `apps/editor/src/canvas/insert.ts:393-395` | `` `${failures.length} of ${images.length} images weren't added. ${reason}` `` reads "1 of 3 images weren't added" | Pick the verb with `new Intl.PluralRules('en').select(failures.length)`: "1 of 3 images wasn't added", "2 of 3 images weren't added" | Build strings whole, using the locale's plural rules |
| 12 | LOW | UI | `apps/editor/src/ui/layers/LayersPanel.tsx:884`, `:899` | The eye and lock buttons use native `title="Hide (Ctrl+Shift+H)"`, while every other icon button uses `useTooltip` | Render them through `useTooltip({ label: 'Hide', shortcut: 'Ctrl+Shift+H' })` (or IconButton `size="small"`) and drop `title` | DESIGN §9.13 says there is "only ever one tooltip". Two tooltip systems differ in delay, look and position |
| 13 | LOW | Typography | `packages/ui/src/components/fields.tsx` (TextField `.input`), as seen in `Inspector.tsx:490` and `text.tsx:153` | Long names and families are cut hard at the field edge with no fade and no `title`. Measured: 1130/211px in `wc-name-200`, 689/211 in `wc-font-extreme`, 453/211 in shell `long-names`, plus `wc-coords-extreme` and `wc-name-intl`. Layers fades the same name over 20px, and Pages uses an ellipsis | When the input isn't focused, apply the same `mask-image: linear-gradient(to left, transparent, #000 20px)` as `layers.module.css:144` (with the `:dir(rtl)` twin), and set `title={value}` when the value overflows | The full value can be reached by editing, so this is not a trigger. But the same name truncates three different ways in three panels |
| 14 | LOW | UI | `apps/editor/src/canvas/Toolbar.tsx:251-275`; `toolbar.module.css:114-125` | While the shape menu is open, neither the face nor the chevron shows an open state. Seen in a screenshot: the Rectangle square stays transparent under the menu | `.slot:has(.flyout[aria-expanded="true"]) .tool::after { background: var(--fill-selected) }` | DESIGN §8: "Open (trigger with popup) = `--fill-selected`". Without it, the menu floats with no visible owner |
| 15 | LOW | UI | `packages/ui/src/components/slider.module.css` (`bare` variant), used by Appearance → Opacity | At 100%, the bare slider renders as a full-width flat `--fill-active` box with no handle, ticks or text until hovered (screenshot `frame-selected`). It reads as a disabled empty field | Keep the 2×16 handle visible at rest in `bare` mode only, at the value position in `--fg-muted` (DESIGN §9.2 already hides it only where it would collide with text, and `bare` has no text) | Keep controls distinct from content. The paired field shows the value, but the track does not read as draggable |

**Clear, worth noting** (these confirm the earlier HIGH findings are fixed, and that the spec is followed):

- **Labels on top:** the caption is 11px/500 `--fg-muted`, 16px tall and 4px above every control (all 13 captions measured). Section headers are 32px with titles at 12/600 `--fg-2`. Body padding is `0 4px 12px`, with 12px between groups (spec 17 §A).
- **The 2d–2e segment overflow (2de #2) is gone:** no segment label spills in any state, the text popover included ("Auto height" is 78px with no overflow).
- **2de #3 and #4:** placeholders now use `--fg-muted`, and no text pair fails in any online state. Invalid number entries give an inline, announced "Enter a number, such as 24 or 12*2" with `aria-describedby` and keep focus (checked live on X, Opacity and Corner radius).
- **Earlier fixes, also confirmed:** the popover closes on `focusin` outside it (2de #14), layer rows carry `aria-description` for hidden and locked (2de #7), and the AnchorGrid rows are 24 (2de #9).
- **Toolbar:** the toolbar matches spec 17 §D exactly. It has 40×40 buttons touching, a 2px pad, a visible `::after` square inset 2px, radius 0, 1×20 `--line-strong` dividers after Hand and after Text, and an inverse active tool. Tooltips show the label and Kbd 6px above (screenshot). The shape menu has check, icon, label and Kbd, and Escape returns focus to its trigger (live).
- **Layers:** 16px indent, 28px rows, focus-dependent selection fill, a 20px name fade with `title`, and 30% opacity on the dragged rows.
- **Motion:** only 100ms opacity and color. Everything else is instant.

## Verification

**Live, in my own Chrome tab.** The pre-existing tab was never touched. The tab was closed afterwards. The dev server already running on `127.0.0.1:5173` was used, and no server was started or stopped. Each state was loaded in a same-origin iframe, at most 10 states per JS call. The window was hidden, which throttles `setTimeout`, so waits used a `MessageChannel` tick loop.

**Layout audit, all states of both workbenches:**

- Inspector workbench: 65 states (`/?__state=<key>#/inspector-states`, keys read from the switcher links).
- Editor shell workbench: 12 states (`/?__state=<key>#/states`, keys read from the switcher `<select>`). The task's form `/#/states?__state=` does not select a state, because `main.tsx:28` matches the hash exactly. Run that way, every load silently showed the live sandbox. The audit was re-run with the working form.

In each state, every visible `aside`, `[role=dialog]`, `[role=toolbar]` and `[role=menu]` was measured. Visually hidden helper text (`.visually-hidden`) was excluded from the checks after confirming it caused the only hits.

| Check | Inspector (65) | Shell (12) |
| --- | --- | --- |
| Horizontal scroll on any panel scroller | 0 | 0 |
| Element wider than its panel's content box | 0 | 0 |
| Visible label whose top is not above its control's top (`label[for]` and `aria-labelledby` captions) | 0 | 0 |
| Section-body rows not sharing the body's left and right content edges | 0 | 0 |
| Text clipped with no `title` | 4: `wc-name-200`, `wc-coords-extreme`, `wc-name-intl` (name input) and `wc-font-extreme` (font family input). All are editable inputs, so finding 13 | 1: `long-names` (name input), finding 13 |
| Overlapping interactive elements | 0 | 9: every state that renders the toolbar (`frame-selected`, `long-names`, `lost-while-editing`, `many-frames`, `new-project`, `notice-errors`, `notice-info`, `only-page-selected`, `typical`), all the flyout ∩ Rectangle 16×16 (finding 5). `connecting`, `server-down` and `version-mismatch` render no panels |

The text options popover was also opened (`text-styled`) and measured: the popover is 264px, nothing overflows, and every caption sits above its control. An invalid-entry state was audited too: the error row spans the body and nothing overflows.

**Other live checks:**

- **Contrast:** the contrast of every rendered text node, input value and placeholder was measured in all 77 states. Backgrounds were alpha-composited up the tree and the ancestor `opacity` was multiplied in. No online state fails. The offline states and the disabled flow-child X/Y fail (finding 7, which is exempt as inactive). The shortcuts "or" was measured on the opened dialog (finding 2).
- **Accessible names:** read for every control in `layout-row`, `fill-linear`, `stroke-per-side` and `effects-shadows`. All are present and start with their visible text.
- **Interactions:** a real-pointer hover showed the toolbar tooltip ("Rectangle R") and the disabled-Wrap tooltip. The shape menu was opened with a click and closed with Escape (focus returned to "Shape tools"). The shortcuts sheet was opened with `?` (the filter autofocused, and the dialog scrolled 827/685). "abc" was entered in three number fields (inline error with `aria-invalid` and `aria-describedby`, focus kept).
- **Screenshots:** `typical`, `frame-selected` and `long-names` (shell), plus the shortcuts sheet, the tooltip and the shape menu. The stageshow read: the panels read as a real, quiet product. Spacing is even, the toolbar is square and tight, and the only color is the canvas selection. The weak spots are the heading stutters (finding 8) and the blank opacity track (finding 15).

**Not verified:**

- **Real screen-reader output** (NVDA or JAWS).
- **Text editing in the frame iframe:** keep-editing-while-using-panels, the 150ms / 24px fixed-width rule, IME, and how the contenteditable is exposed to assistive technology. These were reviewed from source only.
- **The image drop and paste flows end to end:** placeholders, centering, the 20px row, panning. Uploading would write to the user's project.
- **The clipboard paste paths** at runtime, which need system clipboard permissions.
- **Layers drag, the 600ms auto-expand, and eye/lock sweep:** throttled rAF in a hidden window.
- **Hover and active contrast** of the slider label and unit (only the rest state was swept).
- **200% zoom and 320px reflow** of the editor shell (out of scope).

## Verdict

**Block.** Three HIGH findings remain:

1. The oversized-image toast misreports that the rest of the batch was dropped.
2. The shortcuts sheet's "or" is at 3.35:1.
3. The SVG paste error names no recovery.

All six domains were inspected.
