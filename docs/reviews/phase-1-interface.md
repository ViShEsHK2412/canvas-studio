# Phase 1 interface review: the canvas

Reviewed 2026-12-04 with `better-interface` (and its owning skills `better-accessibility`, `better-layout`, `better-writing`, `better-typography`, `better-colors`, `better-ui`), then `animate` and `web-animation-design` for motion. `stageshow` does not apply: it is for faux product UI and marketing demos, and this is the real editor.

Read-only review. No source edited, nothing committed, dev server untouched. One frame edit made during verification (Hidden on "Pricing — Desktop") was undone with Ctrl+Z, and the switch reads off again.

## Scope and coverage

**Scope.** Phase 1 additions only:

- `apps/editor/src/canvas/`: `Canvas.tsx`, `cameraStore.ts`, `frameRenderer.ts`, `interaction.ts`, `overlay.ts`, `canvas.module.css`
- `apps/editor/src/ui/Editor.tsx`: the `CanvasPlaceholder` empty-state overlay (plus `editor.module.css` for its styles, and `shortcuts.ts` for how it interacts with the canvas keys)
- `packages/geometry` (`camera.ts`, `wheel.ts`, `lod.ts`) and `packages/codec` (`css.ts`)

**Stack.** React 19 with CSS Modules in `@layer app`, tokens from `packages/ui` `tokens.css` (DESIGN §12). The camera lives outside React. The overlay is a DPR-aware canvas2D. Frames are same-origin `srcdoc` iframes with no scripts.

**Convention docs found.** `PLAN.md` (Phase 1), `DESIGN.md` (§3 color, §7 motion, §10 canvas overlays, §11 layout), `docs/FEEL.md` (the feel spec), and the Phase 0 reviews in `docs/reviews/`. There is no `CLAUDE.md`, `AGENTS.md` or `CONTRIBUTING.md`. These are deliberate and are not findings: monochrome, dark only, minimal motion.

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | `Canvas.tsx` key handlers (200–260, 447–460), viewport role and label (462–489), iframe `aria-hidden`/`tabIndex`; `shortcuts.ts` scope rules; keyboard alternatives in `Editor.tsx` (Frames list, X/Y/W/H fields). Runtime: Space keydown on a focused panel button | 1 HIGH, 1 MEDIUM |
| Layout | Hit geometry in `interaction.ts`, `frameAt` in `Canvas.tsx:268`, overlay title band, empty-state grid overlay (`editor.module.css:51–91`). Runtime: click near the bottom edge of a frame at fit-all zoom | 3 MEDIUM, 1 LOW |
| Writing | Empty-state, connecting and failure copy (`Editor.tsx:232–265`), viewport `aria-label` (`Canvas.tsx:470`), gesture labels `Move …` / `Resize …` | Clear |
| Typography | Overlay title font (`overlay.ts:81`), empty-state type (`editor.module.css:81–91`), frame `srcdoc` base font | 1 LOW |
| Colors | Overlay colors against DESIGN §10 and §3.3 (`#a3a3a3` on `#0a0a0a` is 7.8:1; `#fafafa` is 19:1), dual-stroke selection and hover | Clear (the hard-coded hex is folded into the LOW title row) |
| UI polish | LOD tiers and the parked state (`lod.ts`, `canvas.module.css`), hidden-frame treatment, cursors, codec stroke painting, raster cap, motion (`will-change`, settle). Runtime: LOD tiers after zoom-out, hidden frame live vs placeholder | 1 HIGH, 3 MEDIUM, 3 LOW |

## Findings

| Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| HIGH | ui | `apps/editor/src/canvas/canvas.module.css:35-37`; `Canvas.tsx:513-521`; `packages/geometry/src/lod.ts:377-381` | `.frame[data-tier="parked"] { visibility: hidden; }`, and `FrameHost` renders only `<LiveFrame>` for `parked` | In `FrameHost`, render the placeholder for every tier except `live`, and keep the parked iframe mounted but hidden: `{tier !== 'live' && <div className={s.placeholder} …/>}{tier !== 'placeholder' && <LiveFrame id={id} />}`, and move the CSS to `.frame[data-tier="parked"] .iframe { visibility: hidden }` | **Content disappears.** After zooming out, the last 8 frames that were live become `parked`, and parked means invisible, even when they are on screen. Measured: after Shift+2 on Pricing and a Ctrl+wheel zoom-out, 8 parked hosts were in the viewport with `visibility: hidden` (133 px wide each). Only their names remained, so these frames show up as holes in the board. PLAN says parked = "iframe kept, hidden", but the user should still see a placeholder there. |
| HIGH | accessibility | `apps/editor/src/canvas/Canvas.tsx:202-219` (also `227-240`) | `const isTyping = … /^(INPUT\|TEXTAREA\|SELECT)$/ …; if (e.code === 'Space' && !mod) { e.preventDefault(); … }` on `window`, for any focus target | Reuse the shell's rules: `import { isTypingTarget, isShortcutSurface } from '../ui/shortcuts.ts'` and return early unless `!isTypingTarget(e.target) && isShortcutSurface(e.target)` for Space and the Shift+0/1/2 keys. Ctrl+=/− can stay global | **Systemic keyboard failure.** Space is cancelled on every focused button in the editor (pages and frames list, icon buttons, Delete frame). Measured: keydown Space on the focused "Screen 3" list button gave `defaultPrevented: true` and set `data-hand` on the canvas. Chromium activates a button on Space only when keydown is not cancelled, so Space no longer presses buttons, and Space no longer scrolls the panels. Shift+1 fit-all also fires while a panel control has focus (`defaultPrevented: true`). This breaks the WCAG 2.1.4 scoping that `shortcuts.ts` already applies to F and Delete. |
| MEDIUM | layout | `apps/editor/src/canvas/Canvas.tsx:268-279` | One pass, topmost frame first, testing `inBody \|\| inTitle`, with a title band `Math.max(r.width, 40)` × 20 px even when no title is drawn | Use two passes: frame bodies first (topmost wins), then title bands. Size each band to `measureText(name).width + 4` × 20 (FEEL §3), and hit-test it only when the overlay draws the title (`r.width >= 24`) | **Clicks land on the wrong frame.** FEEL's hit priority tests node bodies before frame titles. At fit-all zoom (7.4%) the frames are 14.8 px apart, so the 20 px title band of the frame below covers the bottom of the frame above. Measured: a click 3 px above the bottom of "Screen 32" selected "Screen 40", and a drag there would move the wrong frame. |
| MEDIUM | accessibility | `apps/editor/src/canvas/Canvas.tsx:221-240` | Only Ctrl+=/−, Shift+0/1/2 are handled | Add `mod && e.code === 'Digit0'` → `e.preventDefault(); camera.set(zoomTo(camera.camera, 1, center))`. Add bare `Equal`/`Minus` (no modifier, on the shortcut surface) → `zoomStep` | **The FEEL §8 Phase 1 key map is incomplete.** Ctrl+0 is not cancelled (measured `defaultPrevented: false`), so Chrome resets its page zoom and rescales the whole editor UI instead of setting the canvas to 100%. Bare `=`/`-` do nothing (zoom stayed 0.02). |
| MEDIUM | ui | `packages/codec/src/css.ts:216`; `Canvas.tsx:513-518`; `canvas.module.css:38-40` | `if (node.hidden) css.display = 'none'` also applies to the root, while the host gets `opacity: 0.3` | `if (node.hidden && !isRoot) css.display = 'none'`, so a hidden top-level frame shows its content at 30% in every tier | **A hidden frame looks different at each zoom level.** Measured on Pricing with Hidden on: the live tier showed host opacity 0.3 with root `display: none`, so the frame was empty. The placeholder tier paints the fill at 30%. The same frame flips between blank and tinted as the LOD tier changes. |
| MEDIUM | ui | `apps/editor/src/canvas/Canvas.tsx:107, 138, 181-192, 353-361` | `hover.current` is updated only on `pointermove`, and the overlay draws it whenever `drag.kind === 'idle'` | On every camera change, set `hover.current = null`. 64 ms after the last change (FEEL §1, §7), recompute `frameAt(lastPointer)` and schedule a redraw | **Hover stops matching what a click would select.** When a wheel pan or zoom moves content under a still cursor, the hover outline stays on the old frame. This breaks FEEL decision 9 ("hover equals click; suppressed while the camera moves"). Found in source; the stale outline was not checked at runtime. |
| MEDIUM | layout | `apps/editor/src/canvas/interaction.ts:26-39`; `overlay.ts:50` | Corner hit boxes are 14 px at every on-screen size, and the four 8 px corner squares are always drawn | Follow FEEL §2's small-object rule: below 8 px, `return null` and draw no handles. Below 24 px, push each corner's hit centre outward by `HANDLE_HIT / 2` so the body stays grabbable for moving | **Small frames can't be moved.** A selected frame under 14 px on screen is fully covered by corner hit boxes, so every press starts a resize and never a move. This is common at fit-all zoom with small frames. Found in the geometry code. |
| MEDIUM | ui | `apps/editor/src/canvas/Canvas.tsx:248-251` | `onBlur` only clears `space` | Also call `onPointerCancel()` (which runs `finishGesture(false)`) | **A drag survives losing focus.** FEEL §2 says window blur cancels the gesture and restores the start state. Alt-Tab during a drag leaves the preview applied until the next pointer event. |
| MEDIUM | layout | `apps/editor/src/ui/Editor.tsx:89-121` (TopBar) | No zoom readout or zoom menu. Fit all and 100% exist only as Shift+1 and Shift+0 | Add the DESIGN §11 `100% ▾` control to the top bar, showing `Math.round(zoom*100)%` with tabular-nums, and a menu with Zoom in, Zoom out, 100%, Fit all and Fit selection, each with its `Kbd` | **No zoom level or fit control on screen.** Users can't tell the zoom level, and pointer users have no way to fit or reset the view. DESIGN §11's layout includes this control. |
| MEDIUM | ui | `packages/codec/src/css.ts:132-145` | Inside strokes are `inset 0 0 0 Wpx` `box-shadow` | Follow PLAN Phase 1: draw strokes on a `::after` overlay (`position:absolute; inset:0; border-radius:inherit; pointer-events:none; box-shadow:inset …`) so they paint above the children | **Inside strokes are hidden by children.** An inset box-shadow paints below in-flow children, so a filled child covers the frame's inside stroke. Figma draws strokes on top, and the canvas and the export would both be wrong. Found in source; no stroked frame in the sandbox to measure. |
| LOW | ui | `packages/geometry/src/camera.ts:131-133` | `Math.min(8, Math.ceil(zoom - 1e-9))` | `Math.min(16, …)` | FEEL §1 caps sharpening at k = 16. Measured k = 8 at 6400%, so zoom levels from 800% to 1600% raster from an 8× bitmap and text goes soft. |
| LOW | ui | `apps/editor/src/canvas/Canvas.tsx:331-336` | Middle button handled only on `pointerdown` | Add `onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }}` | PLAN Phase 1 says to cancel `mousedown` to stop Windows middle-click autoscroll. Not verified: synthetic events do not trigger autoscroll. |
| LOW | ui | `apps/editor/src/canvas/Canvas.tsx:355`; `canvas.module.css:13-18` | An inline `style.cursor = HANDLE_CURSOR[…]` beats `[data-hand] { cursor: grab }` | Skip the handle cursor while `space.current` is set (`style.cursor = space.current ? '' : …`) | With Space held over a handle, the cursor still shows resize even though a press will pan. |
| LOW | ui | `apps/editor/src/canvas/Canvas.tsx:373, 447-456` | `select(d.frameId)` at drag start, and Escape only clears the preview | Store the prior `selectedId` in the `moving`/`resizing` state and restore it in `finishGesture(false)` | FEEL §2 says Esc restores the pre-gesture state. Measured: Escape reverted the position (80,40 restored) but the selection stayed changed. |
| LOW | typography | `apps/editor/src/canvas/overlay.ts:95-102` | Frame names are hard-clipped at the frame width, with `'#fafafa' : '#a3a3a3'` literals | Truncate with `…` using `measureText` (the full name is still in the Frames list), and read `--fg`/`--fg-muted` once from `getComputedStyle(document.documentElement)` | Names are cut mid-glyph with no ellipsis, and the overlay colors can drift from the tokens. |

