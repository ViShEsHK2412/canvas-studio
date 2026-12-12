# 03 · Canvas engine comparison

This document asks which engine should own the infinite canvas: pan, zoom, culling, hit testing, and the lifecycle of the live web objects that sit on it. It covers the spec's candidates (§3.1 GPUCanvas, §3.3 tldraw, Excalidraw, PixiJS, Konva, Fabric, "other infinite DOM canvas implementations"), the projects found while researching, and the camera code already in this repo (`packages/geometry`).

Labels: **[measured]** = run on this machine (Windows 11, Chrome 158). **[source]** = read in a cloned repo at the commit named. **[doc]** = official documentation. **unverified** = reported elsewhere or inferred, and not checked. Commits are the HEADs of the shallow clones made on 2026-12-11.

---

## TL;DR

- **No existing engine does "live near, snapshot far".** Every one we read either keeps every object mounted and running, or unmounts it and loses its state. None swaps an object between a live runtime, a paused one and a cached image. [source]
- **The ones that host DOM** (tldraw, Excalidraw, React Flow, GPUCanvas) all get the lifecycle wrong for us:
  - tldraw hides culled shapes with `display:none` and keeps them mounted.
  - Excalidraw mounts an embed the first time it is seen and never unmounts it.
  - React Flow unmounts offscreen nodes, so an iframe reloads when it comes back.
  - GPUCanvas keeps every node mounted and executing in the main document.
- **PixiJS, Konva and Fabric cannot host live HTML.** They draw to a `<canvas>` and can only lay DOM on top of it. [doc]
- **Keep our own camera** (`packages/geometry/src/camera.ts`, `wheel.ts`). It is small, tested, and already tuned to Figma's wheel behaviour on Windows. **Rewrite `lod.ts`** for the three object states (live, paused, unloaded) and the Design Studio live budget.
- **Borrow three techniques:**
  - tldraw's `Node.moveBefore` "parking lot", which moves an iframe without reloading it;
  - pmx-canvas's `will-change: transform` toggle, which our legacy canvas already does;
  - Design Studio's `liveViews.ts` budget (MIT).

---

## 1. What the engine has to do

From [01-product-requirements](01-product-requirements.md):

| Need | Source | Consequence for the engine |
|---|---|---|
| Smooth pan and zoom with about 100–200 objects (20 rounds × 5) | R1, §7 | Scale target is hundreds, not tens of thousands. A linear scan per frame is fine. |
| Objects run real JS and take real input | R3 | Objects are real documents, not drawings. |
| Objects cannot affect each other or the editor | R4 | Each object is a **cross-origin iframe** at `http://<id>.obj.localhost:PORT/`. See [05](05-html-runtime-research.md). |
| Far zoom shows snapshots, near zoom shows live pages | R10 | The engine needs a per-object lifecycle with three states. |
| Free drag anywhere | R8 | The layout is plain world rects. No graph or edge model is needed. |

The three object states (product decision, not re-argued here):

| State | When | What is on screen | JS |
|---|---|---|---|
| **live** | Near view, within budget. About 16–30 live at once, one new mount per 150 ms, 5 s grace before eviction, LRU unload (Design Studio `liveViews.ts`) | The real iframe | Running |
| **paused** | Visible but over budget, or not focused (Onlook-style) | A PNG captured just before freezing | Frozen. It resumes in the same state. Mechanism: **pending spike, see 05** |
| **unloaded** | Far zoom, or evicted | Cached PNG only | None. The iframe is removed. |

The engine therefore has to answer, for every frame of camera movement: which objects are visible, how large each one is on screen, and which state each should be in. Then it has to move a few objects between states without blocking pan.

---

## 2. Candidates

### 2.1 tldraw — study, do not reuse

