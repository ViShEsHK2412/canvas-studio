# 14 — Properties, layers and toolbar panels: open-pencil and Penpot, value by value

> Research date: 2026-12-04. Scope: research only, no code. It covers the Phase 2d–2f editor UI polish (inspector, layers, toolbar).
> Sources: **open-pencil** ([github.com/open-pencil/open-pencil](https://github.com/open-pencil/open-pencil), MIT, branch `master`, Vue 3 + Tailwind v4 + tailwind-variants, a Figma UI3 clone). **Penpot** ([github.com/penpot/penpot](https://github.com/penpot/penpot), MPL-2.0, branch `develop`, ClojureScript + SCSS).
> Method: raw source files read through raw.githubusercontent.com and the GitHub tree API. Nothing was cloned into the project. Values are given in px at a 16px root. open-pencil uses Tailwind units: `1` = 4px, `text-2xs` = 11px, `text-3xs` = 10px, `rounded` = 4px, `rounded-sm` = 2px, `rounded-lg` = 8px, `rounded-xl` = 12px. Penpot's `$sz-N`/`$s-N` = N px, `--sp-xxs/xs/s/m/l` = 2/4/8/12/16px, and its body-small, headline-small and code-font styles are all 12px.
> Compared against our code: `apps/editor/src/ui/inspector/*`, `apps/editor/src/ui/layers/*`, `apps/editor/src/canvas/Toolbar.tsx`, `packages/ui/src/components/*`, `packages/ui/src/numberField.machine.ts` and `DESIGN.md`.
> Licensing: we copy measurements and behaviours only. No code, icons, colours or branding are copied. Every colour below is mapped onto our monochrome roles, plus `#0D99FF` on the canvas only.

---

## TL;DR

1. **Label placement is the biggest difference.** We mix three conventions: letters inside number fields, labels inside slider rows, and a **76px label column beside** every Select and Segmented. Neither reference uses a beside-label column. open-pencil puts an 11px muted label **on top** (4px gap) for selects and paired fields, and keeps letters/icons inside number fields. Penpot uses **no visible labels at all**: icons inside every input, tooltips for names, and an 8-column grid. With a 280px panel, our 76+8px column leaves selects only about 180px wide.
2. **Values are left-aligned in both references** (Figma does the same): the value sits right after the axis letter or icon, and the unit follows the number. We right-align values.
3. **The rhythm is tighter and more regular there.** open-pencil uses 24px fields, a 6px gap everywhere, a 32px section header, 12px section padding and a 1px divider. Penpot uses 32px fields, 4px gaps inside a row, 8px between rows, a 32px title and no dividers. We use 28px fields with a 4px gap everywhere, so groups do not separate visually.
4. **Missing controls we should add:** a W/H **aspect-ratio lock** (exists only in the Playground), **flip H / flip V / rotate 90°** beside rotation, align buttons at the top of Position, a **per-paint visibility eye**, hug/fill/fixed **inside the W/H field** as a trailing menu (instead of a separate Select row), and an `Auto` gap mode.
5. **Number scrubbing:** ours is already better than both (pointer lock, live modifiers). Take: a 2–3px threshold before scrubbing, click-without-drag goes to edit with all text selected, `lostpointercapture` restores the value, `%`-of-max expressions, and an `ew-resize` cursor on `body` while scrubbing.
6. **Layers:** take an unfocused-selection state, a tint on the selected layer's descendants, a name fade-out instead of an ellipsis, 30% opacity on the dragged row, a tree-item hitbox (above 25% / inside 50% / below 25%) and a sticky top-level row.
7. **Toolbar:** group shape tools under one button with a **6px corner chevron** (Penpot). The last tool used becomes the button's face.

---

## 1. Properties panel layout (highest priority)

### 1.1 open-pencil

| Part | Value | Source |
|---|---|---|
| Panel tabs (Design / Prototype / Code…) | row 40px, `px-2` (8px), gap 2px, 1px bottom border. Tab: 11px, `px-1.5 py-1`, active weight 600 + 2px underline 6px in from the edges. Labels collapse to icons when the row is narrower than 240px | [`src/theme/panel/properties-tabs.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/panel/properties-tabs.ts) |
| Section root | `border-b` 1px `--color-border`, `px-3 pb-3` = **12px sides, 12px bottom**, disabled = 60% opacity | [`src/theme/panel/section.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/panel/section.ts) |
| Section header | **32px** high, gap 6px. Title **11px / 600, primary text colour** (not muted), truncates. Actions column 26×28, buttons 24×24, radius 4, gap 2px | same |
| Section order (layer) | Frame presets · Status · Component props · **Position** · Constraints · **Layout** (auto layout + dimensions) · Scale · **Appearance** · Mask · **Typography** · **Fill** · **Stroke** · **Effects** · Selection colours · Layout grid · Export | [`src/components/DesignPanel.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/DesignPanel.vue) |
| Empty section | header only, with a `+` in the actions column (`data-empty`) | [`packages/vue/src/primitives/PropertySection/PropertySectionRoot.vue`](https://github.com/open-pencil/open-pencil/blob/master/packages/vue/src/primitives/PropertySection/PropertySectionRoot.vue) |
| Field (every input) | **24px** high (`h-6`), radius 4, 1px transparent border. Rest `panel-field`, hover `panel-field-hover`, focus = focus-colour border + hover fill, invalid = error border | [`packages/theme/src/panel/field/base.ts`](https://github.com/open-pencil/open-pencil/blob/master/packages/theme/src/panel/field/base.ts) |
| Number field anatomy | `[leading 5px pad · letter/icon 11px muted] [value 11px tabular, **left-aligned**, flex-1] [unit muted, right after the number, 6px end pad] [trailing 20px menu]`. While editing, the input is sized to its text by an invisible mirror copy, so the unit stays glued to the number | [`src/theme/input/number-field.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/input/number-field.ts), [`src/components/inputs/NumberField.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/inputs/NumberField.vue) |
| Letters/icons | `X` `Y` `W` `H` as 11px text. Rotation, opacity, radius, gap and padding use a 12–14px Lucide icon. Corners use `TL` `TR` `BL` `BR` text | `PositionSection.vue`, `AppearanceSection.vue`, `padding/PaddingControls.vue` |
| Field group label | **on top**, 11px muted, `mb-1` (**4px**), leading 1, truncates. Container column gap 6px | [`src/theme/panel/field/group.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/panel/field/group.ts) |
| Where labels go | **Inside** for number fields (letter or icon). **On top** for selects, segmented controls, opacity, blend, font family/weight/size, line height and letter spacing. **None** for X/Y/W/H/rotation (tooltip only). A sub-heading on top (`Dimensions`, `Flow`) introduces a group | `LayoutSection.vue`, `TypographySection.vue`, `AppearanceSection.vue` |
| Grid row (`PanelGrid`) | `flex items-end gap-1.5`: fields grid (1, 2 or 3 equal columns, or `7fr:5fr` "wide-first") + an **actions column min 26px, 24px high**, buttons 24×24 radius 4, gap 2px. Rows stack with **6px** (`mt-1.5`) | [`src/theme/panel/grid.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/panel/grid.ts) |
| Position | Top row of 6 align buttons, 24×24 icons 14px, in two groups of 3 with 2px gaps, `justify-between`, 6px below. Then X·Y (2 columns). Then **rotation field + flip H, flip V, rotate 90°** (24px buttons) in column 2 | [`src/components/properties/PositionSection.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/PositionSection.vue) |
| W/H | W and H stacked in one column. Each has a trailing **sizing menu inside the field** (text trigger: Fixed / Hug / Fill, then Add/remove min W, max W…). The **aspect lock** (`proportions` icon 12px, toggle) sits in the actions column | [`layout/size/SizeControls.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/size/SizeControls.vue), [`SizeAxisField.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/size/SizeAxisField.vue) |
| Appearance | Header action = visibility eye. Row 1: Blend select (label on top) + Opacity % (icon `blend`) in `7fr:5fr`. Row 2 (+6px): Radius (icon) + an "independent corners" toggle in column 2. When the toggle is on: 2×2 `TL TR / BL BR` | [`AppearanceSection.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/AppearanceSection.vue) |
| Constraints | Grid `72px | 1fr`, gap 6px. A 72×64 pin diagram (field fill, radius 4, pins with an accent border + 12% tint when active) beside two stacked selects | [`src/theme/constraints.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/constraints.ts) |
| Icon buttons | xs 24×24 radius 4 (in panels). Rest muted, hover `hover` bg + primary text. **Active = accent border + primary text** (no fill) | [`src/theme/button/icon-button.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/button/icon-button.ts) |
| Segmented | container field fill, `p-0.5` (2px), gap 2px, radius 4. Items 20px high, radius 2, 11px. Selected = `hover` fill + primary text | [`src/theme/select/segmented-control.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/select/segmented-control.ts) |
| Base text | 13px body, panel controls 11px. All sizes in rem; an interface-scale setting (110/125/150%) scales the whole UI | [`src/app.css`](https://github.com/open-pencil/open-pencil/blob/master/src/app.css) |

**Colours (dark):** panel `#2a2a2a`, field `#383838`, field-hover `#404040`, hover `#353535`, border `#3a3a3a`, muted text `#a6a6a6`, text `#f0f0f0`, focus `#3b82f6`, selected layer `#2f6fdd`, selected when unfocused `#353b46`, canvas `#1e1e1e` ([`packages/theme/src/tokens.css`](https://github.com/open-pencil/open-pencil/blob/master/packages/theme/src/tokens.css)).

### 1.2 Penpot

| Part | Value | Source |
|---|---|---|
| Sidebar | right sidebar **318px** (max 768). Design tab content `padding-inline: 12px`, `scrollbar-gutter: stable`. Sections are stacked with **gap 8px**, top padding 8px, **no divider lines** | [`workspace/sidebar/options.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options.scss) |
| Option grid | **8 columns × 32px, 4px gaps = 284px**. Two inputs + one 32px action use "exception" widths: input = 3.5 columns + 3 gaps − 2px = **122px**, small input = 2.5 columns + 2 gaps − 2px = **86px** | [`workspace/sidebar/common/sidebar.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/common/sidebar.scss) |
| Section title bar | **32px**, 12px / 500 (headline-small), colour = **secondary (muted)**, hover = primary. Collapse arrow before the title. Actions (+) at the trailing edge | [`components/title_bar.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/components/title_bar.scss) |
| Field | **32px** high, **radius 8**, 1px border the same colour as the fill. Fill = tertiary, hover = quaternary, focus = 1px accent outline + darker (primary) fill, disabled = transparent + quaternary outline. Inner input 28px with 2px vertical margin, **6px left padding, left-aligned** | [`ds/controls/utilities/input_field.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/ds/controls/utilities/input_field.scss), [`styles/common/refactor/basic-rules.scss`](https://github.com/penpot/penpot/blob/develop/frontend/resources/styles/common/refactor/basic-rules.scss) (`%input-element`, `%input-base`, `%input-label`) |
| Letter/icon in field | label cell **20px wide + 8px left padding**, 12px / 500, muted. Icons 12px, stroke 1.33. Numbers in the code font (Roboto Mono 12px) in the new DS input | same + [`ds/controls/numeric_input.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/ds/controls/numeric_input.scss) |
| Labels | **none visible.** Every input is identified by its letter or icon plus a `title`/tooltip. Section titles are the only text labels | [`menus/measures.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/measures.cljs) |
| Measures | Size presets dropdown (frames) → **W · H · lock** (`lock`/`unlock` icon button, `aria-pressed`, disabled when mixed) → **X · Y** → **rotation · radius** → clip-content / show-in-viewer ghost icon toggles. Grid `122 | 122 | 32`, gap 4, rows 8px apart | `menus/measures.cljs`, [`menus/measures.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/measures.scss) |
| Radius | one field (icon) + "independent corners" toggle → 2×2 grid of 4 fields, gap 4 | [`menus/border_radius.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/border_radius.scss) |
| Layer (opacity) | one 32px row: blend select (4 columns) + opacity input (2 columns) + hide/lock actions (2 columns). **Hovering a blend option previews it live on the canvas** (`set-preview-blend-mode`) and restores it on leave | [`menus/layer.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/layer.cljs), [`layer.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/layer.scss) |
| Icon buttons | 32×32 (ghost / secondary). The "action" variant is **24×24**: muted → accent on hover; pressed = accent icon only, no fill | [`ds/buttons/icon_button.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/ds/buttons/icon_button.scss) |
| Radio buttons (segmented) | wrapper fill tertiary, radius 8, gap 4. Each option 32px high, `flex-grow`, radius 8, 2px border. Selected = selected-border + selected fill | [`components/radio_buttons.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/components/radio_buttons.scss) |

**Colours (dark):** primary `#18181a` (panel, focused input), secondary `#000` (title bars, layer hover), tertiary `#212426` (field rest), quaternary `#2e3434` (hover, selected layer, borders), text `#fff`, muted `#8f9da3`, brand accent mint (not mapped; see §8) ([`ds/colors.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/ds/colors.scss)).

### 1.3 Side-by-side rhythm

| Metric | open-pencil | Penpot | **canvas-studio now** |
|---|---|---|---|
| Field height | 24 | 32 | 28 |
| Field radius | 4 | 8 | 6 |
| Gap between fields in a row | 6 | 4 | 4 |
| Gap between rows | 6 | 8 | 4 |
| Gap between groups (e.g. after align buttons, before a sub-heading) | 6–12 (`mt-2`/`mb-3`) | 8 | 4 (same as rows) |
| Label → control | 4 (label on top) | n/a (no labels) | 8 (label beside, 76px column) |
| Section header | 32, 11/600 primary | 32, 12/500 muted | 28, 12/500 muted |
| Section side padding | 12 | 12 | 8 (+ panel padding) |
| Section bottom padding | 12 | 0 (8px gap between sections) | 8 |
| Between sections | 1px border | 8px gap, no line | 1px `--divider` |
| Trailing action column | 26 (24px buttons) | 32 | 28 |
| Value alignment | **left** | **left** | right |
| Control text | 11 | 12 | 12 |

---

## 2. Number scrubbing and mixed values

| Behaviour | open-pencil | Penpot | **canvas-studio now** |
|---|---|---|---|
| Scrub surface | **whole field** except buttons; `cursor: ew-resize` | **whole wrapper** (`.scrubbable`, ew-resize) | axis letter or icon only (DESIGN §9.3) |
| Start threshold | **> 2px** | **≥ 3px** | `DRAG_THRESHOLD` in the machine |
| Capture | `setPointerCapture`. While scrubbing, `document.body.style.cursor = 'ew-resize'` | `setPointerCapture` | pointer **lock** + capture |
| Math | `accumulated += dx × step × sensitivity`, then **rounded to whole steps** (fractional high-DPI movement) | `start + round(dx) × step` (1 step per px) | `start + (dx / pxPerStep) × step`, `clampRound` to precision |
| Modifiers while scrubbing | none | **Shift ×10, Ctrl ×0.1** (keyboard uses Alt ×0.1: inconsistent) | Shift ×10, Alt ×0.1, live |
| Click without drag | enters edit mode, caret at end | **focus + select all text** | focus + select all |
| Cancel | `pointercancel` / **`lostpointercapture` restores the start value** (e.g. Escape in a picker); Escape restores | `lostpointercapture` commits | Escape / pointer cancel restore |
| Undo | one mutation per scrub (`beginInteraction` / `commitMutation`) | **one undo transaction per drag** (`start-undo-transaction` on the first move) | one step per drag |
| Keyboard | ↑/↓ step, Shift ×10, Alt ×0.1, clamped | same + **mouse wheel steps the value while the field is focused** | ↑/↓, Shift, Alt |
| Expressions | `+ − × ÷` arithmetic, **relative** entries, **`50%` = 50% of max** (refused when max is infinite), typed units (`units` prop) reported on commit | numbers only (tokens can be applied instead) | math + `Mixed+10`, `+10`, `*2`, `/2` per layer |
| Mixed display | placeholder "Mixed" in muted colour; relative entries refused when mixed (`relative-requires-value`) | placeholder "Mixed", else `--` when empty | "Mixed" placeholder, relative math applied per layer (**ours is better**) |

Sources: [`packages/vue/src/primitives/NumberField/NumberFieldRoot.vue`](https://github.com/open-pencil/open-pencil/blob/master/packages/vue/src/primitives/NumberField/NumberFieldRoot.vue) (`startScrub`, `stepValueFromKeyboard`), [`packages/vue/src/controls/number-expression/evaluate.ts`](https://github.com/open-pencil/open-pencil/blob/master/packages/vue/src/controls/number-expression/evaluate.ts), [`penpot … ds/controls/numeric_input.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/ds/controls/numeric_input.cljs) (`on-scrub-pointer-*`, `on-mouse-wheel`).

---

## 3. Fill, stroke and effect rows, and the colour picker

| Part | open-pencil | Penpot |
|---|---|---|
| Section header actions | style picker (grid icon) + **`+` add** | collapse arrow + `+` |
| Paint row | grid `1fr | auto`, gap 6, `py-0.5`. **One 24px field**: `[4px pad · 16×16 swatch radius 2] [4px pad · hex/name, flex-1] [1×16 divider muted/40%] [opacity 52px, "%" suffix, scrubbable] [binding]`. Rail: **eye** 24×24 + **minus** 24×24, gap 2, icons 14px | **Two fused 32px fields**: colour part (radius 8 0 0 8; bullet with 8px left pad; hex input 28px with 6px pad) + opacity part (**60px**, radius 0 8 8 0, 4px left pad). Hovering the colour part reveals a detach button. Rows **drag to reorder** (2px line top/bottom). Rows 12px apart in the fill list |
| Sources | [`theme/paint/field.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/paint/field.ts), [`theme/panel/item-row.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/panel/item-row.ts), [`properties/item-list/PropertyItemRow.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/item-list/PropertyItemRow.vue), [`FillSection.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/FillSection.vue) | [`rows/color_row.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/rows/color_row.scss), [`menus/fill.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/fill.scss) |
| Stroke row | paint row, then a weight/align/side row | colour row, then `width (2 columns) | alignment select (3) | style select (3)`, then caps (`1fr auto 1fr`) and dash rows ([`rows/stroke_row.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/rows/stroke_row.scss)) |
| Effect row | `[preview button: shadow swatch or type icon]` + type select (flex-1) + eye + minus. Clicking the preview **expands settings inline** below the row (one at a time, `py-2`, gap 6, labelled groups: blend, offset X/Y, blur, spread, colour) | type select + "advanced" toggle. The advanced block is on the grid: `offset X (2 columns) | blur (3) | spread (3)`, then `offset Y (2) | colour (6)` ([`rows/shadow_row.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/rows/shadow_row.scss)) |
| Picker popover | **240px** wide, no outer padding, opens beside the panel, aligned to the top so switching type only changes its bottom edge. Row 1: paint-type tabs **Solid · Gradient · Image · Shader · Mesh**, 24×24 icon tabs, gap 2, `p-2`, 1px bottom border. Body `p-4` (16px), column gap 8 | **284px** wide, `padding 12`, radius 8. Top row 40px: type **select** (Solid / Gradient / Image, 116px) + **eyedropper on the right**. Then view tabs **ramp · harmony · HSVA**, then inputs, then library swatches |
| Solid | SV area **square, full width**, radius 4, crosshair, 10px thumb with a 2px white border. Then `[eyedropper 28px] [hue / alpha sliders stacked, 12px high, gap 12, radius 6, 14px thumb with 2px white border]`. Then `[format select 68px] [channel fields]` in one row, gap 2. HSL/HSB/OKHCL show extra slider rows | ramp/harmony/HSVA views, fields below |
| Gradient | subtype select 112px. **Bar 24px high, radius 4**. Stops = **14px squares, radius 2, 2px white/60% border** (active: solid white), grab cursor. "Stops" label + `+`, then a stop list: `position % (56px) · colour · remove` | bar 20px, radius 4. Stops = **22px, radius 6, 2px border, split half colour / half alpha-on-checkerboard**. Stop list scrolls at 180px, "add auto" button |
| Sources | [`fill-picker/FillPicker.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/fill-picker/FillPicker.vue), [`theme/fill-picker.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/fill-picker.ts), [`color-picker-panel/*`](https://github.com/open-pencil/open-pencil/tree/master/src/components/color-picker-panel), [`fill-picker/GradientEditor.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/fill-picker/GradientEditor.vue), [`theme/color-slider.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/color-slider.ts) | [`workspace/colorpicker.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/colorpicker.cljs), [`colorpicker.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/colorpicker.scss), [`colorpicker/gradients.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/colorpicker/gradients.scss) |

**Eyedropper behaviour (open-pencil):** a toggle button with `active` while sampling. Pressing it again cancels. Closing the picker cancels a pending sample. The sample takes the colour only and keeps the picker's alpha ([`EyedropperButton.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/color-picker-panel/EyedropperButton.vue)).

**Ours now:** colour row = swatch 16 · hex · opacity · eyedropper 28px **in the row** (DESIGN §9.8). The paint type is a Segmented inside the popover. Gradient stops are listed in the panel. The picker has 8px padding, a 160px plane, 12px tracks and Hex·RGB·HSL·OKLCH as a segmented control. Missing compared with them: a per-paint visibility eye, an alpha split on stop handles, the eyedropper inside the picker, and drag to reorder paints.

---

## 4. Auto layout section

| Part | open-pencil | Penpot |
|---|---|---|
| Header | title switches **"Layout" ↔ "Auto layout"**. Action = add/remove toggle (active fill accent/15%) | "Layout" title with add buttons (flex / grid) and remove |
| Flow / direction | label **"Flow" on top**. Segmented of 4 **icon** options (Freeform · Vertical · Horizontal · Grid, 14px icons) + **wrap toggle** beside it | radio row of **4 icons: row, row-reverse, column, column-reverse** (4 columns) + wrap toggle |
| Sizing | sub-heading "Dimensions" (11px muted, 8px above / 4px below), then W/H fields with a trailing **Fixed / Hug / Fill** menu inside the field, plus min/max add/remove items in the same menu. Text layers get a text-resizing control here | child "layout item" section: **Fix / Fill (100%) / Auto (fit content)** radio per axis, min/max, margins simple ↔ multiple, absolute toggle ([`menus/layout_item.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/layout_item.cljs)) |
| Alignment | **3×3 grid**: field-fill box, `p-0.5`, gap 2, **cells 24×24** radius 4, dot 6px `currentColor`. Active cell = accent/10% fill + primary. Roving tabindex with arrows. Placed in grid `78px | 1fr`, **gap 12**, beside the gap column | **no 3×3 grid**: `align-items` radio (start/center/end, 3 columns), `justify-content` radio (6 options incl. space-between/around/evenly, 6 columns), `align-content` (6) when wrapping |
| Gap | field with a space-between icon (horizontal or vertical) and a **trailing menu Fixed ↔ Auto**. Auto shows the word "Auto" in a non-numeric shell. When gap is Auto, clicking an alignment cell sets `SPACE_BETWEEN`. A second (counter-axis) gap field appears when wrapping | row-gap + column-gap fields (icons `gap-vertical` / `gap-horizontal`). The column gap is disabled when nowrap |
| Padding | **2 fields: horizontal (separator-vertical icon) · vertical (separator-horizontal icon)**, 2 columns, gap 6, + an "individual padding" toggle (scan icon) on the right → **4 fields in 2×2** (top, right, bottom, left; panel-side icons) | simple = **vertical + horizontal** (`padding-top-bottom` / `padding-left-right` icons) ↔ multiple = 4 fields, toggled by the `padding-extended` icon button |
| Other | Direction select (Auto / LTR / RTL), clip content checkbox | — |
| Sources | [`layout/LayoutSection.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/LayoutSection.vue), [`LayoutFlowControl.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/LayoutFlowControl.vue), [`flex/FlexControls.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/flex/FlexControls.vue), [`flex/FlexGapField.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/flex/FlexGapField.vue), [`padding/PaddingControls.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/padding/PaddingControls.vue), [`theme/layout-alignment.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/layout-alignment.ts) | [`menus/layout_container.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/layout_container.cljs), [`layout_container.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/layout_container.scss) |

**Ours now:** Direction segmented (label beside), Gap / Row / Cols number fields, AnchorGrid 76px beside the padding fields (close to open-pencil's 78px), separate Size section with two sizing Select rows, and clip content as a switch. Missing: an Auto gap mode, a wrap toggle beside the direction control, and sizing inside the W/H fields.

---

## 5. Text section

| Part | open-pencil ("Typography") | Penpot ("Text") |
|---|---|---|
| Style | shared text-style field at the top | typography asset row (sample "Ag" 24px · name · actions) |
| Font family | label on top. Font picker (flex-1) + a **settings** 24px button (font sources) + a missing-font warning icon | a full-width 32px font button opens a **searchable list with live previews** (28px preview rows) |
| Weight / size | 2 columns, labels on top: weight select · size number | size = **editable combobox with presets** (min/max clamp) + variant select (weight + style) |
| Variable axes | one field per axis (labels = axis names) | — |
| Line height / letter spacing | 2 columns, labels on top, 12px below | 2 fields with icons, "Mixed" / `--` placeholders |
| Align | after a 1px divider + 12px: Direction select, **horizontal align segmented (4 icons)**, **vertical align segmented (3 icons)**, vertical trim select | align options (4) + a **"more options" toggle** that reveals vertical align, direction, decoration, case, grow type and list style |
| Decoration / case | after another divider: **B / I / U / S toolbar** (icons with shortcut tooltips), then **Case** select + **Truncation** select (2 columns) | case = 3 **icon toggles that unset when clicked again** (upper / capitalize / lower). Decoration = underline / strikethrough toggles |
| Resizing | in the Layout section (`TextResizingControl`) | grow type radio: **Fixed / Auto width / Auto height** |
| Rhythm | groups `mb-3` (12px), dividers `border-t pt-3` | `gap 4` between rows, 32px rows |
| Sources | [`TypographySection.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/TypographySection.vue), [`layout/TextResizingControl.vue`](https://github.com/open-pencil/open-pencil/blob/master/src/components/properties/layout/TextResizingControl.vue) | [`menus/typography.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/typography.cljs), [`menus/text.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/text.cljs), [`typography.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/options/menus/typography.scss) |

**Ours now:** Font (label beside) · Weight select · size + line height · letter spacing + max lines · Align / Case / Decoration segmented · Resizing select · Italic and Trim switches. That is about 11 rows, all always visible. Penpot's progressive disclosure (a "more options" button that reveals case, decoration, trim and max lines) would roughly halve the default height.

---

## 6. Layers panel and toolbar

### 6.1 Layers

| Part | open-pencil | Penpot | **ours** |
|---|---|---|---|
| Row height | **24px** (1.5rem) | **32px** | 28 |
| Indent per level | **16px** | **24px** | 12 |
| Anatomy | `[disclosure 16px] 4 [type icon 12px, 70% opacity] 4 [name 11px] … [issue mark 16] [actions 16×16 ×2, gap 2]` | `[toggle 24px] [type icon 24px cell, 12px icon] [name] [actions on hover/selected]` | chevron 16 · icon 16 · name 12 · tools on hover |
| Selected | **panel focused: solid selection fill + white text**. **Panel unfocused: muted fill** (`#353b46`) + normal text | quaternary fill + accent text. **Descendants of a selected layer get a tertiary tint** (`parent-selected`) | `--fill-selected` + `--fg` |
| Hover | `hover` fill | secondary fill (`#000`) + accent text | `--fill-hover` |
| Hidden layer | row 65% opacity (name still 4.5:1). When selected, only the icon dims (50%) | icon 70% | icon + name 60% |
| Long names | **fade-out mask 20px** at the edge (`mask-r-from`) instead of an ellipsis. Trailing actions stay sticky at the panel edge over a fade | ellipsis | ellipsis |
| Drag & drop | pragmatic-drag-and-drop **tree-item instructions** (`reorder-above` / `reorder-below` / `make-child`, `indentPerLevel 16`, blocked where the container refuses children). Indicator: above/below = **2px accent line**; child = inset 4px **rounded 1px accent border + 10% fill**; the dragged row goes to **30% opacity** | 2px accent **top or bottom border** for reorder, a **2px border around the row** for "drop inside" | 2px `--fg` line, 1px inset ring for "inside" |
| Extras | virtualised. **Sticky top-level row** while scrolling deep children. When revealing a deep row, it scrolls sideways to keep one parent indent visible | — | virtualised |
| Sources | [`src/theme/layer-tree.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/layer-tree.ts), [`LayerTree/geometry.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/components/LayerTree/geometry.ts), [`primitives/LayerTree/useLayerDrag.ts`](https://github.com/open-pencil/open-pencil/blob/master/packages/vue/src/primitives/LayerTree/useLayerDrag.ts) | [`sidebar/layer_item.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/sidebar/layer_item.scss) | `apps/editor/src/ui/layers/layers.module.css` |

### 6.2 Toolbar

| Part | open-pencil | Penpot | **ours** |
|---|---|---|---|
| Position | floating, **bottom-centre by default**, dockable to top/left/right (top/left clear the rulers by 32px). Settings let you rearrange the tools | floating **top-centre**, 28px down (below the rulers). Can collapse to a 16px tab with a **64×4 handle** | bottom-centre glass bar |
| Bar | radius **12**, panel fill, **padding 4, gap 2**, floating shadow | radius 8, **2px border** (quaternary), primary fill, padding 12. Separators 1px × 32px with 12px margins | radius 0, padding 2, gap 2, 1px `--line` outline |
| Buttons | **32×32, radius 8, 16px icons**. Rest muted, hover `hover` fill. **Active = accent fill + white icon** | 32×32 | 36×36, 20px icons, active = inverse |
| Shape variants | a separate **flyout trigger 12px wide × 32px** with a 10px chevron next to the group button. The menu shows a check · 14px icon · label (+ shortcut) | groups: **shapes = rect / ellipse / line / arrow**, **free draw = path / curve**, each with a default tool. The flyout is shown by a **6px chevron at the button's bottom-right corner (inset 4px)**. Panel below: 2px gap, padding 2, 1px border, radius 8 | none (Rect and Ellipse are separate buttons) |
| Sources | [`src/theme/toolbar.ts`](https://github.com/open-pencil/open-pencil/blob/master/src/theme/toolbar.ts) | [`workspace/top_toolbar.cljs`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/top_toolbar.cljs), [`top_toolbar.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/workspace/top_toolbar.scss), [`ds/buttons/icon_button.scss`](https://github.com/penpot/penpot/blob/develop/frontend/src/app/main/ui/ds/buttons/icon_button.scss) (`.flyout-indicator`) | `apps/editor/src/canvas/Toolbar.tsx` |

---

## 7. Colour role mapping (theirs → our tokens)

| Their role | open-pencil | Penpot | **Our token** |
|---|---|---|---|
| Docked panel | `#2a2a2a` | `#18181a` | `--surface-1` `#171717` |
| Field at rest | `#383838` | `#212426` | `--fill-control` (4%) |
| Field hover / focus fill | `#404040` | `#2e3434` | `--fill-hover` (7%) |
| Icon-button / row hover | `#353535` | `#000` / `#2e3434` | `--fill-hover-2` (8%) / `--fill-hover` |
| Selected segment / alignment cell | `hover` fill / accent 10% | selected radio fill | `--fill-selected` (11%) |
| Section divider / border | `#3a3a3a` | — (gap) | `--divider` (6%) |
| Primary text | `#f0f0f0` | `#fff` | `--fg-2` (values) / `--fg` (active) |
| Muted text / labels / axis letters | `#a6a6a6` | `#8f9da3` | `--fg-muted` (labels) / `--fg-icon` (letters inside fields) |
| Focus border | `#3b82f6` | accent outline | `--focus` (white 90%) |
| Active tool | accent blue fill | accent | `--inverse-bg` + `--inverse-fg` |
| Selected layer (panel focused) | `#2f6fdd` | quaternary + accent text | `--fill-track-active` (16%) + `--fg` |
| Selected layer (panel unfocused) | `#353b46` | — | `--fill-selected` (11%) + `--fg-2` |
| Descendants of the selected layer | — | tertiary tint | `--fill-control` (4%) |
| Drop indicator | accent 2px | accent 2px | `--fg` 2px in the panel. `#0D99FF` on the canvas only |
| Active icon toggle (lock, wrap, independent corners) | accent border + primary text | accent icon | `--fill-selected` + `--fg` (as now, `aria-pressed`) |

---

## 8. Take for canvas-studio (ranked by impact)

Values are in our tokens. "Now" refers to current code.

1. **Drop the 76px beside-label column; standardise labels on top for non-numeric controls.** Now: `Select` and `Segmented` render `.row { grid-template-columns: 76px 1fr; gap: 8px }`. Change: an on-top label of **11px / 500 `--fg-muted`, line-height 1, 4px below** (open-pencil `PanelFieldGroup`), with full-width controls. Hide the label wherever the control already shows its own name or icon (Align, Case and Decoration icon segmenteds, sizing menus). This gives selects back about 84px and makes label placement uniform: **inside** for numbers and sliders, **on top** for choices, **none** where an icon says it.
2. **Left-align number values.** Now `.input.number { text-align: right }`. Change: value left-aligned right after the handle (handle cell `min-width 14px`, padding 0 6px, gap 4 as now), unit in `--fg-icon` directly after the number, not pinned right. Use the open-pencil mirror technique (an invisible copy sizes the input) so the unit does not jump while typing. Update DESIGN §9.3.
3. **Group-level rhythm.** Keep `--row-h` 28 and `--row-gap` 4 inside a group. Add **`--group-gap: 8px`** between groups (after the align buttons, between Position X/Y and rotation, before sub-headings) and a sub-heading style (the same 11/500 `--fg-muted` label, 8px above, 4px below). Sections: header 28 → **32px** high. Body padding `0 12px 12px` total from the panel edge (now 8). Keep the 1px `--divider` between sections. Keep the title at 12/500 `--fg-muted` → `--fg` on hover (Penpot's muted title fits our "quiet chrome").
4. **Aspect-ratio lock on W/H.** Now: inspector has none (only `dev/Playground.tsx`). Add it in the **28px trailing column** of the W·H row: `Link` / `Unlink` 16px icon, `aria-pressed`, disabled with a tooltip when mixed (Penpot). Pressed = `--fill-selected` + `--fg`. Scrubbing or typing W also scales H.
5. **Rotation row: fill column 2 with transforms.** Now: rotation sits alone in a 2-column row. Change: `[rotation field] [flip H · flip V · rotate 90°]`, three 28×28 IconButtons (16px icons), gap 2, right-aligned (open-pencil).
6. **Sizing inside W/H fields.** Now: a separate Select row for width/height sizing, plus a min/max toggle in the header. Change: a trailing 20px menu trigger inside each W/H field showing `Fixed` / `Hug` / `Fill` text (12px `--fg-icon`, chevron 12px). The menu lists the 3 modes, a separator, then `Add min width…` / `Remove max width`. Show the extra min/max fields only once they are set. This removes one row and the header toggle.
7. **Align buttons at the top of Position.** Six 28×28 IconButtons (16px icons) in two groups of 3, gap 2, `justify-content: space-between`, then `--group-gap` 8px. Disabled for a single top-level frame.
8. **Per-paint visibility eye + remove rail.** Fill, stroke and effect rows: `[colour field] [eye 28] [minus 28]`, grid `minmax(0,1fr) 28px 28px`, gap 4. Hidden paint → row at 60% (same as layers' dim). Put the eyedropper **inside the picker** as the first item of the hue/alpha block (`[eyedropper 28] [hue / alpha stacked, gap 8]`) and remove it from the row: the row then matches the eye/minus rail. Toggle while sampling, Escape cancels, alpha kept.
9. **Auto gap and wrap.** Gap field gets a trailing menu `Fixed / Auto`. Auto shows the word `Auto` in the field (non-scrubbable, `--fg-2`), and picking an alignment cell while Auto keeps space-between. Put a wrap IconButton (28px) beside the direction segmented control (label "Flow" on top), plus a second gap field when wrapping. Padding stays a pair (horizontal · vertical with icons) + an "each side" toggle → 2×2 (top, right, bottom, left), as both references do.
10. **Scrub polish (keep pointer lock).** Add a "click without movement = edit with all text selected" path if not already exact. On `lostpointercapture` without pointer lock, restore the start value (open-pencil). Set `body { cursor: ew-resize }` while scrubbing for the no-lock fallback. Evaluate `50%` as a percentage of `max` for bounded fields (opacity, line height). Wheel-to-step while focused is optional (Penpot), only when the input has focus and only with `{ passive: false }`.
11. **Blend mode hover preview.** While the blend select popup is open, hovering an option previews it on the canvas (`ed.preview`) and restores on leave or close (Penpot). This needs a custom Base UI Select popup, not a native `<select>`.
12. **Text progressive disclosure.** Default rows: Font · Weight + Size · Line height + Letter spacing · Align (icons) + a 28px "More text options" IconButton in the trailing column. More = Vertical align, Case and Decoration as **deselectable icon toggles** (clicking the active one unsets it), Resizing (Auto width / Auto height / Fixed segmented, 3 icons), Max lines, Trim, Italic. Font size: add a preset list (8, 10, 11, 12, 13, 14, 16, 20, 24, 32, 40, 48, 64, 96) to the size field's trailing menu (Penpot combobox).
13. **Layers state polish.** Selected with panel focused = `--fill-track-active` 16% + `--fg`. Selected with panel unfocused = `--fill-selected` 11% + `--fg-2`. Descendants of a selected container = `--fill-control` 4% tint. Dragged row = 30% opacity. Name overflow = 20px `mask-image: linear-gradient(to right, #000 calc(100% − 20px), transparent)` instead of an ellipsis. Hit zones: top 25% = above, middle 50% = inside (containers only), bottom 25% = below; leaves use 50/50. Indent: keep 12 or go to 16 (open-pencil); 24 (Penpot) is too wide at a 240px panel. Optional: a sticky top-level row.
14. **Toolbar shape group.** Merge Rectangle and Ellipse (later Line, Arrow, Polygon, Star) into one 36×36 button whose face is the last tool used. A **6×6 chevron (`--fg-subtle`, `--fg` on hover) at the bottom-right corner, inset 4px**, marks the group (Penpot). Click = the face tool. Chevron click, long-press (300ms) or `Alt+↓` opens a menu above the bar: rows 28px with `[check 16] [icon 16] [label] [Kbd]`, `--glass`, radius 8, padding 4. R and O still switch directly and update the face.
15. **Gradient stop handles.** 14px squares, radius 2 (open-pencil size), **split left half = colour, right half = colour at its alpha over the checkerboard** (Penpot). Border 2px `rgb(255 255 255 / 60%)`, active border `--fg` + 1px `--bg-0` outer ring so it reads on white. Bar 24px, radius 4.

**Do not take:** Tailwind accent blue or Penpot mint (monochrome rule). Penpot's 32px rows and radius 8 (too loose for 280px). Penpot's 318px sidebar. open-pencil's 24px rows with 11px text (below our 12px minimum and 24px target-size floor for pointer controls). The **whole field as scrub surface**: it conflicts with click-to-edit precision, and our handle-only scrub with pointer lock is better. Penpot's Ctrl ×0.1 while scrubbing (we keep Alt for both). open-pencil's accent-border active icon button (we use a fill).
