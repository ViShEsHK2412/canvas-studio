# FEEL.md: the canvas feel spec

The numbers and behaviours that make a canvas editor feel precise, quick and predictable, with the value we pick for each one. Written 2026-12-02 for Phase 1 (camera, frames, LOD) and Phase 2 (direct editing). It builds on [research 01](research/01-canvas-core-and-performance.md), [02](research/02-direct-editing.md) and [12](research/12-free-canvas-products.md) and replaces their numbers where the two disagree.

**How to read it.** Every value is in **screen px** (CSS px of the editor) unless it says world/design px. "Figma (op)" means a value that open-pencil (MIT) says it *measured on Figma desktop 126*. It is strong evidence, but it is not Figma documentation. Values marked **calibrate** are the ones to check by hand using §11.

---

## 0. Ten decisions that matter most

1. **Use Figma's measured wheel model, not a single formula.** Pinch zooms by `2^(−dy/50)`. A mouse-wheel notch is detected and accelerates. Wheel pan is 2× the delta, capped at 120 px per event. Lift open-pencil's `wheel.ts` (MIT).
2. **Start a drag at 3 px and apply the full delta.** Once past the threshold, the object jumps to `pointer − grabOffset` measured from pointer-down, so it never trails by 3 px.
3. **Keep pointer-down on a selection from collapsing it.** Pressing inside an existing multi-selection keeps it. Selection only collapses on pointer-up if no drag happened.
4. **Draw the overlay in the same rAF as the camera and the DOM preview, from model numbers.** Handles never lag or swim.
5. **Snap at 6 screen px**, with edges and centers first, then gaps, padding and wrap rows, and the pixel grid last. Ctrl disables object snapping. Snapping stays configurable.
6. **Hit zones are bigger than what is drawn.** Corners draw 8 px and hit 14 px. Edges are invisible 8 px bands. Rotation is a 16 px zone outside the corners. Small objects favour *move*.
7. **Arrow keys move absolute nodes 1/10 px but reorder auto-layout children** (Figma). A run of nudges is one undo step, closed after a 300 ms pause.
8. **Alt-drag duplicates and Shift-drag locks the axis.** Esc during any gesture cancels it and restores the start state.
9. **Hover is instant and exact.** It previews what a click would select. It is suppressed while the camera moves and comes back 64 ms after the last move.
10. **Motion: one exception to "instant".** Auto-layout siblings slide 100 ms while you drag. Everything else, including zoom-to-fit, is instant.

---

## 1. Camera

| Item | Figma | tldraw 5.6 | Excalidraw | Penpot | open-pencil | Lunacy / Affinity | **Ours** |
|---|---|---|---|---|---|---|---|
| Zoom min–max | 2%–25 600% (op) | 5%–800% (`zoomSteps`) | 10%–3000% | 1%–20 000% | 2%–25 600% | Affinity: marketing says "beyond 1 000 000%" | **2%–6400%** |
| Keyboard zoom step | ×2 per press (forum; users call it coarse) | next value in `[0.05,0.1,0.25,0.5,1,2,4,8]` | ±0.1 linear | ×1.3 | `exp` clamped to ×1.25 | n/a | **power-of-two ladder** |
| Keyboard zoom anchor | viewport center | viewport center | center | center | viewport center | n/a | **viewport center** |
| Pinch (Chromium ctrl+wheel, `dy = −100·ln(scale)`) | `2^(−dy/50)` (op) ≈ 1.39× finger spread | `dz = clamp(dy,±10)/100` | linear + log boost | — | Figma model | — | **Figma model (`ln2/50`)**, zoom-speed setting 0.5–2 |
| Ctrl + mouse-wheel notch | 8 units/notch, ×2.5 per notch within 50 ms, capped at 40 → `e^(−0.005·u)`: 4% slow, 22% fast (op) | same as pinch | — | ×1.3 | Figma model | Lunacy v12: optional "zoom with wheel, no Ctrl" | **Figma model** + `inputMode: mouse` (wheel zooms) |
| Wheel pan | 2× delta, capped at 120 px/event; notches 8→120 with acceleration (op) | 1× (`panSpeed`) | 1× | 1× | Figma model | — | **Figma model** |
| `deltaMode` | — | — | — | — | line ×40, page ×800 | — | **line ×40, page ×800** |
| Shift + wheel | horizontal pan | horizontal (not on macOS) | horizontal | — | horizontal if \|dy\|>\|dx\| | — | **horizontal** |
| Hand pan | Space-drag, middle-drag, H tool | Space, middle, **right-drag** | Space, middle | Space, middle | Space, middle | Lunacy v12: right-drag pan | **Space, middle; right-drag if it moves ≥ 3 px before release (otherwise context menu)** |
| Inertia | none on hand-drag; OS momentum on trackpad | `cameraSlideFriction 0.09` (optional) | none | none | none | — | **none of our own** |
| Fit all padding | 35 px per side + chrome (op `FIT_INSETS`) | 128 px | — | min padding constant | 45/25/45/35 | Affinity: "limit initial zoom to 100%" option | **40 px + floating chrome** |
| Fit selection padding | 50 px per side + chrome (op) | 128 px | — | — | 60/40/60/50 | — | **56 px + chrome, max zoom 16** |
| Zoom/fit animation | instant | `animation.duration 0` by default | — | — | instant | — | **instant** |
| Settle (crisp re-raster) | — | `cameraMovingTimeoutMs 64` (hover) | — | — | 120 ms | onlook 150, doop 250 | **hover back at 64 ms; re-raster at 150 ms** |

