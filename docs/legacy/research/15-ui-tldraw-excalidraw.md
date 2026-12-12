# 15 — Editor UI polish from tldraw and Excalidraw (Phase 2d–2f)

> Researched 2026-12-04. Sources: the `main` branch of [tldraw/tldraw](https://github.com/tldraw/tldraw) and the `master` branch of [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw), fetched raw from GitHub into a scratch folder and read as data. Nothing was cloned into the project or run.
> **Licences.** tldraw is under the *tldraw license*, so we take **ideas and numbers only, never code**. Excalidraw is MIT, but we still re-implement instead of copying, to match our tokens and architecture.
> **Compared against:** `apps/editor/src/canvas/{Toolbar.tsx,toolbar.module.css,insert.ts,Canvas.tsx}`, `apps/editor/src/clipboard/*`, `apps/editor/src/text/*`, `apps/editor/src/ui/{shortcuts.ts,ShortcutsDialog.tsx,shortcuts.module.css}`, `packages/ui/src/components/*` and `DESIGN.md`.

Link shorthands used in the tables:
- **TL** = `https://github.com/tldraw/tldraw/blob/main/`
- **EX** = `https://github.com/excalidraw/excalidraw/blob/master/`

---

## TL;DR

1. **Tooltips are the biggest UI gap.** Our `IconButton` only uses the native `title`, which has an OS-dependent delay of about 1 s, no styling, no key cap and no warm hand-off. Both products have a tooltip manager: Excalidraw uses a 500 ms delay with a 300 ms warm window, and tldraw uses 700 ms, a 0 ms hand-off and a 300 ms linger. DESIGN §9.13 already specifies 500/300, but it isn't built.
2. **Hit targets larger than the visible fill.** tldraw tool buttons are 48×48 hit areas, with the fill drawn on `::after` inset 4 px (40×40 visible, radius 8). Adjacent buttons touch, so the pointer never falls into a gap: no flicker, no tooltip restarts. We can get this with **no visual change**: 40×40 buttons, gap 0, fill inset 2 px, which gives 36×36 visible squares 4 px apart.
3. **Tool lock (`Q`).** Both products use `Q`. Without a lock, an insert tool returns to Select after one shape, which we already do. We have no lock at all.
4. **Paste placement.** We paste at the original coordinates (+10 px if the copy would cover the original). If the original is off-screen, the paste lands off-screen. tldraw keeps the position only if any pasted shape overlaps the viewport, and otherwise centres it in the viewport. It also has `Ctrl+Shift+V` for plain text and Alt to invert "paste at cursor". Report 02 §Placement already asked for "visible, else centre", but it isn't implemented.
5. **Smart duplicate.** tldraw remembers the offset you gave the last duplicate (`duplicateProps`), and the next `Ctrl+D` repeats it. Report 02 asked for this too. We duplicate in place every time.
6. **Text: three fixes.** (a) Don't end the edit when the pointer goes down in the inspector. Excalidraw keeps the session open so a property change applies to the text. (b) Make dragged fixed-width text harder to trigger by accident. tldraw needs 150 ms of pointing plus about 24 px/zoom of horizontal travel. We need only 3 px. (c) Start editing on the local preview, not after the server round-trip.
7. **Images: centre them on the point and lay them out in a row.** Both products centre images on the drop or paste point, and lay multiples out in a row (tldraw) or a grid with 50/zoom spacing (Excalidraw). Both bring off-screen results into view. We put the top-left at the point and cascade by 20 px.
8. **Shortcut sheet.** tldraw uses CSS `columns: 3` with `break-inside: avoid`, 32 px rows and 32 px group titles. Neither product has search in the sheet. A small **filter field** is a cheap win for us, because our registry already has labels and keys.
9. **Don't take:** hand-drawn fonts and icons, colour palettes and swatch-heavy pickers, the purple or blue active fill, keybinding badges on buttons, numeric tool keys (Figma uses digits for opacity), toast slide-ins, pulsing dots, or a "hint viewer".

---

## 1. Toolbar

### 1.1 Spec table

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Placement | Bottom-centre and horizontal. A vertical variant sits on the left, `top: 90px`, `bottom: 140px`. Bottom padding is 8 px + the safe-area inset. | Top-centre, on an "Island" (a floating surface). | TL `packages/tldraw/src/lib/ui.css` (`.tlui-main-toolbar*`); EX `packages/excalidraw/components/Toolbar.tsx` |
| Surface | `--tl-color-panel`, radius **11 px** (`--tl-radius-4`), `--tl-shadow-2` (2–3 soft drop shadows + a 1 px inset ring), `contain: layout style paint` | Island: radius 8 (`--border-radius-lg`), `--shadow-island`, padding 1 × 4 px = **4 px** | TL `ui.css`, `packages/editor/editor.css`; EX `components/Island.scss`, `css/theme.scss` |
| Button size | **48×48 hit area**, fill on `::after` with `inset: 4px` → **40×40 visible**, radius **8**. Mobile: 43×48 with 16 px icons. | **36×36** (`--lg-button-size 2.25rem`). 38 px on screens ≥1921 px; 28.8 px below 450 px; 24 px below 379 px. | TL `ui.css` `.tlui-button__tool`; EX `components/ToolIcon.scss`, `css/theme.scss` |
| Icon size | **18 px** (small 15, tiny 12) | **16 px** (20 px on screens ≥1921 px) | TL `ui.css` `.tlui-icon`; EX `theme.scss` `--lg-icon-size` |
| Gap | 0. Buttons touch, and the `::after` inset makes the visual gap. Row padding 2 px with −2 px child margins. | `Stack.Row gap={1}` = **4 px** (2 px in compact mode) | TL `ui.css` `.tlui-row`; EX `Toolbar.tsx` |
| Separators | `border-right: 1px solid --tl-color-divider` + `margin-right: 2px` between groups, full button height | `.App-toolbar__divider`: **1 × 24 px**, `--default-border-color`, centred | TL `ui.css` `.tlui-main-toolbar__group`; EX `components/Toolbar.scss` |
| Hover | `::after` opacity 0 → 1 on `--tl-color-muted-2` (white at 5 % in dark). **Instant, no transition.** Only inside `@media (hover: hover)`. | `--button-hover-bg` (`--color-surface-high`) | TL `ui.css` `.tlui-button::after`; EX `css/variables.module.scss` `toolbarButtonColorStates` |
| Pressed (`:active`) | Active tools keep the selected fill. Others show `--tl-color-hint`. | Hover bg + **1 px `--button-active-border`** | same |
| Active tool | `aria-pressed="true"`: `::after` = `--tl-color-selected` (blue), icon `--tl-color-selected-contrast` | `.ToolIcon--checked`: `--color-surface-primary-container` (lavender), icon on-container colour. "Fillable" tools also fill the icon's SVG. | same |
| Focus ring | Only when the container is focused **and** the last input wasn't the mouse: `outline: 2px solid --tl-color-focus; outline-offset: -5px; border-radius: 12px` | `box-shadow: 0 0 0 2px var(--focus-highlight-color)` on `:focus-visible` | TL `ui.css` top; EX `ToolIcon.scss` |
| Shortcut display | **Tooltip only**, e.g. "Rectangle R", rendered with a `Kbd`. No badge. | A **10 px badge** in the bottom-right corner (`bottom: 2px; right: 3px`), hidden in compact mode. Tooltip "Rectangle — R or 2". | TL `primitives/TldrawUiKbd.tsx`; EX `ToolIcon.scss`, `components/Tools.tsx` |
| Keys | v select, h hand, d/b/x draw, e eraser, a arrow, l line, f frame, t text, n note, r rect, o ellipse, Ctrl+U media | Letters **and digits**: V/1 select, R/2 rect, D/3 diamond, O/4 ellipse, A/5 arrow, L/6 line, P,X/7 draw, T/8 text, 9 image, E/0 eraser, H hand (toggles back), K laser | TL `ui/hooks/useTools.tsx`; EX `components/Tools.tsx` |
| Tool lock | `Q` (`toggle-tool-lock`). A 40×40 lock button sits **above the bar's right end**, rendered **only for lockable tools**. Tooltip "Toggle tool lock Q". | `Q`. A padlock toggle is the first item in the bar, followed by a divider. | TL `Toolbar/ToggleToolLockedButton.tsx`; EX `components/LockButton.tsx` |
| After creating a shape | Back to `select`, unless `isToolLocked`. Text created while locked returns to the text tool after editing. | Back to selection, unless `activeTool.locked` | TL `shapes/geo/toolStates/Pointing.ts`, `tools/SelectTool/childStates/EditingShape.ts`; EX `components/App.tsx` |
| Toggle tools | — | Hand and eraser: pressing the key again returns to the previous tool | EX `Tools.tsx` (`toggle: true`) |
| Shape variants | Overflow popover. The **last-used overflow item swaps into the main bar**. `minItems 4`, `maxItems 8`, `minSizePx 310`, `maxSizePx 470`. | `ToolPopover`: the trigger shows the last-used variant. A click toggles a Radix popover, `sideOffset 16`, content row with **gap 4, padding 8, radius 8**. It closes on any canvas pointer-down. | TL `Toolbar/OverflowingToolbar.tsx`, `DefaultToolbar.tsx`; EX `components/ToolPopover.tsx`, `ToolPopover.scss` |
| Drag a tool onto the canvas | Every create tool has `onDragStart`. Geo: 200×200 × resize scale, follows the pointer. | `DRAGGABLE_TOOLS`. The element is centred on the pointer and previewed while dragging. | TL `useTools.tsx`; EX `components/App.toolDrag.ts` |
| Narrow screens | Items overflow into a "more" popover (32 px wide on mobile). The mobile style panel moves into the bar below the tablet breakpoint. | Separate `MobileToolbar`. Buttons shrink to 28.8/24 px. Shortcuts are hidden on phones. | TL `OverflowingToolbar.tsx`; EX `MobileToolbar.tsx` |

### 1.2 Tooltips (both products)

| | tldraw | Excalidraw |
|---|---|---|
| First delay | **700 ms** (`options.tooltipDelayMs`). 0 in enhanced-a11y mode. | **500 ms** (`TOOLTIP_DELAY`) |
| Moving to a neighbour | **0 ms hand-off** while a tooltip is showing | **300 ms warm window** after one hides, during which the next shows at once |
| Hide | Waits **300 ms** (so moving between buttons keeps it up). Leaving before it shows cancels it. Pointer-down hides it at once (`instant: true`). | Immediate |
| Look | 12 px, `padding: 2px 8px`, radius 4, inverted (tooltip bg / canvas-coloured text), `max-width: 400px`, arrow, `sideOffset 5`, `collisionPadding 8` | 13 px / 500, padding 8, radius 6, black bg, white text, 5 px from the item, clamped 5 px from viewport edges |
| Side | Set by toolbar orientation: `top` for horizontal, `right` for vertical | Bottom by default, flips to top |
| Content | "Label" + Kbd (`TldrawUiKbd`, 11 px). Style buttons add "(selected)" on the active option. | "Label — R or 2" |
| Opt-out | User preference `showTooltips` | — |

Sources: TL `ui/components/primitives/TldrawUiTooltip.tsx`, `packages/editor/src/lib/options.ts`; EX `components/Tooltip.tsx`, `Tooltip.scss`.

### 1.3 canvas-studio today

`Toolbar.tsx` and `toolbar.module.css`: a square glass bar at the bottom-centre (`bottom: 16px`), `padding: 4px`, `gap: 4px`, 36×36 square buttons with 20 px Lucide icons at stroke 1.75. The active tool is inverse (`--inverse-bg`). There is one 1×20 `--line-strong` divider (margin 0 4 px) before Image. Arrow keys, Home and End rove focus inside a single Tab stop. Tooltips come only from the native `title` ("Rectangle (R)"). There is no tool lock and no variants.
**Drift:** DESIGN §9.17 says `padding: 2px, gap 2`, but the CSS uses 4/4. One of them should change. The values below make both read "visible fill 4 px from the edge, 4 px between fills".

### 1.4 Take for canvas-studio (ranked)

1. **Tooltip primitive** in `packages/ui`, used by `IconButton` when `label` or `shortcut` is given. Drop the native `title` when the custom tooltip is on. Values:
   - **500 ms** first delay, **0 ms** while another tooltip is visible or within **300 ms** after one hid. This is the DESIGN §9.13 spec and Excalidraw's numbers. Keep a 300 ms linger on leave, as tldraw does, so crossing a 4 px gap never restarts the delay.
   - Hide **instantly on pointer-down** and on any key that runs a command.
   - Side: **top** for the bottom bar, with an offset of **6 px** (`--space-6`) from the bar edge, clamped 8 px from the viewport.
   - Look per DESIGN §9.13: `padding: 4px 8px`, radius 6, 12/500 `--fg-2` on `--surface-2`, 1 px `--line`, `max-width: 240px`. Content is the label, then an 8 px gap, then `<Kbd>` (11/500 `--fg-muted`, inset `--line-strong` ring).
   - No arrow. It appears and disappears instantly (DESIGN §7).
   - Keyboard focus shows it at once, with no delay. That is tldraw's a11y behaviour and helps sighted keyboard users.
2. **Gapless hit targets** (tldraw's `::after` trick, in our square form). Buttons become **40×40**, the bar uses `gap: 0; padding: 2px`, and the hover, pressed and active fills sit on `::after { inset: 2px; border-radius: 0 }`. The visible squares stay **36×36, 4 px apart, 4 px from the bar edge**, so nothing changes visually. The pointer is never in a dead gap. The divider becomes a 1×20 `--line-strong` element with `margin: 0 2px` (visual gap 4 + 1 + 4). Keep hover inside `@media (hover:hover) and (pointer:fine)` and on `background-color` only, at `--dur-hover` 100 ms.
3. **Tool lock on `Q`.** It toggles `ui.toolLocked`. When locked, `finishDrawing` keeps the current tool. Text keeps the Text tool after the edit ends. Escape or `V` unlocks. Keep it minimal: **no lock button**. Show the state by drawing a **4×4 `--inverse-fg` square** in the top-right corner of the active (inverse) button, inset 4 px. Announce it with `announce()` ("Tool locked" / "Tool unlocked"). Double-clicking a toolbar tool is a common alias (Figma-like). Optional.
4. **Grouping.** Divider after Hand: `[Move, Hand] | [Frame, Rectangle, Ellipse, Text] | [Image]`. Both products separate navigation from creation tools.
5. **Drag a tool out of the bar** (both products). Pressing Frame, Rectangle, Ellipse or Text and dragging more than `DRAG_THRESHOLD` past the bar creates the default-size layer **centred** on the pointer, previewed through `store.setPreview`, and committed on release. A press that stays put is still a click. Medium value; it helps discovery.
6. **Shape variants, only when Line, Polygon and Star arrive.** Collapse Rectangle and Ellipse into one slot that shows the last-used shape (Excalidraw). A click on the active slot opens a row popover above the bar: `gap 4, padding 4`, same 36 px squares, glass, radius 0, offset 8 px. It closes on canvas pointer-down or Escape. Until then, keep separate buttons.
7. **Toggle-back for Hand** (Excalidraw `toggle`). Pressing `H` while Hand is active returns to the previous tool. Space-hold stays as is.

**Don't take:** keybinding badges on buttons (noise in a minimal bar), numeric tool keys (Figma uses `1`–`0` for opacity), the blue or purple active fill (ours is inverse white), rounded 8–11 px corners (ours is square by the user's call), drop shadows on the bar (we use glass + 1 px `--line`), or tldraw's breakpoint overflow machinery (7 buttons are ≈ 300 px and fit a 320 px screen).

---

## 2. Style / properties panel

### 2.1 Spec table

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Width | **148 px** fixed, radius 9, `--tl-shadow-2`, margin 8 (4 at the top) | `.App-menu__left` `max-width: 200px`, `padding: 12px`. Stats panel **204 px**. | TL `ui.css` `.tlui-style-panel*`; EX `css/styles.scss`, `components/Stats/Stats.scss` |
| Labels | **None visible.** Subheadings (12 px, padding `4px 8px 0 12px`) render only in "enhanced a11y" mode. The tooltip carries the name: "Fill — Solid (selected)". | **On top**: `legend` / `.control-label` 12 px, weight 400, `margin-bottom: 4px` | TL `StylePanel/DefaultStylePanelContent.tsx`, `StylePanelSubheading.tsx`; EX `styles.scss` `.selected-shape-actions` |
| Rhythm | Sections are separated by a **1 px divider** (none after the last; empty sections hidden with `:empty`). A section ending in a slider gets 7 px extra bottom margin. | `row-gap: 8px` between fieldsets | same |
| Section order | Colour + opacity · fill / dash / size · font / text-align / label-align · geo / arrow kind / arrowheads / spline | Stroke · background · fill · stroke width · style · sloppiness · edges · font · align · opacity · layers · actions | TL `DefaultStylePanelContent.tsx`; EX `components/Actions.tsx` |
| Button-group picker | Toggle group of **40 px** icon buttons. A row when ≤4 items, a **4-column grid** when >4. **Scrub:** pointer-down applies the value, pointer-enter while pressed applies the next, and the release ends it. One history mark per scrub, never crossing sections. Focus returns to the previous element or the canvas afterwards. | `.buttonList`: **32×32** outline buttons (1 px border, radius 8), `gap: 8px`, wrap. Native radios hidden inside the labels. | TL `StylePanel/StylePanelButtonPicker.tsx`; EX `styles.scss`, `css/variables.module.scss` `outlineButtonStyles` |
| Colour | Swatches *are* the picker: the same 40 px grid of 12+ named colours. No hex. | **Top picks:** 5 swatches **22 px**, radius 4, gap 5 px, a 15 px gap, then a 26 px "current" button that opens the popover. Popover: **5-column grid of 30 px swatches, gap 4, padding 8**, then a shades row, then a hex input (`#` prefix, 32 px high, padding `0 12px`, radius 8). **Eyedropper** in the input. Hotkeys `q w e r t / a s d f g / z x c v b` choose colours and `1`–`5` choose shades. | TL `DefaultStylePanelContent.tsx`; EX `components/ColorPicker/*` |
| Hex validation | — | Lower-cased and trimmed. A valid colour applies **on each keystroke**. Hex digits of the wrong length show "invalid hex length", anything else "invalid colour". **Blur reverts** to the last good value. Escape moves focus to the eyedropper. Keys stop propagating so canvas shortcuts don't fire. | EX `ColorPicker/ColorInput.tsx` |
| Opacity | Slider with **5 stops** (10, 25, 50, 75, 100 %). Track 3 px, radius 14, fill `--selected`. Thumb **18 px** circle with a 2 px inset ring. Track hit area 44 px high. | `Range` 0–100, **step 10**. Track 4 px. Thumb 16 px. Value bubble under the thumb (hidden at min). | TL `ui.css` `.tlui-slider*`; EX `components/Range.tsx`, `Range.scss` |
| Numeric fields (Excalidraw Stats) | — | Rows 32 px high. The **label is the scrub handle** (`ew-resize`), 1 unit per px (`sensitivity 1`), **Shift snaps to steps of 10**, smallest delta 0.01. Focus selects all. **Enter commits and returns focus to the canvas.** An empty value on blur restores the old one. | EX `components/Stats/DragInput.tsx`, `Stats/utils.ts` |
| Alignment | Every control is 40 px on a shared 4-column grid, so all rows line up by construction | Labels on top, and the 32 px button grid with 8 px gaps aligns the columns | — |

### 2.2 canvas-studio today

The design is already stricter than both: label-beside rows (`LabeledRow`, a **76 px** label column plus `minmax(0,1fr)`), 28 px rows, 4 px row gap, segmented controls as native radios, `SliderRow`, a scrubbable `NumberField`, and `ColorField` (16 px swatch · hex · opacity % · eyedropper when `window.EyeDropper` exists).

### 2.3 Take for canvas-studio (ranked)

1. **Scrub across segmented options** (tldraw). In `Segmented`, pointer-down on a segment selects it. While the button is held, `pointerenter` on another segment selects that one. Pointer-up ends it. All of it is **one undo step**, done with the existing gesture transaction (`onPreview`, then `onCommit` on release). Keep native radios for the keyboard. This feels very good on alignment and text-align groups.
2. **Return focus to the canvas** after a pointer interaction with a segmented control, swatch or slider, as tldraw does. Do the same after **Enter in a number or hex field**, as Excalidraw does. Then `V`, `R` and Delete keep working without a click on the canvas. Keyboard-initiated changes keep focus where it was.
3. **Hex field rules** (Excalidraw):
   - Apply on each valid keystroke as a preview, and commit on Enter or blur.
   - Accept 3, 4, 6 or 8 digits, with or without `#`.
   - Show `FieldError` only for a wrong length or invalid characters, using the copy "Use 3, 6 or 8 hex digits".
   - Blur with invalid text reverts. Stop key propagation inside the field.
4. **Document colours row** in the picker popover. This is our minimal version of Excalidraw's top picks: up to **16 swatches, 20×20, radius 4, gap 4**, 8 per row, under the plane and tracks. They are the distinct solid fills and strokes used in the current frame, most-used first. The swatch hover is a `--line-strong` ring with no scale (DESIGN §9.8). Don't add a fixed palette.
5. **Number scrub: Shift = ×10** and **Alt = ×0.1** in `NumberField`, if not already there. Excalidraw snaps to steps of 10 with Shift.
6. **Alignment discipline:** colour, opacity and stroke rows use the same 76 px + 1fr grid as every other row. Icon-only segmented groups have ≤4 options, as tldraw does with a row of ≤4 and a grid above that. Five or more options use Select (DESIGN §9.4 already says this).

**Don't take:** visible top labels (we chose label-beside, DialKit-style), hiding labels entirely (tldraw's 148 px panel relies on its fixed vocabulary; ours is open-ended), colour-coded swatch grids as the primary picker, Excalidraw's coloured outline buttons, the value bubble under sliders (our value is already shown in the row), or stepped 5-stop opacity (designers need exact values).