| Field | Value |
|---|---|
| URL | https://github.com/tldraw/tldraw |
| Licence | Source-available, **not open source**. "Use the Software in Development Environments" only; production needs a trial, commercial or hobby key, and the hobby key requires a watermark. [source `LICENSE.md` @ `eace0da`] |
| Language / framework | TypeScript, React. npm `tldraw` **5.7.0** [source] |
| Architecture | `Editor` state machine plus a reactive store. Shapes are `ShapeUtil` classes. HTML shapes render JSX inside `HTMLContainer`, a plain `<div class="tl-html-container">`. |
| Important files | `packages/editor/src/lib/hooks/useShapeCulling.tsx` (culling toggles `display`); `editor/derivations/notVisibleShapes.ts`; `managers/SpatialIndexManager/RBushIndex.ts` (R-tree, `rbush ^3.0.1`); `packages/tldraw/src/lib/shapes/embed/EmbedShapeUtil.tsx`; `packages/editor/src/lib/license/LicenseManager.ts`; `apps/examples/src/examples/shapes/tools/persistent-iframe-shape/` |
| Relevant APIs | `ShapeUtil.component()`, `getCulledShapes()`, `moveElementInto` (uses `Node.moveBefore`) |
| Reusable | Ideas only: R-tree culling, the "inert iframe until double-click" model, the `moveBefore` parking lot (§4.1) |
| Dependencies | React 18/19, `rbush`, its own store and signals packages |
| Release activity | Very active; commit on 2026-12-11 [source] |
| Maintenance | Company-backed |
| Windows | Browser library; nothing platform-specific |
| Limitations | **Culled shapes stay mounted** (`display:none`), so a culled iframe keeps running. A culled *same-origin* iframe runs at full rate [measured, [07](07-windows-compatibility.md) §4.3]. No thumbnail concept. Licence gate: with no key in a production build on a custom origin, `LicenseProvider.tsx` renders `<LicenseGate/>` instead of the editor; on `http://localhost` it runs with a watermark. [source] Whether one person's daily local use counts as a "Development Environment" is a legal reading: **unverified**. |
| Integration complexity | High: a whole editor model to adopt, plus the licence |
| Recommendation | **Study** |

### 2.2 Excalidraw — study (small)

| Field | Value |
|---|---|
| URL | https://github.com/excalidraw/excalidraw |
| Licence | MIT |
| Language / framework | TypeScript, React. npm `@excalidraw/excalidraw` 0.18.1 [source @ `02fbf77`] |
| Architecture | Shapes are drawn on a 2D `<canvas>`. Embeddables (iframes) are DOM laid over it. |
| Important files | `packages/excalidraw/components/App.tsx` → `renderEmbeddables()` (around line 1725) |
| Relevant APIs | Embeddable element type, `validateEmbeddable` |
| Reusable | The lazy first mount (`initializedEmbeds`), which is the first half of our lifecycle |
| Dependencies | React, roughjs, perfect-freehand and others |
| Release activity | Active (commit 2026-12-09) |
| Maintenance | Company-backed (Excalidraw+) |
| Windows | Browser library |
| Limitations | An embed renders the first time it is visible and **never unmounts** (`shouldRender = isVisible \|\| hasBeenInitialized`). Offscreen embeds get `width:0;height:0`, which throttles cross-origin frames but not same-origin ones [measured]. No thumbnail tier, no cap. Design Studio had to add its own budget on top for exactly this reason. [source] |
| Integration complexity | High as an engine (canvas-first model); trivial to copy the lazy-mount idea |
| Recommendation | **Study** `renderEmbeddables` only |

### 2.3 React Flow / xyflow — reject as engine

