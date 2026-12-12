# Canvas Studio — Design System

The design system for the **editor's own UI** (panels, toolbar, menus, dialogs, canvas overlays). It is not the design system for the things you design on the canvas — that lives per project in `.canvas/system/`.

- **Sources:**
  - **Look and materials:** paper-mirror's `web/style.css` (MIT).
  - **Control structure and interaction model:** DialKit by Josh Puckett (MIT) — filled rows with the label inside, scrub-to-change, click-to-type, its keyboard behavior.
  - **Editor-grade control ideas:** darkroom.engineering's DialKit fork demo (scaena.darkroom.engineering) — fields rows, per-channel color fields, anchor grid, reset-when-changed, dashed nested dividers, pointer-vs-keyboard focus. Ideas only (no license found), re-implemented in our own code.
- **Strictly monochrome.** No hue anywhere in the UI chrome.
- **Minimal.** Proper interaction and working behavior; motion only where it explains a change.
- **Dark only, permanently.**
- **Implementation:** `packages/ui/tokens.css` (§12) + CSS Modules on Base UI primitives.
- Research behind this file: [docs/research/11-dialkit-scaena-components.md](docs/research/11-dialkit-scaena-components.md).

---

## 1. Principles

1. **Quiet chrome, loud canvas.** The UI is near-black and low-contrast at rest so your designs are the brightest thing on screen.
2. **Monochrome only.** State is shown with lightness, fill, weight and icon shape, never hue. The only color in the app is whatever you put on the canvas, plus the canvas selection blue `#0D99FF` (§10).
3. **Elevated, not floating.** Surfaces separate with a 1px line, not drop shadows. Only modal dialogs cast a shadow.
4. **Glass only for things that float over the canvas** (tool pill, menus/tooltips over the canvas). Docked panels are solid.
5. **Instant by default.** Animate only to explain a change you would otherwise miss: one property, ≤120ms, no scale, no blur, no springs, nothing looping. Exits are instant.
6. **Nothing jumps.** Labels and icons that swap share one grid cell, so widths never change.
7. **Every control is a row.** Inspector controls are 28px filled rows with the label inside, values in tabular numbers, drag to scrub, click to type.
8. **Keyboard-complete.** Every control works without a mouse; focus rings appear for keyboard focus only.

---

## 2. Extraction map

### 2.1 paper-mirror → monochrome

| paper-mirror value | Role there | Canvas Studio value |
|---|---|---|
| `#020202` + grain | page background | `--bg-0` `#020202` (grain now static, off by default) |
| `#eceeec` | body text (green tint) | `--fg` `#fafafa` |
| `#a3a89f` `--muted` | muted text (green tint) | `--fg-muted` `#a3a3a3` |
| `#7ed5a1` `--accent` | success / live | removed → solid `--fg` dot / check icon |
| `#2563eb` `--focus` | focus ring (blue) | `--focus` `rgb(255 255 255 / 90%)` |
| `#fbbf24`, `#e0af57` | waiting / warning (amber) | removed → hollow ring / warning icon |
| `#f0b1a8` | error text (red) | removed → `--fg` + filled alert icon + text |
| `#222620`, `#f3f5f1`, `#e1e5df`, `#101110`, `#222322` | tinted button/dialog colors | `--inverse-fg`, `--inverse-bg`, `--fg-2`, `--surface-1`, `--surface-2` |
| `saturate(160%)` in glass filter | glass | `saturate(100%)` so colorful frames behind don't tint the UI |
| `#171717`, `#262626`, `#a3a3a3`, `#d4d4d4`, `#e5e5e5`, `#fafafa`, `#737373`, `#525252`, `#8f8f8f` | neutral scale | kept |

### 2.2 DialKit → monochrome

| DialKit value | Role there | Canvas Studio value |
|---|---|---|
| `#ff3b30` | preset delete hover | `--fg` + filled trash icon |
| `#ef7777` | invalid color value | `--fg` text, 1px `--fg` underline, `aria-invalid`, `circle-alert` icon |
| 36px rows, 13px text | control density | 28px rows (`--row-h`), 12px text |
| rows rest fill 5% white | control fill | `--fill-control` 4% |
| springs, rubber band, sliding pill | motion | removed (see §7) |

---

## 3. Color

### 3.1 Neutral scale (the only colors)

| Step | Hex | Luminance |
|---|---|---|
| 0 | `#020202` | 0.001 |
| 50 | `#0a0a0a` | 0.003 |
| 100 | `#171717` | 0.009 |
| 150 | `#222222` | 0.016 |
| 200 | `#262626` | 0.019 |
| 400 | `#525252` | 0.084 |
| 500 | `#737373` | 0.171 |
| 550 | `#8f8f8f` | 0.275 |
| 600 | `#a3a3a3` | 0.366 |
| 700 | `#d4d4d4` | 0.658 |
| 800 | `#e5e5e5` | 0.783 |
| 900 | `#fafafa` | 0.956 |
| 1000 | `#ffffff` | 1.000 |

