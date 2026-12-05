# 20 — Rulers, guides, layout grids, layer search

Status: research, 2026-12-05. Scope: four features specified closely enough to build. The rule is never to invent a control: every behaviour below cites the file it is ported from. Where only Figma memory backs a rule, it is marked **(Figma, unverified)** and must be checked in Figma desktop before it ships.

Sources (read raw, nothing cloned):

| Short name | File | Licence |
|---|---|---|
| OP-rulers | open-pencil `packages/core/src/canvas/rulers.ts` | MIT |
| OP-const | open-pencil `packages/core/src/constants.ts` (RULER_*, SNAP_*) | MIT |
| OP-gdraw | open-pencil `packages/core/src/canvas/guides/draw.ts` | MIT |
| OP-ghit | open-pencil `packages/core/src/canvas/guides/hit-test.ts`, `geometry.ts`, `types.ts`, `redlines.ts` | MIT |
| OP-gmodel | open-pencil `packages/scene-graph/src/guides.ts` (`CanvasGuide`, `guideLineInWorld`) | MIT |
| OP-gedit | open-pencil `packages/core/src/editor/guides.ts` (add / move / remove / transferGuide) | MIT |
| OP-snapx | open-pencil `packages/vue/src/shared/input/snap/explicit-targets.ts` | MIT |
| OP-lgeom | open-pencil `packages/scene-graph/src/layout/guides.ts` (`layoutGuideSections`, `layoutGuideLines`) | MIT |
| OP-lgdraw | open-pencil `packages/core/src/canvas/layout-grids.ts` | MIT |
| OP-lgpanel | open-pencil `src/components/properties/layout/guides/LayoutGridSection.vue` | MIT |
| OP-e2e | open-pencil `tests/e2e/snap/guides.spec.ts` | MIT |
| PP-rulers | Penpot `frontend/src/app/main/ui/workspace/viewport/rulers.cljs` | MPL-2.0 |
| PP-guides | Penpot `frontend/.../viewport/guides.cljs` | MPL-2.0 |
| PP-gdata | Penpot `frontend/src/app/main/data/workspace/guides.cljs` | MPL-2.0 |
| PP-page | Penpot `common/src/app/common/types/page.cljc` (`schema:guide`) | MPL-2.0 |
| PP-grid | Penpot `common/src/app/common/types/grid.cljc` (schema + defaults) | MPL-2.0 |
| PP-ggeom | Penpot `common/src/app/common/geom/grid.cljc` (`grid-areas`, `grid-snap-points`) | MPL-2.0 |
| PP-fgview | Penpot `frontend/.../viewport/frame_grid.cljs` | MPL-2.0 |
| PP-fgmenu | Penpot `frontend/.../sidebar/options/menus/frame_grid.cljs` | MPL-2.0 |
| PP-layers | Penpot `frontend/src/app/main/ui/workspace/sidebar/layers.cljs` (search + filters) | MPL-2.0 |
| EX-search | Excalidraw `packages/excalidraw/components/SearchMenu.tsx` | MIT |
| FG-grids | help.figma.com "Create layout grids with grids, columns and rows" (fetched 2026-12-05) | docs |

open-pencil is the closest port in every case: it is TypeScript, models Figma, and its comments say which rules were measured against Figma. Penpot fills gaps such as delete-by-dropping-on-the-ruler, the inline position edit and layer filters. Excalidraw supplies the search keyboard. **open-pencil has no layer search**: there is nothing in `LayersPanel.vue` or `LayerTree/*`.

Code we fit into: `apps/editor/src/canvas/overlay.ts` (draws everything in screen space; `SELECTION = '#0d99ff'`), `Canvas.tsx` (gestures; `snapRect(moving, d.targets, threshold, lines)`; `m.ctrl` bypasses snap), `gestures.ts` `snapTargets()` (siblings, parent box, parent padding, tiers 1/2/5), `packages/geometry/src/snap.ts` (`SnapTarget {rect, tier}`, `Guide {axis,pos,from,to,marks}`, `SNAP_THRESHOLD_PX = 6`), `ui/layers/LayersPanel.tsx` + `tree.ts` (`flattenTree`, ROW_HEIGHT 28, virtualized), `packages/schema/src/node.ts` (`NodeProps`; editor-only props such as `constraints` already live there and the codec ignores them), `ui/shortcuts.ts`.

> **Naming clash.** `packages/geometry` already exports `Guide`, which means a *snap* guide line. In this doc, persistent guides are `RulerGuide` (schema) and the snap-line type is left alone.

---

## 1. Rulers (Shift+R)

### 1.1 Behaviour