| Field | Value |
|---|---|
| URL | https://github.com/xyflow/xyflow |
| Licence | MIT |
| Language / framework | TypeScript, React. `@xyflow/react` **13.1.0** [source @ `a50bf03`] |
| Architecture | Nodes are DOM inside one CSS-transformed pane. d3-zoom pan and zoom. |
| Important files | `packages/react/src/hooks/useVisibleNodeIds.ts`; `packages/system/src/xypanzoom/eventhandler.ts` |
| Relevant APIs | `onlyRenderVisibleElements`, `noWheelClassName`/`nowheel` |
| Reusable | Nothing we need. Onlook v2 and Frameground both use it, which shows it can host frames ([02](02-existing-project-analysis.md)). |
| Dependencies | d3-zoom, d3-drag, zustand |
| Release activity | Active (commit 2026-12-10) |
| Maintenance | Company-backed (xyflow) |
| Windows | Browser library |
| Limitations | `onlyRenderVisibleElements` does a **linear** `getNodesInside` scan and **unmounts** offscreen nodes, so iframes reload and lose state. `nowheel` works for DOM nodes, not iframes: a wheel event inside an iframe never reaches the parent. Built around graphs and edges, which we do not need. [source] |
| Integration complexity | Medium |
| Recommendation | **Reject** |

### 2.4 PixiJS, Konva, Fabric.js — reject

None of them can draw live, interactive HTML inside their scene. Each draws to a `<canvas>`, and HTML is a DOM element positioned on top that the app has to keep in sync.

| | PixiJS | Konva | Fabric.js |
|---|---|---|---|
| URL | https://github.com/pixijs/pixijs | https://github.com/konvajs/konva | https://github.com/fabricjs/fabric.js |
| Licence | MIT | MIT | MIT |
| Language | TypeScript, WebGL/WebGPU | TypeScript, Canvas 2D | TypeScript, Canvas 2D |
| HTML story | v8 `DOMContainer` (experimental) positions a real element *over* the canvas. Since 8.19, `HTMLSource` wraps Chrome's HTML-in-Canvas as a texture [doc / third-party docs, see [04](04-gpu-rendering-research.md)] | react-konva-utils `Html` "will just create a div element and put it on top of the canvas"; it is "not visible if you try to export canvas as image" [doc] | None first-party; "overlay a DOM element yourself" (**unverified**, general knowledge) |
| Release activity / maintenance | Active (8.19 is recent) | Not checked | Not checked |
| Windows | Browser | Browser | Browser |
| Limitations | A canvas scene *plus* a DOM layer we would still have to sync. HTML-in-Canvas paints blank for cross-origin iframes [measured, [04](04-gpu-rendering-research.md) §3]. | Same overlay problem | Same overlay problem |
| Integration complexity | High for no gain | High for no gain | High for no gain |
| Recommendation | **Reject** | **Reject** | **Reject** |

The spec warns: "Do not recommend a vector canvas simply because it supports many shapes. My primary content is executable web elements." These three are vector canvases.

### 2.5 GPUCanvas (as an engine) — study, do not adopt

Full rendering analysis is in [04 §2](04-gpu-rendering-research.md). Here we only ask whether it can own the canvas.

| Field | Value |
|---|---|
| URL | https://github.com/berkantay/gpucanvas |
| Licence | MIT |
| Language / framework | TypeScript, vanilla DOM core, optional `gpucanvas/react` binding; no runtime dependencies |
| Version / commit | 0.7.0, `ebca0cd` (2026-11-30) [source] |
| Architecture | Nodes are **elements of the host document** (`addNode(element, rect)`), packed onto 2048 px pages inside `<canvas content="drawable">`. Pages are rasterised into a WebGPU atlas with HTML-in-Canvas and drawn as instanced quads. |
| Important files | `src/core/base.ts` (camera, node registry, queries); `src/gpu/backend.ts`; `src/gpu/live.ts`; `src/gpu/plan.ts`; `src/gpu/pages.ts`; `src/features/agent.ts` |
| Relevant APIs | `createGpuCanvas()`, `addNode`/`removeNode`, `createAgentView(canvas).describe()` |
| Reusable | The planner, atlas and live-node ideas (MIT); the agent-view JSON shape |
| Dependencies | None at runtime. Needs Chrome/Edge 157+ with WebGPU and HTML-in-Canvas. |
| Release activity | 77 commits and 15 npm versions between 2026-11-12 and 2026-11-30 [source] |
| Maintenance | One main author, about four weeks old at research time. README: "Status: early (0.7). The API can still change." |
| Windows | Nothing Windows-specific. All published benchmarks are from an M-series Mac. |
| Limitations | Hit testing is a **linear scan**: `nodeAt` walks every node (`src/core/base.ts:80`). Change detection is a `MutationObserver` on the host subtree (`src/gpu/backend.ts:460`), which cannot see inside iframes. **Nodes are never unloaded**: they are parked with `content-visibility: hidden` and keep executing. Only one node is interactive at a time. [source] |
| Integration complexity | High, and it would fight our isolation model: our objects are cross-origin iframes, which it cannot draw and whose changes it cannot see |
| Recommendation | **Study** |