## Verification

All runtime checks ran in a fresh tab on `http://127.0.0.1:5173/`, by dispatching events on `[aria-roledescription="canvas"]` and reading the DOM after waiting at least 600 ms for rAF. The tab is closed.

**Passed**

- **Zoom to cursor.** Ctrl+wheel `deltaY -30.5` at viewport (300, 200): the zoom ratio was 1.52625, against an expected `2^(30.5/50)` = 1.52626, and the world point under the cursor came back at (299.999, 199.999).
- **Keyboard ladder and range.** Shift+0 gave 1. Ctrl+= went 2, 4, 8, 16, 32, 64, then stayed at 64. Ctrl+− went 32 down to 0.03125, then 0.02, then stayed at 0.02. This matches FEEL §1 (2%–6400%, power-of-two rungs, viewport center).
- **Settle.** One second after the last zoom at 64×, `data-moving="false"` and the world had `zoom: 8` (integer re-raster). `SETTLE_MS = 150` (`cameraStore.ts:4`).
- **Drag threshold and full delta.** Press, then +2 px left the frame at left 80. +3 px moved it to 83, the full delta with no 3 px lag. +40/+10 moved it to (120, 50).
- **Escape cancel.** Escape mid-drag put the frame back at (80, 40). Pointer-up afterwards committed nothing.
- **Handle constants.** 8 px drawn, 14 px corner hit, 8 px edge bands (`interaction.ts:6-8`). Fit padding 40/56 with fit-selection max 16 (`Canvas.tsx:37-38, 239`). Wheel model constants match FEEL §1 (`wheel.ts`).
- **Overlay contrast.** Computed from the tokens: name `#a3a3a3` on `#0a0a0a` is 7.8:1, and selected `#fafafa` is 19:1.
- **Keyboard alternative to dragging (WCAG 2.5.7).** Frames can be selected from the Frames list, and moved or resized with the X/Y/W/H fields (`Editor.tsx:331-391`).

