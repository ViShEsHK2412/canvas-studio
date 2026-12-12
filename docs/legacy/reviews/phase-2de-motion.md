# Phase 2d+2e review: motion

Scope: `apps/editor/src/canvas/Canvas.tsx` (`slideSiblings`, `placeLifted`, `siblingRects`, `clearLifted`, `finishStructure`), `packages/ui/src/components/popover.tsx` + `popover.module.css`, `slider.tsx` + `slider.module.css`, `color.tsx` + `color.module.css`, `apps/editor/src/ui/layers/*`, `apps/editor/src/ui/inspector/*`.
Lenses: skills `animate` and `web-animation-design` (Emil Kowalski, animations.dev); fixed constraints from DESIGN.md §7 and docs/FEEL.md §6 and §7.
Method: read the source, then checked the running app. `?__state=frame-selected#/states` was scanned with `getComputedStyle` on every element and `document.getAnimations()`, and a layer-row click was checked for the transitions it starts. The color popover was checked on `#/playground`, because no workbench fixture has a fill yet. The canvas reflow slide was reviewed in code only, since a hidden window cannot drive an iframe drag reliably.

## Verdict

**Motion: mostly compliant. There is one real interruption bug (the reflow slide keeps playing after Esc, drop or slot close) and one small spec miss (the layer selection highlight fades).** Nothing springs, scales, slides in, loops or blurs. The only movement is the 100 ms sibling `translate`, as FEEL §6 asks. The larger risks are per-frame React renders during gestures, which are performance rather than motion.

Runtime scan (frame-selected state, fine pointer, reduced motion off):