---

## 3. Shortcuts help dialog

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Container | Dialog: radius 9, `--tl-shadow-3`, min-width 300, max-height 80 %. **Header 40 px** with a bottom divider, title 12 px, close button. Overlay fades in over 120 ms. | Modal `max-width: 960px`. A header row of link buttons (docs, blog, GitHub, YouTube). | TL `ui.css` `.tlui-dialog*`, `.tlui-shortcuts-dialog*`; EX `components/HelpDialog.scss` |
| Layout | **CSS `columns: 3`**, `column-gap: 64px` (2 columns on tablet, 1 on mobile). Groups use `break-inside: avoid-column` and `padding-bottom: 20px`. | Grid: 1 column, or **2 at ≥1024 px**. Tools top-left, View bottom-left, Editor fills the right column. `column-gap 24`, `row-gap 32`. | same |
| Groups | Tools · Preferences · Edit · View · Transform · Text formatting · Accessibility | Tools · View · Editor | TL `KeyboardShortcutsDialog/DefaultKeyboardShortcutsDialogContent.tsx`; EX `HelpDialog.tsx` |
| Rows | **32 px**. Label on the left (12 px, `flex: 1`), Kbd on the right, gap 12. Group title 32 px high, in `--text-3`. | `padding: 6px 12px`, 14 px, 1 px dividers between rows, inside a bordered box (radius 8). Keys: 10 px, padding 8, radius 6, tinted background. "or" separates alternatives. | same |
| Search | **None** | **None** in the help dialog. A separate command palette searches commands. | — |
| Extras | A "shortcuts disabled" notice bar (muted background, padding `8px 12px`) when the user has turned shortcuts off | — | TL `DefaultKeyboardShortcutsDialog.tsx` |