| Rule | Value | Source |
|---|---|---|
| Toggle | `Shift+R` (View); a UI preference, not undoable | Figma (in `docs/research/02` shortcut list); OP view commands |
| Thickness | **20px** (Penpot uses 22) | OP-const `RULER_SIZE = 20`; PP-rulers `ruler-area-size 22` |
| Placement | Overlaid on the top and left edges of the viewport. The canvas does **not** shrink. A 20×20 corner square covers the crossing | OP-rulers `drawRulers` (3 rects); PP-rulers `viewport-frame*` |
| Major step | `raw = 100 / zoom`; `mag = 10^floor(log10 raw)`; `n = raw/mag` → `n≤1: mag`, `≤2: 2·mag`, `≤5: 5·mag`, else `10·mag` (1-2-5 series, majors about 100 screen px apart) | OP-rulers `rulerStep`, OP-const `RULER_TARGET_PIXEL_SPACING = 100`. (Penpot instead uses a fixed table, `calculate-step-size`: 50 at 1–2×, 100 at 0.5–1×, … 1 at >25×) |
| Minor ticks | `step / 5`. Major tick is 50% of the ruler (10px), minor 25% (5px), drawn from the inner edge. A tick counts as major when `abs(v % step) < 0.01` | OP-rulers `minorStep`; OP-const `RULER_MAJOR_TICK 0.5`, `RULER_MINOR_TICK 0.25`, `RULER_MAJOR_TOLERANCE` |
| Labels | Only on majors, `Math.round(v)`. Top ruler: at `x + 2`, baseline `0.65 × 20 = 13px`. Left ruler: rotated −90° | OP-rulers `drawHorizontalRulerTicks`, `rulerLabel`, `RULER_TEXT_BASELINE` |
| Clipping | Each ruler clips its ticks to exclude the corner square | OP-rulers `clipRect(LTRB(R,0,vw,R))` |
| Origin | Page (0,0). When the whole selection is inside one top-level frame, both rulers count from that frame's top-left, so the numbers match the inspector X/Y | PP-rulers `offset-x/-y` ("show the position relative to the frame"); OP-rulers `origin` ("as the Design panel's X and Y do") |
| Selection extent | A band across the selection's axis-aligned world bounds (rotated layers included) in selection colour at **30%** alpha on both rulers | OP-rulers `getSelectionScreenBounds`, `RULER_HIGHLIGHT_ALPHA 0.3`; PP-rulers `selection-area-opacity 0.3` |
| Edge badges | Two badges per ruler at the band's ends: height 14, padding 3, radius 2, selection-blue fill, white text, value rounded to 3 decimals (`8000.375`). If they overlap they part evenly with a 2px gap. Major labels within **30px** of a badge are skipped | OP-rulers `drawEdgeBadges`, `separatedBadgeCenters`, `rulerEdgeLabel`; OP-const `RULER_BADGE_*` |
| Guide position on ruler | The hovered or selected guide, or the one being dragged, prints its position on its ruler | OP-rulers `drawGuideRulerPositions` |
| Units | px only; the same number as the inspector, no unit suffix | OP-rulers, PP-rulers (no unit) |
| Pointer | Rulers are where guide drags start (§2). Cursor `default` on the rulers; the press never reaches canvas gestures | PP-guides `new-guide-area*` |

### 1.2 UI anatomy (our tokens)