| Element | transition / animation |
|---|---|
| layers `.row` | `background-color 100ms ease-out` (**also runs on selection**, see #2) |
| layers `.tool` (hide/lock) | `background-color, color 100ms ease-out` |
| inspector `.textInput`, `.field`, `.select`, `.switchRow`, `.button`, `.iconButton` | `background-color[, color] 100ms ease-out` |
| `.slider` / `.value` | `background-color` / `color 100ms ease-out` |
| `.popover:popover-open` | `opacity 100ms ease-out` via `@starting-style`. Closes instantly (no `allow-discrete`). Focus returns to the swatch |
| running animations at rest | 0 |
| layer-row click | 2 `CSSTransition`s on `background-color` (new row fades in, old row fades out) |

## Constraint check

| Rule | Where | Status |
|---|---|---|
| Reflow slide: 100 ms, ease-out, `translate` only (FEEL §6) | Canvas.tsx:764-767 | Pass |
| Reflow slide is interruptible and starts from where siblings are | Canvas.tsx:740-749 measures the in-flight visual rect *before* the preview; 759 cancels and then measures the target | Pass while reflow stays active. **Fails on exit paths** (#1) |
| No slide under reduced motion | Canvas.tsx:756-760 cancels running slides and skips new ones | Pass |
| Never on drop | `finishStructure` starts no animation, and the commit re-renders the same order | Pass for new animations. A slide still playing is not cancelled (#1) |
| Lifted layer follows the pointer on the compositor | Canvas.tsx:718-737 sets `translate` directly, not through React | Pass (small read/write interleave, #5) |
| Popover: opacity 0→1 100 ms, anchored, no scale/slide, exit instant (DESIGN §7) | popover.module.css:15-23; popover.tsx:44-45 places before paint | Pass |
| Slider fill/handle instant | slider.module.css (no transition on `.fill`/`.handle`) | Pass |
| Picker thumbs instant | color.module.css (no transitions) | Pass (they move by `left`, #6) |
| Hover only on fine pointers | layers.module.css:78, 96, 177; inspector.module.css:83; slider.module.css:130; color.module.css:45 | Pass |
| Reduced motion zeroes `--dur-hover`/`--dur-fade` | tokens.css:105-110 covers every CSS transition above | Pass |
| No height animation, no rotating chevron in the tree | layers.module.css (chevron swap, no transition) | Pass |
| Selected state is instant (`animate`: "a high-frequency selection highlight should be instant"; DESIGN §7 "everything else instant") | layers.module.css:61, 67-70 | **Fail** (#2) |

## Findings

| # | Severity | File:line | Current | Proposed | Rule / skill |
|---|---|---|---|---|---|
| 1 | Medium | Canvas.tsx:692-700 (`clearLifted`), 827, 928-931 | Sibling slides are cancelled only when the *next* slide starts (759). If the slot closes (the pointer leaves the source parent, 827 → no slide), or on **Esc** or **drop** within 100 ms of a slot change, the running WAAPI animation keeps its old offset against the new layout. Siblings jump to a wrong place and then slide, for up to 100 ms. FEEL §6 says Esc returns "instantly" and nothing moves on release. | Keep the animated elements on the `Structure` (`s.sliding: Animation[]`). In `clearLifted` (called on non-reflow, Esc and drop), `for (const a of s.sliding) a.cancel()`. That is a one-line, instant settle. Leave the slot-close jump un-animated: it is rare and the pointer has already left. | `animate` › Interruptibility; FEEL §6 "never on drop", "Esc … instantly" |
| 2 | Low | layers.module.css:61 (transition on `.row`), 67-70 | `background-color 100ms` applies to every background change, so selection (click, Shift/Ctrl click, arrow keys, canvas-driven selection) fades in and out. Verified: one click starts two `CSSTransition`s. Arrow-key navigation through the tree trails by 100 ms on every step. | Scope the transition to hover: move `transition` inside the `@media (hover: hover)` block on `.row:hover`, or add `transition: none` to `.row[data-selected]` and to the rule that clears it. The same applies to `.row[data-drop]` (box-shadow, already instant). | `animate` › "Never animate keyboard-initiated actions"; DESIGN §7 "everything else instant" |
| 3 | Medium (perf) | edit.ts:15-19, Inspector.tsx:25; docStore.ts:177-186 | Every `setPreview` emits synchronously, and `useSyncExternalStore` re-renders the whole `SelectionInspector` in the same task. During a canvas move, resize or reflow drag, and during an inspector scrub or picker drag, the panel re-renders once per pointer frame, before the overlay's rAF. FEEL §7: "panels never block the overlay frame (overlay first, panels in a later task)". With a large multi-selection, `opsFor` and `shared()` also run over every node each frame. | Coalesce the panel's subscription to at most one render per frame, after the overlay. For example, a `subscribe` wrapper that defers the listener with `requestAnimationFrame`/`MessageChannel`, or `useDeferredValue(nodes)` for the read-only sections. Measure with a 500-node selection: the target is ≤ 6 ms main thread per gesture frame. | `web-animation-design` › "Re-renders on every frame = dropped frames"; FEEL §7 |
| 4 | Low (perf) | useLayerRows.ts:22-34; LayersPanel.tsx:386, 516 | `flattenTree` runs once per document version, so on every preview frame of a canvas drag. It is O(expanded rows), not O(window), so a fully expanded 10k-layer tree flattens 10k rows per frame. `setIndicator` on every pointermove and `setScrollTop` on every scroll event re-render `LayerTree` and every windowed row (`LayerRowView` is not memoized, and `onToggleOpen` is an inline closure). | Skip `flattenTree` while `store.gestureActive` and only x/y changed (the existing `reuseRows` already returns the old array; the cost is the flatten itself). Wrap `LayerRowView` in `memo` with stable callbacks. Only call `setIndicator` when the indicator changed. | `animation-performance` › per-frame React renders |
| 5 | Low (perf) | Canvas.tsx:718-737 | For each lifted node, `placeLifted` writes `translate=''`, reads `measureNode` (forced style/layout), then writes again. With N lifted nodes that is N forced layouts per frame, all inside the pointer handler. | Batch: clear all translates, measure all, then write all. One forced layout per frame instead of N. | Layout thrash; FEEL §7 ≤ 8 ms reflow preview |
| 6 | Info | color.tsx:317, 332, 346; slider.tsx:225, 238 | Picker thumbs and slider fill/handle move by `left`/`width` through a React render on each pointermove. They are instant (correct per §7) and inside a small, contained box, so the layout cost is negligible. | No change now. If profiling ever shows it, use `translate` and `scaleX` on a fixed-size element. | `animate` › Performance |
| 7 | Info | Canvas.tsx:740-749, 829 | `siblingRects` reads every child's rect on each slot change, so a 1,000-child auto layout costs 1,000 `getBoundingClientRect` calls plus 1,000 WAAPI animations. FEEL §7 says to drop the animation if the reflow preview costs more than 8 ms. No such fallback exists. | Skip the slide (instant reflow) above about 200 siblings, or when the previous `updateGesture` exceeded 8 ms. | FEEL §7 auto-layout reflow budget |
| 8 | Info | Canvas.tsx:762 | The slide delta is un-rotated by `parentBox.angle` only. That is correct for the `translate` property (applied in the parent's space) as long as `angle` is the cumulative world angle of the parent. If it is the parent's own angle only, siblings inside a rotated grandparent slide along a skewed path. | Confirm `parentBox.angle` is cumulative. If not, sum the ancestors' angles (as `n.parentAngle` already does for the lifted node). | Correctness of the one canvas animation |

## Outside motion (seen while reading; for the break/interface passes)

- `Inspector.tsx:30` calls `editorFor(services)` on every render, so the editor's `base` ("the nodes as saved") resets to `null` on each preview frame. From the second frame of a scrub, `base = current()` reads the **previewed** nodes, and `nudge.flush()` runs every frame. Absolute writes still land correctly, but any `extra` ops (for example constraint children on W/H scrubs) are computed from a moving base. Hoist the editor with `useMemo(() => editorFor(services), [services])`, or keep `base` in a ref.
- The workbench fixtures (`apps/editor/src/dev/States.tsx`) only describe pages and frame names. No fixture has fills, strokes, effects, text or auto layout, so the color popover and the reflow slide cannot be shown at `#/states`. Adding those fixtures is the job of the state-machine pass.