### 2.6 Smaller infinite-DOM canvases

| Project | Licence | What it is | Lifecycle | Recommendation |
|---|---|---|---|---|
| **Kritzel / Upmade** | MIT per their sites | "Real DOM nodes, spatial indexing" per marketing | **unverified**: no source read, no benchmarks | Reject until there is evidence |
| **@hyphened/infinite-canvas** | — | React 19 window manager, optional WebGPU background | None | Reject |
| **Prism** (synthesiseng/prism) | MIT, alpha | "Owns the lifecycle for DOM-authored canvas surfaces"; HTML-in-Canvas backend; fallback draws placeholders | No iframe handling | Skim the surface-lifecycle API |
| **gen-canvas** (ReByteAI) | MIT, tiny | Konva canvas plus `LiveOverlayManager`: live iframes when zoomed in, thumbnails when zoomed out | The same shape as ours; not cloned, **unverified** | Skim |
| **pmx-canvas** (pskoett) | MIT | Custom Preact-signals canvas, `<iframe sandbox="allow-scripts">` cards, Bun + SQLite + MCP. `228c0ab` [source] | No iframe virtualisation found | Study the `will-change` toggle (§4.2) |
| **Frameground** (basta) | MIT | React Flow, one live `allow-scripts allow-same-origin` iframe per node. `e701ab0` [source] | None; no culling | Study the file-sync loop only |
| **stackedlol/canvas** | **None** (all rights reserved) | Canvas 2D thumbnail explorer; mip levels at 96 px, 240 px and full via `createImageBitmap`; one live iframe in a drawer. `a212085` [source] | Thumbnails only | Study the mip idea; do not copy code |
| **Design Studio** (itspatmorgan) | MIT | Excalidraw embeddables plus its own live budget. `c414168` [source] | `liveViews.ts`: `MAX_LIVE = 30`, `MOUNT_INTERVAL_MS = 150`, `EVICT_GRACE_MS = 5000`, `SWEEP_INTERVAL_MS = 3000`, least-recently-seen eviction, unmounted views keep their size | **Reuse** `liveViews.ts` (about 100 lines, no deps) |

---

## 3. How each one handles objects you are not looking at

| Engine | Offscreen object | Far zoom | Live JS cap | Keeps state across hide/show? |
|---|---|---|---|---|
| tldraw | `display:none`, still mounted | Same as near | None | Yes, because it never unloads |
| Excalidraw | 0×0, still mounted after first view | Same | None | Yes, because it never unloads |
| React Flow (`onlyRenderVisibleElements`) | Unmounted | Same | None | **No**, the iframe reloads |
| GPUCanvas | Parked page (`content-visibility: hidden`), still mounted | GPU thumbnail of live DOM | None | Yes, because it never unloads |
| Design Studio | Unmounted after a 5 s grace, LRU | Placeholder | 30 | No |
| Onlook v2 | Frozen with CDP, PNG shown | PNG | None; it pauses everything idle | Yes (frozen in place) |
| **Ours (target)** | Paused, then unloaded | Snapshot PNG | 16–30 | Yes while paused; no once unloaded |

Sources: [source] for each repo at the commits above. Onlook is covered in [02](02-existing-project-analysis.md).

