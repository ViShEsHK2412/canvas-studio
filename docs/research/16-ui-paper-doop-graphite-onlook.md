# 16 — Editor-panel UI from doop, paper-mirror, DialKit, FigCraft, Graphite, Akira and Onlook

Researched 2026-12-04. Goal: take the best **properties-panel, colour, auto-layout, text, layers and toolbar** patterns from the repos named at project start, at the level of exact values, and map them onto our tokens (`DESIGN.md`). The user's direction for this pass: **extremely minimal, Figma-UI3-like panels with labels on top of controls**, dark monochrome, selection blue `#0D99FF` allowed.

Sources (all read as data; nothing was run, nothing copied into the project):

| Repo | How read | Commit / ref | License | What we may take |
|---|---|---|---|---|
| doop (github.com/doop-design/doop) | local shallow clone `scratchpad/repos/doop` | `023ff90` (2026-12-01) | **AGPL-3.0** | **Ideas and values only. No code, no CSS.** |
| paper-mirror (github.com/maybepratikk/paper-mirror) | local clone | `081978d` | MIT | code with notice (already done for `web/style.css`) |
| DialKit (github.com/joshpuckett/dialkit) | local clone | `a418874` | MIT | code with notice (see doc 11) |
| FigCraft (github.com/storytold/figcraft) | local clone, `crates/ui-egui/src` | `926be61` | MIT OR Apache-2.0 | code/values with notice; ArtCraft marks are trademarked |
| Graphite (github.com/GraphiteEditor/Graphite) | raw GitHub, `master`, `frontend/src` | master @ 2026-12-04 | Apache-2.0 | code/values with NOTICE |
| Akira (github.com/akiraux/Akira) | raw GitHub, `main` | main | **GPL-3.0** | **Ideas only** |
| Onlook (github.com/onlook-dev/onlook) | local clone (v2 studio) + raw GitHub tag **`v1-final`** for the style editor | `e5446a7` / `v1-final` | Apache-2.0 | code/values with NOTICE |

Short notes on the others the research docs name:
- **Paper.design** itself is closed source. **paper-mirror** has no inspector at all. It is a browser viewer for a Paper frame, and its only chrome is a floating draggable toolbar, a menu and a setup page. Its look (glass, card rows, kbd) is already in `DESIGN.md` §2.1, so here it adds only the toolbar behaviour (§2).
- **Lunagraph** is closed source. Its per-node CSS field is already covered in doc 10. There is nothing more to read.
- **Pixous** and **miniPaint** are raster editors (doc 06). I did not examine them in this pass because they have no Figma-style properties panel worth borrowing.
- **DialKit** controls are specified exhaustively in doc 11 and are already in `DESIGN.md` §9. §3 below lists only what doc 11 didn't take.

---

## 0. Where canvas-studio stands now

Read from `packages/ui/src/components/{controls.module.css,fields.tsx,panel.module.css,color.module.css}`, `apps/editor/src/ui/inspector/*`, `apps/editor/src/ui/layers/layers.module.css` and `apps/editor/src/canvas/{Toolbar.tsx,toolbar.module.css}`.

| Area | Today |
|---|---|
| Section | header = `--row-h` 28, title 12/500 `--fg-muted`, chevron hidden until hover; body `padding: 0 8px 8px`, `gap: 4px`; 1px `--divider` between sections |
| Labels | **`LabeledRow` puts the label left** in a `76px` column (Font, Direction, Align, Blend, selects), and segmented controls use it too. Number fields carry an **inside handle** ("X", "W", "Gap", "LH", "Lines") |
| Number field | 28 high, radius 6, `--fill-control`; handle-only scrub with **pointer lock**, `pxPerStep: 2` (0.5 step/px), Shift ×10, Alt ×0.1, math, `Mixed`, relative `Mixed+10`, arrows with a 500 ms burst = one undo step, Escape cancels. Good, and already better than most sources. |
| Pairs | `.fields` grid, `gap: 4px`, optional 28px trailing column |
| Fill row | `[1fr colour][64 opacity][28][28]`, swatch 16 radius 4 |
| Auto layout | Direction segmented; Gap; 76px anchor grid beside the padding stack; Clip switch |
| Text | Font (left label), Weight select, Size/LH, LS/Lines, then **three segmented rows** (Align, Case, Decoration), Resizing select, Italic and Trim switches. That is about 11 rows. |
| Layers | row 28, indent 12 (DESIGN §9.16), 16px icons, eye/lock 20×20 on hover, 2px `--fg` insert line, drop-inside = inset 1px `--fg` ring |
| Toolbar | bottom-centre square glass bar, 36×36 buttons, 20px icons, gap 4, padding 4 |

The two main gaps against the user's brief: **(1) labels sit left, not on top**, and **(2) the Text and Auto-layout sections show every rarely used option as a full row**.

---

## 1. doop (AGPL — ideas and values only)

Files: `src/components/ElementPanel.tsx`, `src/components/ui/property-field.tsx`, `src/components/FlexLayoutControls.tsx`, `src/components/LayersPanel.tsx`, `src/components/ui/toolbar.tsx`, `src/styles.css`, `src/hooks/use-value-scrub.ts`, `use-value-slide.ts`. Links: github.com/doop-design/doop/tree/main/src/components

