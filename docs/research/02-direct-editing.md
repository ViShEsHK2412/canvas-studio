# Research 02 — Phase 2: Direct manipulation editing

Status: research, 2026-12-01. Scope: PLAN.md §4 Phase 2. Versions were checked against the npm registry on 2026-12-01.
Reference code was read as data only. open-pencil is MIT, so code can be lifted. doop is AGPL, so only its ideas are used.

---

## 0. TL;DR — decisions

| Area | Decision |
|---|---|
| Hit-testing | The **parent calls into the iframe synchronously** (same-origin), so no postMessage. Use `iframe.contentDocument.elementsFromPoint()` for *what is under the pointer*, then run our own **selection rules over the node tree**. Keep a per-frame **geometry cache** (Flatbush) for marquee and snapping. |
| Selection rules | Port open-pencil's `hitTestSelectable` semantics (MIT): the first level inside a top-level frame, ancestors of the selection "open", double-click / Enter go deeper, Ctrl+click goes deepest, a marquee **touches** inside a container but must **enclose** containers on the page. |
| Transform math | Our own pure module, `packages/geometry`. Work in the node's local space with an anchor and an inverse rotation. Shift keeps the aspect ratio, Alt resizes from the center, Shift rotates in 15° steps, Ctrl skips snapping and constraints. A manual resize turns Hug/Fill on that axis into **Fixed**. Text autoWidth → fixed width + autoHeight. |
| Precision | Store floats. **Round to 2 decimals on commit**. "Snap to pixel grid" is on by default and rounds move/resize results to integers in the parent space. |
| Auto-layout drag | Lift the item, **reflow live** with a placeholder slot inside the same parent, and show an **insertion bar** when the target is another parent. Compute the index from midpoints on the main axis, after finding the wrap line. Ctrl while dragging = absolute ("Ignore auto layout"). FLIP via WAAPI inside the iframe. |
| Snapping | tldraw/Excalidraw model: **8 screen px** threshold (÷ zoom). Candidates are the siblings in the common parent, plus the parent, culled to the viewport. Snap to edges and centers plus **gap center / gap duplicate** (equal spacing). Pixel grid comes last. Alt-hover shows red-line measurement. |
| Undo during gestures | A **gesture transaction**: `begin` → many `preview` patches (applied locally, not journaled, throttled broadcast) → one `commit` (one journal entry) or `cancel` (Esc). Scrubbing, slider drags, color drags and text sessions all use it. |
| Number inputs | Scrubbing uses `setPointerCapture` + `movementX` (pointer lock is opt-in). Shift ×10, Alt ×0.1. Math expressions use a tiny hand-written parser (no `eval`). Mixed values show as "Mixed", and `Mixed+10` is applied to each node. |
| Color | Our own picker. Store colors as CSS strings and support `oklch()`. Use `culori` 4.0.2 for conversions. Eyedropper is `window.EyeDropper` (Chromium 95+). Don't use `<input type=color>` (no alpha/colorspace in Chrome). |
| Fonts | `queryLocalFonts()` (Chromium 103+, `local-fonts` permission, persisted). The server-side font scan from paper-mirror is the fallback. |
| Text editing | **Keep Lexical** (0.53.0), mounted *directly on the text element inside the iframe*: Lexical officially supports iframe roots. Render text in the codec with **the same DOM shape Lexical produces** so that entering edit mode causes no layout jump. Paste is plain text (or our runs). Lexical history only lives inside the session, and exit commits one `set_text` op. |
| Clipboard | Use the `copy`/`paste` **events** for Ctrl+C/V (no permission prompt). Write `text/html` with our JSON embedded (Figma-style) **and** `web application/x-canvas-studio+json` (Chromium 104+). Pasting HTML/SVG/PNG builds nodes. Copy as PNG/SVG/CSS uses the async API. |
| Shortcuts | Hand-rolled registry on `event.code` + a layout map (`navigator.keyboard.getLayoutMap()`), with one scope stack. Optionally `tinykeys` 4.0.1. Ctrl+W/T/N/Tab can't be overridden; Ctrl+D/G/R/K/S/P/0/±/] can. |
| Layers panel | **Headless Tree** (`@headless-tree/react` 1.8.1) + `@tanstack/react-virtual` 3.14. react-arborist 5.0.0 is the fallback. A flat visible-row list derived from the store, with rows memoized by id. |

---

## 1. Selection model

### 1.1 Figma semantics (target behavior)

From Figma's help and from open-pencil's port of Figma's behavior (`packages/scene-graph/src/hit-test.ts`, `packages/core/src/editor/selection/hit-test.ts`):

- **Plain click.** A top-level frame (a frame on the page) is *open by itself*. A click inside it selects the **topmost direct child** under the pointer, not the deepest layer. Clicking the empty area of a plain top-level frame selects nothing and starts a marquee. Clicking the empty area of a **top-level frame with auto layout** selects the frame, because its gaps and padding belong to it. A nested frame's empty area selects that nested frame.
- **Ancestors of the selection open up.** Once a layer is selected, all its ancestors are "open", so the next click reaches its **siblings** directly. This is what makes repeated editing inside a card feel natural. A press on an already-selected container still **drags** that container (`pressesSelection`).
- **Double-click / Enter** go one level down: they select the child under the pointer, or the first child with Enter. **Shift+Enter** selects the parent. **Tab / Shift+Tab** move to the next or previous sibling. Double-clicking a text layer enters text editing with **all text selected**.
- **Ctrl+click (Cmd on Mac)** is a deep select: the deepest layer under the pointer. Ctrl+drag on a marquee selects nested layers.
- **Shift+click** toggles the layer in the selection. A Shift marquee adds to the selection. Shift-click in the layers panel selects a range, and Ctrl-click in the panel toggles one row.
- **Marquee.** Figma selects what the marquee **touches** (intersects). The exception is a frame or section *with children* directly on the page: it must be **fully enclosed**, otherwise dragging across a board would grab whole frames. Inside an entered container the marquee only considers that container's children (open-pencil `marquee.ts`). There is no enclose-only mode; it is a long-standing feature request.
- **Hit padding.** Leaves get a small grow so thin lines are clickable. open-pencil uses `LAYER_HIT_PAD = 3.5` screen px ÷ zoom.
- **Locked layers** are skipped by left-click and hit by right-click (context menu). Hidden layers are never hit.
- **Esc** clears the selection. After a deep selection, Esc in Figma goes up to the parent; recommended: Esc = select parent, and Esc at the top level = clear.

**Recommendation:** port open-pencil's `hitTestSelectable` decision logic nearly verbatim (MIT): `opensByItself`, `openedBySelection`, `frameChildAt`, `ownsItsEmptyArea`, `standIn`. Run it over **our node tree**, and feed it the DOM hit list as the "what is under the point" input. Keep `enteredContainerId` in editor state, as open-pencil does.

### 1.2 Nested auto-layout specifics