**canvas-studio today:** a `Dialog` (wide) built from `COMMANDS`, groups Tools · Edit · Selection · View · Help, `grid-template-columns: repeat(auto-fit, minmax(260px,1fr))`, gap 16/24, 28 px rows (13 px `--fg-2`), Kbd caps, "or" between two chords, and a description that explains which browser keys can't be used. It is already good.

**Take (ranked):**
1. **CSS columns instead of a grid**: `columns: 2 240px; column-gap: 24px`, with each group `break-inside: avoid; padding-bottom: 16px`. Groups of different lengths then pack without ragged gaps. Use 3 columns when the dialog is ≥ 840 px wide.
2. **A filter field** at the top (our addition; neither product has one). A 28 px `TextField` with the placeholder "Filter shortcuts", autofocused. It matches the label or the key text ("ctrl d", "dup"). Empty groups hide. Escape clears the field first, then closes the dialog. With no match, show "No shortcut matches "…"" in `--fg-muted`. This costs about 30 lines on top of the registry.
3. **Group titles at 28 px** (`--row-h`) in `--fg-muted` 12/500, so titles and rows share one rhythm, as tldraw does with 32/32.

**Don't take:** link buttons in the header, bordered row boxes, or tinted key caps.

---

## 4. Clipboard

### 4.1 Spec table

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Copy writes | `ClipboardItem({ 'text/html': '<div data-tldraw>{json}</div>', 'text/plain': shape text joined by spaces, or ' ' when empty })`. The space works around a Chrome Android bug. If `write` is missing, `writeText` falls back to the HTML string. | `application/vnd.excalidraw.clipboard+json` **and** `text/plain`, both carrying the JSON. Writes through the copy event, else `navigator.clipboard.writeText`, else `execCommand('copy')`. PNG copy uses `ClipboardItem({'image/png': promise})` (Safari needs the promise form). | TL `ui/hooks/useClipboardEvents.ts`; EX `packages/excalidraw/clipboard.ts` |
| Paste reads | File types in order of preference: custom PNG (`web image/png+tldraw`, keeps DPI), png, jpeg, webp, svg. Then html, then text. **Rejects zero-byte blobs** (a Chrome 147 bug) and falls back to the next type. | Allowed: `text/plain`, `text/html` and images (svg, png, jpg, gif, webp, bmp, ico, avif, jfif). | same |
| Paste routing | Our HTML comment → tldraw content. Else excalidraw JSON → converted. Else URL → bookmark or embed. Else SVG text → image. Else text → text shape. Files → assets. | Error → mixed HTML (text + `<img src=http…>`) → spreadsheet → chart. Then images or **SVG text** (`<svg…</svg>`) → image, elements → paste, Mermaid → diagram, embeddable URLs → embeds, else text. | TL `useClipboardEvents.ts` `handleClipboardThings`; EX `components/App.clipboard.ts` `insertClipboardContent` |
| Ignore when | Editing a shape, or focus in an input (`areShortcutsDisabled`). Middle-click paste is ignored. | Focus outside the app, the element under the pointer isn't the canvas, or the target is writable | same |
| Plain paste | **Ctrl+Shift+V**: text/plain → a text shape. If there's no text (e.g. a PNG), it falls through to a normal paste. | Ctrl+Shift+V (`IS_PLAIN_PASTE`) skips HTML, Mermaid and chart parsing | same |
| Position | `pasteAtCursor` user preference, **Alt inverts it**. Without a point: into the selected container (centred in it), else **keep the original position if any pasted shape overlaps the viewport, otherwise centre in the viewport**. Root shapes are re-parented into a frame that contains their centre. | **At the cursor on desktop**, the viewport centre on touch (`viewport.lastPosition`). Text is centred on the pointer. | TL `packages/editor/src/lib/editor/Editor.ts` `putContentOntoCurrentPage`; EX `App.tsx` `addElementsFromPasteOrLibrary`, `App.clipboard.ts` |
| Files | Max **10 MB** per asset (toast with the size), images downscaled to a **5000 px** max side, up to 100 files at once | Max **4 MB**, downscaled to **1440 px** on the long side | TL `defaultExternalContentHandlers.ts`; EX `appState.ts` `DEFAULT_IMAGE_OPTIONS` |
| Duplicate (Ctrl+D) | First time: offset = **selection width + 10 px to the right** (`adjacentShapeMargin`), or +10/+10 if the camera is locked. **Repeats the user's last offset**: move the duplicate, then Ctrl+D steps by that delta (`instanceState.duplicateProps`). | +**10/+10** (half the 20 px grid). Alt-drag duplicates. | TL `ui/context/actions.tsx` (`duplicate`), `options.ts`; EX `actions/actionDuplicateSelection.tsx` |
| After paste | The pasted shapes are selected. tldraw **zooms to the selection** (320 ms) when it isn't fully visible. | Selected, tool back to selection | TL `defaultExternalContentHandlers.ts`; EX `App.tsx` |