**Tokens (dark):** panel `#1c1c1c`, field `#242424`, hover/selected `#2a2a2a`, canvas `#141414`, ink `#f2f2f2` / soft `#a9a8a5` / faint `#7a7976` / ghost `#5c5c5c`, line 13% / soft 8% white, brand `#3a9bef`. Radii: row 7, tag 4. Panel icons 14px.

**Panel layout**
- Width **244** fixed. Floating variant: radius 14 with a float shadow. Docked variant: `border-l`.
- Header 42 sticky. Under it, a **selection strip** (px 12, py 10): kind icon 20, name 12.5/500, "in parent" at 11px faint, and a 22×22 "select parent" button.
- **Section:** px 12, pt 7, pb 10, `border-b` 8% (none on the last).
  - Title row min-h 20, mb 5. Title is 12px, **weight 400**, ink-soft, sentence case.
  - The section's single action sits at the right end of the title row (link W/H, eye, wrap).
- **Row:** label **left** in a `58px` column (11.5px faint), gap 6, mt 6, min-h 26.
- **Pairs** (X/Y, W/H, opacity/radius) drop the label column. They use `grid-cols-2 gap-1.5` (6px), and the field's prefix letter or icon *is* the label.
- **Section order:** Alignment (6 buttons, h 26), Position, Layout, Flex layout (only when the element is flex), Appearance, Fill, Stroke, Text (only when it has text).

**Number field**
- **Shell:** h 26, radius 7, field bg, px 8, gap 4. Value is mono 11px; unit is 10.5px ghost, pushed right.
- **Focus:** a 2px brand ring at 32% drawn as a shadow, not an outline.
- **Prefix slot:** 14px wide. As a scrub handle it widens to 22px, out to the field edge, so it is easy to hit. With no prefix, the unit becomes the handle.
- **Scrub:**
  - Starts after a 3px dead zone. Uses pointer capture, not pointer lock, plus a global `* { cursor: ew-resize !important; user-select: none }` while dragging.
  - Speed is 1 unit/px; Shift steps 10, Alt steps 0.1.
  - It keeps an unsnapped float internally and emits snapped values.
  - Esc restores; window blur ends the drag.
  - Scrubs each part of a multi-value length (`8px 16px`) and keeps units px/%/em/rem/vh/vw/ch/ex.
- **Tooltip text:** "Drag to adjust · Shift: ×10 · Alt/Option: ×0.1 · Esc: cancel". This is a nice discoverability touch.
- **Slider mode** (opacity, radius 0–100):
  - The **whole field is a relative-drag track**, with no jump on press.
  - A press without travel focuses the field and selects its text.
  - On hover it shows a 10% fill and a 3×14 thumb bar.
- **Draft protection:** an outside value never overwrites a draft you have typed into, and a whole-text selection survives value refreshes.
- **Mixed:** an empty field with placeholder "Mixed". There is no math (commits `Number(draft)`).
- **Token-bound fields** show the token name as a 10.5px mono chip, with a 20×20 unlink button.

**Colour**
- 12×12 swatch, radius 3, with the native `<input type=color>` invisibly over it.
- Hex in mono, uppercase. Clearing the hex removes the colour.
- Opacity is a 72px field with a droplet prefix and slider behaviour.
- One fill per element and no custom picker. Weak here.

**Flex** (`FlexLayoutControls.tsx`)
- **Header action:** a wrap toggle, 24×24.
- **Direction:** a segmented control (row/column, 22 high, 14px arrows) plus a 30×26 **reverse** toggle.
- **Body:** a `84px | 1fr` grid.
  - Left: the caption "Alignment" (11px faint, **above**), an 84×84 3×3 pad (dots 3×3, hover 8×8, active 8×8 brand), and a cross-axis select below it (start/center/end/stretch/baseline).
  - Right: the caption "Gap" (**above**), then a 4-row radio list: fixed + gap field, space-between, space-around, space-evenly.
- Clicking a cell keeps an existing `space-*` value.
- **Padding:** the caption "Padding" with a 20×20 "individual" toggle at its right. Collapsed it is a V/H pair with icon prefixes. Expanded it is T/R/B/L. Unequal sides show "Mixed".
- **Sizing:** each W/H field has its **sizing select stacked directly under it** (auto/fixed/fill/hug).

**Text:** Font (select with optgroups Tokens/Custom/Frame/Web/Device), Size, Weight, Color, and Align as 4 icon cells. No line height or letter spacing.

**Layers**
- Row 28, radius 7, gap 5, 12px soft text. Indent `6 + depth*16`. Caret 12, kind icon 16.
- A class/id detail sits at the right in 11px faint and hides on hover.
- **Eye/lock** float over the row end with `bg-inherit` (20×20, radius 5) and show on hover, focus or when on. The row reserves 56px only while they show.
- **Drag:** insertion line 2px brand starting **at the row's indent**. Drop-inside is a 1.5px brand ring. Container edge band is 30%, other rows split at 50%. The dragged rows show at 40%.
- **Rename:** 20px high inline input. Enter commits, Esc cancels, blur commits.