### 3.2 Semantic tokens

| Token | Value | Use |
|---|---|---|
| `--bg-0` | `#020202` | app background behind everything |
| `--bg-canvas` | `#0a0a0a` | infinite canvas |
| `--surface-1` | `#171717` | docked panels, menus, cards |
| `--surface-2` | `#222222` | dialogs, tooltips |
| `--hairline` | `#262626` | panel edges |
| `--line` | `rgb(255 255 255 / 8%)` | hairlines on glass, grids |
| `--line-strong` | `rgb(255 255 255 / 16%)` | kbd chips, ticks, swatch hover ring |
| `--divider` | `rgb(255 255 255 / 6%)` | section dividers inside panels |
| `--fill-control` | `rgb(255 255 255 / 4%)` | control rows at rest |
| `--fill-hover` | `rgb(255 255 255 / 7%)` | row/control hover, focus-within, edit box |
| `--fill-hover-2` | `rgb(255 255 255 / 8%)` | icon-button hover |
| `--fill-active` | `rgb(255 255 255 / 10%)` | pressed state, slider value fill at rest, switch track off |
| `--fill-selected` | `rgb(255 255 255 / 11%)` | selected segment, selected option, anchor cell |
| `--fill-track-active` | `rgb(255 255 255 / 16%)` | slider fill while hovered/dragged/focused |
| `--text-selection` | `rgb(255 255 255 / 24%)` | `::selection` in panel inputs, with `--fg` text (no blue outside the canvas) |
| `--fg` | `#fafafa` | primary text, active values, active icons |
| `--fg-2` | `#e5e5e5` | menu text, values at rest |
| `--fg-3` | `#d4d4d4` | highlighted secondary, checked icons |
| `--fg-muted` | `#a3a3a3` | control labels, secondary text |
| `--fg-icon` | `#8f8f8f` | idle icons on glass |
| `--fg-subtle` | `#737373` | idle small icons, decorative hints (**never text**: 3.4:1 on control fills) |
| `--fg-faint` | `#525252` | disabled, decorative, anchor dots at rest |
| `--inverse-bg` | `#ffffff` | primary button, switch on, chips |
| `--inverse-fg` | `#0a0a0a` | text/thumb on inverse |
| `--focus` | `rgb(255 255 255 / 90%)` | keyboard focus ring |
| `--glass` | `rgb(23 23 23 / 72%)` | floating tool pill, menus over the canvas |
| `--glass-filter` | `blur(32px) saturate(100%) brightness(0.4)` | backdrop for glass |
| `--backdrop` | `rgb(0 0 0 / 55%)` | modal backdrop |

### 3.3 Contrast (WCAG 2.2, computed)

| Foreground | on `#171717` | on `#0a0a0a` | Allowed for |
|---|---|---|---|
| `#fafafa` `--fg` | 17.2 : 1 | 19.0 : 1 | all text |
| `#e5e5e5` `--fg-2` | 14.2 : 1 | 15.7 : 1 | all text |
| `#d4d4d4` `--fg-3` | 12.1 : 1 | 13.4 : 1 | all text |
| `#a3a3a3` `--fg-muted` | 7.1 : 1 | 7.8 : 1 | all text |
| `#8f8f8f` `--fg-icon` | 5.6 : 1 | 6.1 : 1 | text ≥ 12px, icons |
| `#737373` `--fg-subtle` | 3.8 : 1 | 4.2 : 1 | icons only (3.4 : 1 on control fills) |
| `#525252` `--fg-faint` | 2.3 : 1 | 2.5 : 1 | disabled + decorative only |
| `#0a0a0a` on `#ffffff` | 19.8 : 1 | — | inverse buttons/chips |

Rule: labels and body text never go below `--fg-muted`; short text on control fills (axis letters, units, placeholders) never below `--fg-icon`. Measured in the Phase 0 review: `--fg-subtle` on a control fill is 3.4:1.

### 3.4 State without color (nothing loops)

| State | How |
|---|---|
| Connected / live | solid 8px `--fg` dot |
| Connecting / waiting | hollow 8px ring, 1.5px `--fg-subtle` |
| Stopped | solid 8px `--fg-subtle` dot |
| Success | check icon, no tint |
| Error | filled `circle-alert` icon + `--fg` text, weight 500 |
| Warning | outline `triangle-alert` icon |
| Info | outline `info` icon |
| Needs review | outline `eye` icon |
| Invalid input | `--fg` text, 1px `--fg` underline, `aria-invalid`, `circle-alert` icon |
| Selected | `--fill-selected` + `--fg` text |
| Disabled | `--fg-faint`, no hover, `cursor: not-allowed` |

---

## 4. Typography