### 4.2 canvas-studio today

`clipboard.ts` and `format.ts` are already strong. They use copy, cut and paste events (no permission prompt), JSON embedded base64 in rendered `text/html` (the Figma trick), `web application/x-canvas-studio+json` where supported, and routing in the order our JSON → image files → SVG text (rasterised to PNG through `<img>`, so scripts never run) → plain text. Paste goes into the selected frame, else the parent, else the page, at the **original coordinates + `PASTE_OFFSET` 10** when it would cover the original. Text pastes at the viewport centre, and Ctrl+D duplicates in place (top-level frames step right by their width + 40).

### 4.3 Take (ranked)

1. **Visible-else-centre** (tldraw; already in report 02, not built). In `planPaste`, when pasting to the page or a non-selected target and **no pasted root overlaps the viewport's world rect**, centre the group on `viewportCenter()`. If it lands partly off-screen, pan, don't zoom (our zoom is user-owned), using `cameraActions`. Make the pan instant, since DESIGN §7 has no camera animation.
2. **Smart duplicate** (tldraw `duplicateProps`; Figma does the same). Store `{ sourceIds, copyIds, offset }` after Ctrl+D. If the next Ctrl+D comes while exactly `copyIds` are selected and they were moved by Δ since the duplicate, duplicate them by **Δ**. Any other action clears it. In auto layout keep "insert after original", where offset doesn't apply.
3. **Ctrl+Shift+V = paste as plain text** (both products). Take `text/plain` only and run `pasteText`. If there's no text, fall through to the normal paste. Register it in `COMMANDS`, so it appears in the sheet.
4. **"Paste here" in the context menu.** This gives cursor paste without changing what Ctrl+V does. It pastes centred on the right-click world point, into the container under that point (`containerUnder`). Optionally, as tldraw does, **Alt+Ctrl+V** = paste at cursor.
5. **text/plain on copy:** already done. `plainText()` writes the text layers' characters, else the layer names, which is better than tldraw's `' '` fallback. No change.
6. **Zero-byte guard** when reading the async Clipboard API: skip empty blobs and try the next type.