**Toolbar**
- A vertical floating rail, 40 wide, radius 12, padding 5, gap 2, at top-left beside Layers.
- Buttons 28×28, icons 14. The active tool is a sliding highlight (250 ms). Divider 1×18.

---

## 2. paper-mirror (MIT)

No inspector or layers panel (`web/` is `style.css` (312 lines), `index.html`, `src/toolbar.js`, `src/popover.js`). The useful extras beyond what `DESIGN.md` already took:
- **Draggable floating toolbar** (`toolbar.js` L51-89):
  - 4px threshold when the press starts on a button. The click that ends a drag is swallowed.
  - Position is stored as 0–1 fractions, 12px from the edges.
  - With the bar focused, **arrows move it 10px, Shift 40px, and Home resets it**.
- **Popover placement:** 4px from the trigger, collision padding 12 (`popover.js` L11, L26).
- **Frame-picker button:** h 28, `pl 10 / pr 6`, gap 4, 13/500, max-w 200. This is a good spec for a compact "page/frame" switcher.

---

## 3. DialKit (MIT) — only what doc 11 didn't take

- **Value dodge:** the slider handle drops to 10% opacity when it would overlap the label or value (`Slider.tsx` L284-307). We hide it instead. Same effect, fine as is.
- **Hold-key adjust:** holding an assigned key while scrolling or moving adjusts a slider. Fine = 1% of range, coarse = 10%.
  - The hint is a kbd pill after the label (10/600, `padding: 1px 5px`).
  - Not needed in the inspector; maybe later in the Motion phase.
- **Colour row** (`theme.css` L1286-1387): swatch 20×20 radius 5. The open row gets an inset 1px 15% ring. Hue and Opacity are full rows with a 52px label column and a 16px track.
  - The value input accepts hex, rgb, hsl, oklch **and Display-P3** (`color-control.ts` L62). Worth matching in our hex field parser.

---

## 4. FigCraft (MIT/Apache) — the closest Figma UI3 numbers

Files: `crates/ui-egui/src/{theme.rs,widgets.rs,paints.rs,colorpicker.rs,layout_panel.rs,panels/typography/*,panels/layers.rs,toolbar.rs,state.rs}`. Link: github.com/storytold/figcraft/tree/main/crates/ui-egui/src

**Theme:** panel `#2C2C2C`, canvas `#1E1E1E`, field `#383838` (hover border `#4D4D4D`), text `#FFF` / `#B3B3B3` / `#888`. Body 11px, small 10, heading 13 semibold. Widget radius 5.

**Properties grid** (`widgets.rs` L18-27)
- **Sizes:** `ROW_H 32`, `FIELD_H 24`. Left padding 16, right padding 8, gutter 8.
- **Columns:** `16 | field | 8 | field | 8 | 24 | 8`, where field = `(w − 64) / 2`, minimum 40. Right panel width 240 (resizable to 500).
- **Labels:** leads inside fields.
  - Text lead: 11px `#B3B3B3`, 8px in, width `12 + text`, min 24.
  - Icon lead: 24 wide, 14px glyph.
- **Group captions above field pairs** ("Dimensions"): 10px text in a **12px band**. This is the label-on-top pattern.
- **Section header** (L1184-1220): **40 high**, title 11 semibold at x=16. Header buttons 24×24 with a 16px glyph, laid out right to left on a 28px pitch ending 8px from the edge.
  - An **empty section shows its title dimmed, and clicking the whole header adds an item** (Fill, Stroke, Effects).
- **Separator:** 1px border colour. Two trailing buttons per row are 24 each with a 4px gap.

**Number field** (`widgets.rs` L100-640, `field_math.rs`)
- **Scrub:** drag the lead at **0.5 step per point ("measured against Figma")**. Shift ×10; Alt ×0.1, snapping to tenths.
  - **Vertical distance changes the speed:** more than 100 above the start gives 2×; more than 100 below gives ½; more than 200 below gives ¼. A toast announces each change.
  - At the screen edge raw motion continues, which acts as a pointer lock.
  - The scrub is live while dragging and commits on release as one undo step.
- **Arrows:** pixel fields use the nudge preferences (1 / Shift 10). Other fields use their own step (opacity 1% / 10%, rotation 1° / 10°). **The value stays selected after a step.**
- **Wheel:** optional and off by default; focused field only; 24pt of scroll per step.
- **Math:** `+ - * /`, parentheses, unit suffixes (px, °, %), relative `+10 *2 /2 50%`.
- **Mixed:** dim "Mixed". A relative entry applies per layer. An `Auto` empty state shows "Auto".
- **Commit:** Enter, Tab or blur. Esc reverts. **Unchanged text writes nothing (no undo step).** **Cmd-click a padding field applies the typed value to all sides.** Display rounds to 2 decimals.

**Fill row** (`paints.rs` L511-594)
- Row 32. **One compound field**, width row − 60:
  - Swatch 16×16 at x+4, hit area +2 on each side.
  - Inline hex 8px after the swatch.
  - **Opacity: a 48px "%" sub-field at the right end, behind a 1px divider inset 4px top and bottom.**
- Then **eye and minus**, 24 each, gap 4. A selected paint row gets a fill; right-click copies and pastes.

