# 18 — Feature inventory: toolbar, properties panel and other panels across every reference

> Researched 2026-12-04. Read-only research; no source was changed.
> **Question:** "from all the repos tell me each and every toolbar property, and selection panel property and section we added and which we didn't add, all of them".
> **canvas-studio code read:** `apps/editor/src/canvas/{Toolbar.tsx,insert.ts}`, `apps/editor/src/ui/inspector/{Inspector,sections,paints,text,image}.tsx`, `apps/editor/src/ui/layers/LayersPanel.tsx`, `apps/editor/src/ui/{Editor.tsx,shortcuts.ts}`, `packages/ui/src/components/color.tsx`, `packages/schema/src/node.ts`, `PLAN.md`.
> **Earlier docs used:** 02, 05, 07, 09, 10, 14, 15, 16, 17. Where those docs did not list every item, the sources below were read again.

## Source key

| Code | Source | What was read |
|---|---|---|
| **FG** | Figma UI3, official help | Toolbar: [help.figma.com/…/360041064174 "Explore the toolbar"](https://help.figma.com/hc/en-us/articles/360041064174-Explore-the-toolbar). Right sidebar: [360039832014](https://help.figma.com/hc/en-us/articles/360039832014). Text: [360039956634 "Explore text properties"](https://help.figma.com/hc/en-us/articles/360039956634-Explore-text-properties). Auto layout: [360040451373 "Guide to auto layout"](https://help.figma.com/hc/en-us/articles/360040451373-Guide-to-auto-layout). Items marked FG\* come from Figma features these pages don't spell out (Scale tool, flip, selection colours, pattern/noise/texture/glass effects, Figma Draw text on path). |
| **OP** | open-pencil (MIT), local clone `1a6e628` | `packages/core/src/editor/tool-registry.ts` (`EDITOR_TOOLS`), `src/app/editor/toolbar/{layout,shortcuts,dock}.ts`, `src/components/DesignPanel.vue`, `src/components/properties/**`, plus a grep of `packages/core/src` for property names |
| **PP** | Penpot (MPL-2.0), local clone `005be46` | `frontend/src/app/main/ui/workspace/top_toolbar.cljs`, `…/sidebar/options/menus/*.cljs` (align, blur, bool, border_radius, color_selection, component, constraints, exports, fill, frame_grid, grid_cell, interactions, layer, layout_container, layout_item, measures, shadow, stroke, svg_attrs, text, typography), `rows/stroke_row.cljs` |
| **TL** | tldraw (tldraw licence: ideas only), `main` | `packages/tldraw/src/lib/ui/hooks/useTools.tsx`, `ui/components/Toolbar/DefaultToolbarContent.tsx`, `StylePanel/*` (doc 15) |
| **EX** | Excalidraw (MIT), `master` | `packages/excalidraw/components/{Tools,Actions,ToolPopover,LockButton,ColorPicker/*,Stats/*}` (doc 15) |
| **FC** | FigCraft (MIT/Apache), local clone `926be61` | `crates/ui-egui/src/{toolbar.rs,widgets.rs,paints.rs,colorpicker.rs,layout_panel.rs,panels/*}`, doc 07 (`NodeKind` list) |
| **GR** | Graphite (Apache-2.0), `master` | `editor/src/messages/tool/utility_types.rs` (`ToolType`), `frontend/src/components/**` (doc 16) |
| **ON** | Onlook (Apache-2.0), `v1-final` editor bar + v2 clone `e5446a7` | doc 16 §7 |
| **PA** | paper-mirror (MIT) `081978d`; Paper.design itself is closed source | doc 16 §2, doc 08 |
| **AK** | Akira (GPL-3.0: ideas only) | doc 16 §6 |
| **DP** | doop (AGPL: ideas only), local clone `023ff90` | `src/components/*` (ElementPanel, FlexLayoutControls, LayersPanel, Rulers, CommandPalette, CommentsPanel, InteractionsPanel, PrototypePlayer, FrameHistoryModal, ExportModal, TokensPanel, FindBar, …) |
| **SC** | Scootch (MIT), [github.com/saniaio/scootch](https://github.com/saniaio/scootch), shallow clone `a09756b` (2026-12-04), site [scootch.dev](https://www.scootch.dev/) | `src/Scootch.jsx` (panel, sections, on-page bands), `src/system/{TokenField,Spacing,AnchorGrid,SidePicker,SegmentedControl,NumberField,ColorPicker,Select,Slider,Switch,Tooltip,…}.tsx`, `src/{tokens,inspect,controls}.js`, `src/{Rulers,Notes,Settings}.jsx`, `src/scootch.css`, `README.md`. A dev-only inspector that sits over a live React page and edits CSS; it isn't a design canvas, so it has no creation tools. File links are relative to `https://github.com/saniaio/scootch/blob/main/`. |
| **CS** | canvas-studio, as of this doc | files listed above |

**Status:** **Added** = it works in canvas-studio now. **Partly** = some of it works; the gap is named. **Not added** = it doesn't exist.
**Phase** uses PLAN.md §4 numbering: P2 Direct editing (with its "Deferred" and "Open" lists), P3 MCP, P4 Tokens and lint, P5 Components, P6 Export, P7 Performance, P8 Vectors, P9 Visual fidelity, P10 Desktop, Backlog, **Non-goal** (PLAN §0), or **not planned** (no mention anywhere). PLAN §11 also proposes a new order (5 Design System Studio, 6 Vectors, 7 Export, 8 Speed, 9 Visual effects, 10 Motion and interaction, 11 Desktop). That order is not confirmed yet, so the numbering here is the current §4 one.
**★** = only one product has it.
**Schema** = it needs a new prop or node type in `packages/schema/src/node.ts`.

---

## A. Toolbar

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| A1 | **Move / Select** (V) | FG (Move tools); OP `SELECT`; PP; TL `select` v; EX selection V/1; FC "Move tools"; GR `Select`; DP; AK; SC Inspect ⇧V (click to select; `Scootch.jsx` `PanelBar`) | **Added** (`Toolbar.tsx` MOVE, `tool.select`) | — | |
| A2 | **Scale tool** (K) | FG (Move tools flyout); OP `SCALE` in the Move flyout + `ScaleSection.vue`; FC `panels/scale_panel.rs` | **Not added** | P2 "Deferred: Scale tool" | Scales stroke, radius, font and effects together. No schema change. |
| A3 | **Hand** (H) + hold Space | FG; OP `HAND` H; PP; TL `hand` h; EX H (pressing again goes back to the previous tool); GR `Navigate` | **Partly.** H and Space-hold work (`tool.hand`, `hand`). Missing: pressing H again to go back (EX). | not planned | |
| A4 | **Frame** (F) | FG (Region tools); OP `FRAME` F; PP board; TL `frame` f; EX frame (extra tools); FC "Frame tools"; GR `Artboard`; AK artboard | **Added** (F, drag or click, frames on the page or nested) | — | |
| A5 | **Section** (Shift+S) | FG (Region tools); OP `SECTION` in the Frame flyout; FC `panels/section_panel.rs`, `NodeKind::Section` | **Not added** | not planned | **Schema:** new node type. |
| A6 | **Slice** (S) | FG (Region tools); FC `NodeKind::Slice` (doc 07) | **Not added** | P6 Export is the natural home (not listed) | **Schema:** node type or export region. |
| A7 | **Rectangle** (R) | FG; OP; PP `:rect`; TL `RectangleToolbarItem`; EX R/2; FC; GR `Rectangle`; AK | **Added** | — | |
| A8 | **Ellipse** (O) | FG; OP; PP `:circle`; TL; EX O/4; FC; GR `Ellipse`; AK | **Partly.** Plain ellipse only. Missing: arc, sweep and inner radius (donut): FG\*, FC `Ellipse{start,sweep,inner}`. | P8 "ellipse (arcs/donut)" | Arcs need vectors and **schema**. |
| A9 | **Line** (L) | FG; OP `LINE`; PP `:line`; TL `line` l; EX L/6; GR `Line` | **Not added** | P8 | Needs a vector/line node (**schema**). |
| A10 | **Arrow** (Shift+L) | FG; PP `:arrow`; TL `arrow` a; EX A/5 | **Not added** | P8 "arrow caps" | **Schema** (line + markers). |
| A11 | **Polygon** | FG; OP `POLYGON`; GR `Shape` | **Not added** | P8 | **Schema.** |
| A12 | **Star** | FG; OP `STAR`; TL `StarToolbarItem`; GR `Shape` | **Not added** | P8 | **Schema.** |
| A13 | Extra geo shapes (triangle, diamond, hexagon, cloud, heart, x-box, check-box…) | TL `DefaultToolbarContent.tsx` (Triangle, Diamond, Pentagon, Hexagon, Oval, Rhombus, Trapezoid, Cloud, Heart, XBox, CheckBox, arrow shapes); EX diamond D/3 | **Not added** | not planned | Mostly ★TL. Whiteboard shapes. |
| A14 | **Shape group / flyout** (face = last used) | FG (Shape tools); OP `flyout` arrays; PP `group-tool*` with a 6px chevron; TL overflow; EX `ToolPopover`; FC flyout caret | **Added** (Rectangle and Ellipse slot with a separate flyout trigger and menu) | — | Gets more members when A9–A12 arrive. |
| A15 | Move flyout (Move / Scale) | FG; OP `['SELECT','SCALE']` | **Not added** | P2 deferred (with A2) | |
| A16 | Frame flyout (Frame / Section / Slice) | FG; OP `['FRAME','SECTION']`; FC "Frame tools" | **Not added** | not planned | Depends on A5 and A6. |
| A17 | **Image / video / place image** (Ctrl+Shift+K) | FG (Image/video in the Shape flyout, also places an image as a shape fill); OP `IMAGE`; PP `:image`; TL `asset` Ctrl+U; EX image 9; AK | **Partly.** Images can be picked, dropped or pasted (`insertImages`: grid layout, placeholders, cap at half the view). Missing: video, and "place as a fill into the selected shape". | Video not planned. Image-as-fill: see B59 | |
| A18 | **Pen** (P) | FG (Creation tools); OP `PEN` P; PP `:path`; GR `Pen`, `Path`; FC "Pen"; AK | **Not added** | P8 | Vector network (**schema**). |
| A19 | **Pencil / freehand** (Shift+P) | FG; OP `PENCIL`; PP `:curve`; TL `draw` d/b/x; EX P/X/7; GR `Freehand`; FC "Pencil"; SC Draw ⇧P: freehand sketch over the page, kept as drawings with one comment each (`src/pen.js`, `DrawPanel`) | **Not added** | not planned (P8 lists pen only) | **Schema** (vector). |
| A20 | Spline tool | GR `Spline` ★ | Not added | not planned | |
| A21 | Highlighter | TL `highlight` Shift+D ★ | Not added | not planned | Whiteboard tool. |
| A22 | **Text** (T) | all sources | **Added** (click = auto width; drag = fixed width; Lexical inline editing) | — | |
| A23 | **Comment** (C) | FG (Comment tools); OP `COMMENT` C; FC "Comment"; DP `CanvasComments.tsx`, `CommentsPanel.tsx`; SC notes pinned to elements, numbered markers (`src/Notes.jsx`, `system/Comments.tsx`) | **Not added** | **Non-goal** (PLAN §0 "comments") | |
| A24 | Annotation / Measurement tools | FG (Comment tools, Full seat only) | **Partly.** Alt-hover measurement exists (P2c, `measureBetween` in `Canvas.tsx`). No annotation tool. | not planned | |
| A25 | Eraser (E) | TL `eraser` e; EX E/0; FC `Tool::Eraser` (vector) | Not added | not planned (doc 15: don't take) | |
| A26 | Laser pointer (K) | TL `laser` k; EX K | Not added | not planned (doc 15: don't take) | |
| A27 | Lasso select | EX `lasso`; FC `Tool::Lasso` | Not added | not planned | |
| A28 | Sticky note | TL `note` n; OP `STICKY` (hidden by default); FC "Sticky note colors" | Not added | not planned | FigJam-style tool. |
| A29 | Connector / shape-with-text | OP `CONNECTOR`, `SHAPE_WITH_TEXT` (hidden by default); FC "Connector" | Not added | not planned | |
| A30 | Embed (web / video) | TL `embed`; EX embeddable | Not added | not planned (doc 15: don't take) | |
| A31 | **Eyedropper tool** (I) | OP `EYEDROPPER` tool; GR `Eyedropper`; FC (I, inside the picker); AK loupe | **Partly.** Only inside the colour picker (`window.EyeDropper`, `color.tsx`). No `I` key and no canvas tool. | not planned | |
| A32 | On-canvas Fill / Gradient tools | GR `Fill`, `Gradient` ★ | Not added | not planned | |
| A33 | Brush / Clone / Heal / Patch / Relight / Detail | GR `ToolType::{Brush,Clone,Heal,Patch,Relight,Detail}` ★ | Not added | **Non-goal** (raster painting) | |
| A34 | **Actions menu** (AI, asset search, plugins, commands) / command palette | FG (Actions); DP `CommandPalette.tsx`; OP AI tools (`src/app/ai/tools/catalog.ts`) | **Not added** (the command registry exists, but there's no palette UI) | not planned (in-canvas agent box: P10) | No schema change. A cheap palette can be built on `COMMANDS`. |
| A35 | Plugins button | FG (Actions); PP `:plugins` | Not added | **Non-goal** (plugin marketplace) | |
| A36 | Insert icon | OP `TOOLBAR_ACTIONS = ['insert-icon']` | Not added | P8 "icon search for agents (Iconify)" (agent side only) | |
| A37 | **Dev Mode toggle** (Shift+D) / Inspect / Code | FG (Mode switcher); FC "Inspect", `panels/dev_mode.rs`; OP Code tab (doc 14 §1.1) | **Not added** | Proposed (PLAN §11): P3 read-only Code tab, editable after P4 | |
| A38 | Draw mode switch | FG (Draw); FC "Draw" | Not added | not planned | |
| A39 | **Tool lock** (Q) | TL `ToggleToolLockedButton`; EX `LockButton` | **Added** (`tool.lock` Q; dot on the active button; announced) | — | |
| A40 | Tooltips with key caps, warm hand-off | TL `TldrawUiTooltip`; EX `Tooltip`; OP `toolTip()`; SC (Base UI tooltip, `system/Tooltip.tsx`) | **Added** (`useTooltip`, `Kbd`) | — | |
| A41 | Gapless hit targets, roving focus (one Tab stop) | TL (`::after` inset) | **Added** (arrows, Home, End) | — | |
| A42 | Drag a tool onto the canvas | TL `onDragStart`; EX `App.toolDrag.ts` | Not added | not planned (doc 15 #11) | |
| A43 | Customise / dock / move the toolbar | OP `toolbar/dock.ts`, "Customize toolbar"; PA draggable bar (`toolbar.js`); SC: draggable bottom bar that snaps back to its home; panel docks beside the page (⇧D) | Not added | not planned | |
| A44 | Number-key tool shortcuts | EX 1–0 ★ | Not added (on purpose: digits are opacity in Figma) | rejected (doc 15) | |
| A45 | **Undo / Redo** buttons | FG (main menu); TL menu; EX bottom bar | **Added** (top bar, labelled "Undo <action>") | — | |
| A46 | **Zoom menu** (in, out, 100%, fit, selection) | FG; TL; EX; DP `ZoomControls.tsx` | **Added** (`ZoomMenu`). Missing: zoom to previous / next frame. | — | |
| A47 | Floating text-format toolbar while typing | DP `TextFormatToolbar.tsx`; TL rich-text toolbar | Not added | not planned | |
| A48 | Narrow-screen overflow / mobile toolbar | TL `OverflowingToolbar`; EX `MobileToolbar` | Not added | **Non-goal** (mobile) | |
| A49 | Rulers toggle (Shift+R) | FG; SC ⇧R in the bar's views group (`src/Rulers.jsx`); DP `Rulers.tsx` | Not added | not planned | See C16. |
| A50 | Dock / undock the panel beside the page (⇧D) | SC ★ (`DockHandle` in `Scootch.jsx`: drag the left edge to resize) | Not added (fixed side columns) | not planned | |
| A51 | Settings button in the bar (⇧,) | SC `src/Settings.jsx` (layout, theme, units, wiggle to hide, blocked interactions, send to) | Not added | not planned | |
| A52 | Notes / changes list button | SC ★ (`ChangesList`, "View all") | Not added | not planned | |

---

## B. Selection / properties panel

### B.1 Header, multi-selection, alignment

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B1 | Layer header: name + type | FG; OP `PanelHeader`; DP selection strip (kind icon, name, "in parent"); SC `ElementHead` (element name; the React components it sits in as the tooltip) | **Added** (type title + name field, `Inspector.tsx`) | — | |
| B2 | Type switcher (frame ↔ group ↔ section…) | FG; OP `LayerTypeMenu.vue` | Not added | not planned | **Schema:** group and section types (only `frame` exists). |
| B3 | "Select parent" button in the header | DP; SC `ElementHead` "Select parent" | Not added (Shift+Enter does it) | not planned | |
| B4 | Multi-selection: "N layers", mixed values, relative maths | FG; OP `StatusSection`, mixed; PP | **Added** (Mixed, `Mixed+10`, `*2` per layer) | — | Ours does more than OP's. |
| B5 | Status / "Ready for dev" | FG (Sections); OP `StatusSection` | Not added | not planned | Team feature. |
| B6 | **Align** left / centre / right / top / middle / bottom | FG ("Alignment, rotation, and position"); OP `AlignmentActionsMenu.vue`; PP `menus/align.cljs`; DP (6 buttons at the top); EX (actions) | **Not added** | not planned (doc 14 #7 recommends it) | No schema change. High value. |
| B7 | **Distribute** horizontal / vertical | FG; PP `align.cljs`; EX | **Not added** | not planned | No schema change. |
| B8 | Tidy up | FG | Not added | P2 "Deferred: Tidy up" | |
| B9 | Boolean ops (union, subtract, intersect, exclude) + flatten | FG; OP `BooleanOperationsControl.vue` (UNION/SUBTRACT/INTERSECT/EXCLUDE); PP `menus/bool.cljs` (+ `:flatten`); FC | Not added | P8 | **Schema** (boolean node, vector). |

### B.2 Position and transform

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B10 | X / Y | all | **Added** (disabled with a note for auto-layout children) | — | |
| B11 | Rotation | FG; OP; PP; AK | **Added** (turns about the centre) | — | |
| B12 | Rotate 90° | OP `PositionSection.vue` | **Added** | — | |
| B13 | **Flip horizontal / vertical** (Shift+H / Shift+V) | FG\*; OP `flipX` | **Not added** | P2 "Open: flip H/V (no schema prop)" | **Schema:** `flipX`/`flipY` (already in the PLAN §2 data model). |
| B14 | Constraints (H / V selects) | FG; OP `ConstraintsSection`; PP `constraints.cljs` | **Partly.** Selects for left / right / leftRight / centre / scale. Missing: OP/PP's pin diagram. | — | |
| B15 | "Fix position when scrolling" | FG (prototype scroll behaviour) | Not added | Backlog (prototyping) | **Schema.** |
| B16 | **Ignore auto layout / absolute position** toggle | FG ("Ignore auto layout"); OP `layoutPositioning: ABSOLUTE`; PP `layout_item` absolute | **Partly.** The schema has `position: 'absolute'`, set by Ctrl-dragging out of a flow (`dropTarget.ts`). There's no panel toggle. | not planned | No schema change. Easy win. |
| B17 | Rotation reflow of auto-layout children | FG; PP | Not added (rotation is disabled for flow children) | P2 Open / P9 workaround | Renderer change. |

### B.3 Dimensions

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B18 | W / H | all; SC `SizeFields` (px, or any CSS size typed: `50%`, `fit-content`; unset sizes greyed) | **Added** | — | |
| B19 | Fixed / Hug / Fill inside the W/H field | FG; OP `SizeAxisField.vue`; FC; DP; ON (Fixed/Fit/Fill/Relative) | **Added** (`FieldMenu`; Hug only on auto layout or text, Fill only in a flow) | — | |
| B20 | Min / max W / H | FG; OP; PP `layout_item`; ON; SC `SIZE_LIMITS`, shown by a + at the end of the W/H row | **Added** (added from the W/H menu) | — | |
| B21 | Aspect-ratio lock | FG; PP `size.lock`; OP; AK | **Partly.** Works, but lives in panel state only and isn't saved with the document (PP stores `proportion-lock`). | — | Persisting it needs **schema**. |
| B22 | Frame size presets / orientation | FG ("Frame size and orientation"); OP `FramePresetsSection`, `frame-presets/`; PP `size-presets`; FC `panels/frame_presets.rs` | **Not added** | not planned | No schema change. |
| B23 | Scale section (K tool numbers) | OP `ScaleSection.vue`; FC `scale_panel.rs` | Not added | P2 deferred (with A2) | |
| B24 | Units menu (px / % / rem) | ON v1 `InputDropdown`; SC px / rem / em on type size and line height (`UnitField`) | Not added | not planned | `css` escape hatch only. |
| B25 | Clip content | FG; OP `ClipContentControl.vue`; PP `clip-content` | **Added** (checkbox) | — | |
| B26 | Show in view mode | PP `show-in-viewer` ★ | Not added | n/a (no prototype viewer) | |

### B.4 Auto layout

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B27 | Add / remove auto layout (Shift+A) | FG; OP; PP (add flex / add grid) | **Partly.** Buttons work. No `Shift+A` shortcut (not in `shortcuts.ts`). | — | |
| B28 | Direction: vertical / horizontal / grid | FG; OP `LayoutFlowControl.vue` (+ freeform); PP; FC; DP; ON; SC Display: Block / Flex / Grid / None + Row / Column (`DisplaySection`) | **Added** (Segmented) | — | |
| B29 | Reverse direction (row-reverse / column-reverse) | PP (4 directions); DP reverse toggle; SC Reverse button | Not added | not planned | **Schema.** |
| B30 | Wrap | FG; OP `LayoutWrapToggle.vue`; PP; FC; DP; SC Wrap button | **Added** | — | |
| B31 | Gap | all; SC column / row gap token fields | **Added** | — | |
| B32 | Auto gap = space-between | FG ("Auto: Between"); OP `FlexGapField.vue`; FC; DP; SC Spread: Packed / Space between / Space around | **Added** (Gap mode menu) | — | |
| B33 | Auto gap Around / Evenly | FG; PP `justify-content` (6 options); DP; SC Space around | Not added | not planned | **Schema:** `justify` enum lacks around/evenly. |
| B34 | Counter-axis (row) gap when wrapping | FG; OP `counterAxisSpacing`; PP; SC (second gap shown when wrapping) | **Added** | — | |
| B35 | Align content (wrapped lines) | PP `align-content`; OP `counterAxisAlignContent` | Not added | not planned | **Schema.** |
| B36 | 3×3 alignment pad | FG; OP `theme/layout-alignment.ts`; FC (bar cell); DP; SC `system/AnchorGrid.tsx` (the spread axis fills while spreading) | **Added** (`AnchorGrid`, shows direction) | — | |
| B37 | Baseline alignment / "Align text baselines" | FG; FC | **Partly.** Schema has `align: 'baseline'`. No control in the panel. | not planned | |
| B38 | Padding H / V + each side | FG; OP `PaddingControls.vue`; PP; FC; DP; ON; SC box model (`system/Spacing.tsx` `BoxModel`) | **Added** | — | |
| B39 | Ctrl/Cmd-click a padding field = all sides | FG; FC ★-ish | Not added | not planned | |
| B40 | Padding-shape icon summary | ON v1 `dropdowns/padding.tsx` ★ | Not added | not planned | |
| B41 | Strokes included in layout | FG\*; OP `strokesIncludedInLayout` | Not added | not planned | **Schema.** |
| B42 | Canvas stacking (first on top) | FG\*; OP `itemReverseZIndex` | Not added | listed in PLAN §2 model (`reverseZ`), no phase | **Schema.** |
| B43 | Grid: column count | FG; OP `layout/grid`; PP `grid_cell.cljs`; SC grid: columns 1–12, rows (0 = auto), flow row / column | **Partly.** Equal columns + row gap only. | — | |
| B44 | Grid: rows, track sizes (fixed / fr / auto), cell span, cell alignment | FG ("column and row resizing, and span"); PP `grid_cell.cljs`, `layout_container` grid tracks | Not added | P2 "Deferred: grid track spans" | **Schema.** |
| B45 | Layout-item margins | PP `layout_item` (simple / multiple margins); SC box model margins | Not added | not planned | **Schema.** |
| B46 | Text direction (auto / LTR / RTL) on layout | OP LayoutSection direction select | Not added | not planned (i18n is a non-goal) | |

### B.5 Layout grids and guides

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B47 | Layout grids / guides (columns, rows, grid) | FG ("Layout guides"); OP `LayoutGridSection`, `layoutGrids`; PP `menus/frame_grid.cljs` (square / column / row); FC | **Not added** | not planned | **Schema.** |

### B.6 Appearance

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B48 | Opacity (field + slider) | all | **Added** | — | |
| B49 | Blend mode (16 modes) | FG; OP `blend-mode/`; PP `layer.cljs` | **Added** | — | |
| B50 | Blend hover preview on the canvas | PP `set-preview-blend-mode` ★ | Not added | P2 Open (needs a custom select) | |
| B51 | Corner radius + each corner | FG; OP; PP `border_radius.cljs`; FC; SC Border › Radius (one field; type `8, 8, 0, 0` for corners) | **Added** | — | |
| B52 | Corner smoothing | FG; OP `cornerSmoothing`; FC | **Partly.** Approximated with `corner-shape: superellipse()`. | P9 (exact fit) | |
| B53 | Visibility eye in the Appearance header | FG; OP `AppearanceSection` | **Partly.** A Hidden checkbox in the Layer section, plus the eye in Layers. | — | |
| B54 | Lock | FG (layers); PP `layer.cljs`; OP | **Added** (Layer section + Layers) | — | |
| B55 | **Mask** (use as mask; alpha / vector / luminance) | FG; OP `MaskSection.vue`, `maskType`, `isMask` | Not added | P9 "Masks (vector, alpha, luminance)" | **Schema.** |

### B.7 Fill

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B56 | Solid; several fills; per-paint opacity, eye, remove | FG; OP `FillSection.vue`; PP `fill.cljs`; FC `paints.rs`; SC Fill = background colour (SVG: fill) only | **Added** | — | |
| B57 | Linear / radial / angular gradients + stops | FG; OP `GradientEditor.vue`; PP | **Added** (stop list in the panel) | — | |
| B58 | Diamond gradient | FG; OP `GRADIENT_DIAMOND` | Not added | P9 | **Schema.** |
| B59 | **Image fill** (fill / fit / crop / tile) on any shape | FG; OP `IMAGE` paint + `scaleMode`, `imageTransform`; PP image fill; DP `ImageFill.tsx`; SC (background image shown read-only) | **Partly.** Images are their own node type (`image.fit` fill / fit / stretch). No image *paint*, no tile, no crop. | In the PLAN §2 model (`image` paint), no phase | **Schema:** `ImagePaint`. |
| B60 | Video fill | FG; OP `VIDEO` | Not added | not planned | |
| B61 | Pattern fill | FG\*; OP `PATTERN` | Not added | not planned | |
| B62 | Blend mode per paint | FG; PLAN §2 ("opacity + blend each") | Not added | in the model, no phase | **Schema.** |
| B63 | Drag to reorder paints | FG; PP (2px insert lines) | Not added | not planned | |
| B64 | Colour styles / variables on a paint | FG; OP style picker + `binding/`; DP token chip; SC: every value shows token / matches / rogue (`system/TokenField.tsx`) | Not added | P4 (tokens, `tokenBindings`) | **Schema.** |
| B65 | Picker: Hex / RGB / HSL / OKLCH, alpha, eyedropper inside | FG; OP (Hex/HSL/HSB/OKHCL); PP; FC (Hex/RGB/HSL/HSB/LCH/OKLCH/CSS, P3 warning); SC `system/ColorPicker.tsx` inside the token list | **Added** (Hex · RGB · HSL · OKLCH, out-of-sRGB note) | — | |
| B66 | Document / recent colours row in the picker | EX top picks; PP library swatches; FG; SC colour tokens as a list or swatch grid | Not added | not planned (doc 15 #12) | |
| B67 | On-canvas gradient handles | FG; OP | Not added | not planned (P9 lists rotated/skewed gradients) | |

### B.8 Stroke

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B68 | Colour / opacity / several strokes / eye / remove | FG; OP `StrokeSection.vue`; PP `stroke_row.cljs`; FC; SC Border: colour, width, style (`BorderSection`) | **Added** | — | |
| B69 | Weight; each side | FG; OP `independentStrokeWeights`; PP; SC `system/SidePicker.tsx` (all or one side) | **Added** | — | |
| B70 | Position inside / centre / outside | FG; OP; PP | **Added** | — | Exact outside/inside in CSS: P9 (`border-shape`). |
| B71 | Dash pattern (dash + gap values) | FG; OP `StrokeDashControls.vue`, `dashPattern`; SC dashed style | **Partly.** A "Dashed" toggle stores `[4,4]`, drawn as `border-style: dashed` (approximate). No dash/gap fields. | not planned | |
| B72 | Dotted style | PP `:dotted`; SC dotted style | Not added | not planned | **Schema.** |
| B73 | Caps / joins / miter | FG; OP `strokeCap`, `strokeJoin`, `strokeMiterLimit`; PP `:round :square` | Not added | P8 | Vector-only. |
| B74 | Markers / arrowheads | FG; OP `ARROW_LINES`, `ARROW_EQUILATERAL`, `TRIANGLE_FILLED`, `CIRCLE_FILLED`, `DIAMOND_FILLED`; PP `:line-arrow :triangle-arrow :square-marker :circle-marker :diamond-marker`; TL/EX arrowheads | Not added | P8 "arrow caps" | **Schema.** |
| B75 | Stroke on text | FG | Not added (the Stroke section is hidden for text) | P9 "text strokes outside/inside" | |
| B76 | Variable-width stroke | FC `crates/pathops` ★ | Not added | not planned | |

### B.9 Effects

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B77 | Drop shadow / inner shadow (x, y, blur, spread, colour) | FG; OP; PP `shadow.cljs`; FC | **Added** | — | |
| B78 | Layer blur / background blur | FG; OP `LAYER_BLUR`, `BACKGROUND_BLUR`; PP `blur.cljs` (layer only) | **Added** | — | |
| B79 | Progressive blur | FG\*; OP `effects/blur-ramp.ts` | Not added | P9 | **Schema.** |
| B80 | Noise / texture | FG\*; OP `NoiseSettings.vue`, `TextureSettings.vue` | Not added | P9 | **Schema.** |
| B81 | Glass | FG\*; OP `GLASS` | Not added | P9 (SVG filters) | **Schema.** |
| B82 | Foreground blur | OP `FOREGROUND_BLUR` ★ | Not added | not planned | |
| B83 | Effect styles | FG | Not added | P4/P5 | |

### B.10 Typography

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B84 | Font family | all; SC one field for type style or font: font tokens first, then project fonts | **Partly.** Text field + local fonts (`queryLocalFonts`) as a datalist. No searchable list with live previews (PP, FC 380px picker). | — | |
| B85 | Weight / style; italic | FG; OP; PP variant select; SC weight field (step 100) + weight tokens | **Added** (weight select; italic in "…") | — | |
| B86 | Size | all; SC size in px / rem / em | **Added** | — | |
| B87 | Size presets menu | PP combobox; FC 10–128; ON `[12…96]`; SC (font-size tokens in the field's token list) | Not added (spec 17 asked for it) | — | |
| B88 | Line height / letter spacing | FG; OP; PP; FC; SC line height + tracking (em) | **Added** | — | |
| B89 | Paragraph spacing | FG (Basics); OP `paragraphSpacing`; FC | Not added | in the PLAN §2 model, no phase | **Schema.** |
| B90 | Paragraph indent, hanging quotes / lists | FG (Details); OP `paragraphIndent` | Not added | not planned | **Schema.** |
| B91 | Horizontal align (left / centre / right / justify) | all | **Added** | — | |
| B92 | **Vertical align** (top / middle / bottom) | FG; OP `textAlignVertical`; PP `align-top/middle/bottom`; FC | **Not added** | not planned | **Schema.** |
| B93 | Decoration underline / strike | FG; OP `DecorationSettings.vue`; PP | **Added** | — | |
| B94 | Underline style / thickness / offset / skip ink / colour | FG ★ | Not added | not planned | |
| B95 | Case upper / lower / title | FG; OP `textCase`; PP; SC Aa / AA only | **Added** | — | Small caps (FG) not added. |
| B96 | **Lists** (bulleted / numbered) | FG; OP `listStyle`; PP `list-bullets` | Not added | not planned | **Schema** (runs/paragraphs). |
| B97 | Truncate / max lines | FG; OP `textTruncation`, `maxLines` | **Added** | — | |
| B98 | Resizing auto width / auto height / fixed | FG (Layout section); OP `TextResizingControl.vue`; PP grow type | **Added** (in the "…" popover) | — | |
| B99 | Vertical trim (leading trim) | FG; OP `leadingTrim` | **Added** (`text-box`) | — | |
| B100 | Wrap style Auto / Balance / Pretty | FG (Basics) ★ | Not added | not planned | Easy: CSS `text-wrap`. **Schema.** |
| B101 | OpenType features (numbers, fractions, slashed zero…) | FG (Details); OP `FontFeaturesPopover.vue` | Not added | not planned | **Schema.** |
| B102 | Variable font axes | FG (Variable tab); OP `FontAxisField.vue`, `fontVariations` | Not added | not planned | **Schema.** |
| B103 | Text styles | FG; OP `shared-style/`; PP typography assets; SC type-style classes (`.text-body`): values locked while attached, **Detach** writes them onto the element | Not added | P4/P5 (tokens) | |
| B104 | Hyperlink | FG; OP `LinkField.vue`, `hyperlink` | **Partly.** `tag` can be `a`, and the schema has `attrs`. No link (href) field. | Proposed (PLAN §11: `attrs` for href) | |
| B105 | Text direction LTR / RTL | PP `direction-ltr/rtl`; OP | Not added | Non-goal (i18n) | |
| B106 | Per-range styling from the panel | FG; OP; PP | **Partly.** The schema has `TextRun`s; the panel styles the whole node. | — | |
| B107 | Missing-font warning | OP; PP `font-not-available` | Not added | Proposed lint "font not available" (PLAN §11) | |

### B.11 Other sections

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| B108 | **Selection colours** | FG\*; OP `SelectionColorsSection.vue`; PP `color_selection.cljs`; FC `selection_colors.rs` | **Not added** | not planned | No schema change. High value. |
| B109 | **Export settings** (PNG/JPG/SVG/PDF, scale, suffix) | FG; OP `ExportSection.vue`, `ExportScaleInput.vue`; PP `exports.cljs`; FC `export_panel.rs`; DP `LayerExportSection.tsx` | Not added | P6 (`exportSettings`) | **Schema.** |
| B110 | Component / instance / variant / props / slots | FG; OP `ComponentPropertiesSection`, `VariantAuthoringSection`, `SlotAuthoringSection`; PP `component.cljs`; FC `component_panel.rs` | Not added | P5 | **Schema.** |
| B111 | Prototype tab: interactions, flows, scroll behaviour | FG; OP (tab); PP `interactions.cljs`; FC `proto_panel.rs`; DP `InteractionsPanel.tsx` | Not added | **Non-goal** for links/player. Motion levels 0–4 later (PLAN §11.6, doc 09). | **Schema.** |
| B112 | Code / Dev / Inspect panel | FG Dev Mode; OP Code tab; FC `dev_mode.rs` | Not added | Proposed P3 (read-only) → after P4 (editable) | |
| B113 | Per-layer raw CSS field | doc 10 (Lunagraph); ON v1 CSS mapping; SC writes CSS directly (any valid CSS size typed into W/H) | **Partly.** The schema has `css`; there's no UI. | Proposed P3 | |
| B114 | HTML tag | CS ★ (`LayerSection`) | **Added** | — | |
| B115 | Image section: fit, alt text | FG (image fill scale modes); OP | **Added** | — | |
| B116 | Image adjustments (exposure, contrast, saturation, temperature, tint, highlights, shadows) | FG; OP (`exposure`, `contrast`, `temperature`…) | Not added | P9 | **Schema.** |
| B117 | Image crop | FG; OP `imageTransform` | Not added | P9 "non-destructive image crop" | **Schema.** |
| B118 | Text on path | FG\* (Figma Draw) ★ | Not added | not planned | Needs vectors. |
| B119 | Vector edit section | FC `vector_panel.rs`; OP | Not added | P8 | |
| B120 | Variables / modes | FG; OP `VariablesSection.vue`, `variable-modes/`; FC `variable_ui.rs`; DP `TokensPanel.tsx`; SC reads every CSS custom property in the app as tokens (`src/tokens.js`) | Not added | P4 | |
| B121 | Nothing selected → page: name, delete | FG; OP `PageSection.vue` | **Added** (`PageInspector`) | — | |
| B122 | Page / canvas background colour | FG; OP `PageSection` | Not added | not planned | **Schema** (page fill). |
| B123 | Export page / export all | FG; OP `ExportSection` | Not added | P6 | |
| B124 | Document colour profile | OP `DocumentSection.vue`, `ColorProfileDialog.vue` ★ | Not added | not planned | |
| B125 | Sticky / connector / spec / icon sections | OP `StickySection`, `ConnectorSection`, `SpecSection`, `IconSection` ★ | Not added | not planned | |
| B126 | SVG attributes | PP `svg_attrs.cljs` ★ | Not added | P8 | |
| B127 | Whiteboard styles (fill hachure, sloppiness, size S/M/L/XL, draw font, arrow kind) | TL `DefaultStylePanelContent.tsx`; EX `Actions.tsx` | Not added | rejected (doc 15: hand-drawn style) | |
| B128 | Reset per section (undo just this section's changes) | SC ★ (`Heading` `onReset`, `SECTION_PROPS` in `Scootch.jsx`) | Not added | not planned | No schema change. |
| B129 | Sections fold by themselves when the element doesn't use them (no fill, no border, plain block); folds remembered per browser | SC ★ (`useCollapsed`) | Not added (our sections are always open, on purpose: spec 17 §A) | not planned | |
| B130 | Each value's source shown by its colour: token (purple) / matches a token (amber, with a one-click "use the token") / rogue (no token) / custom / none (grey) | SC ★ (`system/TokenField.tsx` `TONE_TITLE`, `src/inspect.js` `status()`) | Not added | P4 (tokens + lint) | Needs `tokenBindings` (**schema**, planned). |
| B131 | Token list in every value field (search, keyboard, list or swatch grid, picker on top for colours) | SC (`TokenList` in `TokenField.tsx`); DP token chip; FG variables | Not added | P4 "token picker in panel" | |
| B132 | Box-model diagram (margin → padding → content size) | SC `system/Spacing.tsx` `BoxModel`; browser devtools; Webflow | Not added (we have padding fields, and no margin concept) | not planned | Margins would need **schema**. |
| B133 | Developer-defined control sections (`useControls`: number, switch, colour, text, choice, nested group, button) | SC `src/controls.js`, `ControlSections`; DialKit (doc 11) | Not added | Motion phase (DialKit panel from `params`, PLAN §11.6) | |

---

## C. Other panels and behaviour

| # | Item | Which sources have it | canvas-studio status | Planned phase | Notes |
|---|---|---|---|---|---|
| C1 | Layers tree: rename, hide/lock, drag reorder/reparent, keyboard, virtualised | FG; OP; PP; FC; GR; DP | **Added** (`LayersPanel.tsx`; F2, Ctrl+arrows, Ctrl+Shift+H/L) | — | |
| C2 | Eye/lock sweep, 600ms auto-expand, descendant tint, name fade | FC; GR `drag-toggle.ts`; PP; OP | **Added** | — | |
| C3 | Layer thumbnails | GR (36×24) ★ | Not added | not planned | |
| C4 | Layer search / filter | FG; DP `FindBar.tsx`, `CanvasSearchModal.tsx` | Not added | not planned | |
| C5 | Sticky top-level row while scrolling | OP ★ | Not added | not planned | |
| C6 | Collapse all layers | FG (Alt+L); GR (Alt-click header) | Not added | not planned | |
| C7 | **Pages** list: add, select, rename, delete | FG; OP; PP; DP `PagesPanel.tsx` | **Partly.** Add, select, rename and delete work (Navigator, PageInspector). Missing: drag to reorder pages, duplicate page. | — | |
| C8 | **Context menu** (cut/copy/paste here, z-order, group, show/hide, lock, delete) | FG; TL `ContextMenu/*`; EX `ContextMenu`; DP `ElementContextMenu.tsx`, `FrameContextMenu.tsx` | **Not added** | not planned (DESIGN §9.11 specifies it; doc 15 #13) | No schema change. High value. |
| C9 | Z-order commands (bring forward / to front, send backward / to back) | FG (Ctrl+] / [); TL; EX; PP | **Partly.** Ctrl+↑/↓ in the Layers panel only; no canvas commands in `shortcuts.ts`. | not planned | |
| C10 | Group / ungroup (Ctrl+G), frame selection (Ctrl+Alt+G) | FG; OP; PP; TL; EX | Not added | not planned | Group needs **schema**. Frame selection doesn't. |
| C11 | Alt-drag duplicate | FG; EX | Not added | P2 Deferred | |
| C12 | Copy / paste / duplicate / plain paste / smart duplicate | FG; TL; EX | **Added** | — | |
| C13 | Paste HTML as layers | — | Not added | P3 (codec parser) | |
| C14 | Copy/paste properties (Ctrl+Alt+C/V) | FG | Not added | not planned | |
| C15 | Snapping + smart guides, equal gaps, Alt measurements | FG; OP `snap.ts`; DP `SnapGuides.tsx`, `MeasureOverlay.tsx`; TL; SC on-page spacing bands snap to space tokens (see C31) | **Added** (P2c) | — | |
| C16 | **Rulers** + draggable guides | FG (Shift+R); DP `Rulers.tsx`; OP `guides`; SC `src/Rulers.jsx` (⇧R; guides snap to the selection's edges and centre; double-click the corner clears all) | Not added | not planned | **Schema** (guides). |
| C17 | Pixel grid / pixel preview | FG; DP `PixelGrid.tsx` | Not added (commits round to the pixel grid) | not planned | |
| C18 | Assets / components panel | FG; FC `assets_panel.rs`; DP `ComponentsPanel.tsx`, `LibrarySection.tsx` | Not added | P5 "assets panel" | |
| C19 | Local styles / tokens panel | FG; DP `TokensPanel.tsx`; OP `VariablesSection` | Not added | P4 ("token picker in panel") | |
| C20 | Comments | FG; DP `CommentsPanel.tsx`; FC `figcraft://comments`; SC notes (`src/Notes.jsx`) saved to `.notes/notes.json` | Not added | **Non-goal** | |
| C21 | Version history | FG; FC `panels/versions.rs`; DP `FrameHistoryModal.tsx` | Not added (undo history only) | Backlog "version-history UI" | |
| C22 | Plugins / widgets | FG; PP | Not added | **Non-goal** | |
| C23 | Command palette / quick actions | FG (Ctrl+/); DP `CommandPalette.tsx` | Not added | not planned | Build it on `COMMANDS`. |
| C24 | Shortcuts sheet with filter | TL; EX `HelpDialog` | **Added** (`ShortcutsDialog`, with a filter) | — | |
| C25 | Prototype / present mode | FG; DP `PrototypePlayer.tsx`, `PresentMode.tsx`; PP viewer | Not added | Non-goal (player); motion preview window later (doc 09) | |
| C26 | Multiplayer cursors / presence | FG; DP `Cursors.tsx`, `LivePresence.tsx` | Not added | Non-goal (agent presence: P3) | |
| C27 | Export dialog | FG; DP `ExportModal.tsx`, `FrameExportModal.tsx` | Not added | P6 | |
| C28 | Offline / read-only state | — | **Added** (`ReadOnly`, status dot) | — | |
| C29 | Lint panel / badges | FC design audit; OP lint; SC token / matches / rogue colour on each value (a live, per-value lint) | Not added | P4 | |
| C30 | AI / agent chat inside the editor | FG (Actions → AI); DP `AgentChat.tsx`, `PromptBar.tsx`; OP AI tools; SC notes → agent ("sc") + MCP server `list_notes` / `resolve_note` / `reply_to_note` (`server/mcp.js`) | Not added | P10 "in-canvas agent box" | |
| C31 | **On-canvas spacing bands**: drag a margin, padding or gap band to change it, snapped to the space tokens (⌘/Ctrl = free px, Alt = opposite side too, Shift = all four, double-click = clear) | SC ★ (`Boxes` in `Scootch.jsx`, `SpacingScrub` in `system/Spacing.tsx`); FG (padding/gap handles on auto-layout frames) | Not added | not planned | No schema change. High value. |
| C32 | List of every change, grouped per element, copyable as text | SC (`ChangesList`, Copy) | Not added (undo history labels only) | not planned | |
| C33 | Light / dark panel theme | SC (Auto / Light / Dark, ⇧T) | Not added | **Non-goal** (PLAN decision 5: dark only) | |
| C34 | Breakpoint-aware notes (each note records its window width and breakpoint) | SC ★ (`src/breakpoint.js`) | Not added | not planned | |

---

## Scootch inspector panel

Scootch ([saniaio/scootch](https://github.com/saniaio/scootch), MIT, `a09756b`) is a dev-only inspector for a live React page. You click an element, and its panel edits that element's CSS. The edits are recorded as notes that an agent applies to the code (`.notes/notes.json`, an MCP server). It has no canvas tools. Its panel, though, is the most token-aware one in this set. Links below are relative to `https://github.com/saniaio/scootch/blob/main/`.

### Anatomy

| Part | Value / behaviour | Source |
|---|---|---|
| Panel | **344px** wide (`--sc-size-344`), radius 12, floating at the top right. Docked (⇧D) it is full height beside the page and resizable from its left edge. A layout option puts a bottom bar with the panel opening only for a selection. | `src/scootch.css` `.sc-panel`, `Scootch.jsx` `DockHandle` |
| Bar | Three groups with a short line between each: panels (List · Inspect ⇧V · Draw ⇧P) · views (Rulers ⇧R · Dock ⇧D) · Settings ⇧, and Close (Esc) | `Scootch.jsx` `PanelBar`, `README.md` |
| Element header | One row: the element's name (the React components it sits in as the tooltip), then **Select parent** (↑) and **Deselect** (×) | `Scootch.jsx` `ElementHead` |
| Section order | **Spacing** (box model, then W/H and limits) → **Display** (block/flex/grid/none, layout) → **Type** (only when the element has its own text) → **Fill** → **Border** → custom `useControls` sections → comment box → footer (Copy · Send · Reset · View all) | `Scootch.jsx` `ElementSections`, `ControlSections`, `PanelFoot` |
| Section | 12px padding on every side, **4px between rows**, 1px `--sc-grey-8` line between sections | `scootch.css` `.sc-section`, `.sc-scroll > .sc-section` |
| Section heading | 24px row (32px with 8px below it when open), 12/16 medium, primary colour. **The whole row folds the section**; a chevron on the right; a **Reset** button appears before the chevron once the section has changes | `Scootch.jsx` `Heading`; `scootch.css` `.sc-heading` |
| Folding | A section the element doesn't use (no margin or padding, no fill, no border, a plain block) starts folded *for that element*. Other folds are remembered per browser. Display opens or folds by the element alone, so a saved fold never hides a layout you came to see. | `useCollapsed` |
| Labels | **No visible labels.** Every field carries a 14px icon (Lucide) or letters (`W`, `H`, `Min W`) inside it. The tooltip gives the name and the declared CSS ("Width: 50% (412px)"). The section heading names colour fields, so those have no label. | `TokenField`, `SizeField`, `ColourField` |
| Values | Shown in px, or **as written** when it isn't a plain length (`100%`, `fit-content`), greyed when nobody set it (computed). A token-bound value shows the **token's name**. Type size and line height switch between px / rem / em, per field or globally in Settings. | `SizeField`, `UnitField`, `Settings.jsx` |
| Token tone | Each value is coloured by where it stands: **token** (purple `#7c3aed` / dark `#b083ff`), **matches** (amber `#b45309` / `#fbbf24`: a raw value equal to a token, with a link button that swaps in the token in one click), **rogue** (text colour: no token for it), **custom**, **none** (grey). Tokens are read from the app's own CSS custom properties, by prefix. | `system/TokenField.tsx` `TONE_TITLE`, `src/inspect.js` `status()`, `src/tokens.js` |
| Token list | Opened from each field: search box, arrow keys, Enter; at least 160px wide; flips above when there's no room; colour fields add a picker on top and a **list ↔ swatch-grid** toggle | `TokenField.tsx` `TokenList` |
| Controls (heights) | `--sc-size-control-regular` **32px**, `-m` 28px, `-s` 24px | `scootch.css` |
| Row grids | Pair `1fr 1fr`, gap 4. **Size row `1fr 1fr 28px`**: the last lane holds the + for min/max and stays reserved (`sc-size-end`) on the other rows, so fields line up. Flex row `2fr 1fr 1fr` (direction segmented · reverse · wrap). "Beside" layout: anchor grid or side picker on the left, a stack of rows on the right. Gaps share a row as equal columns. | `scootch.css` `.sc-pair`, `.sc-size-row`, `.sc-quarters`, `.sc-beside`, `.sc-stack`, `.sc-gaps` |
| Alignment | The 3×3 `AnchorGrid` sets justify + align together. When spreading (between / around), the spread axis is drawn filled and only the other axis is a choice. A reversed direction flips the grid so the dot shows where the children really are. In grid mode it sets `justify-items` / `align-items`. **Spread** is Packed / Between / Around; start, centre and end are the grid's job. | `Scootch.jsx` `DisplaySection`, `system/AnchorGrid.tsx` |
| Type | One field for **type style or font** (type-style classes first, then font tokens, then project fonts) · Weight (step 100, weight tokens) · Size + Line height · Case (Aa / AA) + Tracking (em) · Colour. While a type style is attached, its values are **locked**; **Detach** writes them onto the element and removes the class. | `TypeSection` |
| Border | `SidePicker` (all or one side) beside: style segmented (none / solid / dashed / dotted) · colour · width + radius. Radius takes `8, 8, 0, 0` for mixed corners. Choosing a style where there's no line gives it the 1px border-width token. | `BorderSection`, `system/SidePicker.tsx` |
| On the page | Margin, padding and gap **bands** around the selection. Drag one to change it, **snapped to the space tokens**. ⌘/Ctrl scrubs any px, Alt moves the opposite side too, Shift moves all four, double-click clears. | `Scootch.jsx` `Boxes`, `system/Spacing.tsx` `SpacingScrub` |
| Built on | **Base UI**: Button, Popover and Slider (colour picker), Menu, NumberField, ScrollArea, ToggleGroup + Toggle (segmented), Select, Slider, Switch, Field (textarea), Tooltip. Parts adapted from Toolcraft, Fluid Functionalism and DialKit (all MIT). | `src/system/*.tsx` imports, `README.md` Licence |

### What canvas-studio could take (ranked)

1. **On-canvas padding and gap bands (C31).** Drag a band to change padding or gap, double-click to clear, Alt for the opposite side, Shift for all four. No schema change: `layout.padding` and `layout.gap` exist. Fits P2 polish. Snapping to space tokens comes with P4.
2. **Token tone on every value + a token list in every field (B130, B131).** This is the P4 token picker. Our chrome is monochrome (DESIGN §3), so show the state without hue: the token's **name** in place of the number (as Scootch does), a small token glyph, and a muted marker for "matches a token" with a one-click swap. The "matches" state is a ready-made lint fix ("use the token").
3. **Reset per section (B128).** One button in the section header, shown only once something in the section changed since the layer was selected. It costs one op per section. Cheap and discoverable.
4. **Type the CSS you mean into W/H** (`50%`, `fit-content`, `auto`). Map them to Fixed / Hug / Fill where they fit, else to the `css` escape hatch. Show the written value with the computed px in the tooltip.
5. **Type-style lock + Detach** (B103). This is the model for P4/P5 text styles: bound values are read-only until you detach, and detaching writes the values in place so nothing moves.
6. **Lane-reserving rows.** We already have the trailing 28px lane (spec 17 §A). Scootch confirms the pattern (`1fr 1fr 28px`, with the lane kept empty on rows without an action).
7. **Rulers with guides that snap to the selection** (C16, A49), if rulers are ever adopted.
8. **"Select parent" in the header** (B3). One icon button beside the name.

**Don't take:**
- Auto-folding sections (we keep sections always open, as Figma UI3 does).
- The purple and amber tones as hues (monochrome rule).
- The light theme (dark only).
- 32px controls (ours are 28px).
- Hiding every label (our captions go on top).

---

## D. Most impactful items we haven't added (ranked)

1. **Align and distribute** (B6, B7). Six align buttons at the top of Position, plus distribute in a menu or on Alt. No schema change. Fits now, as P2 polish (doc 14 #7 already specifies it).
2. **Canvas context menu + z-order commands** (C8, C9). No schema change. P2 polish. DESIGN §9.11 and doc 15 #13 already spec the content.
3. **Selection colours** (B108). No schema change. P2 polish now. Later it becomes the place to bind tokens (P4).
4. **On-canvas padding / gap bands** (C31, Scootch). No schema change. P2 polish. Snapping to space tokens comes in P4.
5. **Flip H / V** (B13). **Schema** (`flipX`, `flipY`, already in the PLAN §2 model). Listed as P2 Open.
6. **Text vertical align + paragraph spacing + lists** (B92, B89, B96). **Schema** (Font / text props). Fits P2 text polish. Lists are the larger job, because they need paragraph-level runs.
7. **Ignore-auto-layout toggle** (B16). No schema change: `position` exists. P2.
8. **Frame size presets** (B22). No schema change. P2 polish.
9. **Image as a fill on any shape** (B59). **Schema** (`ImagePaint`). Unlocks the Figma "place image into shape" flow (A17). Fits P2 or P9.
10. **Line, arrow, polygon, star + pen** (A9–A12, A18). **Schema** (vector node). P8. Lines and arrows are the most asked-for of these.
11. **Group / Frame selection** (C10). "Frame selection" needs no schema change and can come now. Group needs a **schema** node type (not planned; Figma users expect it).
12. **Command palette** (A34, C23). No schema change. Small UI on top of `COMMANDS`. Not planned; it fits P2 or P3, since agents and humans share commands.
13. **Export settings + slice** (B109, A6). **Schema** (`exportSettings`). P6.
14. **Mask, progressive blur, noise, glass, image adjustments** (B55, B79–B81, B116). **Schema.** P9.
15. **Rulers and guides, layout grids** (C16, B47). **Schema.** Not planned. Worth deciding on before P5 (Design System Studio grids).
16. **Token tone + token list per field, section reset** (B130, B131, B128; Scootch). Token binding is P4 and needs `tokenBindings` (**schema**, already planned). Section reset needs no schema change and can come now.

**Not worth adding (PLAN non-goals or doc 15 rejections):** comments, plugins, prototype player, multiplayer, raster brushes, laser, eraser, sticky notes, embeds, hand-drawn styles, numeric tool keys, mobile toolbar.