- **Family:** Inter Variable (100–900), self-hosted (OFL), `font-display: swap`. No second font.
- **Numbers:** Inter with `font-variant-numeric: tabular-nums` (`--font-num`).
- **Mono:** `ui-monospace, 'SF Mono', Menlo, Consolas, monospace` (code panel only).
- **Rendering:** `-webkit-font-smoothing: antialiased`. Base `16px / 1.5`.

| Role | Size / line height | Weight | Color |
|---|---|---|---|
| Kbd, canvas chips | 11px / 1 | 500 | |
| Control labels, values, section titles, tooltips | 12px / 1.5 | 500 | label `--fg-muted`, value `--fg-2` |
| Menu rows, layer names, body UI | 13px / 1.5 | 400 (500 titles) | `--fg-2` |
| Dialog body, commands | 14px / 1.5 | 400 | `--fg-muted` |
| Empty-state title | 18px / 22px | 500 | `--fg` |
| Dialog heading | 18px | 650, `-0.01em` | `--fg` |

`text-wrap: pretty` for paragraphs, `balance` for short centered copy. Links inherit color with a `--fg-faint` underline, offset 3px.

---

## 5. Space, size, shape

### 5.1 Spacing scale
`2 · 4 · 6 · 8 · 10 · 12 · 14 · 16 · 24 · 44` px. Rows stack with `--row-gap` (4px).

### 5.2 Sizes
| Element | Size |
|---|---|
| Control row (every inspector control) | `--row-h` 28 |
| Icon button | 28×28 |
| Small inline icon button (reset, lock, more) | 20×20 |
| Dialog button | 36 |
| Command pill | 38 |
| Switch | 28×16, thumb 12×12 |

### 5.3 Radii
| Radius | Use |
|---|---|
| `--radius-inner` 4 | thumbs, edit boxes, selected segment, kbd, small icon buttons, menu options |
| 6 | control rows, inputs, in-panel buttons/icon buttons, tooltips |
| 8 | menus, popovers, cards |
| 18 | dialogs |
| 999 | floating tool pill and its buttons, switch track, status dots |

### 5.4 Icons
Lucide, 16px, `currentColor`. Icon lane in rows is 16px wide. Optical nudges allowed (e.g. 0.5px).

---

## 6. Elevation & materials

| Layer | Treatment |
|---|---|
| Canvas | `--bg-canvas` |
| Docked panel | `--surface-1`, 1px `--hairline` edge |
| Card / menu inside panels | `--surface-1` + `box-shadow: inset 0 0 0 1px var(--hairline)`, no drop shadow |
| Glass (over the canvas) | `::before` layer with `--glass` + `--glass-filter`, `outline: 1px solid var(--line)` |
| Tooltip | `--surface-2`, 1px `--line` |
| Dialog | `--surface-2`, 1px `--line`, radius 18, `--shadow-dialog`, backdrop `--backdrop` |

- Glass lives on `::before` so nested menus can blur too.
- `prefers-reduced-transparency: reduce` → `--glass: #171717`, no backdrop filter.
- **Grain:** an optional *static* noise texture (SVG `feTurbulence`, 8% opacity) behind app chrome only. Off by default; toggle in settings. Never animated, never over the canvas.

---

## 7. Motion (minimal)

Everything not listed here is **instant**.

| Motion | Spec |
|---|---|
| Hover color/background | `--dur-hover` 100ms `ease-out`, on `color`/`background-color` only. Never on `transform`. |
| Menu / popover / select popup enter | opacity 0→1, `--dur-fade` 100ms. Anchored to its trigger. No scale, no slide. |
| Dialog enter | opacity 0→1, 120ms. Backdrop appears instantly. |
| Progress ring | `stroke-dashoffset` 200ms linear (reports real progress) |
| Everything else | instant: exits, tooltips, pressed state, icon/label swaps, segment selection, folder open/close, slider fill/handle, switch thumb, reset icon, show/hide of conditional controls |

`prefers-reduced-motion: reduce` sets `--dur-hover` and `--dur-fade` to `0ms`.

**Never:** springs, scale on press, blur transitions, rubber-banding, sliding thumbs/pills, height animations, rotating chevrons, looping pulses, animated grain.

---

## 8. Interaction states

| State | Treatment |
|---|---|
| Rest | control rows `--fill-control`; icons `--fg-icon`/`--fg-subtle`; labels `--fg-muted`; values `--fg-2` |
| Hover (fine pointers only) | `--fill-hover` (rows) / `--fill-hover-2` (icon buttons); values and icons → `--fg` |
| Pressed | `--fill-active` (no scale) |
| Open (trigger with popup) | `--fill-selected` |
| Selected | `--fill-selected` + `--fg` |
| Editing / dragging | `--fill-hover`; slider fill `--fill-track-active`; value `--fg` |
| Keyboard focus | `outline: 2px solid var(--focus)`; offset 2px outside, −2px inside rows |
| Pointer focus | no ring (track `data-pointer-focus`) |
| Disabled | `--fg-faint`, no hover |

Hover styles live inside `@media (hover: hover) and (pointer: fine)`.

---