**Colour picker** (`colorpicker.rs`)
- 240 wide. SV square 240×240; knob is a 6px ring (2px white + 1px black at 80% alpha).
- **Hue row:** 28 high, with a 12px bar inset 48 left and 16 right. **The eyedropper (24px, shortcut I) sits in the 48px gutter left of the hue bar.**
- Alpha bar 12 over a checkerboard.
- **Model dropdown** (52 wide): Hex/RGB/HSL/HSB/LCH/OKLCH/CSS. Field widths: hex 101, RGB 31 each, alpha 44.
- P3 gamut warning.

**Auto layout** (`layout_panel.rs`)
- **Direction:** a segmented control (Vertical / Horizontal / Grid) filling the row, plus a 24px **Wrap** toggle.
- **W/H:** a pair with W/H leads and a link button.
- **Sizing:** one dropdown per axis (Fixed / Hug / Fill, with icons, menu 200 wide).
  - **Hug is offered only for auto-layout frames and text; Fill only when the parent has auto layout.**
  - When min/max limits are set, ticks appear at ±8.5 around the icon.
- **Alignment block**, 76 high:
  - The pad is 72×64, a 3×3 grid on a 24×22 pitch.
  - An idle cell is a 1.5px dot. **The active cell is a 4×12 bar (12×4 when horizontal): it shows the direction as well as the position.**
  - Clicking sets main and cross alignment together.
  - To its right: the gap field (icon lead; shows "Auto" when spacing is automatic) and a mode dropdown (Fixed / space between / evenly / around).
- **"Align text baselines":** shown for horizontal layouts only.
- **Padding:** an H/V pair by default. A 24px *Individual* toggle (remembered in UI state) expands it to 2×2: L/T and R/B, each with its own icon lead.

**Text** (`panels/typography/*`)
- Family dropdown fills the row (picker list 380 high, rows 26).
- Style dropdown is half width. Size field has a **20px chevron with presets 10–128**.
- **LH and LS are a half-width pair with glyph leads.**
- Paragraph spacing is paired with a resize segmented control (4 cells).
- Horizontal align uses 4×24 cells and vertical align 3×24.
- **Everything else (case, decoration, lists, OpenType) sits behind a "…" Type settings popover 264 wide.**

**Layers** (`panels/layers.rs`)
- Row 32, rect inset 8 each side, indent `depth × 16`, disclosure 14. Names 11px; top-level frames are semibold.
- **Selection:** selected = fill radius 5; **children of the selection get a fainter fill**.
- Hover is a 1px accent outline. Eye/lock 20×20, shown on hover or when set.
- **Sweeping across rows toggles many eyes/locks at once.**
- **Drop zones:** the middle 25–75% of a container drops inside (2px outline). Otherwise a 2px line drawn from the indent.
- **Hovering a collapsed row for 0.6 s opens it.**

**Toolbar** (`toolbar.rs`)
- A bottom-centre pill 48 tall, 12 above the canvas edge. Tool cell 32, glyph 18, padding 8, gap 8.
- **Flyout caret 14 inside a 16px hit area** for tool groups. Active tool = accent fill.

---

## 5. Graphite (Apache-2.0)

Files: `frontend/src/components/widgets/{WidgetSpan,NodeSection}.svelte`, `widgets/inputs/{NumberInput,FieldInput,ColorInput,CheckboxInput,RadioInput,DropdownInput}.svelte`, `panels/{Layers,Document}.svelte`, `managers/{input,drag-toggle}.ts`, `components/Editor.svelte`; Rust layout in `editor/src/messages/portfolio/document/node_graph/node_inspector.rs`. Link: github.com/GraphiteEditor/Graphite/tree/master/frontend/src/components

**Tokens:** a 16-step grey ramp `#000`…`#fff` (`--color-3-darkgray #333`, `--color-1-nearblack #111`). Source Sans Pro 14/1. Global focus ring removed (text fields style their own).

**Properties layout**
- **Rows:** `--row-height 32`, `--widget-height 24`; narrow variants are 24 / 20.
- **Labels sit left**, in a column of about `20%` with `margin-left: 16`. Overflowing labels **fade out** with `mask-image: linear-gradient(to left, transparent, black 12px)` instead of an ellipsis.
- **Separators:** **Related = 4px, Unrelated = 16px**; a section break is 12px plus a 1px `#555` line.
- **Widget width:** `flex: 1 1 0; min-width: 64px`, all sharing the remaining width equally.
- **Section cards** (NodeSection):
  - Margin `0 4px`, radius 4, 8px between cards, 1px outline (`#222`, hover `#444`), header 24 high.
  - Header icon buttons appear on hover only (eye, trash, pin, an 8px drag grip).
  - Body bg `#333`, padding `0 7px`.
  - **Alt/Ctrl-click a header to collapse or expand everything nested.**

**NumberInput** — the most careful scrub in the set
- **Field:** 24 high, bg `#111`, radius 2.
  - The value is right-aligned, then left-aligned while editing. The inner label ("X") hides while editing.
  - **The field width is frozen during editing so nothing jumps.**
- **Display:**
  - Rounded to 2 decimals; trailing zeros are trimmed only when the display is exact, so "3.10" signals truncation.
  - −0 shows as "0"; infinity shows as ∞. **Mixed = "-"**, with arrows and drag disabled.
  - The unit is shown only when not editing.