**Conclusion: no engine does live-near / snapshot-far with a budget.** The closest prior art is Onlook v2's pause pipeline, which is Electron-only, plus Design Studio's budget. Neither is an engine you can drop in. The lifecycle is ours to write either way. An engine would only add a second model of the world that the lifecycle has to fight.

---

## 4. Techniques to take

### 4.1 tldraw's `Node.moveBefore` parking lot

Report D §6.5; [source] `apps/examples/src/examples/shapes/tools/persistent-iframe-shape/PersistentIframeExample.tsx`.

- The app, not React, owns one iframe per shape in a registry.
- While a shape is unmounted, its iframe lives in a hidden "parking lot" div on `document.body` (`position:fixed; top:-10000px; left:-10000px; visibility:hidden`).
- Iframes are moved between the parking lot and the shape's slot with `moveElementInto`. That function uses **`Node.moveBefore`** where it exists, which moves a node **without reloading the iframe**. The example says: "In a browser with Node.moveBefore (Chromium 133+, Firefox 144+) this document never reloads."
- **Why it matters:** React re-renders, moving an object between layers (for example into a "focused" overlay), and reordering z-index normally reload an iframe. With `moveBefore` they do not.
- **For us:** the parking lot's offscreen position matters. A cross-origin iframe offscreen gets rAF 0/s and timers about 1/s, while `visibility:hidden` alone does **not** throttle [measured, [07](07-windows-compatibility.md) §4.3]. So a parked cross-origin object is cheap.
- **unverified:** that `moveBefore` preserves an *out-of-process* (cross-origin) iframe's state in Chrome 158. The example does not say whether it tested a cross-origin frame. This is the first thing to test when the lifecycle is built.

### 4.2 The `will-change` toggle (pmx-canvas)

[source] `pmx-canvas/src/client/canvas/CanvasViewport.tsx` around line 301:

- `will-change: transform` is set on the world layer **only while the viewport moves**, and removed about 180 ms after it settles.
- Their comment: "A permanent will-change pinned a cached raster the compositor merely stretched — at high zoom the node headline … went permanently blurry."

Our legacy canvas already did the same thing:
- `legacy/apps/editor/src/canvas/canvas.module.css` sets `will-change: transform` only on `.world[data-moving="true"]`.
- When the camera settles, `Canvas.tsx` (around line 225) applies an integer CSS `zoom: k = rasterScale(zoom)` plus `transform: translate(x/k, y/k) scale(zoom/k)`, so content re-rasterises at k× density.

pmx-canvas reached the same design independently, which supports it. Keep it.

### 4.3 Others worth taking

- **Inert until activated** (tldraw `EmbedShapeUtil`, make-real `PreviewShape`, Excalidraw): non-active iframes get `pointer-events:none` and `tabIndex=-1`. [source]
- **Lazy first mount** (Excalidraw) plus **budgeted eviction** (Design Studio).
- **Mip levels for snapshots** (stackedlol): keep about 96 px, 240 px and full-size images, and pick by on-screen width. This is an idea only; there is no licence.

---

## 5. Our own camera and LOD (`packages/geometry`)

Read at the working tree on 2026-12-12. All files are pure TypeScript with no DOM.