## 9. Components

### 9.0 Properties panel anatomy (spec: docs/research/17-merged-ui-spec.md §A–§C)
- **Labels on top, never beside.** Caption 11/500 `--fg-muted`, a 16px band, 4px above its control (open-pencil `PanelFieldGroup`, FigCraft caption band, Figma UI3). `FieldGroup` puts one caption over a group of rows (`role="group"` + `aria-labelledby`); `Captioned` puts one over a single cell (a real `<label>` when it names one input); `Select` and `Segmented` render their label as a caption unless `hideLabel`.
- **Number fields carry their own letter or icon** (X, Y, W, H, R, rotation): no caption needed for those. Pairs share one caption ("Position" over X | Y, "Dimensions" over W | H).
- **Row grid:** `FieldsRow` = `repeat(cols, minmax(0,1fr)) 28px` (Graphite / FigCraft / Penpot). Every row keeps the 28px trailing action lane; `Wide` spans the field columns, never the lane. Children past the field columns go in the lane.
- **Gaps:** 4px inside a row, 8px between the rows of a group, 12px between groups (section body gap).
- **Section padding:** body `0 4px 12px` inside the panel's 8px scrollbar lane = 12px from the panel edge (open-pencil, Figma); 1px `--divider` between sections.
- **Booleans are checkbox rows** (box first, label after). No beside-labels anywhere in the panel.
- **Nothing shifts when the selection changes.** The shell columns are fixed (`240px minmax(0,1fr) 280px`) and never size to content; the panels keep a stable 8px scrollbar lane on both sides (`scrollbar-gutter: stable both-edges`); each panel is the containing block of what it positions (`position: relative`) and the shell clips (`overflow: clip`), so nothing inside can give the page a scrollbar (which used to narrow the canvas by 8px and re-centre the toolbar 4px); dropdowns are not modal (no scroll lock). Every row uses the same `1fr 1fr 28px` grid in every layer type.

### 9.1 Panel section
- **Header:** 32px, `padding: 0 4px`; title 12/600 `--fg-2` (FigCraft, open-pencil). Actions (+, −, toggles) sit on the right and are **always visible**.
- **Always open in the Properties panel** (`collapsible={false}`): no chevron (Figma UI3, open-pencil). Collapse stays only where a reference has it (Pages, Layers): a `button` with `aria-expanded`, 16px chevron shown on hover / focus / when closed.
- **Empty list section** (Fill, Stroke, Effects with none): body hidden, title dimmed `--fg-muted`; the whole header is one button ("Add fill") with the + at its end (FigCraft, Figma).
- **Dividers:** 1px `--divider` between top-level sections. Adjacent sections share one line.
- **Open/close is instant.**

### 9.2 Slider row (bounded values: opacity, blur, radius…)
- **Box:** `--row-h`, `--fill-control`, radius 6, `overflow: hidden`, `cursor: ew-resize`, `touch-action: none`.
- **Fill:** from the left, `--fill-active`; hovered/dragged/focused → `--fill-track-active`.
- **Handle:** 2×16 `--fg` bar, hidden at rest, shown on hover/drag/focus; hidden if it would overlap the label or value.
- **Ticks:** 1×6 `--line-strong` at deciles (or per step when ≤10 steps), only while active.
- **Label** inside at `left: 8px`, 12/500 `--fg-muted`. **Value** inside at `right: 8px`, 12/500 `--font-num`, `--fg-muted` → `--fg` when active.
- **Not in the Properties panel.** Appearance → Opacity is one number field (§9.3) whose opacity icon is the scrub handle, beside Blend mode on the `1fr 1fr 28px` grid (open-pencil `AppearanceSection` row 1, Penpot layer menu, Figma UI3). No bare track next to a field.
- **Pointer (DialKit logic):** 3px threshold separates click from drag; drag maps position to value; click jumps; pointer capture; primary button only; **Escape restores the start value**; a pointer edit hands focus back to the page (tldraw).
- **Edit:** double-click the value or press Enter → inset edit box. Enter/blur commits, Escape cancels. Math allowed (`12*2`).
- **Keyboard:** Arrow ±step, Shift ±10 steps, Alt ±0.1 step, PageUp/Down, Home/End. One undo step per drag or edit.