**Recommendations and why**

- **Range 0.02–64.** CSS-zoom sharpening is capped at k = 16 (research 01), so above 16× text re-rasters from a 16× bitmap. That is still crisp enough for pixel inspection. 256× buys nothing in a DOM tool. The Figma floor of 2% is kept because a 300-frame board must fit on screen.
- **Keyboard ladder:** `…0.03125, 0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64`. From an off-ladder zoom, go to the next rung in the pressed direction (tldraw does this). Power-of-two rungs line up with integer `k = ceil(z)` for sharpness, and they match Figma's doubling. Coarse steps are fine because pinch and wheel cover fine zoom.
- **Zoom-to-cursor math (unchanged):** `pan' = pivot − (pivot − pan)·(z'/z)`, applied once per rAF with the accumulated factor (the product of per-event factors, not a sum of clamped deltas).
- **Pinch rate:** match Figma (`exp(−dy·ln2/50)`), because that is the rate the user's hands are trained on. A strict 1:1 tracking rate (`exp(−0.01·dy)`) stays available as zoom-speed 0.72. **Change from PLAN:** the plan clamps every event to ±24. Chromium merges pinch updates on busy frames into one large event, and clamping those loses zoom. Clamp only to `|ln factor| ≤ ln 10`, as open-pencil does.
- **Mouse vs trackpad:** detect Windows notches (integer deltas with `|wheelDelta|` a multiple of 120, ≥ 99) as open-pencil does, and keep the `inputMode: auto|trackpad|mouse` override from the plan.
- **Hand pan stops dead.** Clear hover at the first wheel or pan event and restore it 64 ms after the last one.

---

## 2. Pointer

| Item | Figma | tldraw | Excalidraw | open-pencil | Windows / Chrome | **Ours** |
|---|---|---|---|---|---|---|
| Click-vs-drag distance | ~3 px (op) | 4 px mouse, 6 px coarse (`dragDistanceSquared 16/36`) | 10 px | 3 px | `SM_CXDRAG` 4 px | **3 px mouse/pen, 6 px touch; no time threshold** |
| Double-click time | OS | 450 ms | 300 ms (tap twice) | OS (`detail`) | OS default 500 ms, slop 4 px | **OS, via `event.detail`** |
| Hover outline delay | instant | instant | — | instant, cleared on wheel | — | **0 ms**, recomputed once per rAF |
| Tooltip delay | ~500 ms | 700 ms | 300 ms (links) | — | — | **500 ms first, 0 ms within 300 ms** (DESIGN §9.13) |
| Hit pad around thin layers | 3.5 px (op `LAYER_HIT_PAD`) | `hitTestMargin 4.5` | — | 3.5 | — | **3.5 px ÷ zoom** |
| Handle drawn / hit | ~7 px square / ~12 px (op `HANDLE_HALF_SIZE 3`, `HANDLE_HIT_RADIUS 6`) | handle radius 12 | 8 / 16 / 28 px (mouse / pen / touch); edge handles hidden below 40 px | 6–7 / 12 | — | **8 px drawn / 14 px hit (corners)** |
| Rotation zone | hover just outside the corners (help) | outside corners | 16 px gap stalk | 24 px stalk (slides only) | — | **ring 16 px outside the corner hit box** |
| Edge auto-scroll while dragging | yes | 200 ms delay, 8 px zone, 25 px/frame | yes | — | — | **200 ms delay, 16 px zone, ≤ 25 px/frame at 60 Hz, scaled by dt** |