**Failed (in the table)**

- Parked frames hidden while on screen.
- Space and Shift+1 cancelled on a focused panel button.
- A click near a frame's bottom edge selected the frame below.
- Ctrl+0 not cancelled; bare `=` did nothing.
- A hidden live frame renders blank.
- Selection not restored on Escape.

**Not verified**

- Screenshots: the window is throttled, so there was no visual pass.
- Stale hover outline during wheel motion (found in source only).
- Middle-click autoscroll.
- Window-blur cancel at runtime.
- Small-frame handle hit at runtime.
- Inside-stroke painting with children.
- The empty-state overlay rendered: the sandbox has no empty page and I did not create one. It was reviewed from code: copy, `pointer-events` pass-through and the 18/14 px type all follow DESIGN.
- 320 px and 200% zoom for the empty state.
- Real trackpad and mouse-notch feel.

**Observation outside scope.** After undoing the Hidden toggle with Ctrl+Z, the top bar read "Nothing to undo" **and** "Nothing to redo", with both buttons disabled. A redo step should have existed. This is worth checking against the Phase 0 history code.

## Motion

The canvas follows DESIGN §7 and FEEL decision 10: zoom, fit and pan are instant, and the overlay has no animation (DESIGN §10).

| Before | After | Why |
| --- | --- | --- |
| `.world[data-moving="true"] { will-change: transform }` | Keep it | `will-change` names the animated property and is present only while the camera moves, so no layer is held at rest. |
| Instant keyboard zoom and fit | Keep it | Keyboard zoom runs hundreds of times a day, and animating it would make it feel slow. |
| No `prefers-reduced-motion` rule in `canvas.module.css` | Nothing to add | Nothing on the canvas animates, so there is no motion to gate. The 100 ms hover on list rows already uses `--dur-hover`, which tokens set to 0 under reduced motion. |
| Transform-to-`zoom` swap at settle (`Canvas.tsx:76-78`) | Check by hand at 125% and 175% | Not verified: the throttled window prevented frame-by-frame inspection. A sub-pixel jump when `k` changes would read as a flicker 150 ms after every zoom. |

## Verdict

**Block.** Two HIGH findings remain:

- Parked frames disappear while they are on screen.
- The global Space handler cancels Space on every focused button.

Every domain was inspected. No domain is `Not reviewed`.