- **Press → decide:**
  - Pointerup with no move focuses the field and selects all.
  - A move starts a drag, anywhere on the field, not only on the label.
- **Drag:**
  - `requestPointerLock()`, with a Safari fallback that hides the cursor and uses raw `movementX`.
  - **The first `movementX` is ignored** (it is often a spurious value of about 1000).
  - Speed is 0.1 unit/px; Shift is 10× slower; **Ctrl snaps to integers**.
  - **At a clamp the excess is discarded, so dragging back responds immediately.**
  - Release confirms. **Esc or right-click aborts and restores.** The drag is one history transaction.
- **Increment arrows on hover** (hidden while focused):
  - Edge triangles, padding 6/7, hover bg `#444`.
  - Press steps once; **after 400 ms it repeats every 72 ms**. The whole hold is one undo step; Esc or right-click during it restores.
- **Commit:**
  - Enter or blur commits; Esc reverts **without closing the parent popover**.
  - The expression is evaluated by a real math parser, then clamped and rounded. NaN or non-real input reverts.
  - **An unchanged value makes no history step.**
- **No arrow-key stepping and no wheel.** Wheel is blurred away in range mode.
- **Range mode:**
  - A transparent native range sits over the field. Thumb 4 wide; progress fill inset 2px.
  - **Pressing the track does not jump.** No move = text edit; a move = relative drag.
- **Exact mode:** underlines the digit being stepped. Overkill for us.

**Other widgets**
- **ColorInput:** a full-width swatch with a checkerboard. "None" shows a diagonal stripe. **Mixed shows an 8×2 dash.** An inset outline appears only when the contrast needs it.
- **Colour picker:** SV 256², 24px hue and alpha strips 8px apart. **Shift while dragging the SV square locks to the dominant axis.** Esc or right-click aborts to the pre-drag colour; the drag is one transaction. Hex / RGB / HSV / Alpha rows, presets and an eyedropper.
- **Checkbox:** 16px box, radius 2. Mixed is an 8×2 dash.
- **Radio:** a segmented control 24 high with 20px buttons and `minmax(24px, 1fr)` columns. **It has a "mixed" look** (`#555`).

**Layers** (`Layers.svelte`)
- **Row:** 32 high plus a 1px divider. Margin `0 4px`, radius 2. Virtualised, rendering 240px beyond the view.
- **Order, left to right:** eye in a 32px hit area · indent `depth×16` · arrow (16 wide, 8×8) · **thumbnail 36×24** · name · lock.
- **Inherited hidden or locked state is shown with 45° stripes.**
- **Drag-toggle** (`drag-toggle.ts`): press an eye or lock and drag across siblings to set them all to the same state, as one history step. It engages only once the pointer crosses into a sibling.
- **Drag-insert:** the top 25% of a row inserts above; 25–75% (or an expanded folder) drops inside with a 3px outline; the bottom 25% inserts below. The insert bar starts at `4 + 24 + depth×16`.

**Toolbar:** a vertical shelf on the left, 32px tools, that reflows to 2 or 3 columns when height runs out (container query). Separators 12 + 1 + 12.

---

## 6. Akira (GPL-3.0 — ideas only)

Files: `src/Layouts/Transforms/TransformPanel.vala`, `src/Widgets/{LinkedInput,InputField,ColorPicker,ColorField}.vala`, `src/Layouts/LayersList/LayerListItem.vala`, `data/css/{layout,layer}.css`. Link: github.com/akiraux/Akira

- **Labels on top of groups.**
  - Group titles ("Position", "Size", "Transform", "Opacity") are 9pt/600 at 90% foreground, `margin-bottom 2`, followed by a flat separator with `margin-bottom 6`.
  - Fields then sit in a 3-column grid, `[X][lock/gap][Y]` and `[W][ratio lock][H]`. Grid spacing is 6 and the panel border is 12. The sidebar is 220 wide.