| Part | Token / value |
|---|---|
| Ruler fill + corner square | `--surface-1` `#171717` (docked-panel material; open-pencil's 0.14 grey ≈ `#242424`) |
| Inner edge | 1px `--hairline` on the canvas side of each ruler |
| Ticks | 1px `--fg-faint` `#525252` (decorative; open-pencil 0.4 ≈ `#666`) |
| Labels | 11/500 Inter, tabular nums, `--fg-muted` `#a3a3a3` (DESIGN §3.3 does not allow `--fg-icon` for text under 12px) |
| Selection band | `#0D99FF` at 30% (selection family) |
| Edge badges | the §10 position chip, shrunk: `#0D99FF` bg, `#fff` 11/500 text, h 14, pad 3, radius 2 |
| Guide label on ruler | `--fg` text. When the guide is selected or dragged it gets the chip treatment |

Drawn in `overlay.ts` as `drawRulers(ctx, size, camera, state.rulers)`, called **last**, so frame titles and handles slide under it. Add to `OverlayState`: `rulers: { on: boolean; origin: Vec; selection: Rect | null; guideLabel: {axis, pos, screen} | null }`.

### 1.3 Keyboard and undo
`Shift+R` toggles. Free in `shortcuts.ts` (only bare `KeyR` = rectangle and `Mod+KeyR` are taken). The setting lives in `useUi` and persists per project in localStorage. It is not a document change and has no undo entry.

---

## 2. Guides (ruler guides)

### 2.1 Behaviour

| Rule | Value | Source |
|---|---|---|
| Owners | The **page**, or a **top-level frame**. Frame guides are stored relative to the frame, so they move, copy and delete with it | OP-gmodel / OP-gedit (owner CANVAS \| FRAME, position in owner axes); PP-gdata `move-frame-guides`, `remove-frame-guides` (Penpot stores absolute positions and patches them; we avoid that) |
| Top-level only | Guides draw only on root frames that are not rotated | PP-guides `guide*`: `(cfh/root-frame? frame)` and `(not (ctst/rotated-frame? frame))`. open-pencil allows any frame; we follow Penpot because our iframes are top-level frames |
| Create | Press on the top ruler and drag down → horizontal guide (`axis 'y'`); press on the left ruler and drag right → vertical guide (`axis 'x'`). A 3px drag threshold applies | PP-guides `new-guide-area*`, `guide-drag-threshold 3`; OP-gedit `addGuide` |
| Owner on drop | The top-level frame under the pointer at release, else the page. Dragging an existing guide onto another frame transfers it (one undo step) | PP-guides `get-hover-frame` → `:new-frame-id`; OP-gedit `transferGuide` ("Move guide to frame") |
| Drag maths | `pos = start + (pointer − pressPoint) / zoom`, rounded to whole px when pixel snapping is on | PP-guides `compute-guide-drag-position` |
| Drag preview | The line is drawn as selected. A frame guide's line spans its frame, and while dragging it gets a **dashed** extension across the viewport (dash 3 on, 4 off) | OP-gdraw `drawGuide(..., preview)`, `GUIDE_DASH [3,4]` |
| Position readout | The value shows on the ruler at the guide during the drag (and on hover or selection), relative to the owner frame | OP-rulers `drawGuideRulerLabel`; PP-guides `guide-pill*` (34×20, r4) with `frame-offset` |
| Hover / hit | Hit within **5 screen px** of the line segment. Cursor `col-resize` for x guides, `row-resize` for y guides | OP-ghit `hitTestGuides(tolerance = 5)`; PP-guides `guide-active-area 16` (±8) |
| Move | Drag a hovered guide. Same maths and transfer rules as Create | PP-guides `use-guide`; OP-gedit `moveGuide` |
| Delete | (a) Release with the pointer back on a ruler or outside the viewport. (b) Click to select, then `Delete`/`Backspace`. (c) Context menu "Delete guide" | PP-guides `on-guide-change`: `guide-inside-vbox?` false → `remove-guide`; PP-guides comment "Del / Backspace … remove the hovered guide"; OP `GuideOverlayState.selected`; PP-guides `on-guide-context-menu` |
| Select | Click selects one guide. Selecting a guide clears the layer selection, and Escape deselects | OP-ghit `types.ts` `selected`; OP-gdraw `SELECTED_GUIDE_COLOR` |
| Edit value | Double-click a guide → a number input on the ruler at the guide, pre-selected. Enter commits (owner-relative), Escape cancels, blur commits | PP-guides `guide*` `on-double-click`, `accept-editing`, `cancel-editing` |
| Frame guide outside its frame | Hidden (kept in data) after the frame shrinks past it | PP-guides `frame-guide-outside?` → opacity 0 |
| Pixel rounding | Positions are whole px unless pixel snapping is off | PP-guides `snap-pixel?` → `mth/round` |
| Snapping while dragging a guide | Penpot and open-pencil (in the files read) do **not** snap guides to layers. **Not ported.** Figma does snap guides to layer edges and centres **(Figma, unverified)**. Add it later with our `snapRect` lines if confirmed | — |
| Shift while dragging a guide | No reference behaviour found. **No Shift modifier ships** until verified in Figma | — |
| Redline (Alt) | When a guide is hovered or selected, Alt shows the distance from the guide to the nearest layer edge inside the frame, or to the frame edge when the guide is outside it | OP-ghit `redlines.ts` `computeGuideRedline` (phase 2) |
| Lock | None in Penpot or open-pencil; Figma has no per-guide lock **(Figma, unverified)**. Not built | — |
| Colour | Penpot keeps a per-guide `:color`; Figma and open-pencil do not. **Not ported** (keeps the overlay hue-free) | PP-page `schema:guide :color` |
| Visibility | Guides stay visible when rulers are hidden. They hide with **Shift+G** "Layout guides" together with layout grids **(Figma UI3 behaviour, verify)**. Hidden guides still snap | FG-grids: "Shift G toggles all layout guides … Hidden guides still function" |
| Focus mode | Not applicable now. Penpot shows only free guides plus guides of focused boards | PP-guides `guide-visible-in-focus?` |

### 2.2 Snapping layers to guides

| Rule | Value | Source |
|---|---|---|
| Page guides | Snap every layer being moved or resized on that page, as a line spanning −1e6…1e6 | OP-snapx `pageGuideTargets` |
| Frame guides | Snap only layers whose **parent is that frame** ("which snap the layers in it alone (Figma, live)") | OP-snapx `frameGuideTargets` |
| Layout grid lines | Snap layers inside the frame to each column/row start and end, and to each grid line | OP-snapx `layoutGuideTargets`; PP-ggeom `grid-snap-points` |
| Ctrl | Bypasses all snapping (existing FEEL rule) | OP-e2e "Control bypasses object and pixel snapping"; `Canvas.tsx` `m.ctrl ? null` |
| Threshold | Our existing 6 screen px ÷ zoom (open-pencil uses 5) | `snap.ts` `SNAP_THRESHOLD_PX`; OP-const `SNAP_THRESHOLD_SCREEN_PX` |

**Change to `packages/geometry/src/snap.ts`:** today a target is a rect. Add a line target and a tier:

```ts
export type SnapTier = 0 | 1 | 2 | 3 | 5        // 0 = explicit guide / layout-grid line
export type SnapTarget =
  | { rect: Rect; tier: SnapTier }
  | { line: { axis: 'x' | 'y'; pos: number; from: number; to: number }; tier: 0 }
```

`axisCandidates` treats a line target as one candidate position on its axis, and as `{from,to}` for the guide extent. Tier 0 wins ties, because explicit guides are the user's intent. That tiering is our call, since open-pencil merges explicit targets into its own resolver (`snap/resolve.ts`, not read). `gestures.ts snapTargets()` appends page guides, guides of the parent frame when the parent is top-level, and layout-grid lines of the parent frame, all converted to world space (frame guides: `frame.x + offset`).

### 2.3 Schema proposal (`packages/schema/src/node.ts`)

Figma plugin API shape (`guides: Guide[]` on `PageNode` and `FrameNode`, `Guide = {axis: 'X'|'Y', offset}`) plus a stable id (open-pencil `CanvasGuide.id`), so hover, selection and transfer survive undo.

```ts
/** A ruler guide. `offset` is world px on a page, px from the frame's top-left on a frame (Figma Guide.offset). */
export const RulerGuide = z.strictObject({
  id: z.string().regex(/^[a-z0-9]{1,16}$/),
  /** 'x' = vertical line at x = offset; 'y' = horizontal line (open-pencil / Penpot axis). */
  axis: z.enum(['x', 'y']),
  offset: coord,                       // ±1,000,000
})
export type RulerGuide = z.infer<typeof RulerGuide>
export const MAX_GUIDES = 256

// in NodeProps:
guides: z.array(RulerGuide).max(MAX_GUIDES)
  .refine((g) => new Set(g.map((x) => x.id)).size === g.length, 'guide ids must be unique'),
```

Owner rule (validated where `ALLOWED_CHILDREN` is enforced): `guides` is allowed only on `type === 'page'` and on frames whose parent is a page. A frame moved inside another frame keeps its guides in data but they are not drawn, matching Penpot's root-frame check. Placing guides on the page as a node prop works because a page is a `CanvasNode` with `NodeProps.partial()`. No new top-level document field is needed, and the existing `update` op carries it. The codec ignores the prop (like `constraints`, it is editor-only and never CSS). Add a codec test.

### 2.4 UI anatomy (our tokens)

Guides must read on any design, and the only hue allowed is the selection blue. open-pencil's red (`GUIDE_COLOR 0.85,0.29,0.2 @0.78`) and Penpot's `new-danger` red are therefore mapped as follows:

| State | Drawing | Source of the state |
|---|---|---|
| Idle | 1px `#ffffff` at 70% over a 1px `rgb(0 0 0 / 40%)` line offset by 1px (reads on white and black, and stays visually lighter than the 1-over-3 snap guides) | PP-guides `guide-opacity 0.7` |
| Hovered | the same at 100% | PP-guides `guide-opacity-hover 1`; OP-gdraw `HOVERED_GUIDE_COLOR` |
| Selected / dragging | 1px `#0D99FF` (selection family) | OP-gdraw `SELECTED_GUIDE_COLOR` (blue) |
| Drag extension | the same, dashed `[3,4]`, across the viewport | OP-gdraw |
| Position readout | §10 chip (`#0D99FF`, white 11/500, r4) on the ruler | PP-guides pill; OP-rulers |
| Inline edit | a 34×20 input on the ruler: `--surface-2`, `--fg` 11/500 tabular, r4, focus ring `--focus` | PP-guides `guide-pill*` editing |

**Open decision for the user:** idle guides in white with a halo (above) or in selection blue at 50%. Figma uses red, which our design rules forbid.

### 2.5 Keyboard

| Key | Action | Source |
|---|---|---|
| Drag from ruler | create | Penpot / open-pencil |
| `Delete` / `Backspace` | delete the selected (or hovered) guide; takes precedence over the layer delete only while a guide is selected | PP-guides comment on `dw/delete-selected` |
| `Escape` | deselect guide; cancel an inline edit; cancel a drag in progress (restore) | PP-guides `cancel-editing`; our gesture convention |
| `Ctrl` during a layer drag | no snapping to guides | OP-e2e |
| `Shift+G` | hide/show guides + layout grids | FG-grids |
| Alt (hovering guide) | redline distances (phase 2) | OP redlines |

### 2.6 Undo
Every guide gesture is **one transaction**:
- create: one `update` op on the owner's `guides`;
- move: one `update`;
- delete: one `update`;
- transfer: two `update` ops (remove from A, add to B) in one tx;
- inline edit: one `update`.

During a drag, use `store.setPreview([...])` exactly like the layer gestures. Escape or a lost capture drops the preview. Labels follow OP-gedit: "Add guide" / "Move guide" / "Remove guide" / "Move guide to frame". Guide selection is UI state, not undoable. Deleting, duplicating or copying a frame carries its guides automatically because they are props.

---

## 3. Layout grids (Figma "Layout guide")

### 3.1 Behaviour

| Rule | Value | Source |
|---|---|---|
| Patterns | `grid` (uniform squares), `columns`, `rows` | FG-grids; OP-lgeom `layoutGridPattern`; PP-grid `:square :column :row` |
| Owners | Frames only (any depth; Figma: "Guides won't appear if … the layer isn't a frame, or … rotation isn't 0º") | FG-grids troubleshooting; OP-lgdraw `GRID_CONTAINER_TYPES`; PP-fgview skips `rotated-frame?` |
| Several per frame | Yes; the panel lists the **newest first** | FG-grids "multiple layout guides"; OP-lgpanel `rows … .reverse()` |
| New grid default | `grid`, size **10**, colour **#FF0000**, opacity **10%** | FG-grids ("uniform grid applied by default", "#FF0000", "10%"); OP-lgpanel `defaultGrid()` |
| Switch to columns/rows | count **5**, gutter **20**, offset **0**, alignment kept (`stretch` by default) | OP-lgpanel `DEFAULT_COUNT = 5` ("Figma's count"), `changePattern` |
| Switch to grid | size = previous size or 10 | OP-lgpanel `changePattern` |
| Column alignment | Left · Center · Right · Stretch; rows: Top · Center · Bottom · Stretch | FG-grids; OP-lgpanel `alignmentOptions` |
| Stretch | width/height field disabled and shows "Auto"; `offset` acts as **Margin**; gutter applies | FG-grids ("Width/height is disabled … Margin (stretch only)"); OP-lgpanel `AUTO_SIZE` |
| Fixed (left/center/right) | width/height required; `offset` acts as **Offset** from the aligned edge (ignored for center) | FG-grids; OP-lgeom `start()` |
| Count "Auto" | Only for fixed alignment: as many sections as fit, `floor((size − offset + gutter) / (section + gutter))` (offset 0 for center). Changing to Stretch while count is Auto sets count to 5 | OP-lgeom `sectionCount`; OP-lgpanel `changeAlignment` |
| Stretch section size | `(frame − 2·offset − (count−1)·gutter) / count` | OP-lgeom `sectionSize` |
| Start position | stretch/start: `offset`; center: `(frame − span)/2 + offset`; end: `frame − span − offset`; `span = count·size + (count−1)·gutter` | OP-lgeom `start` |
| Grid lines | every `size` from `offset` (0) to the frame edge, both axes | OP-lgeom `layoutGuideLines` (GRID) |
| Line cap | at most 10,000 lines per grid | OP-lgeom `MAX_LAYOUT_GUIDE_LINES` |
| Rendering | columns/rows: filled section rects in colour × opacity; grid: 1px lines in colour × opacity. Clipped to the frame | OP-lgdraw `drawColumnGrid/RowGrid/SquareGrid`; PP-fgview (`clip-path` to frame) |
| Gutter 0 | Penpot draws boundary lines instead of fills when gutter ≈ 0. open-pencil keeps fills. **Follow open-pencil** | PP-fgview `layout-grid*` |
| Hidden during transform | Penpot hides a frame's grids while the frame is being transformed. Not ported (our overlay redraws per frame anyway) | PP-fgview `transform?` |
| Per-grid visibility | eye in the row; hidden grids still snap | FG-grids "Hidden guides still function"; OP-lgpanel `visible` (Penpot snaps only when `:display`: we follow Figma) |
| Global toggle | **`Shift+G`** (Figma current; older Windows lists say Ctrl+Shift+4, superseded) | FG-grids |
| Snapping | Children of the frame snap to section starts and ends (columns: x; rows: y; grid: both) | OP-snapx `layoutGuideTargets`; PP-ggeom `grid-snap-points` |
| Multi-select editing | The section edits every selected frame when their grids are equal. When they differ it shows only "+", which replaces them all. One undo step | OP-lgpanel `mixed`, `eachTarget` (`undo.runBatch`) |
| Styles / copy-paste of one grid | Figma has grid styles and copying a single layout guide. Out of scope (no styles in our schema yet) | FG-grids |
| Penpot extras not ported | "Use default / Set as default" per page (`default-grids`), size presets dropdown `18 12 10 8 6 4 3 2` | PP-fgmenu |

### 3.2 Schema proposal

Field names follow the Figma plugin API (`pattern`, `alignment`, `count`, `sectionSize`, `gutterSize`, `offset`), as open-pencil does, lower-cased to our enum style. Colour and opacity are split like our paints.

```ts
const GridColor = { color: Color.default('#ff0000'), opacity: unit.default(0.1), visible: z.boolean().default(true) }

export const UniformGrid = z.strictObject({
  pattern: z.literal('grid'),
  sectionSize: finite.min(1).max(10_000).default(10),
  ...GridColor,
})

const Stripes = {
  /** null = Auto (as many as fit); only with a fixed alignment. */
  count: z.number().int().min(1).max(1000).nullable().default(5),
  alignment: z.enum(['stretch', 'start', 'center', 'end']).default('stretch'),
  /** Column width / row height; required unless alignment is 'stretch'. */
  sectionSize: finite.min(1).max(COORD_LIMIT).optional(),
  gutterSize: finite.min(0).max(COORD_LIMIT).default(20),
  /** Margin when stretched, offset from the aligned edge when fixed (Figma `offset`). */
  offset: finite.min(0).max(COORD_LIMIT).default(0),
  ...GridColor,
}
const stripeRules = (g: { count: number | null; alignment: string; sectionSize?: number }) =>
  (g.alignment === 'stretch' ? g.count !== null : g.sectionSize !== undefined)
export const ColumnsGrid = z.strictObject({ pattern: z.literal('columns'), ...Stripes })
export const RowsGrid = z.strictObject({ pattern: z.literal('rows'), ...Stripes })

export const LayoutGrid = z
  .discriminatedUnion('pattern', [UniformGrid, ColumnsGrid, RowsGrid])
  .refine((g) => g.pattern === 'grid' || stripeRules(g),
    'stretched grids need a count; fixed grids need a section size')
export type LayoutGrid = z.infer<typeof LayoutGrid>

// in NodeProps:
layoutGrids: z.array(LayoutGrid).max(32),
```

The owner rule is frames only, enforced next to the guides rule. The prop is editor-only, so the codec ignores it (add a test). Geometry goes in a new `packages/geometry/src/layoutGrid.ts`: `layoutGridSections(size, grid)` and `layoutGridLines(size, grid)`, ported from OP-lgeom with its MIT notice. The overlay and snapping both use these two functions.

### 3.3 Panel UI (Properties → "Layout guide" section, after Auto layout)

Header per DESIGN §9.1: title "Layout guide", + on the right, **empty state** = the whole header is "Add layout guide" (+). Rows per the §9.0 `1fr 1fr 28px` grid:

| Row | Content | Source |
|---|---|---|
| Grid row (one per grid, newest first) | `[settings icon-button 28 (columns-3 / rows-3 / layout-grid Lucide icon, aria-expanded) · pattern Select showing the summary]` · lane: **eye** + **minus** (20px inline icon buttons, §9.10) | OP-lgpanel `PanelItemRow` + `#rail`; PP-fgmenu toggle-visibility / remove |
| Summary text | "Grid 10px", "5 columns", "3 rows (40px)", "Columns (40px)" when Auto | OP-lgpanel `summary()` |
| Expanded (columns/rows) | row 1: Count (number field `#`, placeholder "Auto", min 1) · Type (Select: Left/Center/Right/Stretch or Top/Center/Bottom/Stretch) · row 2: Width / Height (`move-horizontal` / `move-vertical`, disabled + "Auto" when stretched) · Margin or Offset (`arrow-right-to-line` / `arrow-down-to-line`; caption switches with alignment) · row 3: Gutter (`separator-vertical` / `-horizontal`, min 0) | OP-lgpanel template; FG-grids labels |
| Expanded (grid) | Size (`layout-grid` icon, min 1) | OP-lgpanel |
| Colour | §9.8 paint field, solid only: swatch · hex · opacity % (default 10) | OP-lgpanel `ColorInput` + `%`; PP-fgmenu `color-row* :disable-gradient :disable-image` |

Captions on top (§9.0), number fields per §9.3 (scrub, Shift ×10, Mixed). Only one grid's settings are expanded at a time (OP-lgpanel `expanded` ref). Hidden grid rows are dimmed (`--fg-muted` label), as in Penpot's `:hidden` class.

### 3.4 Rendering on our overlay
Drawn in `overlay.ts` **before** selection outlines (after frame titles). For each frame (top-level from `frames`, plus nested frames that have `layoutGrids` via `measureNode`) with angle 0 and on screen: clip to the frame's screen rect. Columns/rows fill `section` rects with `color` at `opacity`. Grid draws 1px crisp lines (`Math.round(x)+0.5`) at `opacity`. Skip the grid pattern when `sectionSize × zoom < 2` (lines would merge). This is our LOD rule; the 10,000-line cap still applies. The user's colour is design data, like fills, so it is exempt from the monochrome overlay rule. All of it is hidden while `Shift+G` is off.

### 3.5 Keyboard and undo
- `Shift+G`: toggle layout guides and ruler guides. Free in `shortcuts.ts`.
- Panel: one undo step per add, remove, pattern change, alignment change and colour commit. Number scrubs follow §9.2 (live `setPreview`, one commit per drag, Escape restores), as OP-lgpanel `updateNumber` (no undo) + `commitNumber` (undo) do. Multi-frame edits are one transaction (OP-lgpanel `eachTarget`).

---

## 4. Layer search (layers panel)

### 4.1 Behaviour

| Rule | Value | Source |
|---|---|---|
| Open | `Mod+F` opens the search bar at the top of the Layers section and focuses + selects its text. Pressed again while focused, it does nothing | PP-layers `handle-find-shortcut-keydown` (mod+F → `open-layers-search :find`); EX-search (`CTRL_OR_CMD + F` → focus + select) |
| **Conflict** | `Mod+KeyF` is currently the third key of the `palette` command in `shortcuts.ts`. **Remove it there**; the palette keeps `Mod+K` and `Mod+/` | `shortcuts.ts` line ~836 |
| Search icon button | A 20px `search` icon button in the Layers header toggles the bar | PP-layers `toggle-search` |
| Match | Case-insensitive substring of the layer **name**, current page only | PP-layers `match-filters?` (`str/includes? (str/lower name) (str/lower search)`) |
| Type filters | A filter icon button opens a menu of type checkboxes: **Frames, Rectangles, Ellipses, Text, Images** (our node types; Penpot's "Shapes" = rect+ellipse can be one row). Active filters show as removable chips under the bar. Filters AND the text query; filters alone (empty text) also filter | PP-layers filter menu + `active-filters`; `(contains? filters :shape) (conj :rect :circle …)` |
| Result rows | Requested here: **matches plus their ancestors**, tree order, ancestors force-expanded. Penpot instead shows a **flat list** (`calc-reparented-objects`) paged 100 at a time with infinite scroll. We keep the tree because our list is already virtualized (no paging needed) | PP-layers (alternative) |
| Ancestor rows | Name in `--fg-muted` (context, not a match); still clickable | our mapping |
| Highlight | The matched substring is weight 600 `--fg`; the rest of the name stays `--fg-2`. No colour | EX-search `ListItem` (`<b>` around the match) |
| Count | "3 / 12" (current / total) at the input's trailing edge; "No results" when 0 | EX-search `focusIndex + 1 / matchCount`; PP-layers `replace-match-count`, `no-matches` |
| Arrow keys in input | ↓ / ↑ move the current match (wrapping) and select that layer on the canvas | EX-search `goToNextItem` / `goToPreviousItem` (modulo wrap) |
| Enter / Shift+Enter | next / previous match | EX-search (`ENTER` → next) |
| Selecting a result | Selects the layer (the same as a row click; Shift/Ctrl add to the selection per the existing tree rules), scrolls the row into view (`block: 'nearest'`), and brings the layer into view when it is off screen or too small. Uses `cameraActions.fitSelection` only when off screen | EX-search (`scrollIntoView nearest`; zooms to the match when not legible) |
| Escape | 1st: clears the text (and filters menu). 2nd (empty): closes the bar and returns focus to the tree | PP-layers `use-escape-to-close close-search dismiss-filters-menu`; EX-search Esc closes |
| Clear button | × inside the input when non-empty | PP-layers `search-bar* :on-clear` |
| Persistence | The query and filters survive switching panel tabs and pages within the session (not saved to disk) | PP-layers `session-search*` ("survive switching between the sidebar tabs") |
| Typing cost | Names are in memory: filter synchronously (no debounce) up to ~10k nodes; debounce 150ms above that. Excalidraw debounces 350ms because it searches text content | EX-search `SEARCH_DEBOUNCE = 350` |
| Drag and drop | Disabled while a query or filter is active (Penpot `:is-sortable false` on filtered rows) | PP-layers `filters-tree*` |
| Out of scope | Canvas text-content scope and find & replace (Penpot `:canvas` scope, `Mod+H`); all-pages scope (Figma) | PP-layers |

### 4.2 Code shape
- `tree.ts`: add `searchTree(get, pageId, query, types): { rows: LayerRow[]; matches: string[]; ancestors: Set<string> }`. Walk the page iteratively, as `flattenTree` does. Collect match ids in display order (topmost first), mark their ancestors, then flatten with `expanded = ancestors` and skip every node that is neither a match nor an ancestor. `LayerRow` gains `match?: [start, end] | null` (the highlight range) and `context?: boolean` (ancestor only). Unit-test it next to the existing tree tests.
- `LayersPanel.tsx`: `LayerTree` takes `query` state; when it is non-empty it uses `searchTree` rows and ignores the user's `expanded` set (restored on clear), and disables row dragging.
- No schema change.

### 4.3 UI anatomy (our tokens)
- Bar: a §9.7 text input, 28px, radius 6, `--fill-control`, leading 16px `search` icon `--fg-subtle`, placeholder "Search layers" in `--fg-muted`, 12/500 `--fg-2`. Trailing: count (11/500 tabular `--fg-muted`), × (20px inline icon button), filter icon button (20px, `aria-pressed` when the menu is open, `--fill-selected` when any filter is active). It sits under the Layers header with 4px padding.
- Filter menu: §9.11 menu (`--surface-1`, inset hairline, r8, p4). Rows are `menuitemcheckbox` with the type icon, label and check.
- Chips: 20px tall, `--fill-control`, radius 4, 11/500 `--fg-2`, type icon + label + `x` (12px), gap 4.
- Rows: the existing §9.16 rows. The current match also gets the `--fill-hover` background.

### 4.4 Keyboard summary
`Mod+F` open/focus · type to filter · `↓`/`↑` or `Enter`/`Shift+Enter` cycle matches · `Esc` clear, then close · `Tab` from the input moves into the tree (roving focus lands on the current match).

### 4.5 Undo
None. Search, filters and the current match are UI state. Selecting a result is an ordinary selection change, which is not in undo today either.

---

## 5. Build order

1. **Layer search** (independent, no schema): `searchTree` + tests → bar UI → keyboard → move `Mod+F` from the palette.
2. **Schema**: `RulerGuide`, `guides`, `LayoutGrid`, `layoutGrids` in `NodeProps`; owner rules (page or top-level frame for guides, frames for grids); codec ignore tests; MCP docs mention both props (agents can write them with `update`).
3. **Geometry**: `rulerStep`, `separatedBadgeCenters` (port of OP-rulers), `layoutGridSections/Lines` (port of OP-lgeom), line `SnapTarget` with tier 0 in `snap.ts`, plus unit tests. Copy the open-pencil numbers into the tests.
4. **Rulers**: `useUi.rulers` + `Shift+R` → `drawRulers` in `overlay.ts` (ticks, labels, origin, selection band, badges).
5. **Guides, read path**: draw page and frame guides (idle, hover, selected), hit test (5px), and add guides to `snapTargets()`.
6. **Guides, write path**: ruler press → create gesture (preview, owner on drop, delete on ruler), move/transfer, select + Delete, Escape cancel. One transaction each.
7. **Layout grids**: overlay rendering + `Shift+G` (also hides guides) → snapping lines → Properties "Layout guide" section with §9.3 fields.
8. **Phase 2**: inline guide value edit (double-click), Alt redlines, guide context menu, Figma-verified guide-to-layer snapping and Shift behaviour.

Licence notes: the TypeScript ports from open-pencil (`rulerStep`, `separatedBadgeCenters`, `layoutGuideSections`, `hitTestGuides`) carry an MIT notice in the file header. The Penpot behaviours are re-implemented from behaviour, not copied, so no MPL file is created. Excalidraw keyboard logic is reimplemented (MIT notice if code is copied).