**Keep ours:** HTML+base64 JSON (more robust than tldraw's raw JSON in a `<div>`), SVG → PNG rasterisation (safer than both), the 20 MB cap. **Don't take:** Mermaid, spreadsheet → chart, embeds, bookmarks.

---

## 5. Inline text editing

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Mount | Each text shape renders its own editor (TipTap rich text, or a textarea for plain text). The editor focuses when `isEditing` becomes true. On coarse pointers it **selects all**. On Safari it blurs then re-focuses to "shake the caret awake". | A single absolutely positioned `<textarea>` over the canvas, `transform: translate() rotate() scale(zoom)`, `padding 0`, `outline 0`, `resize none`, transparent, `overflow hidden`, `wrap="off"`, `white-space: pre` (or `pre-wrap` once the text has a fixed width), `min-height: 1em` | TL `shapes/shared/useEditablePlainText.ts`; EX `packages/excalidraw/wysiwyg/textWysiwyg.tsx` |
| New text | **Click:** auto-size text, an empty string, vertically centred on the click and anchored by alignment (start, middle, end), then editing starts right away. **Drag:** a fixed-width text only after **≥150 ms** of pointing **and** a horizontal drag > **6 × the drag distance (4 px) / zoom ≈ 24 px at 100 %**. Width follows the drag through the resize handle, and editing starts on create. | Click on empty canvas → a text element at the point (snaps to a container centre within `TEXT_TO_CENTER_SNAP_THRESHOLD`). | TL `shapes/text/toolStates/Pointing.ts`; EX `components/App.text.ts` |
| Keys | **Ctrl/Cmd+Enter** completes. Escape cancels editing, but the text stays and the shape stays selected. | **Escape and Ctrl+Enter submit** (ignored while composing: `isComposing` or keyCode 229). Tab / Shift+Tab and Ctrl+[ / ] indent and outdent by 4 spaces. Ctrl+Shift+< / > change the font size while editing. | TL `useEditablePlainText.ts`, `tools/SelectTool/childStates/EditingShape.ts`; EX `textWysiwyg.tsx` |
| Blur | — (exits on pointer-down outside the shape) | Submits **only if focus moved elsewhere in the document**. Switching tab or app keeps the edit. A press on the **properties panel or its popovers doesn't submit**: submit is disabled until pointer-up, then the textarea is refocused with `preventScroll`. | EX `textWysiwyg.tsx` (`handleBlur`, `bindBlurEvent`) |
| Empty text | `onEditEnd`: `trimEnd()` empty → **delete the shape** | Empty → the element is deleted on submit | TL `shapes/text/TextShapeUtil.tsx`; EX `textWysiwyg.tsx` |
| Auto-size | `autoSize` text re-anchors on text or style change, so it grows from its alignment edge (start, middle, end) | The box is whole-px wide unless it wraps. A 5 % buffer for glyph overhang. | TL `TextShapeUtil.tsx` `onBeforeUpdate`; EX `textWysiwyg.tsx` |
| Double-click on a text label while editing | Selects all the text | — | TL `EditingShape.ts` |
| Paste into the editor | Paste events are skipped while a shape is being edited (`getEditingShapeId() !== null`), so the editor handles them natively | Wrapped insertion at the caret, then the box is resized | same |

**canvas-studio today** (`text/textEdit.ts` and `textEdit.machine.ts`) is careful. Lexical runs in the frame's iframe. Every keystroke previews locally, and one `document.apply` per session. Escape ends the edit and keeps the layer selected (Figma). An IME composition defers the end, with a safety timeout. Double-click places the caret with `caretPositionFromPoint`. A new text layer selects all. Empty text is deleted. The frame never scrolls for the caret. Remote changes are a soft lock with a toast. Gaps:

**Take (ranked):**
1. **Don't end the session on inspector presses** (Excalidraw). `onParentPointerDown` currently commits on *any* document pointer-down. Skip targets inside `[data-inspector]` and inside popovers or menus opened from it. Apply those property changes to the text node (or the selected runs) and refocus Lexical with `preventScroll: true` on pointer-up. This is the only way to change size or weight mid-typing without losing the caret.
2. **Start editing on the local preview, not after `document.apply` resolves.** Today a new text layer enters typing in `.then()`, so the first keystrokes can be lost on a slow server. Begin the session right after `store.commitPending()`, and let the session's own apply carry the text. If the create fails, end the session with discard.
3. **Harder threshold for fixed-width text** (tldraw). A text drag becomes fixed-width only if `t ≥ 150 ms` **and** `|dx| ≥ 24 / zoom` px. Otherwise it's a click (hug). Our 3 px `DRAG_THRESHOLD` creates accidental one-character-wide columns.
4. **Click-created text: centre vertically on the click** (`y − lineHeight/2`), with x anchored by text-align. That's tldraw's rule. The caret then appears where you clicked instead of below it.
5. **Ctrl+Enter also ends the edit** (both products), alongside Escape. Window blur doesn't end it (Excalidraw).

**Don't take:** a `<textarea>` overlay (we have Lexical inside the real DOM, which is better fidelity), Tab-indents, or font-size shortcuts in text.

---

## 6. Insert tools

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Drag threshold | `dragDistanceSquared` 16 (**4 px**), coarse 36 (**6 px**) | `DRAGGING_THRESHOLD` **10 px** | TL `options.ts`; EX `packages/common/src/constants.ts` |
| Click (no drag) | Geo: the type's default size (**200×200** × resize scale), **centred on the click** and grid-snapped | Rectangle or ellipse: an invisibly small element is **deleted**, so a click creates nothing | TL `shapes/geo/toolStates/Pointing.ts`; EX `App.tsx` (`isInvisiblySmallElement`) |
| Drag | Creates a 1×1 shape and **hands off to `select.resizing` from the bottom-right handle**, so Shift (aspect) and Alt (from centre) are the same code as resizing. Cancel = bail to the history mark. | Shift = aspect (`shouldMaintainAspectRatio`), Alt = from centre (`shouldResizeFromCenter`) | same |
| After | Back to select, unless locked. A long-press on coarse pointers cancels. | Back to selection, unless locked | same |
| Images | `createShapesForAssets`: natural size, laid out **in a row** (x += width), the group **centred on the point** (viewport centre if none). **Zooms to fit** if not visible. Upload placeholder via a temporary preview (`temporaryAssetPreviewLifetimeMs` 180 s). | **Placeholders inserted at once**, laid out on a **grid with 50/zoom px padding**, then replaced. Display size = natural, capped at `min(vh − 120, 50 % of vh / zoom)`, i.e. it fits on screen. Errors delete the placeholder and show a message. | TL `defaultExternalContentHandlers.ts`; EX `App.tsx` `insertImages`, `getImageNaturalDimensions` |
| Picker | Ctrl+U opens the file input | Tool 9 / image button | — |

**canvas-studio today:**
- A click creates the default **100×100 with the top-left at the click**, which is Figma's behaviour. Keep it.
- Drag past 3 px previews through `store.setPreview`, with Shift = square and Alt = from centre. Modifiers re-run live on keydown. Escape cancels.
- After creating, the tool returns to Select. Rect, ellipse and text outside a frame get the toast "Press F to draw a frame first".
- Images go **top-left at the point, cascading +20 px**, capped at 1600 px on the long side, max 20 MB, with an upload before insert and no placeholder.

**Take (ranked):**
1. **Images centred on the point, multiple in a row** with a **20 px** gap (tldraw's row; Figma lays drops out side by side). The row is centred on the point. If the result isn't fully in the viewport, **pan** instantly to centre it. Don't zoom unless it's larger than the viewport, then fit with 64 px padding.
2. **Show a placeholder at once while uploading** (Excalidraw). Preview an image node with no `src` (the renderer draws a `--fill-control` box with a 1 px `--line` outline) at the final size from `createImageBitmap`. Then commit once with the uploaded `src`. A failure clears the preview and shows a toast. The drop then feels instant.
3. **Display cap relative to the view** (Excalidraw). Keep the 1600 px cap, and also cap the *initial display size* so the image is at most **50 % of the viewport height / zoom**. Large photos then don't land bigger than the screen.
4. **Tool lock** (see §1.4 #3) is the missing "insert many" workflow.
5. **Coarse pointer threshold 6 px** (tldraw), if touch matters later.

**Don't take:** "click creates nothing" (Excalidraw; Figma users expect 100×100) or 200 px defaults.

---

## 7. Context menus, focus, motion and other polish

| Aspect | tldraw | Excalidraw | Source |
|---|---|---|---|
| Menu surface | `--tl-color-panel`, radius 9, `--tl-shadow-3`, scrollbar hidden, `max-height: 70vh` under 600 px | Radius 4, `padding: 8px 0`, 1 px border, shadow `0 3px 10px rgb(0 0 0/20%)` | TL `ui.css` `.tlui-menu`; EX `components/ContextMenu.scss` |
| Rows | **40 px** rows with **−4 px** overlap and the hover fill inset 4 px → a **32 px visible pill on a 36 px pitch**, radius 6, gap 8, 12 px text. Kbd at the trailing edge in `--text-3`. | `padding: 4px 16px 4px 20px`, `min-width: 9.5rem`, shortcut 0.7 rem at 60 % opacity. Hover = the selection colour filled behind the row. Danger items are red. | same |
| Groups | Separated by a 1 px divider: modify (edit / arrange / reorder / move to page) · clipboard · conversions · select all | — | TL `ContextMenu/DefaultContextMenuContent.tsx` |
| Submenus | The trigger shows a gradient wash toward the opening side when open (`--tl-muted-gradient-to-*`) | — | TL `ui.css` |
| Focus ring | Only after keyboard use: `.tl-container__no-focus-ring` is set on mouse use. 2 px `--tl-color-focus`, offset −5 px, radius 10 (12 on tools). | `box-shadow: 0 0 0 1px var(--color-brand-hover)` for most controls, 2 px on tool icons | TL `ui.css`; EX `styles.scss` |
| Motion | **Button hover: no transition.** Menus and popovers: none. Dialog overlay fades in over 120 ms. Contextual toolbar opacity 80 ms. Toasts slide in over 200 ms **only under `prefers-reduced-motion: no-preference`**. `animationMediumMs` 320 for camera zoom-to-fit. | Zen-mode fades; a `prefers-reduced-motion` guard on the one looping dot | TL `ui.css`, `options.ts`; EX `Actions.scss` |
| Timings | Double-click 450 ms, multi-click 200 ms, long-press 500 ms, modifier release debounced **150 ms** (so a Shift released just before pointer-up doesn't flip the result) | Tap-twice 300 ms, touch context menu 500 ms | TL `options.ts`, `useClipboardEvents.ts`; EX `constants.ts` |

**canvas-studio today:** no canvas context menu yet. DESIGN §9.11 specifies one: 200–280 px wide, padding 4, radius 8, glass over the canvas, CardRows of 28 px with radius 4, 1 px dividers, Kbd at the trailing edge, a 100 ms fade-in and an instant close.

**Take (ranked):**
1. **Context menu content and order** (tldraw grouping, Figma wording). Separate the groups with dividers:
   - Cut, Copy, **Paste here**, Duplicate
   - Bring to front, Bring forward, Send backward, Send to back
   - Frame selection, Group (later)
   - Show/Hide, Lock/Unlock
   - Delete

   Disabled items stay visible in `--fg-faint` (discoverable) instead of hiding. Every item comes from `COMMANDS`, so labels and keys match the sheet.
2. **Row pitch:** keep DESIGN's 28 px rows, but draw the hover fill inset 2 px horizontally inside the 4 px menu padding. tldraw's inset-pill idea at our size means the hover never touches the menu edge.
3. **Focus ring only after keyboard use** (tldraw `no-focus-ring`). We already track `data-pointer-focus`. Apply it to the toolbar too, so clicking a tool never shows a ring.
4. **Debounce modifier release by 150 ms** for draw and resize gestures (tldraw). A Shift released a few ms before pointer-up then still produces a square.
5. **Reduced motion:** tldraw keeps hover instant. Our 100 ms hover is fine and already zeroed under reduced motion. Gate any future toast slide like tldraw does (we already show toasts instantly).

---

## 8. Take for canvas-studio: one ranked list, in our tokens

| # | Change | Values (our tokens) | Area / files |
|---|---|---|---|
| 1 | Custom tooltip with key cap, warm hand-off | 500 ms first · 0 ms within 300 ms · 300 ms linger · instant hide on pointer-down · top side, 6 px offset, 8 px viewport clamp · `padding 4px 8px`, radius 6, 12/500 `--fg-2` on `--surface-2`, 1 px `--line`, max-width 240 · `Kbd` 11/500 `--fg-muted` · keyboard focus = no delay | `packages/ui` `controls.tsx` (IconButton), new `tooltip.tsx` |
| 2 | Gapless toolbar hit targets, same look | buttons 40×40, bar `padding: 2px; gap: 0` · fill on `::after { inset: 2px; border-radius: 0 }` → 36 px visible, 4 px apart · divider 1×20 `--line-strong`, `margin: 0 2px` · fix the DESIGN §9.17 drift (2/2 vs 4/4) | `toolbar.module.css`, DESIGN §9.17 |
| 3 | Paste visible-else-centre + Ctrl+Shift+V plain text + "Paste here" | centre on `viewportCenter()` when no root overlaps the view · instant pan · plain text → `pasteText` | `clipboard/format.ts` `planPaste`, `clipboard.ts`, `shortcuts.ts` |
| 4 | Text session survives inspector presses; start typing before the server reply | skip `[data-inspector]` and popover targets in `onParentPointerDown` · refocus Lexical `preventScroll` · begin after `commitPending()` | `text/textEdit.ts`, `canvas/Canvas.tsx` `finishDrawing` |
| 5 | Tool lock `Q` | lock dot 4×4 `--inverse-fg`, inset 4 px, on the active button · Escape/V unlocks · `announce()` | `Toolbar.tsx`, `state/app.ts`, `Canvas.tsx`, `shortcuts.ts` |
| 6 | Smart duplicate | repeat the last Δ if exactly the copies are selected and were moved · else in place (Figma) | `clipboard.ts` `duplicateSelection` |
| 7 | Images: centred, in a row, placeholder, view-relative cap | row gap 20 px · centred on the point · placeholder `--fill-control` + 1 px `--line` · display cap `min(1600, 0.5 × viewportH / zoom)` · instant pan if off-screen | `canvas/insert.ts` |
| 8 | Fixed-width text threshold | `t ≥ 150 ms` and `|dx| ≥ 24 / zoom` · click text centred vertically on the click | `Canvas.tsx` `updateDrawing`, `insert.ts` `drawOp` |
| 9 | Segmented scrub + focus back to canvas | pointer-down selects, enter-while-pressed selects, one undo step · Enter in number/hex → canvas focus | `packages/ui` `controls.tsx` `Segmented`, `fields.tsx`, `color.tsx` |
| 10 | Shortcut sheet: columns + filter | `columns: 2 240px; column-gap: 24px` (3 at ≥840 px) · `break-inside: avoid` · filter `TextField` 28 px, autofocus, Escape clears first | `ShortcutsDialog.tsx`, `shortcuts.module.css` |
| 11 | Toolbar grouping + drag tool out | divider after Hand · drag a create tool > 3 px past the bar → default-size layer centred on the pointer | `Toolbar.tsx`, `Canvas.tsx` |
| 12 | Hex validation + document colours | apply on valid keystroke, commit on Enter/blur, revert on invalid blur, "Use 3, 6 or 8 hex digits" · ≤16 swatches 20×20, radius 4, gap 4, 8 per row | `packages/ui` `color.tsx` |
| 13 | Context menu (when built) | groups per §7 · 28 px rows, hover inset 2 px · disabled rows `--fg-faint` · from `COMMANDS` | new `ui/ContextMenu.tsx` |
| 14 | Modifier release debounce | 150 ms for Shift/Alt at pointer-up in draw/resize | `Canvas.tsx` `modsOf` |

### What NOT to take

- **Hand-drawn style.** Excalidraw's Virgil font, rough.js "sloppiness", and tldraw's draw font and hand-drawn icons. Our canvas renders real HTML and our chrome is Lucide.
- **Colour.** The purple active fill and lavender containers (Excalidraw), the blue selected fill and blue slider fill (tldraw), the red danger hover, and colour-coded style swatch grids. Our only accent is selection blue `#0D99FF`, on the canvas. Chrome stays monochrome, and the active tool is inverse white.
- **Rounded, shadowed islands.** Radius 8–11 with stacked drop shadows. Our bar is square glass with a 1 px `--line` outline, and shadows are for dialogs only.
- **Keybinding badges** in button corners, **numeric tool shortcuts** (they clash with Figma's opacity digits), the **lock button as a visible control**, and **hint viewers** ("Click and drag, release when you're done").
- **Motion.** Toast slide-ins (200 ms cubic-bezier), Excalidraw's pulsing announcement dot, zen-mode transitions, and the camera zoom-to-fit animation (320 ms). DESIGN §7 keeps exits, tooltips, pressed states and camera moves instant.
- **Feature creep.** Mermaid paste, spreadsheet → chart, embeds and bookmarks, laser pointer, eraser, stepped 5-stop opacity, and the colour hotkeys (`q w e r t` …).

---

## Sources (files read)

**tldraw** (`main`):
- `packages/tldraw/src/lib/ui.css`
- `packages/editor/editor.css`
- `packages/editor/src/lib/options.ts`
- `packages/editor/src/lib/editor/Editor.ts` (`putContentOntoCurrentPage`)
- `packages/editor/src/lib/editor/tools/BaseBoxShapeTool/children/Pointing.ts`
- `packages/tldraw/src/lib/ui/components/Toolbar/{DefaultToolbar,DefaultToolbarContent,OverflowingToolbar,ToggleToolLockedButton}.tsx`
- `packages/tldraw/src/lib/ui/components/primitives/{TldrawUiTooltip,TldrawUiKbd,TldrawUiSlider}.tsx`, `primitives/Button/TldrawUiButton.tsx`
- `packages/tldraw/src/lib/ui/components/StylePanel/{DefaultStylePanel,DefaultStylePanelContent,StylePanelButtonPicker,StylePanelSubheading}.tsx`
- `packages/tldraw/src/lib/ui/components/KeyboardShortcutsDialog/*`
- `packages/tldraw/src/lib/ui/components/ContextMenu/*`
- `packages/tldraw/src/lib/ui/hooks/{useClipboardEvents,useTools}.ts(x)`
- `packages/tldraw/src/lib/ui/context/actions.tsx`
- `packages/tldraw/src/lib/defaultExternalContentHandlers.ts`
- `packages/tldraw/src/lib/shapes/geo/toolStates/Pointing.ts`, `shapes/text/toolStates/Pointing.ts`, `shapes/text/TextShapeUtil.tsx`
- `packages/tldraw/src/lib/shapes/shared/{useEditablePlainText,useEditableRichText}.ts`
- `packages/tldraw/src/lib/tools/SelectTool/childStates/EditingShape.ts`

**Excalidraw** (`master`):
- `packages/excalidraw/components/{Toolbar,Tools,ToolPopover,LockButton,Tooltip,Actions,HelpDialog,ContextMenu,Range,Island}.tsx/.scss`
- `components/ToolIcon.scss`, `components/Stats/{DragInput.tsx,DragInput.scss,Stats.scss,utils.ts}`
- `components/ColorPicker/{ColorPicker.scss,ColorInput.tsx,Picker.tsx,TopPicks.tsx,colorPickerUtils.ts}`
- `components/App.tsx` (`addElementsFromPasteOrLibrary`, `insertImages`, `getImageNaturalDimensions`), `components/App.{clipboard,toolDrag,drawshape,duplicate,text}.ts`
- `packages/excalidraw/clipboard.ts`
- `packages/excalidraw/wysiwyg/textWysiwyg.tsx`
- `packages/excalidraw/actions/{actionClipboard,actionDuplicateSelection}.tsx`
- `packages/excalidraw/css/{variables.module.scss,theme.scss,styles.scss}`
- `packages/excalidraw/appState.ts`
- `packages/common/src/constants.ts`