- **LinkedInput:** a 20px-wide label ("X", 8pt bold, 80%) joined to the spin field. The label is the scrub handle (`ew-resize`), but each motion event spins one step regardless of distance. That feels coarse; don't copy it.
- **InputField:**
  - **Focusing a field turns off single-key canvas shortcuts ("typing accel"); blurring turns them back on.**
  - **Enter or Esc returns focus to the canvas.**
  - Shift+Up/Down steps 10. The wheel changes the value only while the field is focused.
  - The unit appears as a dimmed glyph (px, %, °, #).
- **Layers:**
  - Indent 12, icons 16. Eye/lock opacity is 0 at rest, 0.5 on row hover, and 1 when hovered or active.
  - Hover = 2px inset accent. Selected = accent at 40%.
- **Eyedropper:** a **magnifier loupe** — a 31px snap at up to 7× zoom, with the centre pixel outlined.

---

## 7. Onlook (Apache-2.0) — the CSS-native style editor

The local clone is v2 "studio" (an agent and git app). Its style editor is gone, apart from region sizes: right panel 307, panel header 42, and tree rows with 16px indent, 14px icons and a **2px transparent block border between rows so the gaps stay clickable**.

The CSS editor lives at tag **`v1-final`**, in `apps/web/client/src/app/project/[id]/_components/editor-bar/` (link: github.com/onlook-dev/onlook/tree/v1-final/apps/web/client/src/app/project/%5Bid%5D/_components/editor-bar). It is a **horizontal bar above the selection, not a side panel**. Groups are laid out by `div-selected.tsx`:
- Base: background, image, border, border colour, radius
- Layout: display, padding, margin
- Font: family | weight | size
- Typography: colour, align, advanced
- Opacity
- Dimensions: width, height

Anything that doesn't fit goes into an overflow menu.

- **Every group is one compact trigger button showing a summary, which opens a dropdown:**
  - **The padding button's icon is chosen from which sides are non-zero.** A 15-entry map (`TRBL`, `TRB`, …, `T`) shows the padding *shape* at a glance. Next to the icon is the value, or `Mixed` when the sides differ (`dropdowns/padding.tsx`).
  - The dropdown (280 wide, p 12) has two tabs: **"All sides" / "Individual"**. The first tab's label becomes **"Mixed"** when the sides differ.
    - All sides: a range slider (0–384, step 16) plus a field.
    - Individual: a 2×2 grid of icon fields (`spacing-inputs.tsx`, gap 8).
- **Display dropdown** (`dropdowns/display/*`, min-w 250):
  - Type (Block / Flex / Grid) · Direction (labelled **Vertical** = `column`, **Horizontal** = `row`) · Vertical align · Horizontal align (`flex-start`/`center`/`flex-end`/`space-between` → `justify-content`) · Gap.
  - Each row has a **left label `w-20` (80px), 14px muted** and an icon radio group (h 36).
  - Values are read from **computed** styles (`selectedStyle.styles.computed.justifyContent`) and written with `editorEngine.style.update('justify-content', v)`. The UI maps one-to-one onto CSS property names.
- **Width/Height dropdown** (260 wide):
  - Value, Min and Max rows, each an `InputDropdown`: number + **unit menu** (px/%/rem/…, 64 wide; **the unit text is hidden when it is px**) + a **mode** dropdown.
  - The modes are **Fixed / Fit / Fill / Relative** (`LayoutMode` in `@onlook/utility`; the `use-dimension-control.ts` labels are read). [Inferred mapping: Fit → `fit-content`, Fill → `100%`, Relative → `%`.]
- **Inputs:**
  - ↑/↓ ±1, Shift ±10. Commits are **debounced 500 ms** (one style write per burst).
  - No scrub and no math. Range sliders jump to the click point.
  - **Font size:** −/+ buttons around a 44px field, plus a preset list `[12,14,16,18,20,24,30,36,48,60,72,96]` (`font-size.tsx`).
- **Lesson:** the summary-button-plus-popover model is very compact, but it hides values behind a click, which is the opposite of Figma UI3. Take its **summaries** (the padding-shape icon, Mixed, hiding `px`) and its **CSS mapping**, not its bar.

---

## 8. Take for canvas-studio (ranked by impact)

All values are in our tokens. `--row-h` stays **28**: Figma UI3 uses 24px controls in 32px rows, and our 28 with 4px gaps lands in the same rhythm. Values with no token are written as px and should become new tokens where marked **new**.

### 1. Labels on top: replace `LabeledRow`'s 76px left column with a caption band
Sources: Figma UI3, FigCraft's 12px caption band, Akira's group titles, doop's "Alignment"/"Gap"/"Padding" captions.
- **New `Field group` = caption + control(s).**
  - Caption: `font: 500 var(--text-11)/16px var(--font-sans)`, colour `--fg-muted` (11px muted still passes 7.1:1), `height: 16px`, `padding-left: 2px` (optically aligned with the 6px field padding), `margin-bottom: 4px` (`--space-4`).
  - The controls follow in the existing `.fields` grid.
- **Pairs share one caption** when they belong together ("Position" above X | Y, "Size" above W | H). The inside handle letters stay, because they are the scrub targets.
  - A field whose meaning is clear from its icon or letter needs **no caption**. Figma UI3 doesn't caption X/Y, so neither do we.
- **Horizontal gap between paired fields: 8px** (**new `--pair-gap: 8px`**). FigCraft gutters are 8, doop 6, Graphite "related" 4. 8 makes pairs read as two fields rather than one bar.
  - The vertical gap stays `--row-gap` 4 inside a group.
  - **Between groups inside a section use 12px** (**new `--group-gap: 12px`**). This is Graphite's related/unrelated idea: 4 inside, 12 between.
- **Panel grid** at 280 wide:
  - Section body `padding: 0 8px 12px 12px` (left 12, as with doop and FigCraft's 16 scaled down; right 8 for the trailing lane).
  - Columns `minmax(0,1fr) minmax(0,1fr) 28px` with `column-gap: 8px`. Every row reserves the 28px trailing lane so fields line up from section to section (FigCraft's `field | 8 | field | 8 | 24`).
  - That gives each field `(280 − 20 − 28 − 16) / 2 = 108px`.
- Keep the left label **only** for switch rows, where the label is inside the filled row (DESIGN §9.5).
- `DESIGN.md` §1.7 and §9.x need a line saying that captions go above, not left.

### 2. Section header: a clear title, actions on the right, an empty section is a "+"
Sources: FigCraft L1184-1220, doop.
- Header height **32** (`--row-h` + 4). Title `12/600 --fg-2`, so the section title outranks the 11/500 captions (hierarchy by weight, not size). Title `padding-left: 12px` lines up with the body.
- **Actions sit right, one 28px lane each** (+, auto-layout remove, link). They are always visible, not only on hover, because Figma UI3 shows them.
- **Empty Fill/Stroke/Effects sections:**
  - Body hidden. Title in `--fg-muted`. **Clicking anywhere on the header adds the first item** (FigCraft).
  - Remove the "+" button's separate row.
- Drop the chevron for always-open sections (Position, Layout, Fill). Figma UI3 doesn't collapse those, which makes the panel quieter.

### 3. Number-field precision fixes (our field is already strong; these are the gaps)
- **(a) Discard excess at a clamp** (Graphite). In `numberField.machine.ts` L92-95 `dx` keeps growing past `min`/`max`, so dragging back has a dead zone. When `clampRound` changes the value, clamp `dx` to `(clamped − start) / step × pxPerStep`.
- **(b) Ignore the first `movementX` after `requestPointerLock`.** Chrome sometimes reports a jump of about 1000px there (Graphite).
- **(c) No undo step when the committed value equals the current one** (Graphite, FigCraft). Check `edit.ts`.
- **(d) Esc during a scrub or arrow-hold restores without also deselecting or closing popovers.** Stop propagation, as Graphite does.
- **(e) Right-click during a scrub aborts** (Graphite). This is cheap to add.
- **(f) Click (no move) on the handle focuses the field and selects all** (Graphite). This makes the whole field act as one target.
- **(g) Keep selection after an arrow step** (FigCraft), so a new number can be typed straight away.
- **(h) Cmd/Ctrl-click a padding field to apply its value to all four sides** (FigCraft).
- **(i) Draft protection:** an incoming document value never overwrites a draft the user has typed into (doop).
- **(j) Handle hit area:** widen the handle to the field's left edge (doop's 22px) by giving `.handle` a negative `margin-left: -6px` with `padding-left: 6px`. Keep `min-width: 14px` visible.
- **(k) First-time hint as the handle's tooltip:** "Drag to adjust · Shift ×10 · Alt ×0.1 · Esc cancels" (doop).
- **(l) Focusing any panel field suspends single-key canvas shortcuts; Enter/Escape returns focus to the canvas** (Akira). Check that `V`/`R`/`T` don't fire while typing.
- Keep the current scrub speed. `pxPerStep: 2` = 0.5 step/px matches FigCraft's "measured against Figma".
- FigCraft's vertical-distance speed change (2× / ½ / ¼ at ±100/200) is a nice optional extra, but skip the toast.

### 4. Fill/stroke row as one compound field
Source: FigCraft `paints.rs`.
- **One 28px `--fill-control` field, radius 6:**
  - Swatch 16×16 radius 4 at `left: 6px`, hit area 20×20.
  - Hex (12/500 tabular, uppercase) 8px after it.
  - A **1px `--divider` line inset 6px top and bottom**.
  - Opacity sub-field 48px wide with the scrubbable `%`.
- Then two 28px trailing buttons: **eye** and **minus**. This replaces today's `[1fr][64][28][28]` with `[1fr][28][28]`, with opacity living inside the field.
- **Mixed colour:** swatch shows an 8×2 `--fg-muted` dash on the checkerboard, and the hex shows `Mixed` (Graphite).
- **Hex parser:** accept `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `hsl()`, `oklch()`, `color(display-p3 …)` (DialKit). Clearing the hex does **not** remove the fill; minus does.
- **Picker additions:**
  - **Eyedropper as a 28px button left of the hue track**, shortcut `I` (FigCraft).
  - **Shift-drag in the SV plane locks the dominant axis; Esc or right-click aborts to the pre-drag colour; one undo step per drag** (Graphite).
  - Keep our 240 wide × 160 plane.

### 5. Auto-layout block (Figma UI3 order, CSS-true)
Sources: FigCraft `layout_panel.rs`, doop, Onlook v1.
- **Row 1:** the Direction segmented control fills the row (icons ↓ → ⊞ for column / row / grid), plus a 28px **Wrap** toggle in the trailing lane. Map to `flex-direction` / `display:grid` / `flex-wrap` exactly as Onlook does.
- **Row 2:** W | H fields, each with a **sizing menu on its handle side**: Fixed / Hug / Fill.
  - Fixed = px, Hug = `fit-content` (flex `auto`), Fill = `flex: 1 1 0` on the main axis or `align-self: stretch` on the cross axis.
  - **Offer Hug only on auto-layout frames and text; offer Fill only when the parent is auto layout** (FigCraft).
  - When min or max is set, mark it with a 2px tick on the sizing icon.
- **Row 3:** a caption-less `split`: the **alignment pad** on the left and gap/padding on the right.
  - **Pad:** our 76×76 `AnchorGrid`. **The active cell shows a 4×12 `--fg` bar, or 12×4 for a row** instead of a dot, so the pad shows direction as well as position (FigCraft).
    - Idle dots stay 4×4 `--fg-subtle`.
    - With `space-between`, the main axis collapses to 3 bars across the pad.
  - **Gap field:** handle icon; shows **`Auto`** when `justify-content: space-between`, and typing a number returns it to fixed. Mode is set through the field's handle menu: Fixed · Space between (FigCraft and doop; we don't need evenly/around in the panel).
- **Padding:** the default is an **H | V pair**. The trailing-lane 28px "individual" toggle expands it to **T R B L** as a 4-column row of 28px fields, which at 108px per pair is about 50px each; use `--cols: 4`.
  - **The toggle's icon is chosen from which sides are non-zero** (Onlook's 15-icon map, drawn with our 16px Lucide-style strokes). Unequal sides in the pair show `Mixed`.
  - Cmd-click applies one value to all sides (§3h).
- **Clip content** and **Align text baselines** (horizontal only) move to the section's "…" menu.

### 6. Text section: show 5 rows, put the rest behind "…"
Sources: FigCraft and Figma UI3.
- **Row 1:** Font family fills the row.
- **Row 2:** Weight select | Size field. The Size field has a 16px chevron menu with presets `12 14 16 18 20 24 30 36 48 60 72 96` (Onlook).
- **Row 3:** Line height | Letter spacing, with glyph handles, not "LH"/"LS" text.
- **Row 4:** Align, 4 icon cells (24 wide), plus a 28px **"…" Type settings** button in the trailing lane.
- **The popover (264 wide, DESIGN §9.11 surface)** holds Case, Decoration, Italic, Max lines, Trim to cap height and Resizing.
- This removes about 6 rows from the panel. That is the biggest single "minimal" win after captions.

### 7. Layers: indent, sweeps, auto-expand
Sources: doop, FigCraft, Graphite.
- **Indent 16px per level** (doop, FigCraft, Graphite and Onlook all use 16; our 12 is the outlier). Base `padding-left: 8px`. Update `DESIGN.md` §9.16.
- **Insertion line starts at the target depth's indent:** `left = 8 + depth×16 + 16`. Drop zones: the top 25% inserts before, the middle 50% of containers drops inside, the bottom 25% inserts after; non-containers split at 50%.
- **Hovering a collapsed container for 600 ms while dragging expands it** (FigCraft).
- **Sweep-toggle:** press an eye or lock and drag across rows to set all of them, as one undo step (Graphite, FigCraft).
- **Children of a selected container:** a fainter row fill `rgb(255 255 255 / 4%)` (= `--fill-control`), so the selected subtree reads as one block (FigCraft `selected_row_child`).
- **Inherited hidden/locked:** a dimmed icon (we have `data-inherited`). Graphite's 45° stripes are too loud for us.
- Optional detail text (class/tag) at the right end, 11px `--fg-muted`, hidden on hover so eye/lock can take its place (doop).
- **Separate rows with 2px transparent borders, not `gap`**, so there are no dead pixels between rows during drags (Onlook v2).

### 8. Toolbar: keep it; add flyouts later
- Today's 36×36 cells with 20px icons sit between FigCraft (32 / 18) and doop (28 / 14). Fine.
- When shape tools grow, use FigCraft's **flyout caret**: a 14px chevron in a 16px hit area, 2px after the cell, opening a menu of the group (Rect / Ellipse / Line / Polygon).
- Optional: paper-mirror's **draggable bar** (4px threshold, swallow the click after a drag, arrows move it 10 / Shift 40, Home resets). Store the position as 0–1 fractions.

### 9. Small but felt
- **Mixed everywhere:** number field `Mixed` (we have it); segmented controls and radio groups get a mixed state with no segment selected and `aria-checked="mixed"` (Graphite RadioInput); swatch dash (§4); switch thumb in the middle (we have it).
- **Labels that don't fit fade out** with `mask-image: linear-gradient(to left, transparent, #000 12px)` instead of an ellipsis (Graphite). Use it for layer names and captions.
- **Freeze the field width while editing**, so the unit hiding never reflows the row (Graphite). Our fixed grid already does this; keep the unit's slot reserved.
- **Hide the unit when it is the default (`px`)** (Onlook). Show `%`, `°`, `rem` only.
- **Alt/Ctrl-click a section header collapses or expands all sections** (Graphite).

---

## 9. License notes

- **doop: AGPL-3.0.** Nothing above is copied from doop. Its entries are behaviours and measurements, re-expressed in our tokens. Don't open doop files while writing the matching canvas-studio code.
- **Akira: GPL-3.0.** Ideas only (typing accel, group-caption layout, loupe eyedropper).
- **Graphite (Apache-2.0), Onlook (Apache-2.0), FigCraft (MIT OR Apache-2.0):** code and values may be reused with attribution. If any logic is ported verbatim (e.g. Graphite's clamp-excess scrub or FigCraft's math grammar), keep the notice in the file header and add a credit line to `DESIGN.md` §14. Remove ArtCraft trademarks from anything taken from FigCraft.
- **DialKit, paper-mirror (MIT):** already credited in `DESIGN.md` §14.
- **Onlook's padding-side icons** are Onlook assets (Apache-2.0). Draw our own 16px versions to match Lucide.