- In auto-layout parents the same rules apply. The common pain is padding and gap areas. Rule: a point inside the parent's content box but on no child goes to the **parent**, only if the parent is "open". Otherwise it bubbles up.
- Hover must preview exactly what a click would select: run the same function on `pointermove`, throttled to rAF. Show the hover outline (50% dual stroke) on that node, plus a faint outline of its parent auto-layout frame while a child of auto layout is hovered (Figma shows the parent's padding on hover).

### 1.3 Hit-testing DOM in iframes

Options:

1. **`elementsFromPoint` in the iframe document.** It is exact for everything the browser renders: transforms, rotation, `clip-path`, border-radius (radius is honored by hit testing), `overflow: hidden` clipping and text boxes. It is free, and it is what doop's runtime relies on.
2. **Own geometry index.** It is needed anyway for marquee, snapping and off-screen or frozen frames (phase 7: frozen frames have no live DOM).

**Recommendation: hybrid.**
- The frames are **same-origin `srcdoc` iframes**, so the parent can call `iframe.contentWindow.__csRuntime.hitTest(x, y)` **synchronously**. The plan's "reports rects batched per animation frame → parent" is only needed for *pushing* geometry changes, not for hit queries. Drop postMessage for queries entirely; it adds a frame of latency to hover.
- Keep `pointer-events: none` on all iframes. The **overlay owns all pointer input**. It converts screen → frame-local CSS px (inverse camera, minus frame origin, ÷ CSS `zoom` if the two-level zoom applies `zoom` to the iframe document) and calls the runtime. This avoids losing events when the pointer crosses iframe borders, and avoids per-iframe capture problems.
- `hitTest` returns the `data-id` chain of `elementsFromPoint` (topmost first, mapped to the nearest ancestor with `data-id`, deduped). The selection rules then pick from it. Skip nodes with `visibility:hidden`, the `hidden` flag, and runtime overlay elements.
- **Pointer-transparent paints.** Figma doesn't select a frame through a transparent area unless it "owns its empty area". Since the DOM hit-tests boxes, apply rule §1.1 in the node tree, not in CSS.
- **Geometry cache** per frame: `Map<id, {x,y,w,h,rotation, aabb}>` in frame coordinates. Fill it from the runtime after each layout. The runtime uses a `ResizeObserver` on all nodes plus a post-patch pass, and reads `offsetLeft/Top/Width/Height` (pre-transform layout box) plus the rotation from the model, so a rotated box is exact. `getBoundingClientRect` only gives the AABB, and Chrome has no `getBoxQuads`. Push diffs to the parent once per rAF. Build a **Flatbush** index (4.9.0; static, very fast rebuild, ideal for "rebuild after each commit") of the AABBs for marquee and snapping. Use rbush 4.0.1 only if incremental insert/remove profiles as needed.
- Frames with **frozen/placeholder LOD** (phase 7) are hit-tested from the geometry cache alone, which is why the cache is needed from day one.

---

## 2. Transform math

### 2.1 Resizing with rotation (single node)

The standard approach (tldraw `resizeBox`, Excalidraw `transformElements`, open-pencil `transform/`):

1. The handle `h` ∈ {n,e,s,w,ne,nw,se,sw} defines the **anchor** = the opposite handle point (or the center with Alt).
2. Convert the pointer into the node's **local unrotated space**: `p' = R(-θ) · (p - origin)`.
3. Compute the new local box with the anchor fixed: `w' = |p'x - ax|`, `h' = |p'y - ay|`. If the pointer crosses the anchor, the sign flips, which toggles `flipX/flipY` (Figma flips on a cross-over drag).
4. **Shift (aspect lock):** on a corner, the axis with the larger *relative* change leads (`|w'/w - 1|` vs `|h'/h - 1|`), and the other axis is derived from the original ratio. On an edge handle, the other axis scales **symmetrically about its center**. When the node already has "lock aspect ratio" on, Shift is not needed. Figma uses **Ctrl** to break the lock temporarily (help center).
5. **Alt (from center):** the anchor is the center, and deltas count twice.
6. Back to the parent space: `newOrigin = anchorWorld - R(θ) · anchorLocal'`, so the anchor stays still on screen.
7. Clamp to `min`/`max` (§2.4) and to a 1px minimum (doop uses `MIN_ELEMENT_SIZE = 1`) **before** recomputing the origin. Otherwise the box slides.
8. Snapping (§4) runs on the **moving edges only** (doop `snapFrame` mode `resize` uses `movingEdges(handle)`), and only when θ = 0. Figma doesn't snap rotated boxes' edges during resize.

**Handles UI:** 8×8 corner squares, invisible ~8px edge hit zones, and rotation zones just *outside* each corner (about 16px, rotate cursor). Figma has no rotation knob. Hide edge handles when a side is < ~24 screen px, and hide all handles below ~8px (move only). Cursors are rotated with the node; use a cursor SVG rotated by θ rounded to 45°.

### 2.2 Rotation

- Angle = `atan2(p - center) - atan2(start - center) + θ0`. **Shift snaps to 15° increments** (Figma help; open-pencil `rotation.ts` `ROTATION_SNAP_DEGREES`).
- Display range: −180…180. Positive = counter-clockwise in Figma's panel convention. Pick one convention and map it in the codec, because CSS `rotate()` is clockwise. Recommendation: store CSS-clockwise degrees internally and show Figma's sign in the panel, to match Figma's numbers for agent parity.
- Multi-selection: rotate each member about the **selection box center**. Each member's position orbits and its own θ adds Δ (open-pencil `rotation.ts`).
- Rotation inside auto layout: CSS `rotate` doesn't change layout size, but Figma's auto layout uses the **rotated bounds**. That is a known phase-9 workaround (PLAN already lists it). For phase 2, allow rotation and accept the CSS behavior, and add a lint for it later.

### 2.3 Multi-selection

- Bounding box = the union of each member's **rotated AABB** (open-pencil `computeSelectionBounds` uses `rotatedBBox`). If all members share the same θ ≠ 0, Figma shows a **rotated** selection box. Support that as a nice-to-have.
- Resizing a multi-selection scales **positions and sizes** relative to the anchor: `x' = ax + (x - ax)·sx`, `w' = w·sx`. Strokes, radii and font sizes stay unchanged. Proportional scaling of everything is the **Scale tool (K)**, a separate later feature.
- Members with rotation: scale their center positions. Width/height scale only when θ ∈ {0, 90, 180, 270}. Otherwise Figma skews visually; we can't skew (no skew in the model), so keep the size ratio and move the centers.
- Members that are **auto-layout children** (position: auto) can't be moved independently. Multi-resize only changes their sizes, which become Fixed.

### 2.4 Interaction with Fixed / Hug / Fill and text

From Figma's auto-layout help (verified):

- **A manual resize, or typing a W/H value, sets that axis to Fixed.** A hugging button whose width you type becomes Fixed width.
- If a child is set to **Fill** on an axis where the parent hugs, the parent becomes Fixed on that axis. Enforce this in `ops` as a normalization rule (Figma does it automatically).
- **Double-click an edge handle → Hug. Alt+double-click an edge → Fill.** Cheap to implement, and very Figma.
- A Fill child resized manually → Fixed on that axis.
- **Text:** `autoWidth` + dragging a vertical edge (e/w) → `resizing: 'autoHeight'` with the new width. Dragging a horizontal edge (n/s) or a corner → `fixed` (Figma). Shift-dragging a corner still converts to fixed. Double-clicking the text's right edge → back to `autoWidth`, and double-clicking the bottom edge → `autoHeight`.
- Ignore min/max while dragging? No: clamp live and show the clamped value in the size chip.

### 2.5 Constraints during parent resize

- Only for children of **non-auto-layout** frames, and for absolute children of auto-layout frames.
- On a parent resize from `W` to `W'`, for each child: `left` keeps x; `right` keeps `W - (x+w)`; `leftRight` keeps both margins (w changes); `center` keeps the center offset from the parent center; `scale` sets `x' = x·W'/W`, `w' = w·W'/W`. The same applies vertically.
- **Ctrl while resizing a frame ignores constraints** (Figma behavior): children keep their absolute x/y/w/h.
- Implementation: the **model stays canonical in x/y/w/h**, and the resize gesture emits child updates in the same transaction. The codec may still emit `right:`/`%` CSS so that agent-exported HTML is responsive. Either way, the model is the truth, and the DOM is a projection.

### 2.6 Precision and rounding policy

- Figma shows up to 2 decimals and with "Snap to pixel grid" (on by default) snaps placing, moving and resizing to whole pixels. Frames and instances always snap. Distribute with pixel snapping allows ≤1px rounding error. Typed decimals bypass snapping.
- **Recommendation:**
  - Store numbers as JS floats. **Round to 2 decimals when a gesture commits** (`Math.round(v*100)/100`) so JSON diffs stay clean.
  - Setting `snapToPixel` (default **on**): move/resize results round to **integers in the parent's coordinate space**. Rotation results round to 0.01°. Auto-layout children's positions are computed by CSS, so there is nothing to round.
  - Values typed in the panel are kept as typed (2 decimals).
  - Show values in the panel with up to 2 decimals and no trailing zeros, in `tabular-nums`.

---

## 3. Auto-layout drag & drop

### 3.1 Behavior to copy

- Dragging a child **within** its auto-layout parent: the item lifts and follows the pointer (rendered as a translucent copy in the overlay, or via a `translate` on the real element). **Siblings reflow live** around a placeholder at the candidate index, which is the Figma feel. Release commits a `reorder` op.
- Dragging **into another** auto-layout parent: show a 2px **insertion bar** between siblings, plus a highlight outline on the target container. On release, emit `move` (reparent + index). The item's sizing modes are kept, except that a Fill child dropped into a hugging parent on that axis → Fixed.
- Dragging **out** of any auto layout onto a plain frame or the page: the item becomes `position: absolute` in the new parent with its current page position preserved.
- **Hold Ctrl while dragging** (Figma: Control on Mac, the help page says "S" on Windows, which looks like a doc typo; use Ctrl) → drop as **absolute ("Ignore auto layout")** inside the auto-layout frame, at the pointer position. There is also a panel toggle.
- **Ctrl's meaning depends on the context**, and the two contexts don't conflict. Over an auto-layout target, Ctrl = drop as absolute. During a free (absolute) move, Ctrl = temporarily disable object snapping. That is Figma's behavior, and Excalidraw's Ctrl also inverts snapping. Alt during a move shows the Alt measurement. The snapping on/off toggles live in the View menu.

### 3.2 Drop target detection

1. Candidate container = the topmost **container** node under the pointer (DOM `elementsFromPoint` filtered to frame nodes), **excluding the dragged node and its descendants** (doop `dropContainer` does the same) and locked nodes.
2. **Edge bias:** near a container's edge (≈ 6–8 screen px, or ≤ 25% of its size for small containers), offer a **sibling slot in its parent** instead of "inside" (doop `drop.ts`: "Near a container's edge, offer a sibling slot; its center accepts children"). This is how you get *between* two nested cards rather than into one.
3. Debounce reparenting with **hysteresis**: only switch the target container after the pointer has been over the new one for about 1 frame and has moved > 2px. This avoids flicker at borders.
4. For a frame that is a **leaf visually** (an image, text, a frame without children and without auto layout): drop as a sibling.

### 3.3 Index computation

- Read the flow axes from computed style: `flex-direction`, `flex-wrap`, `direction`, reverse (doop `flexAxes`/`dropAxes`). Our model already knows `layout.mode`, so prefer the model, and use computed style only for `css` escape-hatch content.
- **No wrap:** walk the in-flow siblings (skip absolute ones and the dragged node). Index = the first sibling whose **main-axis midpoint** is greater than the pointer's main coordinate.
- **Wrap:** group siblings into **lines** by cross-axis overlap of their rects. Pick the line whose cross range contains the pointer (or the nearest one), then apply the midpoint rule within that line. The bar is drawn vertical between items in that line.
- **Grid:** resolve the track sizes from `getComputedStyle(el).gridTemplateColumns/Rows` (Chrome returns resolved px lists), find the cell (col,row) under the pointer, and map it to the DOM order index for auto-placed grids. Explicitly placed items (spans) are phase 9+. For phase 2, grid drops reorder by auto-placement order only.
- **Insertion bar placement:** halfway into the gap between items i-1 and i (or `padding` offset at the start/end), spanning the line's cross size. When `justify: space-between`, the bar still goes at the midpoint of the gap.
- Skip transformed/rotated parents: show free movement rather than a misaligned bar (doop `straightLayout`).

### 3.4 Animation (FLIP)

- Inside the iframe the runtime does it: record `getBoundingClientRect` for siblings → apply the reorder to the DOM (preview) → read new rects → `el.animate([{translate: dx dy}, {translate: 0 0}], {duration: 150, easing: 'cubic-bezier(0.2,0,0,1)'})`. Use the individual `translate` property so it doesn't fight the node's own `transform`/`rotate`.
- Respect `prefers-reduced-motion` (PLAN §3.6): duration 0.
- **Don't use View Transitions** for this: they snapshot the whole document and block input during the animation.
- During the drag, only the preview DOM changes (no op is journaled). On release, the committed op re-renders the same order, a no-op diff.

---

## 4. Snapping & smart guides

### 4.1 What the references do

- **open-pencil `snap.ts`** (MIT, 131 lines): pairwise edge/center matching on both axes (left/right/center × left/right/center), a threshold of **5 canvas units** (not zoom-scaled), O(n) over all nodes, no gap snapping. A good base, but it needs zoom scaling, culling and gaps.
- **tldraw 5.6.2** `BoundsSnaps`: `snapThreshold: 8` **screen px**, effective `8 / zoom`. Candidates (`getSnappableShapes`) = **children of the selection's common ancestor** (plus that frame itself), **only those fully inside the viewport**, minus the selection, recursing into groups. Gap snapping comes in two kinds: **`gap_center`** (center the selection in a gap between two shapes that overlap it on the cross axis) and **`gap_duplicate`** (make a new gap equal to an existing gap, either side). Gaps are precomputed per axis from pairs that are sorted and overlap in breadth. Lengths are compared after rounding to 8 decimals.
- **Excalidraw** `snapping.ts`: `SNAP_DISTANCE = 8` ÷ zoom, point + gap snapping. **Ctrl/Cmd inverts** the object-snapping setting during the drag.
- **doop `snap.ts`**: `SNAP_PX = 8` ÷ zoom. Targets are start/center/end lines of other rects + ruler guides. During resize only the dragged edges snap. A snap that would violate the min size loses.
- **Figma:** snap to objects, snap to pixel grid, and in vector edit, snap to geometry. **Ctrl temporarily disables** object snapping. Smart Selection shows pink spacing handles for equally spaced selections (1D/2D); that is a later feature, together with Tidy up (Ctrl+Alt+T).

### 4.2 Recommended algorithm (`packages/geometry/snap.ts`)

```
snapMove(movingBox, candidates, zoom, opts) -> { dx, dy, guides[], gaps[] }
threshold = 8 / zoom   // world units
```
1. **Candidates:** siblings in the **same parent** + the parent's own box (edges, center, and *padding box* edges for frames: snapping to padding is valuable in a DOM tool). For top-level frames on the page, use other top-level frames. Cull with Flatbush to `viewport ∩ (movingBox inflated by 1–2 screens)`, and cap at about 300 candidates (nearest first). Skip hidden, locked are OK, and skip auto-layout children of *other* parents.
2. **Point snaps per axis:** moving lines {min, center, max} × target lines {min, center, max}. Choose the smallest |d| ≤ threshold. **Keep all ties** to draw several guides (open-pencil does this). Guide extent = the union of the moving box and all tied targets' spans on the other axis. Draw small `×` markers at the snapped points (Figma style).
3. **Gap snaps** (tldraw's two kinds) from the precomputed gap lists of the candidate set. A gap snap competes with point snaps on the same axis; the smaller |d| wins, and on a tie the point snap wins.
4. **Pixel grid** last: `round(x)` if `snapToPixel` (§2.6). Apply it after object snapping, so a snap to a fractional edge still lands on that edge only if that edge is integral.
5. Resizing: only the moving edges snap (doop). Disable snapping for rotated moving boxes, except center snaps.
6. **Modifiers:** Ctrl held → no object snapping (pixel snap still applies), as in Figma.
7. Cache the candidate lines and gaps at **drag start** (the scene doesn't change during a drag), so per-move work is O(k).

Rendering: guides as 1px lines with `mix-blend-mode: difference` (PLAN §3.2). Gap snaps draw the equal-gap segments with a centered distance chip. The overlay is screen-space SVG, so convert world → screen once per frame.

### 4.3 Alt measurement (red lines)

- Figma: with a selection, **hold Alt and hover** another layer → distances between the selection bounds and the hovered layer on each side (lines + chips). **Ctrl+Alt** measures to nested layers. Measurements use bounding boxes and ignore strokes outside the bounds. Alt-hover over the **parent** shows the distances to the parent's edges, i.e. the padding.
- Algorithm: let A = selection bounds and B = hovered bounds. If B contains A, show 4 lines from A's edges to B's edges. If they are disjoint on an axis, show the gap between the facing edges, at the midpoint of the cross overlap (or an L-shaped dashed extension when there is no overlap). If they overlap, show the inner distances.
- Values are in **frame CSS px**, rounded to 2 decimals and shown without trailing zeros.
- Also show the **padding/gap overlay** when hovering an auto-layout frame (Figma shows pink hatching for padding and gap). It is cheap and very useful, so add it as a stretch goal.

---

## 5. Properties panel

### 5.1 Mixed values

- For each field, compute `value = all equal ? v : MIXED` across the selection (doop does this via per-key comparison). Show the placeholder "Mixed" with an empty input. Toggles get `aria-pressed="mixed"`.
- **Math on mixed:** Figma supports `Mixed+100` → +100 for each node. Generalize: if the input is an expression with a leading operator, or references `Mixed`, apply it **relative to each node's value**. A bare number sets all nodes.
- Text runs: a field is mixed when the runs within the selected range disagree (doop `textMixed`).
- Sections only show when they apply to *all* nodes (e.g., "Text" only if all are text). Auto-layout fields only if all are auto-layout frames.

### 5.2 Scrub-to-change number inputs

- The label (or a W/H/X/Y/angle icon) is the scrub handle, with an `ew-resize` cursor. **Use `pointerdown` → `setPointerCapture` → accumulate `movementX`**. 1 px = 1 unit (angles 1°), **Shift ×10, Alt ×0.1** (Figma's nudge has the same shape: small 1, big 10, both configurable).
- **Pointer lock** (`requestPointerLock({ unadjustedMovement: true })`, promise-based since Chrome 88) gives infinite scrub without the cursor hitting the screen edge. But Chrome shows a "Press Esc to exit" bubble and newer Chrome versions gate lock behind a permission. Make it **opt-in** (setting: "Infinite scrub"), and fall back to capture. Handle `NotSupportedError` (Linux, unadjustedMovement) by retrying without the option.
- Commit model: scrub start = `tx.begin()`, each move = `tx.preview(op)`, release = `tx.commit()`, Esc = `tx.cancel()`.
- Keyboard: ↑/↓ = ±1, Shift ±10, Alt ±0.1. Enter commits, Esc reverts, Tab commits and moves on. Each keyboard step is a separate commit, but coalesce repeated arrow presses on the same field within 1s into one undo step (time-window coalescing in the journal, keyed by `{field, nodeIds}`).

### 5.3 Math expressions & units

- Write a **20-line recursive-descent parser** (`+ - * / ^ ( )`, unary minus, decimals) instead of `eval`/`Function`. Figma supports exactly `+ - * / ^ ( )`.
- Units: accept `px` (strip), `%` for W/H only when the parent context makes it meaningful (otherwise reject), and `rem` (×16) for font size. Store only px numbers. Typing `hug`/`fill` in W/H is a nice shortcut. Show invalid input with a shake and revert.

### 5.4 Live preview vs commit (undo coalescing)

The plan says "each gesture = one step". Make that concrete as a **transaction API in `packages/ops`**:

```ts
const tx = history.begin({ label: 'Resize', author: 'human', coalesceKey? })
tx.preview(ops)   // apply locally to the doc store + frame DOM; broadcast to server as ephemeral 'preview' (throttled ~30Hz), NOT journaled
tx.commit()       // server journals ONE entry: forward = net ops, inverse = computed from the pre-begin snapshot of touched fields
tx.cancel()       // restore the pre-begin snapshot locally, send 'preview-cancel'
```
- Inverses are computed from a **snapshot of touched fields at `begin`**, not by stacking per-move inverses.
- The server soft-locks the touched nodes during the transaction (PLAN phase 3 conflict handling). Agent writes to those nodes get rejected or queued.
- Previews skip the server's JSON write and file watcher. Only commits persist.

### 5.5 Color picker

- **Our own picker** (monochrome chrome, any color value): an SV square + hue + alpha. A **format switch: Hex / RGB / HSL / OKLCH**, with OKLCH shown as L% C H and a "**P3**" / "out of sRGB" badge when the color leaves sRGB (gamut check via `culori` `inGamut('rgb')`, or `displayable`).
- Store paint colors as **CSS color strings** (`#rrggbbaa` or `oklch(...)`), since the codec emits CSS and Chrome renders `oklch()` natively. Convert with **culori 4.0.2** (tree-shakable, small). colorjs.io 0.7.1 is more exact but heavier.
- The OKLCH picker plane: render L×C at a fixed H onto a canvas with gamut clipping, a well-known pattern (Evil Martians' oklch.com). Only needed when the format is OKLCH; the HSV square is the default.
- **Eyedropper:** `new EyeDropper().open()` (Chromium 95+, no Firefox/Safari, fine for us). It must be called from a user gesture, returns `sRGBHex` only, and Esc rejects it. It works across the whole screen, so it can sample the canvas.
- **Don't** use `<input type=color>`: Chrome still has no `alpha`/`colorspace` attributes (Safari 18.4 has them).
- Document swatches: collect the colors used in the frame (and tokens in phase 4).

### 5.6 Font picker

- **`window.queryLocalFonts()`** (Chromium 103+): it requires a user gesture the first time, prompts for the `local-fonts` permission, and the grant persists. It returns `FontData {family, fullName, postscriptName, style, blob()}`. Group by `family`, and map `style` to weight/italic (parse names such as "SemiBold Italic", or read `OS/2.usWeightClass` from `blob()` when needed, lazily).
- Check the state via `navigator.permissions.query({name: 'local-fonts'})`. Don't call it on load; offer an "Allow local fonts" button.
- **Fallback / complement:** the paper-mirror server-side font scan (PLAN already references it). That also gives the **render service** (headless Chromium) the same fonts, which matters for screenshot parity.
- Picker UX: a virtualized list (same `@tanstack/react-virtual`), each name rendered in its own font (lazily, only for visible rows, via `FontFace` + `document.fonts`), with search, recently used, and "Fonts in this file" pinned on top. Arrow-key preview applies as a **transaction preview**, Enter commits.
- Variable fonts: expose the weight slider when `fvar` has `wght` (phase 9).

### 5.7 Auto-layout alignment control (3×3)

- A 3×3 grid of dots. Clicking one sets `{justify, align}` mapped through the **direction** (doop `flexAlignmentAt` maps physical cell → main/cross with reverse/RTL). When `spaceBetween` is on, the main axis collapses to 3 lines (start/center/end on the cross axis only).
- Keyboard (Figma): arrow keys move alignment, **W/A/S/D** align to edges, **X** toggles space-between ("gap auto"), **B** toggles baseline (row only).
- The hover preview shows small bars indicating the children layout in that cell (Figma draws mini bars oriented with the direction).
- Canvas handles (stretch goal, Figma has them): drag padding/gap directly on the canvas. Alt = opposite sides, Alt+Shift = all sides.
- Auto layout shortcuts: **Shift+A** add, **Ctrl+Alt+Shift+A** suggest (skip), **Alt+Shift+A** remove.

---

## 6. Inline text editing

### 6.1 Options in 2026

| | Lexical 0.53.0 | ProseMirror (view 1.44.0) | Custom (`contenteditable` + Selection API) | EditContext (Chrome 121+) |
|---|---|---|---|---|
| Mount inside a same-origin iframe | **Officially supported**: `editor.setRootElement(iframeEl)`, and it reads window/document from `rootElement.ownerDocument.defaultView`. Example `examples/vanilla-js-iframe`. | Works (uses `dom.ownerDocument`), with `root` for shadow DOM. Less documented. | Native | Native, Chromium only |
| Model ⇄ our runs | TextNode `format` bits + `style` string (`$patchStyleText`) ≈ a run. Paragraph/LineBreak nodes. Clean. | Marks ≈ run styles. Very clean schema. | We own it all (doop: about 700 lines in `text.ts`) | We own everything, including rendering the caret and selection |
| IME / composition | Mature, with active fixes (0.47 focused on IME). | Mature | Browser native, but our DOM mutations can break composition | Designed for it, but more work |
| Paste control | `PASTE_COMMAND` | `transformPasted`, `clipboardTextParser` | `beforeinput` handling | Own |
| Bundle | ~40 kB core | ~60 kB+ | 0 | 0 |
| Release cadence | Monthly, still 0.x (API churn) | Stable 1.x | — | — |

**Recommendation: keep Lexical** (PLAN already says so). The decisive factors are first-class iframe support, run ↔ TextNode style mapping, and IME maturity. A custom contenteditable is attractive for single-style text but becomes doop's 700 lines once mixed runs, Enter/paragraphs, paste and caret-from-point are handled. Pin the exact Lexical version (0.x has breaking changes monthly).

### 6.2 Integration specifics

1. **The same DOM shape in view and edit mode.** The codec renders a text node as `<div data-id class="cs-text"><p class="cs-para"><span style="…run…">text</span>…</p></div>`, the shape Lexical produces with a minimal theme (no classes, `style` on spans). Entering edit = create a Lexical editor, `setRootElement(thatDiv)`, and load the state from `node.text` (not from the DOM). Nothing should move. Put paragraph-level styles (align, paragraph spacing) on the root, and use `p { margin: 0 }` + `paragraphSpacing` via `p + p { margin-top }`.
2. **Create the editor in the parent window** (Lexical allows this). Register only: RichText (or `registerRichText`), History (session-local), and our commands: `FORMAT_RUN`, a paste handler, Esc. No React inside the iframe; use the vanilla `@lexical/rich-text` / `@lexical/history` registration functions. This matches PLAN's "no React inside frames".
3. **Run mapping:** `Run {start, end, style: {fontFamily, fontSize, fontWeight, italic, color, letterSpacing, lineHeight, decoration, textCase}}` ⇄ TextNode with `style` CSS text, and `format` bits for underline/strike. On exit, walk the Lexical tree, merge adjacent TextNodes with equal styles, and emit `{characters, runs}` with offsets in UTF-16 code units (document this; agents send strings). `\n` = paragraph break. Soft line breaks (Shift+Enter) map to a LineBreakNode, stored as ` ` in `characters`, as Figma does.
4. **Panel styling while editing:** the properties panel reads the Lexical selection (via `registerUpdateListener`) and shows mixed values over the range. Edits call `$patchStyleText(selection, {...})`. With no range (caret only), the style applies to the next typed text. With the text node selected but not in edit mode, the style applies to all runs (doop `layerTextPatch`/`clearTextRuns`).
5. **Paste sanitization:** intercept `PASTE_COMMAND`. Accept our own clipboard format (runs) or **plain text only**. Strip external HTML styling. Optionally keep bold/italic from HTML, but drop colors, fonts and sizes so text doesn't pick up foreign styles.
6. **Enter edit:** double-click (with all text selected, Figma behavior), Enter on a selected text node, or typing a printable character with a text node selected (Figma replaces the content; optional). Place the caret via `caretPositionFromPoint` (now standard in Chrome 128+), else `caretRangeFromPoint` (doop `placeCaret`).
7. **Exit edit:** Esc (selects the text node), clicking outside, or Ctrl+Enter. If the text is empty on exit, **delete the node** (Figma). Autosizing during typing comes from CSS (`autoWidth` = `width: max-content`), and the runtime reports new rects each rAF so the selection box follows.
8. **Undo:** inside the session, Ctrl+Z goes to Lexical history. On exit, one `set_text` op is journaled (PLAN: one undo step per edit session). Begin the transaction at session start so the agent soft-lock covers the text node. A new text node created with T + typing = **one** step (create + set_text grouped).
9. **Keyboard isolation:** while editing, the global shortcut dispatcher must skip everything except Esc and the formatting shortcuts (Ctrl+B/I/U, Ctrl+Shift+> / <). The focus is in the iframe, so install a keydown forwarder in the runtime that calls the parent dispatcher synchronously when the editor is not consuming the key.
10. **Vertical trim** (`text-box: trim-both cap alphabetic`, Chrome 133+) works with contenteditable, but the caret height can look odd. Test it.

---

## 7. Clipboard

### 7.1 Mechanics

- **Ctrl+C / Ctrl+X / Ctrl+V**: handle the **`copy`/`cut`/`paste` DOM events** on the document (and forward them from iframes). `event.clipboardData.setData(type, string)` needs **no permission** and works with any user-initiated copy. Read paste via `event.clipboardData` (`types`, `getData`, `files`) without a permission prompt either.
- **The async Clipboard API** (`navigator.clipboard.write/read`) is for menu actions (Copy as PNG/SVG/CSS, "Paste here" from the context menu). `read()` prompts for permission. Localhost is a secure context, so it works.
- **Web custom formats** (Chromium 104+): `new ClipboardItem({'web application/x-canvas-studio+json': blob, 'text/html': …, 'text/plain': …})`. They are unsanitized and only readable by web apps that know the name. **Unsanitized HTML read**: `navigator.clipboard.read({unsanitized: ['text/html']})` (Chrome 120+). **SVG**: `image/svg+xml` is supported in the async API (sanitized); feature-detect with `ClipboardItem.supports('image/svg+xml')`.

### 7.2 What to write on copy

1. `text/html`: a real HTML rendering of the selection (codec output, so pasting into other apps gives sensible markup), **with our JSON payload embedded** as `<!--(cs-data)base64…(/cs-data)-->` or in a `data-cs` attribute on a wrapper `<span>`. **This is exactly Figma's trick** (`figmeta`/`figma` markers in `data-metadata`/`data-buffer` spans): it survives the synchronous `copy` event path, which only reliably carries the standard types across apps and tabs.
2. `text/plain`: the text content, or for frames, the layer names.
3. In menu-driven copies via the async API, also add `web application/x-canvas-studio+json`.

Payload: `{v:1, source:{projectId, frameId}, nodes:[subtree JSON], assets:[ids], bounds}`. On paste: if the asset ids exist locally, reuse them. Otherwise embed the images as data URLs in the payload (cap the size, e.g. 20 MB).

### 7.3 Paste routing (priority)

1. Our payload (custom format or embedded in HTML) → node subtrees with **new ids** (keep a mapping for internal references).
2. `Files` / `image/png|jpeg|webp|gif` → image node(s) at natural size (capped to the target frame width), asset stored in `.canvas/assets/`.
3. `image/svg+xml`, or `text/plain` that parses as `<svg` → a vector node (phase 8), or an **image** node with the SVG as its asset until then.
4. `text/html` from elsewhere → codec HTML → nodes (the phase-3 parser, so phase 2 can paste HTML only once the codec parser exists; otherwise text).
5. `text/plain` → a text node (or replace the text if a text node is in edit mode).
6. Figma clipboard (`figmeta`) → the backlog (kiwi decode from open-pencil).

**Placement (Figma rules):** paste into the selected frame if one is selected (as the last child; in auto layout at the end, or after the selected sibling). Otherwise at the same position as the source if it is visible, else centered in the viewport. Ctrl+Shift+V = paste over the selection / in place. **Ctrl+D** = duplicate in place, offset +10/+10 for absolute nodes. A repeated Ctrl+D repeats the last offset (Figma "smart duplicate"). In auto layout, duplicate inserts after the original.

### 7.4 Copy as

- **Copy as PNG** (Ctrl+Shift+C in Figma): ask the server render service for a PNG at 2× (phase 4 dependency), then `navigator.clipboard.write([new ClipboardItem({'image/png': promise})])`. Pass the promise directly so the user activation isn't lost while waiting.
- **Copy as SVG:** vectors only until phase 8.
- **Copy as CSS / HTML / JSX:** the codec output as `text/plain`. This is the most useful export path for this tool, so put it in the context menu.
- **Copy/Paste properties** (Ctrl+Alt+C / Ctrl+Alt+V): copy fills, strokes, effects, radius, opacity, text style. Cheap and high value.

---

## 8. Keyboard shortcuts

### 8.1 Browser constraints (normal Chrome tab)

- **Cannot override:** Ctrl+W, Ctrl+Shift+W, Ctrl+T, Ctrl+Shift+T, Ctrl+N, Ctrl+Shift+N, Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+PgUp/PgDn, Alt+F4, and on Windows Ctrl+Shift+Q / Win-key combos. Keyboard Lock (`navigator.keyboard.lock`) can only capture some of these **in JS fullscreen**, and recent Chrome versions ask for permission. Not worth it.
- **Can override with `preventDefault()` on keydown:** Ctrl+D (bookmark), Ctrl+G / Ctrl+Shift+G (find next/prev), Ctrl+R (reload; Figma uses it for rename), Ctrl+K, Ctrl+L, Ctrl+S, Ctrl+P, Ctrl+O, Ctrl+F, Ctrl+E, Ctrl+J, Ctrl+H, **Ctrl+0 / Ctrl+= / Ctrl+-** (page zoom; must preventDefault or the UI zooms), Ctrl+[ / ] , F-keys except F11/F12 in some setups, Alt+letter (Windows menu access is harmless in Chrome). **Ctrl+wheel / pinch** needs a `{passive:false}` wheel listener with `preventDefault`.
- Listen on `window` in the **capture phase** and also inside each iframe (the runtime forwards keydown to the parent dispatcher). Otherwise shortcuts die whenever focus is in a frame.

### 8.2 Layout independence

- Match **letters by `event.code`** (`KeyR`, `KeyF`): the physical position, the same on QWERTZ/AZERTY. This is what Figma calls "keyboard layout" settings. For **symbol keys** (`[`, `]`, `\`, `/`, `=`, `-`), use `event.key` where layouts differ wildly, or show labels via `navigator.keyboard.getLayoutMap()` (Chromium) to render the cheat-sheet with the user's actual key caps.
- Ignore events where `event.isComposing` is set (IME), and ignore when focus is in an `input`/`textarea`/contenteditable, except for an explicit allow list (Esc, Ctrl+Z when not in a text field).

### 8.3 Library vs hand-rolled

- Options checked on npm: `tinykeys` 4.0.1 (~650 B, `event.key`/`code` matching, sequences), `react-hotkeys-hook` 5.4.0, `hotkeys-js` 4.1.4.
- **Recommendation: hand-roll a ~150-line registry** (`packages/ui/shortcuts`): `{id, combo(s) by code, when: (ctx)=>bool, run}`, one global capture listener, a **scope stack** (canvas / text-edit / panel-input / dialog), Mac/Win modifier normalization (`Mod` = Ctrl on Windows), and a single source for the **cheat-sheet dialog** (Ctrl+Shift+? as in Figma). Use `tinykeys` if you'd rather not write the parser; it fits this model.

### 8.4 Figma map (subset for phase 2; Windows modifiers)

Tools: V move, K scale (later), F frame, R rectangle, O ellipse (phase 8), L line (8), T text, P pen (8), H hand (space = temporary hand), Shift+C comment (cut).
Selection: Enter child, Shift+Enter parent, Tab / Shift+Tab sibling, Ctrl+A select all (in the parent), Esc deselect/up.
Edit: Ctrl+C/X/V, Ctrl+Shift+V paste over, Ctrl+D duplicate, Delete/Backspace, Ctrl+Z / Ctrl+Shift+Z (and Ctrl+Y), Ctrl+R rename, Ctrl+Alt+C / Ctrl+Alt+V copy/paste properties.
Structure: Ctrl+G group, Ctrl+Shift+G ungroup, **Ctrl+Alt+G frame selection**, Shift+A auto layout, Alt+Shift+A remove auto layout, Ctrl+Alt+K create component (phase 5).
Order: Ctrl+] forward, Ctrl+[ backward, Ctrl+Shift+] to front, Ctrl+Shift+[ to back.
Transform: arrows nudge 1 / Shift 10 (configurable), Shift+H flip horizontal, Shift+V flip vertical, Alt+W/A/S/D/H/V align top/left/bottom/right/h-center/v-center, Ctrl+Alt+T tidy up (later), Ctrl+Alt+H / V distribute (later).
Visibility: Ctrl+Shift+H show/hide, Ctrl+Shift+L lock/unlock.
View: Shift+0 100%, Shift+1 fit all, Shift+2 zoom to selection, Ctrl+= / Ctrl+- zoom, Shift+R rulers (later), Ctrl+\ hide UI.
Text: Ctrl+B/I/U, Ctrl+Shift+X strike, Ctrl+Alt+L/T/R align (Figma uses Ctrl+Alt+L/T/R for text align), Ctrl+Shift+> / < font size.
Misc: Ctrl+/ quick actions (command palette; worth it), Ctrl+Shift+? shortcuts.

---

## 9. Layers panel

### 9.1 Library choice (versions checked 2026-12-01)

- **Headless Tree** `@headless-tree/core|react` **1.8.1** (MIT): the official successor of react-complex-tree. Headless, plugin-based (selection, drag-and-drop with ordered drop + external drags, inline renaming, hotkeys, search), and designed to work with **any virtualizer**, claiming 100k+ items. It fits PLAN's monochrome design system because it renders nothing itself.
- **react-arborist 5.0.0**: batteries-included, with DnD (v5 moved to `@dnd-kit/core` 6.3.1), rename and react-window virtualization. It renders its own row container and has opinions about DnD feel. Fine, but harder to style and tie to the canvas DnD.
- **Custom:** a flattened list + `@tanstack/react-virtual` 3.14.31 + hand-written DnD. It is about 400 lines, and that is what Figma-like apps usually end up with.

**Recommendation:** Headless Tree + `@tanstack/react-virtual`. Fall back to custom if Headless Tree's DnD model fights the auto-layout semantics (e.g. "drop into a frame with auto layout at index i" vs "make absolute").

### 9.2 Design for 10k nodes

- Derive a **flat array of visible rows** `{id, depth, hasChildren, expanded}` from the doc store + the expanded set. Recompute it incrementally on structural ops only (not on style ops). A plain DFS over 10k nodes takes about 1 ms, fine on structure changes.
- Rows: fixed height 28px (PLAN control height), `React.memo` by id, each row subscribing with a **per-node Zustand selector** (name, type, hidden, locked, selected, hover) so a style change re-renders 0 rows and a selection change re-renders 2.
- Virtualizer with `overscan ≈ 10`, `estimateSize = 28`.
- **Selection sync:** canvas selection → `scrollToIndex(firstSelected, {align: 'auto'})` and auto-expand the ancestors of selected nodes (Figma does this, and collapses back on deselect only if they were auto-expanded; keep an `autoExpanded` set). Row hover → canvas hover outline (the same overlay hover state). Row click semantics: click = select, Shift = range (flattened order), Ctrl = toggle.
- **Rename:** double-click the name, or Ctrl+R with the canvas focused, opens an inline input. Enter commits (one op), Esc cancels, Tab goes to the next sibling's rename (Figma). Batch rename is later.
- **DnD reorder:** Figma's layers list is **top = front**, i.e. reversed child order. Our `children` array is in DOM order (first = back), so invert in the flatten step and in the drop index math. The drop zones per row are the top 25% (before), the middle 50% (inside, only for frames), and the bottom 25% (after). Dragging horizontally changes the depth when dropping after the last child (outdent). Dropping into an auto-layout frame → reorder op; into a plain frame → absolute, keeping the page position. Reuse the same `move` op as the canvas drag.
- Hide/lock eye and lock icons on row hover (always visible when active). Alt+click the eye = solo (later).
- Icons by type: frame (auto-layout direction icon when it has layout), text, image, component/instance (phase 5).

---

## 10. Suggested changes to PLAN.md

1. **Phase 2, first bullet:** replace "frame-runtime hit-tests and reports rects (batched per animation frame) → parent overlay" with "the parent calls the frame runtime **synchronously** (same-origin) for hit tests. The runtime **pushes** geometry diffs per rAF into a per-frame geometry cache + Flatbush index used by marquee, snapping and frozen frames. The overlay owns all pointer input (iframes are `pointer-events: none`)."
2. **Add a `packages/geometry`** (or put it inside `ops`): transform math, snapping, gap detection, measurement, flex drop-index. Pure, unit-tested, shared by the editor and MCP (agents' `move_nodes` can reuse the snap and constraint rules).
3. **Add a "gesture transaction" API** to `packages/ops` (begin / preview / commit / cancel, with time-window coalescing). PLAN's "each gesture = one step" needs it explicitly, plus the **ephemeral preview channel** over WebSocket, distinct from journaled ops.
4. **Rounding policy** in §2: store floats, round to 2 decimals on commit, a `snapToPixel` canvas setting (default on).
5. **Text model note** in §2: `runs` offsets are UTF-16 code units; `\n` = paragraph, ` ` = soft line break. The codec renders text as `div > p > span` to match Lexical, so editing causes no reflow.
6. **Tech stack table** additions: `@headless-tree/react` + `@tanstack/react-virtual` (layers, font list), `flatbush` (geometry index), `culori` (color), optional `tinykeys`. Pin `lexical@0.53.x` (monthly 0.x releases break APIs).
7. **Clipboard bullet:** "Figma-style: `text/html` with an embedded JSON payload + `web application/x-canvas-studio+json`; paste routing for own nodes / images / SVG / HTML / text; Copy as PNG (render service), CSS, HTML; copy/paste properties."
8. **Ordering inside phase 2** (it is L-sized and risky): (a) hit-test + selection + overlay + move/resize of absolute nodes + undo transactions; (b) layers panel; (c) properties panel (sizing / layout / fill / text basics); (d) auto-layout DnD; (e) snapping + measure; (f) Lexical text editing; (g) clipboard; (h) the remaining panel sections (effects, strokes per side, grid). Each step is usable on its own.
9. **Explicitly defer** from phase 2: Smart Selection spacing handles, Tidy up, the Scale tool (K), rotated multi-selection boxes, grid spans in DnD, canvas padding/gap handles. Keep them in the backlog.
10. **Paste HTML as nodes** depends on the codec HTML parser, which is scheduled in phase 3. Either move `codec` HTML→tree parsing into phase 2 or mark "paste HTML" as phase 3.

---

## Sources

Figma behavior
- Figma Help: Adjust alignment, rotation, position and dimensions (Shift 15° rotation, nudge 1/10, math in fields, `Mixed+100`, Ctrl disables snapping, flips Shift+H/V, Alt+W/A/S/D align): https://help.figma.com/hc/en-us/articles/360039956914
- Figma Help: Guide to auto layout (manual resize → Fixed, Ignore auto layout + Control-drag, double-click edge = hug, Alt+double-click = fill, alignment keys W/A/S/D/X/B, wrap, grid): https://help.figma.com/hc/en-us/articles/360040451373
- Figma Help: Select layers and objects (deep select, Enter/Shift+Enter/Tab): https://help.figma.com/hc/en-us/articles/360040449873
- Figma Help: Measure distances between layers (Alt hover, Cmd/Ctrl+Alt nested): https://help.figma.com/hc/en-us/articles/360039956974
- Figma Help: Keyboard shortcuts: https://help.figma.com/hc/en-us/articles/360040328653
- Figma Blog: Smart Selection: https://www.figma.com/blog/introducing-smart-selection/
- Figma Forum: touch vs contain marquee request: https://forum.figma.com/suggest-a-feature-11/subject-feature-request-toggle-selection-mode-touch-vs-contain-42612
- Figma Forum: snap to pixel grid / decimals: https://forum.figma.com/report-a-problem-6/snap-to-pixel-grid-and-decimal-point-position-issue-37769
- Figma Forum: text auto width → fixed on resize: https://forum.figma.com/t/figma-applies-the-hugh-content-to-the-width-and-height-but-i-only-want-to-apply-it-to-the-width/83520
- Figma plugin API `layoutPositioning`: https://developers.figma.com/docs/plugins/api/properties/nodes-layoutpositioning
- Figma clipboard format (figmeta in HTML): https://grida.co/docs/editor/features/copy-paste-figma and https://simonwillison.net/2024/Sep/19/the-webs-clipboard/

Reference code
- open-pencil (MIT): `packages/scene-graph/src/snap.ts`, `hit-test.ts`; `packages/core/src/editor/selection/hit-test.ts`; `packages/vue/src/canvas/transform/marquee.ts`, `rotation.ts`; `packages/core/src/constants.ts` (`LAYER_HIT_PAD = 3.5`)
- doop (AGPL, ideas only): `src/lib/snap.ts` (SNAP_PX 8), `elementResize.ts`, `flexLayout.ts`, `src/frame-runtime/drop.ts`, `edit.ts`, `text.ts`, `components/ElementPanel.tsx`
- tldraw 5.6.2 `BoundsSnaps.ts` / `SnapManager.ts` / `options.ts` (snapThreshold 8, dragDistanceSquared 16, gap_center/gap_duplicate): https://cdn.jsdelivr.net/npm/@tldraw/editor@5.6.2/src/lib/editor/managers/SnapManager/BoundsSnaps.ts and https://tldraw.dev/sdk-features/snapping
- Excalidraw `snapping.ts` (SNAP_DISTANCE 8, Ctrl inverts): https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/snapping.ts

Web platform
- Lexical: Shadow DOM and iframes: https://lexical.dev/docs/concepts/shadow-dom ; releases/changelog: https://github.com/facebook/lexical/releases
- Chrome: Web custom formats for the Async Clipboard API (Chrome 104): https://developer.chrome.com/blog/web-custom-formats-for-the-async-clipboard-api
- Chrome: Unsanitized HTML in the Async Clipboard API (Chrome 120): https://developer.chrome.com/docs/web-platform/unsanitized-html-async-clipboard
- Chrome: SVG support for the Async Clipboard API: https://developer.chrome.com/blog/svg-support-for-async-clipboard-api
- Chrome: EyeDropper API: https://developer.chrome.com/docs/capabilities/web-apis/eyedropper ; MDN: https://developer.mozilla.org/en-US/docs/Web/API/EyeDropper/open
- Chrome: Local fonts (`queryLocalFonts`, Chrome 103): https://developer.chrome.com/docs/capabilities/web-apis/local-fonts ; MDN: https://developer.mozilla.org/en-US/docs/Web/API/Window/queryLocalFonts
- Chrome: Keyboard Lock API: https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock ; Mozilla bug on reserved Ctrl+W/T/N: https://bugzilla.mozilla.org/show_bug.cgi?id=1203059
- web.dev: Pointer lock `unadjustedMovement` / promise: https://web.dev/articles/disable-mouse-acceleration ; MDN Pointer Lock: https://developer.mozilla.org/en-US/docs/Web/API/Pointer_Lock_API
- caniuse: `<input type=color>` alpha/colorspace (not in Chrome): https://caniuse.com/wf-input-color-alpha
- caniuse: contenteditable plaintext-only: https://caniuse.com/wf-contenteditable-plaintextonly ; EditContext: https://developer.chrome.com/blog/introducing-editcontext-api
- Headless Tree: https://github.com/lukasbach/headless-tree ; react-arborist: https://github.com/brimdata/react-arborist
- npm registry (versions as of 2026-12-01): lexical 0.53.0, @headless-tree/react 1.8.1, react-arborist 5.0.0, @tanstack/react-virtual 3.14.31, flatbush 4.9.0, rbush 4.0.1, tinykeys 4.0.1, react-hotkeys-hook 5.4.0, culori 4.0.2, colorjs.io 0.7.1, @tldraw/editor 5.6.2, prosemirror-view 1.44.0