| File | Lines | What it does | Keep? |
|---|---|---|---|
| `camera.ts` | 133 | `Camera {x, y, zoom}` where `screen = world·zoom + (x, y)`. `MIN_ZOOM = 0.02`, `MAX_ZOOM = 64`. `worldToScreen`, `screenToWorld`, `rectToScreen`, `visibleWorld`, `pan`, `zoomAt` (zoom to cursor), `zoomTo`, `zoomStep` (next power of two, so keyboard zoom lands on round numbers), `fitRect` (zoom to object), `unionRects`, `intersects`, `containsPoint`, and `rasterScale(zoom)`, which is `1` at or below 100% and otherwise `ceil(zoom)` capped at 16. | **Keep as is** |
| `wheel.ts` | 170 | Wheel and pinch → pan/zoom steps. Adapted from open-pencil (MIT, attribution in the file). It reproduces Figma desktop's measured constants: pan 2× delta capped at 120 px; pinch zoom `2^(-deltaY/50)`; wheel zoom `e^(-0.005·deltaY)`. It detects **Windows mouse-wheel notches** (`windowsNotches`, 120 units per notch) with Figma's acceleration (8 units per notch, ×2.5 within 50 ms, capped at 120 for pan and 40 for zoom). | **Keep as is** |
| `lod.ts` | 85 | `computeLod(frames, camera, viewport, previous)` returns `live` and `parked`. Defaults: `enterWidth 240`, `stayWidth 200` (hysteresis), `maxLive 16`, `maxParked 8`, `margin 200`. Ranks by distance from the viewport centre. Linear over all frames. | **Rewrite** (below) |

Why `lod.ts` has to change:

1. Its header says "Same-origin frames share the editor's main thread and Chrome does not throttle them off-screen". That was true for the v1 runtime, and it is still true [measured, [07](07-windows-compatibility.md) §4.3], but objects are now **cross-origin**, and Chrome does throttle those offscreen.
2. Its tiers are `live | parked | placeholder`. The new tiers are `live | paused | unloaded`, with a PNG in both non-live tiers.
3. It has no **mount gate** (one mount per 150 ms) and no **eviction grace** (5 s). Design Studio's `liveViews.ts` has both.
4. The legacy canvas parked frames with `visibility: hidden` (`canvas.module.css`). That **does not throttle** a frame [measured]. The new code must not reuse it.

**Spatial index:**
- At 100–200 objects, the linear scan in `computeLod` is a few hundred rect tests per frame. That is negligible; this is an estimate and has not been profiled.
- tldraw uses an R-tree (`rbush`). Add one only if the spec's 500 and 1,000 object tests show the scan in a profile.
- Hit testing is done by the browser on the DOM, so we do not need GPUCanvas-style `nodeAt`.

---

## 6. Process and memory numbers

The measurement table (process count, renderer memory and throttling per iframe layout, on this machine) is in [07 §4](07-windows-compatibility.md). The facts that matter for the engine are all [measured]:

- Cross-origin object iframes that share one site (`<id>.objs.localhost`) all ran in **one** extra renderer process.
- Offscreen, `display:none`, `content-visibility:hidden` and 0×0 cross-origin frames dropped to **rAF 0/s and timers about 1/s**.
- Same-origin frames were **never** throttled.

---

## 7. Verdict

| Candidate | Verdict | Reason |
|---|---|---|
| tldraw 5.7 | **Study** | Good R-tree culling, inert-iframe gating and the `moveBefore` parking lot. Licence gate and watermark; culled shapes stay mounted. |
| Excalidraw 0.18 | **Study** | Lazy first mount; never unmounts; canvas-first. |
| React Flow 13 | **Reject** | Unmounting reloads iframes; graph-oriented; linear visibility scan. |
| PixiJS / Konva / Fabric | **Reject** | Cannot host live HTML; DOM overlay only. |
| GPUCanvas 0.7 | **Study** | Main-document nodes, no unload, cannot see or draw cross-origin iframes, one author, unstable API. |
| Kritzel / Upmade, small infinite-canvas repos | **Reject** | No evidence of a lifecycle or iframe handling. |
| Design Studio `liveViews.ts` | **Reuse** (MIT) | Exactly the live budget we need. |
| tldraw `moveBefore` parking lot | **Reuse the technique** | Plain DOM; no tldraw code is needed. |
| pmx-canvas `will-change` toggle | **Reuse the technique** | Already in our legacy canvas. |
| `packages/geometry` `camera.ts`, `wheel.ts` | **Reuse (ours)** | Tested, Windows-tuned, engine-independent. |
| `packages/geometry` `lod.ts` | **Rewrite** | New tiers (live / paused / unloaded), mount gate, grace and LRU. |