### 9.3 Number field (X · Y · W · H · rotation)
- **Field:** `--row-h`, radius 6, `--fill-control`, `padding: 0 6px`, gap 4. Hover, `:focus-within` and scrubbing → `--fill-hover`.
- **Axis letter / icon** (12/500 `--fg-icon` → `--fg-muted` on hover) is the **scrub handle**: `cursor: ew-resize`, **pointer capture only, no pointer lock** (open-pencil / Penpot): the cursor stays visible and the browser never shows its "press Esc" banner; while scrubbing the root carries `cursor: ew-resize` so it doesn't flicker. Each move is the `clientX` change since the last one; Shift ×10, Alt ×0.1; Escape or a lost capture restores the start value.
- **Value: left-aligned right after the handle**, 12/500 tabular `--fg-2`; **every unit (°, %, px) follows the number** (an invisible copy of the text places it, open-pencil mirror), never pinned right. A trailing handle (a paint's scrubbable `%`) is placed the same way, right after the number.
- **Trailing slot inside the field:** an in-field menu (`FieldMenu`, a 20px chevron trigger, plus a word when the choice isn't the default, opening a §9.11 menu: choices are radio items with a check, commands are plain items under a separator): W / H → Fixed · Hug · Fill, then Add/Remove minimum and maximum (open-pencil `SizeAxisField`); Gap → Fixed · Auto (space-between), the field then reads "Auto".
- **Scrub precision** (Graphite): the drag distance is clamped with the value (no dead zone coming back from a limit); an unchanged result commits nothing. `50%` typed = half of `max` (open-pencil); in a `%` field it is that unit.
- **Enter** commits and hands focus back to the canvas (tldraw / Excalidraw); invalid text keeps focus with its message.
- **W/H ratio lock** in the trailing lane: `link-2` / `unlink-2`, `aria-pressed`, disabled when the selected sizes differ (Penpot). The lock is panel UI state remembered per selection (the schema has no lock prop; Penpot keeps it on the shape).
- Multi-selection with different values shows `Mixed` in `--fg-muted`; `Mixed+10` works.

### 9.4 Segmented control (enums with ≤4 options; ≥5 use Select)
- **Container:** `--row-h`, `padding: 2px`, `--fill-control`, radius 6. Icon options where a word doesn't fit (direction, text align).
- **Options:** 12/500. Unselected `--fg-muted`, hover `--fg-2`, selected `--fg` on `--fill-selected` with radius `--radius-inner`. No sliding thumb. **Mixed = none selected.**
- **Press and slide** across options previews each and commits once on release (tldraw); a pointer choice hands focus back to the page.
- **Keyboard:** native radios, arrows, Home/End, selection follows focus.

### 9.5 Checkbox row and Switch (booleans)
- **Checkbox row (Properties panel):** `--row-h`, `padding: 0 6px`, gap 8; 16×16 box radius 2 with a 1px `--fg-subtle` ring; checked = `--inverse-bg` box with an `--inverse-fg` tick; mixed = 8×2 `--fg` dash (Graphite `CheckboxInput`). The label follows the box. Clip content, Hidden, Locked, Italic, Trim.
- **Switch** (outside the panel): 28×16 track, radius 999. Off: `--fill-active` + `--fg-subtle` thumb. On: `--inverse-bg` + `--inverse-fg` thumb.

### 9.6 Select
- **Custom, never native** (Penpot custom select; behaviour from Base UI `Select`, `@base-ui/react` 1.9.0, MIT). One component for every choice list: constraints, blend mode, HTML tag, font weight, image fit, effect type, stroke position.
- **Caption on top** (Base UI `Select.Label`, names the trigger), the trigger fills its cell: a 28px field — `--row-h`, `padding: 0 6px 0 8px`, `--fill-control`, radius 6; value 12/500 `--fg-2` with an ellipsis (a value too long for the box gets a `title`); chevron 16px `--fg-subtle`. Hover and open `--fill-hover`; keyboard focus ring. `hideLabel` = `aria-label` on the trigger, no hidden element. Mixed shows "Mixed" in `--fg-muted` and is never listed.
- **Popup:** the §9.11 menu surface — `--surface-1`, inset 1px `--hairline`, radius 8, padding 4 — **below the trigger, never over it** (`alignItemWithTrigger={false}`), flipped and kept 8px inside the viewport, at least as wide as the trigger (max 280), scrolls inside `--available-height`. Rows 28px, radius 4, padding 0 8: 16px check (shown on the chosen row, `--fg`) · label; highlighted `--fill-hover` + `--fg`. Fades in 100ms (opacity), closes instantly. Not modal (no scroll lock, so nothing shifts).
- **Keyboard** (WAI-ARIA select-only combobox via Base UI): Enter / Space / ArrowDown open; arrows, Home / End and typeahead move; Enter chooses; Escape closes without a change and returns focus; Tab chooses the highlighted option and moves on. The highlighted option holds DOM focus (Base UI roving focus) rather than `aria-activedescendant`.
- **Live preview** (Penpot blend mode): while the list is open, the highlighted option is previewed on the canvas (`ed.preview`); the trigger and check keep the committed value; closing without a choice restores (`ed.cancel`).

### 9.7 Text input
`--row-h`, radius 6, `--fill-control`, `padding: 0 8px`, 12/500 `--fg-2`, placeholder `--fg-muted` (`--fg-subtle` is 3.4:1 on the fill, below §3.3). Hover/focus `--fill-hover`; keyboard focus ring.

### 9.8 Paint field + picker
- **One field per paint** (FigCraft `paints.rs`, open-pencil paint field): `[swatch 16 · value · 1px --line-strong divider (16 tall) · opacity 48px with a scrubbable %]`, then **eye + minus** in the row's trailing lane. A gradient shows its name where the hex would be.
- **Picker popover:** `--surface-1`, radius 8. Top row: paint type (Solid · Linear · Radial · Angular) + **eyedropper on the right** (Penpot colorpicker). Plane 160 high; hue and alpha tracks 12 high; Hex · RGB · HSL · OKLCH fields.
- **Stroke second row:** `[position][width][each side][dashed]`, the last in the lane; each side = 2×2 fields. **Effects:** `[type select][eye][minus]`, fields below on the same grid.
- Only swatches, plane and tracks show color; all chrome stays neutral.

### 9.9 Anchor / alignment grid (auto-layout alignment)
3×3 grid in a `--fill-control` box, `padding: 2px`, radius 6, cells 24×24 (the box is 76 square). Idle dot 4×4 `--fg-subtle`; **the active cell is a bar that shows the flow: 4×12 for a column, 12×4 for a row** (FigCraft `layout_panel.rs`), on `--fill-selected`. Sits beside the padding fields: `[76 pad][H pad / V pad][each-side toggle in the lane]` → 4 fields (T R B L) when toggled. Keyboard: `radiogroup` with 2D arrows.

### 9.10 Buttons
| Variant | Spec |
|---|---|
| **In-panel button** | `--row-h`, `padding: 0 10px`, 12/500 `--fg-2` on `--fill-control`, radius 6; hover `--fill-hover` + `--fg`; pressed `--fill-active` |
| **Primary** (dialogs) | 36 high, `padding: 0 14px`, 14/600, `--inverse-bg` / `--inverse-fg`, radius 8 |
| **Secondary** (dialogs) | 36 high, transparent, `--fg-2`, 1px `--line`, radius 8 |
| **IconButton** | 28×28, 16px icon, radius 6 in panels, 999 in the floating tool pill; rest transparent, hover `--fill-hover-2`, open `--fill-selected` |
| **Small inline icon button** | 20×20, `padding: 2px`, radius 4, `--fg-subtle` → `--fg` + `--fill-hover` on hover/keyboard focus |
| **Toolbar toggle** (active tool) | `--inverse-bg` with `--inverse-fg` icon, square |

No press scale anywhere.

### 9.11 Menu / context menu
Width 200–280px, `padding: 4px`, radius 8. Over the canvas: glass. Inside panels and the top bar: `--surface-1` + inset hairline (`MenuButton` in `@canvas/ui`, Base UI `Menu`). Rows are CardRows (28px, radius 4); choices are radio items with a check, commands ("Add minimum height", zoom commands) plain items; section breaks are a 1px `--divider` with 4px margin; shortcuts as Kbd at the trailing edge. Fades in 100ms, closes instantly. Full keyboard support (Base UI Menu: arrows, Home/End, typeahead, Enter/Space, Escape returns focus to the trigger).

### 9.12 CardRow (menu rows, list rows)
Grid `16px icon · 8px gap · 1fr text [· trailing]`, height 28, `padding: 0 8px`, radius `--radius-inner`. Title 12–13/500 `--fg-2`, detail `--fg-muted`. Hover `--fill-hover`; pressed `--fill-active`; checked = check icon `--fg-3`. Trailing delete/more actions are hidden until row hover or focus-within (instant).

### 9.13 Tooltip
`padding: 4px 8px`, radius 6, 12/500 `--fg-2` on `--surface-2`, 1px `--line`, `max-width: 240px`, label then an 8px gap then the shortcut as a Kbd. Placed 6px above its trigger (below when there is no room), kept 8px inside the viewport, in the top layer, no arrow, instant (no animation). Timing (Excalidraw 500/300, tldraw hand-off): 500ms for the first tooltip; 0ms while another is showing or within 300ms of the last hide. Hides at once on pointer leave, pointer-down (and stays hidden until the pointer leaves), Escape, scroll and blur. Keyboard focus (`:focus-visible`) shows it at once. Mouse and pen only, never touch. The shortcut is linked to the trigger with `aria-describedby` (the label is already its name). `IconButton` uses it (`useTooltip` in `packages/ui`) instead of the native `title`, so there is only ever one tooltip. Optional "hold H for help": the hovered control shows its description; nothing else dims.

### 9.14 Dialog
Width `min(400px, 100vw − 32px)`, `padding: 24px`, gap 14, radius 18, `--surface-2`. Heading 18/650, body 14 `--fg-muted`, actions right-aligned with gap 8. Opacity-in 120ms, closes instantly. Focus trapped; Escape closes.

### 9.15 Kbd
Min 16×18, radius 4, `box-shadow: inset 0 0 0 1px var(--line-strong)`, 11/500 `--fg-muted`.

### 9.16 Tree (layers)
Row 28, indent 16px per level (open-pencil, FigCraft), 16px type icon `--fg-subtle`, name 12–13 `--fg-2`; long names fade out over their last 20px (`mask-image`, open-pencil) instead of an ellipsis, with the full name in the title and the row's accessible name. Hover `--fill-hover`; selected `--fill-track-active` + `--fg` while the tree has focus, `--fill-selected` when it doesn't (open-pencil); rows inside a selected layer get a 4% tint `--fill-control` (Penpot, FigCraft). Hidden layers dimmed; locked shows a lock icon. Drag: the dragged rows drop to 30% opacity, containers split 25/50/25 (above / into / below), others 50/50; a 2px `--fg` insertion line starts at the target depth's indent (rows don't slide); hovering into a collapsed frame for 600ms opens it (FigCraft). Pressing an eye or lock and dragging across rows sets them all to the first row's new value, as one undo step (FigCraft, Graphite). Virtualized.

### 9.17 Floating tool pill
Square glass bar (radius 0, by the user's call), `padding: 2px`, `gap: 0`, `outline: 1px solid var(--line)`. Buttons are 40×40 hit targets that touch; the visible 36×36 square (hover, pressed, active fill) is drawn on `::after { inset: 2px }`, so it looks the same with no dead pixels (tldraw). 20px icons (stroke 1.75), active tool = inverse button. Order: Move, Hand │ Frame, Shape, Text │ Image, each │ a 1×20 `--line-strong` divider with `margin: 0 2px` (tldraw grouping). The Shape button's face is the last shape used; a 6px chevron in its bottom-right corner (16×16 hit area) opens a Rectangle / Ellipse menu above the bar: `menuitemradio` rows (check · icon · label · Kbd), arrows/Home/End, Escape, glass, square, 100ms fade-in (Penpot, open-pencil, Excalidraw ToolPopover). Tool lock (`Q`): a 4×4 `--inverse-fg` square in the top-right of the active creation tool, inset 4px (tldraw, Excalidraw). Tooltips per §9.13. Bottom-center of the canvas. Nothing else animates.

### 9.18 Toast
Glass, radius 8, `padding: 8px 12px`, 13px `--fg-2`, leading state icon, bottom-center above the tool pill, appears instantly, auto-dismiss 4s (paused on hover).

### 9.19 Status dot
8px per §3.4. Tag variant: pill, `padding: 4px 10px`, 12px text, dot leading.

### 9.20 Curve & spring editors (Motion phase, later)
- **Curve:** `aspect-ratio: 256/180`, `--fill-control`, radius 6; grid 1px `--line`; reference diagonal dashed `--fg-faint`; tangents 1px `--fg-subtle`; curve 2px `--fg`. Handles: 24×24 hit area, 10×10 ring 1.5px `--fg-muted` → filled `--fg` on hover/drag; arrows ±0.01, Shift ±0.1, Escape cancels.
- **Spring:** 256×140 graph, rest line dashed `--line-strong`, curve 2px `--fg-3`; Simple/Advanced segmented; numeric params are slider rows.
- Previews are static (no looping ball); a "Preview" button plays the motion once.

### 9.21 XY pad (optional: shadow offset, gradient center)
Square, `--fill-control`, radius 6, `cursor: crosshair`, center cross 1px `--line`, point 10×10 `--fg` with 1px `--bg-0` ring; X/Y number fields row below. Shift locks to an axis.

---

## 10. Canvas overlays

Designs on the canvas can be any color, so overlays must read on white and black without a hue. Drawn on a screen-space, DPR-aware canvas2D. No animation.

| Overlay | Spec |
|---|---|
| Selection outline | 1px `#0D99FF` (selection blue: the user's call over monochrome, so it reads on white and black frames) |
| Hover outline | same, 50% opacity |
| Resize handles | 8×8 `#ffffff`, 1px `#0D99FF` border |
| Rotation zone | invisible 16px ring outside corners, rotate cursor |
| Snap guides, spacing, red-lines | white 1px over black 3px |
| Size / position chip | `#0D99FF` bg, white text, 11/500, radius 4, `padding: 2px 4px`; distance chips stay inverse white |
| Frame titles | 12px `--fg-muted` above the frame, `#0D99FF` when selected |
| Agent presence | 1px dashed dual stroke + inverse chip "Claude · writing" |
| Auto-layout drop indicator | 2px `#0D99FF` line, target outlined in blue |
| Marquee | 1px `#0D99FF` stroke, `#0D99FF` at 8% fill |

---

## 11. Editor layout

```
┌────────────────────────────────────────────────────────────────────────────┐
│ ▤ Project ▾                                        100% ▾  ● Claude  ⚠ 3   │  top bar (40)
├───────────┬──────────────────────────────────────────────────┬─────────────┤
│ Pages     │                                                  │ Design│Lint │
│ Layers    │                 infinite canvas                  │ │Code│Export│
│ Assets    │                 (--bg-canvas)                    │             │
│           │                                                  │ sections of │
│  240px    │        ┌─────────────────────────────┐           │ 28px rows   │
│           │        │  ▸  ▢  T  ◰  ✎  ✋          │ tool pill │   280px     │
└───────────┴────────┴─────────────────────────────┴───────────┴─────────────┘
```
- Panels resizable (min 200 / max 400), collapsible with `Ctrl+\`, padding 8px.
- Right panel = stack of §9.1 sections (e.g. Frame · Auto layout · Position · Appearance · Fill · Stroke · Effects · Text).

---

## 12. `tokens.css` (drop-in)

```css
@font-face {
  font-family: Inter;
  src: url('/fonts/InterVariable.ttf') format('truetype');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}

:root {
  color-scheme: dark;

  /* neutrals */
  --bg-0: #020202;
  --bg-canvas: #0a0a0a;
  --surface-1: #171717;
  --surface-2: #222222;
  --hairline: #262626;
  --line: rgb(255 255 255 / 8%);
  --line-strong: rgb(255 255 255 / 16%);
  --divider: rgb(255 255 255 / 6%);
  --divider-dash: repeating-linear-gradient(90deg, var(--divider) 0 8px, transparent 0 12px) 1;
  --fill-control: rgb(255 255 255 / 4%);
  --fill-hover: rgb(255 255 255 / 7%);
  --fill-hover-2: rgb(255 255 255 / 8%);
  --fill-active: rgb(255 255 255 / 10%);
  --fill-selected: rgb(255 255 255 / 11%);
  --fill-track-active: rgb(255 255 255 / 16%);
  --text-selection: rgb(255 255 255 / 24%);
  --fg: #fafafa;
  --fg-2: #e5e5e5;
  --fg-3: #d4d4d4;
  --fg-muted: #a3a3a3;
  --fg-icon: #8f8f8f;
  --fg-subtle: #737373;
  --fg-faint: #525252;
  --inverse-bg: #ffffff;
  --inverse-fg: #0a0a0a;
  --focus: rgb(255 255 255 / 90%);
  --glass: rgb(23 23 23 / 72%);
  --glass-filter: blur(32px) saturate(100%) brightness(0.4);
  --backdrop: rgb(0 0 0 / 55%);

  /* type */
  --font-sans: Inter, system-ui, -apple-system, 'Segoe UI', sans-serif;
  --font-mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  --text-11: 11px; --text-12: 12px; --text-13: 13px; --text-14: 14px; --text-18: 18px;

  /* space & size */
  --space-2: 2px; --space-4: 4px; --space-6: 6px; --space-8: 8px; --space-10: 10px;
  --space-12: 12px; --space-14: 14px; --space-16: 16px; --space-24: 24px; --space-44: 44px;
  --row-h: 28px;
  --row-gap: 4px;

  /* radius */
  --radius-inner: 4px; --radius-6: 6px; --radius-8: 8px; --radius-18: 18px; --radius-pill: 999px;

  /* motion (minimal) */
  --dur-hover: 100ms;
  --dur-fade: 100ms;
  --ease: ease-out;

  /* shadow (dialogs only) */
  --shadow-dialog: 0 24px 64px rgb(0 0 0 / 45%);

  font: 16px/1.5 var(--font-sans);
  background: var(--bg-0);
  color: var(--fg);
  -webkit-font-smoothing: antialiased;
}

.num { font-variant-numeric: tabular-nums; }

@media (prefers-reduced-motion: reduce) {
  :root { --dur-hover: 0ms; --dur-fade: 0ms; }
}

@media (prefers-reduced-transparency: reduce) {
  :root { --glass: #171717; --glass-filter: none; }
}
```

---

## 13. Do / Don't

| Do | Don't |
|---|---|
| Use lightness, weight and icon shape for state | Introduce any hue in the UI chrome |
| Keep labels and text at `--fg-muted` or brighter | Put text in `--fg-subtle` / `--fg-faint` |
| Make every inspector control a 28px filled row | Mix control heights in a panel |
| Let users drag to scrub and click to type | Hide editing behind long hover delays |
| Anchor popovers to their trigger, fade in 100ms | Scale, slide, spring or blur anything |
| Close things instantly | Animate exits |
| Use hairlines and dividers to separate | Add drop shadows to menus or panels |
| Stack swapping labels in one grid cell | Let controls change width on state change |
| Show focus rings for keyboard focus | Show focus rings on mouse clicks |
| Let canvas content be the only color | Tint overlays — use dual strokes and difference blend |

---

## 14. Credits

- Look and materials derived from Paper Mirror (`web/style.css`, MIT, github.com/maybepratikk/paper-mirror).
- Interaction patterns and some control logic adapted from DialKit by Josh Puckett (MIT, github.com/joshpuckett/dialkit). Files that copy DialKit code keep its MIT notice.
- Ideas from darkroom.engineering's DialKit fork demo (scaena.darkroom.engineering) — re-implemented, nothing copied.
- Inter (OFL), Lucide (ISC).