**Rules**

- **Threshold with the full delta.** Below 3 px nothing moves and pointer-up is a click. At 3 px the gesture starts and the object goes straight to `start + (pointer − down)`. There is no catch-up lerp. Snapping is evaluated on the very first frame of the drag.
- **Selection on pointer-down vs pointer-up.** Pressing on an *unselected* node selects it and lets one press-drag move it (no need to click first). Pressing on an *already-selected* node (or anywhere inside a multi-selection's members) keeps the selection, and on pointer-up without a drag it narrows to what a click there would select. This is the single most noticeable "it fights me" bug in home-made editors.
- **Double-click** uses `event.detail === 2`, so it respects the user's OS setting. Never use a private timer.
- **Hit priority** (top first): text caret (in edit mode) → handles of the current selection → rotation zones → selection body (`pressesSelection`) → node hit-test → frame titles → empty canvas (marquee).
- **Small objects.** When a selection side is under 24 screen px, the corner hit boxes move outward so the body stays grabbable for moving. Below 8 px, show no handles at all (move only). Edge bands disappear below 40 px, the same as Excalidraw.
- **Cursor set** (custom SVG cursors, rotated to the node angle and rounded to 1°, with a 1 px white + 1 px black outline to match the monochrome overlay): `default` arrow (also over selected bodies, as in Figma; never a "move" cross); resize ↔ in eight directions *rotated with the node*; rotate (a curved arrow per corner); `grab`/`grabbing` for hand pan; `crosshair` for the F/R tools; I-beam over text in edit mode and for the T tool; arrow + small "+" for Alt-drag duplicate; `not-allowed` over a locked node only while dragging something onto it.
- **Window blur, `lostpointercapture`, Esc:** cancel the gesture and restore the pre-gesture state (gesture transaction `cancel`).

---

## 3. Selection

| Item | Figma | Affinity | tldraw / Excalidraw | Penpot | **Ours** |
|---|---|---|---|---|---|
| Click inside a top-level frame | topmost direct child | object (groups open with dbl-click) | shape | similar to Figma | **Figma rules** (open-pencil `hitTestSelectable`) |
| Deep select | Ctrl+click | Ctrl+click | — | Ctrl+click | **Ctrl+click** |
| Enter / Shift+Enter | child / parent | — | — | — | **same** |
| Esc | up to parent, then clear (research 02) | deselect | deselect | deselect | **parent, then clear** |
| Tab / Shift+Tab | next / previous sibling | — | — | — | **same** |
| Marquee | touch; top-level frames with children must be enclosed | **option**: intersect or enclose | tldraw touch (Ctrl/Alt = enclose); Excalidraw enclose | touch | **Figma rule**; Alt while dragging = enclose-only |
| Marquee start | empty canvas, or the empty area of a plain top-level frame | — | — | — | **same** |
| Locked | skipped by left click | — | `selectLockedShapes false` | — | **skipped; right-click can hit** |

- **Hover equals click.** The hover outline (dual stroke at 50%) is exactly the node a click would pick. While a child of an auto-layout frame is hovered, also draw the parent's outline at 25%.
- **Frame titles** select the frame on click and move it on drag. They are the only way to grab a top-level frame by "clicking on it", so their hit box is the full text width + 4 px × 20 px.
- **Monochrome styling** (DESIGN §10, unchanged): selection is 1 px `#fff` inside + 1 px `#000` outside. Hover is the same at 50%. In a multi-selection, each member gets the outline and the union box gets corner handles. A selected node inside a component instance gets a dashed version.
- **Size chip:** always show `W × H` as an inverse chip 8 px below the selection (Figma does; open-pencil `SIZE_PILL`). During a move it shows `X, Y`; during a rotation, the angle.

---

## 4. Snapping

| Item | Figma | Lunacy v14 | Affinity | tldraw | Excalidraw | Penpot | open-pencil | **Ours** |
|---|---|---|---|---|---|---|---|---|
| Threshold | ~5 px (op) | — | "screen tolerance", user-set | 8 px ÷ zoom | 8 px ÷ zoom | 10 px ÷ zoom (gaps 20) | 5 px | **6 px ÷ zoom** (setting 4–10) |
| Candidates | objects in view, siblings, parent | + **padding, wrap rows, frame bounds** | candidate list (max N, recently hovered), immediate layers / with children / all; "only visible" | common-ancestor children fully in view | visible | — | all nodes | **siblings + parent box + parent padding box, culled to viewport + 1 screen, cap 300** |
| Edge / center | yes | yes | bbox + "mid points" | yes | yes | yes | yes | **yes** |
| Equal spacing | yes (pink) | — | "gaps and sizes" | `gap_center` + `gap_duplicate` | yes | yes | no | **tldraw's two kinds** |
| Matched sizes | — | — | yes | — | — | — | — | **later** |
| Pixel grid | snap to pixel grid (on); frames always | — | force pixel alignment / move by whole pixels | — | — | — | — | **always last, on by default** |
| Disable modifier | Ctrl | — | hold modifier | Ctrl (`isSnapMode` toggle) | Ctrl/Cmd inverts | — | Ctrl | **Ctrl (while held)** |

**Priority** (smallest distance wins inside a tier; a higher tier wins ties):
1. parent padding-box edges (in a DOM tool this is how you land exactly on padding);
2. sibling and parent edges and centers;
3. equal-gap snaps (center in a gap, duplicate a gap);
4. wrap-row baselines (the cross-axis start of each flex line in a wrapping parent; Lunacy v14);
5. top-level frame bounds when moving frames on the page;
6. pixel grid: `round()` in parent space.

**Display:** per axis, draw *every* tie at the winning distance (several guides are fine). Guide extent is the union of the moving box and the tied targets. Draw × markers 4 px at the snapped points and equal-gap segments with a centered distance chip. Use a 1 px line on the difference-blend canvas. During a resize, only the moving edges snap. Rotated boxes snap by center only.

**Stickiness:** you leave a snap simply by moving past the threshold. No extra hysteresis, because it makes small adjustments feel sticky.

**Nudge** (Figma: small 1, big 10, configurable; Affinity: nudge + modifier nudge, configurable; Excalidraw 1/5):
- **Arrow 1, Shift+Arrow 10, in design px**, configurable. On an **auto-layout child**, arrows along the flow axis **reorder** by one slot (Figma, open-pencil `flowStep`). Arrows across the axis do nothing.
- Nudges preview locally. The run becomes one undo step that commits after a **300 ms** pause (open-pencil `NUDGE_COMMIT_DELAY`) or on any other command.

**Pixel rounding policy:** live gesture results are rounded to integers in parent space when `snapToPixel` is on. Top-level frames always snap to integers (Figma). Typed values are kept to 2 decimals. Every commit is rounded to 0.01. Rotation is rounded to 0.01°.

---

## 5. Transform

| Behaviour | Figma | Affinity | Framer | tldraw / Excalidraw | **Ours** |
|---|---|---|---|---|---|
| Aspect lock | Shift (temporary); when locked, Ctrl frees | "Move Tool aspect constrain" preference | corner + Shift | Shift | **Shift; Ctrl frees a locked ratio** |
| From center | Alt | Ctrl (Win) | Alt | Alt | **Alt** |
| Rotation step | Shift = 15° | Shift = 15° | Shift | Shift = 15° | **Shift = 15°** |
| Move axis lock | Shift | Shift | Shift | Shift | **Shift (dominant axis, re-evaluated each move)** |
| Duplicate-drag | Alt-drag | Ctrl-drag | Alt-drag | Alt / Ctrl-drag | **Alt-drag** |
| Flip on crossing | yes | yes | — | yes | **yes** (sets `flipX`/`flipY`) |
| Constraints | Ctrl ignores them while resizing a frame | — | — | — | **Ctrl ignores them** |
| Rotation origin | center; Alt+R reveals a draggable origin | movable | — | center | **center (movable origin later)** |

**Sizing-mode rules** (Figma help, Framer academy):
- Dragging an edge on a Hug or Fill axis sets that axis to **Fixed**. Typing W/H does the same.
- **Double-click an edge handle → Hug. Alt+double-click → Fill.**
- A Fill child inside a Hug parent on the same axis makes the parent **Fixed** on that axis. Framer resolves the same conflict the same way ("Fit Content parent + Fill child → Fixed"). Show a one-line notice in the panel, not a toast.
- Clamp live to min/max and to a 1 px minimum *before* recomputing the origin, so the box never slides. The size chip shows the clamped value.

**Text:** dragging an e/w edge of auto-width text → fixed width + auto height. Dragging n/s or a corner → fixed. Double-click the right edge → back to auto width; double-click the bottom edge → auto height. With Shift held, a corner drag on text **scales the font size** only in the Scale tool (K, later), never with the plain transform.

---

## 6. Auto-layout drag

| Item | Figma | Lunacy v12 | Framer | doop | **Ours** |
|---|---|---|---|---|---|
| Reorder inside the parent | lift + live sibling reflow | drag-reorder on canvas | insertion line | live reflow | **lift + live reflow** |
| Into another container | insertion bar + target outline | — | insertion line | bar, edge bias | **2 px bar (difference blend) + 1 px dual-stroke target outline** |
| Force absolute | Ctrl (Mac doc) | — | — | — | **Ctrl over an auto-layout target** |
| Force deeper nesting | Cmd after drag start ("deeply nest a node", Figma support) | — | — | — | **later** |
| Reflow animation | short slide | — | — | FLIP | **100 ms ease-out translate; 0 with reduced motion** |

- **Target choice follows the pointer, not the dragged box.** The container is the topmost container under the pointer, excluding the dragged subtree. Within 8 px of its edge (or 25% of its size when small), the drop goes to a sibling slot in its parent instead. Switch targets only after the pointer has stayed over the new one for one frame and moved > 2 px.
- **Index:** midpoint rule on the main axis, after choosing the wrap line by cross-axis overlap. The bar sits in the middle of the gap and spans the line's cross size.
- **The lifted item** follows the pointer as a `translate` on the real element (compositor only). Its slot in the source stays open (reflow) while the pointer is inside the source parent, and closes when it leaves.
- **Motion decision.** DESIGN allows motion only "to explain a change you would otherwise miss". Siblings jumping 100+ px under the cursor is exactly that, so this is the one canvas animation: 100 ms (inside DESIGN's ≤ 120 ms rule, shorter than the plan's 150 ms), one property (`translate`), interruptible, and never run on drop. The commit re-renders the same order, so nothing moves on release.
- **Drop outside any auto layout:** the node becomes absolute and keeps its page position. **Esc** returns it to its original slot instantly.

---

## 7. Performance budgets that affect feel

| Budget | Evidence | **Target** |
|---|---|---|
| Input → visible change | mouse latency is noticeable from ~34 ms (Ink & Switch); touch drag from ~6 ms (Ng et al.); direct input is more sensitive than indirect (Deber et al. 2015) | **App adds ≤ 1 frame:** the pointer event is handled in the next rAF, and overlay + DOM preview land in that same frame |
| Main-thread work per gesture frame | 60 Hz = 16.7 ms, 120 Hz = 8.3 ms | **≤ 6 ms** for move/resize preview + overlay; **p95 frame ≤ 16.7 ms** (≤ 8.3 ms at 120 Hz) |
| Hover hit-test | `elementsFromPoint` + rule walk | **≤ 1 ms**, once per rAF |
| Drag of a node in a 10k-node frame | research 01 S6 | p95 ≤ 16.7 ms; use compositor `translate` for absolute moves and commit layout on release |
| Auto-layout reflow preview | real DOM reorder + layout | **≤ 8 ms**; if layout costs more, drop the animation and update at most every other frame |
| Settle | open-pencil 120, onlook 150, doop 250 | **150 ms** to re-raster; **64 ms** to restore hover |
| Text edit enter | Lexical mount | **≤ 50 ms, zero layout shift** |
| Selection → panels | React render | **≤ 16 ms**; panels never block the overlay frame (overlay first, panels in a later task) |
| Commit → server ack | optimistic | never blocks input; the undo step is visible at once |

**Overlay/DOM sync rule:** both come from the same model numbers in the same frame. When a DOM preview patch can't make the frame, draw the overlay from the *previewed* model anyway. A one-frame DOM lag behind a crisp overlay is acceptable; an overlay lagging behind the cursor is not.

---

## 8. Keyboard map (Windows modifiers; matched by `event.code`)

**Phase 1:** `Shift+0` 100% · `Shift+1` fit all · `Shift+2` fit selection · `Ctrl+=` / `Ctrl+-` and bare `=`/`-` zoom (ladder) · `Ctrl+0` = 100% (preventDefault, otherwise Chrome resets page zoom) · `Space` hold = hand · `H` hand · `V` move · `F` frame · `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y` · `Ctrl+D` duplicate · `Delete`/`Backspace` · `Ctrl+R` rename · `Ctrl+\` hide UI.

**Phase 2:** `Enter` / `Shift+Enter` / `Esc` / `Tab` / `Shift+Tab` hierarchy · `Ctrl+A` select all in the parent · arrows nudge/reorder · `Shift+H` / `Shift+V` flip · `Alt+W/A/S/D/H/V` align · `Ctrl+]` / `Ctrl+[` / `Ctrl+Shift+]` / `Ctrl+Shift+[` order · `Ctrl+G`, `Ctrl+Shift+G`, `Ctrl+Alt+G` (frame selection) · `Shift+A` / `Alt+Shift+A` auto layout · `Ctrl+Shift+H` hide · `Ctrl+Shift+L` lock · `R`, `T` tools · `Ctrl+C/X/V`, `Ctrl+Shift+V` · `Ctrl+Alt+C` / `Ctrl+Alt+V` properties · `Ctrl+B/I/U` · `Ctrl+Shift+'` snap to pixel grid · `Shift+'` pixel grid (Figma shows it at ≥ 400%) · `Ctrl+/` command palette · `Ctrl+Shift+?` shortcuts.

**Browser-reserved (cannot be overridden in a tab):** `Ctrl+W`, `Ctrl+Shift+W`, `Ctrl+T`, `Ctrl+Shift+T`, `Ctrl+N`, `Ctrl+Shift+N`, `Ctrl+Tab`, `Ctrl+PgUp/PgDn`, `Alt+F4`. **Must preventDefault:** `Ctrl+D` (bookmark), `Ctrl+R` (reload), `Ctrl+G` (find), `Ctrl+=`/`-`/`0` (page zoom), `Ctrl+S`/`P`/`F`/`L`/`K`, Ctrl+wheel (a non-passive listener). `Alt` alone focuses Chrome's menu on some setups, so swallow a bare Alt keyup after an Alt-drag. Ignore keys with `isComposing` set and keys typed in inputs, except Esc.

---

## 9. Feel details most likely to make or break perceived quality (ranked)

1. **Overlay locked to content during pan/zoom/drag** (same rAF, model-derived). Any swim reads as "laggy".
2. **Pinch/wheel rates that match Figma**, plus reliable mouse-notch detection. Wrong rates are felt within the first second.
3. **Pointer-down does not collapse a selection**; press-drag moves an unselected node in one gesture.
4. **Drag threshold with no trailing offset** (3 px, full delta).
5. **Hover equals click**, instantly, and no hover flicker while the camera moves.
6. **Generous invisible hit zones** (14 px corners, 8 px edges, 16 px rotation ring) and small objects stay movable.
7. **Snapping that helps without sticking:** 6 px, only nearby visible candidates, padding first, Ctrl to bypass.
8. **Esc cancels any gesture exactly**, and every gesture is one undo step.
9. **Crisp text after settling** (k re-raster at 150 ms) and no layout jump entering text edit.
10. **Auto-layout drag with a clear slot**, hysteresis at container borders, arrow-key reorder.
11. **Size/position chip** always visible, with integer values (pixel rounding).
12. **Rotated cursors** that match the node angle.

---

## 10. Changes implied for PLAN.md and DESIGN.md

**PLAN.md Phase 1, Camera bullet:** replace `exp(-clamp(dy,±24)*0.01)` with "**Figma-measured wheel model lifted from open-pencil `wheel.ts` (MIT)**: pinch `2^(−dy/50)` capped at `|ln| ≤ ln10`; Windows notch detection with ×2.5 acceleration inside 50 ms; pan 2× capped at 120 px/event; deltaMode line ×40 / page ×800; zoom-speed setting". Add: zoom 0.02–64; power-of-two keyboard ladder around the viewport center; fit padding 40 px / selection 56 px + chrome, fit-selection max 16; instant zoom changes; hover suppressed during motion (64 ms); optional right-drag pan (≥ 3 px, else context menu).

**PLAN.md Phase 1, new bullet:** "Pointer core: 3 px drag threshold with full delta, `event.detail` double-click, cancel on Esc/blur/lostpointercapture, frame-title click/drag, edge auto-scroll (200 ms delay)". Frames must move in Phase 1, so these belong here, not in Phase 2.

**PLAN.md Phase 2:**
- 2a: add the pointer-down/up selection rule, hover-equals-click, Esc = parent then clear, Alt marquee = enclose.
- 2b: add Alt-drag duplicate, Shift axis lock, the size chip, rotated cursors, hit sizes from §2, small-object rules, double-click edge → Hug / Alt → Fill.
- 2c: "8 screen-px threshold" → **6** (configurable 4–10); add padding-box, wrap-row and frame-bounds candidates (Lunacy v14) and the priority order in §4; nudge 1/10 with **arrow reorder in auto layout** and 300 ms nudge coalescing.
- 2d: "FLIP-animated" → **100 ms `translate`, the only canvas animation, never on drop**; target follows the pointer; 8 px edge bias; one-frame + 2 px hysteresis.

**PLAN.md Phase 7 metrics:** add the §7 rows "≤ 6 ms main-thread per gesture frame" and "overlay never lags the pointer by more than 1 frame".

**DESIGN.md §10 Canvas overlays:**
- Resize handles: 8 × 8 drawn, **14 × 14 hit**; edge handles are invisible 8 px bands; rotation ring 16 px *outside the corner hit box*.
- Add **size chip** (inverse chip, 8 px below the selection) and **snap markers** (4 px ×, difference blend).
- Add the **parent auto-layout hover outline** at 25%.

**DESIGN.md §7 Motion:** add one row, "Auto-layout sibling reflow during canvas drag: `translate` 100 ms ease-out, interruptible, never on drop; 0 ms with reduced motion". State explicitly that zoom, fit and pan are instant.

**DESIGN.md §9.2–9.3 scrubbing:** Figma now scrubs on Alt+hover over any field label, with vertical-distance speed tiers (2×, 1×, ½, ¼). Consider it as an option next to Shift ×10 / Alt ×0.1 (they conflict on Alt, so pick one).

---

## 11. Ten-minute calibration checklist

Do it at 100% OS scaling with a mouse *and* the trackpad if you have one. Write each value in the table at the end, and override §1–§6 only where your hands disagree.

**Figma (2.5 min)**
1. Put a 100 × 100 rectangle at 100% zoom. Press on it and move the mouse *very slowly*. Note when it starts to move (**drag threshold**) and whether it jumps to catch up.
2. Drag it slowly toward another rectangle's edge. Note the gap in px when it jumps (**snap threshold**). Repeat at 200% to confirm it is in screen px.
3. Press `Ctrl+=` five times from 100% and write the % sequence (**zoom ladder**). Make one slow mouse notch with Ctrl, then one fast spin (**notch rate**).
4. Hover outside a corner and move outward until the rotate cursor disappears (**rotation ring width**). Approach a corner until the resize cursor shows (**handle hit size**).
5. Select a child in an auto-layout frame and press → twice (**arrow reorder**), then `Ctrl+Z` once (**nudge grouping**).

**Lunacy (2.5 min)**
6. Drag a layer inside a wrapping auto-layout frame. Watch for snaps to padding, to wrap rows and to frame bounds (v14). Do siblings slide or jump?
7. Zoom out on a large page and pan quickly. Note any blank tiles or lag between cursor and content.

**Affinity, Vector studio (2.5 min)**
8. Turn on *Show snapping candidates*, drag across many objects and watch the candidate list change. Try the *screen tolerance* at a few values and pick the one that feels "helpful but not sticky".
9. Change *Select object when intersects with selection marquee* both ways. Which marquee mode do you prefer for UI work?

**Framer (2.5 min)**
10. Build a stack of three items. Drag one out to another stack and back. Note the insertion line, whether siblings animate, and how long it takes. Toggle Fit/Fill/Fixed on parent and child to trigger the conflict and see how it is explained.

| Check | Figma | Lunacy | Affinity | Framer | Our default | Keep / change |
|---|---|---|---|---|---|---|
| Drag threshold | | | | | 3 px | |
| Snap threshold | | | | | 6 px | |
| Zoom ladder | | | | | ×2 | |
| Notch zoom (slow / fast) | | | | | 4% / 22% | |
| Rotation ring | | | | | 16 px | |
| Handle hit | | | | | 14 px | |
| Reflow motion | | | | | 100 ms slide | |
| Marquee mode | | | | | touch | |

---

## Sources

**Product docs**
- Figma Help, zoom and view options (shortcuts, pixel grid at ≥ 400%, frames always snap to pixels): https://help.figma.com/hc/en-us/articles/360041065034
- Figma Help, alignment/rotation/position/dimensions (nudge 1/10, Shift 15°, rotate outside bounds, Ctrl frees aspect, math, Alt-scrub speeds, align and order keys): https://help.figma.com/hc/en-us/articles/360039956914
- Figma Help, auto layout / select layers / measure / shortcuts: see research 02 sources
- Figma forum, zoom by factor two: https://forum.figma.com/suggest-a-feature-11/zoom-keyboard-shortcuts-need-more-fine-grained-control-38904 · Cmd after drag start to nest: https://forum.figma.com/t/what-does-pressing-command-do-after-starting-to-drag/62972
- Lunacy release notes v12 (canvas drag-reorder, right-drag pan, wheel zoom), v14 (snap to wrap/padding/frame bounds), v15 (10–100× auto layout): https://lunacy.docs.icons8.com/release-notes/
- Affinity snapping (candidate list, max, scope, show candidates, gaps and sizes, key points, screen tolerance, presets): https://affinity.help/designer/en-US.lproj/pages/DesignAids/snapping.html
- Affinity preferences (wheel zoom, handle size, marquee intersect, nudge distances): https://affinity.help/designer2/en-US.lproj/pages/Workspace/preferences.html · Force pixel alignment: https://affinity.help/designer/en-US.lproj/pages/DesignAids/pixelAlign.html
- Framer sizing (Fixed/Relative/Fill/Fit/Viewport; Fit parent + Fill child → Fixed): https://www.framer.com/academy/lessons/sizing-modes · https://www.framer.com/academy/lessons/framer-fundamentals-stacks-and-relative-positioning

**Source code (read as data; tldraw is source-available, ideas only)**
- tldraw 5.6.2 `options.ts` (doubleClickDurationMs 450, dragDistanceSquared 16/36, hitTestMargin 4.5, handleRadius 12, edgeScroll 200/8/25, cameraMovingTimeoutMs 64, tooltipDelayMs 700, zoomToFitPadding 128, snapThreshold 8), `constants.ts` (zoomSteps), `normalizeWheel.ts`: https://cdn.jsdelivr.net/npm/@tldraw/editor@5.6.2/src/lib/
- Excalidraw (MIT) `constants.ts` (DRAGGING_THRESHOLD 10, nudge 1/5, ZOOM_STEP 0.1, zoom 0.1–30), `transformHandles.ts` (8/16/28 px, rotation gap 16, sides hidden below 5×8 px), `snapping.ts` (SNAP_DISTANCE 8): https://github.com/excalidraw/excalidraw
- Penpot (MPL) `snap.cljs` (snap-accuracy 10, distance 20), `workspace/zoom.cljs` (×1.3, 0.01–200): https://github.com/penpot/penpot
- open-pencil (MIT, local clone): `packages/vue/src/shared/input/wheel.ts` (Figma 126 wheel model), `drag-threshold.ts` (3 px), `packages/core/src/constants.ts` (zoom 0.02–256, LAYER_HIT_PAD 3.5, HANDLE_HIT_RADIUS 6, snap 5 px, ROTATION_SNAP 15), `editor/viewport/actions.ts` (FIT/SELECTION insets), `editor/nudge.ts` (300 ms commit, auto-layout arrow reorder)

**Latency**
- Ink & Switch, "Slow Software": https://inkandswitch.com/slow-software/
- Deber et al., "How Much Faster is Fast Enough?" CHI 2015: https://dl.acm.org/doi/10.1145/2702123.2702300
- Ng et al., touch latency (6 ms drag detection), as summarized in the UCL low-latency study: https://wp.cs.ucl.ac.uk/sebastianfriston/wp-content/uploads/sites/3/2014/09/The-Effects-of-Low-Latency-on-Pointing-and-Steering-Tasks.pdf
