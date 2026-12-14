# 14 · Performance at scale: one heavy page, and 100–1,000 objects

Research for planning/15. Covers how Chromium draws our object iframes, which levers really exist, and what to change. Measured numbers come from [10-benchmarks](10-benchmarks.md). Everything else is cited. Lines marked **(inference)** are our reasoning from the cited code, not a quoted fact.

Context: Electron 45.7 (`apps/desktop/package.json`). The canvas is one `.world` div with `will-change: transform` (`apps/canvas/src/styles.css`). Objects are cross-origin iframes on `<id>.obj.localhost`, all sharing one renderer process.

---

## 1. How an OOPIF is drawn inside a scaled parent

**The pipeline.** Each renderer's cc rasterises its own layers into GPU tiles and sends a compositor frame to viz. viz's SurfaceAggregator merges the frames from every producer. The parent embeds an out-of-process iframe as a `SurfaceLayer`, which is just a reference to the child's stream of frames ([how cc works](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/how_cc_works.md)). The parent never rasterises the child's pixels. The child's own process does.

**The parent's scale is sent to the child, and the child re-rasters at it.**
- In the parent, `RemoteFrameView::UpdateCompositingScaleFactor()` takes the frame's full accumulated transform up to the local root (every CSS transform, `will-change` or not). It multiplies the scale by the widget's scale, clamps it to **0.25–5.0** (`kMinCompositingScaleFactor`, `kMaxCompositingScaleFactor`), and calls `SynchronizeVisualProperties()` whenever the value changes ([remote_frame_view.cc](https://source.chromium.org/chromium/chromium/src/+/main:third_party/blink/renderer/core/frame/remote_frame_view.cc)).
- In `RemoteFrame::SynchronizeVisualProperties()`, `compositing_scale_factor` and `compositor_viewport` are both "synchronized props". Any change to either calls `parent_local_surface_id_allocator_->GenerateId()`, which creates a **new LocalSurfaceId**, and sends the properties over IPC through the browser ([remote_frame.cc](https://source.chromium.org/chromium/chromium/src/+/main:third_party/blink/renderer/core/frame/remote_frame.cc)).
- In the child, `WebFrameWidgetImpl` passes `page_scale_factor × compositing_scale_factor` to `LayerTreeHost::SetExternalPageScaleFactor(…, is_pinch_gesture_active)` ([search](https://source.chromium.org/search?q=SetExternalPageScaleFactor&ss=chromium%2Fchromium%2Fsrc)). In `PictureLayerImpl` this "external_page_scale_factor" affects "raster scale in the same way that page_scale_factor does" ([picture_layer_impl.cc](https://chromium.googlesource.com/chromium/src/+/HEAD/cc/layers/picture_layer_impl.cc)).
- Hysteresis applies only during a real pinch: `kMaxScaleRatioDuringPinch = 2.0`, `kSnapToExistingTilingRatio = 1.2` (same file). Our zoom is a CSS transform, so `is_pinch_gesture_active` is false and the child re-tiles at each new ideal scale. **(inference)**
- While the child has no frame for the new LocalSurfaceId, viz shows the previous ("fallback") surface until a deadline ([surface.cc](https://chromium.googlesource.com/chromium/src/+/95a23eca14803c1cacae7cc1dd6748d5bb2d3f9c/components/viz/service/surfaces/surface.cc)).

**So every zoom frame costs, for every visible OOPIF:** a new surface id, an IPC round trip, a commit in the child and a re-raster of its whole visible area. This explains the measured 24–56 fps zoom with visible frames, even paused or static ones (10-benchmarks S9, S10). Nothing on the parent side stops it: `will-change: transform` on `.world` only fixes the *parent's* own raster scale, and the child's scale is computed from the accumulated transform anyway. **(inference from the code above)**

**`will-change: transform` (for our own content in the canvas page).** Since Chrome 53, content re-rasters when its transform scale changes *unless* it has `will-change: transform`, which keeps one raster scale, so content looks blurry but animates fast ([Chrome blog](https://developer.chrome.com/blog/re-rastering-composite), [intent](https://groups.google.com/a/chromium.org/g/blink-dev/c/Ufwrhx_iZ7U)). Current cc still re-rasters a will-change layer if its scale falls below **0.25 ×** ideal (`kMinScaleRatioForWillChangeTransform`) and never shrinks its raster scale (picture_layer_impl.cc). Our `.world` already uses this, so snapshots and labels don't re-raster while zooming.

**CSS `zoom` instead of a transform is worse.** `css_zoom_factor` and `zoom_level` are also synchronized props (remote_frame.cc) and change layout inside the child. **(inference: a relayout per zoom step, on top of the re-raster)**

**Compositing rect: big frames re-sync while panning.** "Iframes that fit within the window viewport get fully rastered." A larger frame gets its viewport intersection plus a 30 % buffer (15 % per side), and that rect is sent as `compositor_viewport`, which is a synchronized prop (remote_frame_view.cc `ComputeCompositingRect`). An object frame that fits on screen pans for free (a translate changes neither scale nor rect). A frame bigger than the window, or partly off-screen, gets a new surface id on every pan frame. **(inference)** This matters for a 1440 px-wide object viewed near 1:1.

**Compositor-only animations inside the object.** Transform, opacity and filter keyframe animations tick on the child's compositor thread (cc `AnimationHost`, how cc works), so they stay smooth while the child's main thread is busy. GSAP and other rAF-driven animation, scroll-linked JS, canvas 2D and WebGL all need the child's main thread every frame. `RasterInducingScroll` is shipped (`status: "stable"`, [runtime_enabled_features.json5](https://source.chromium.org/chromium/chromium/src/+/main:third_party/blink/renderer/platform/runtime_enabled_features.json5)): non-composited scrollers scroll on the compositor thread but re-raster their content each frame (picture_layer_impl.cc `raster_inducing_scrolls`).

**What can't be avoided:** an OOPIF shown at a changing on-screen scale *will* re-raster at that scale. The only ways around it are to not show the live frame while the scale changes (show a picture), or to stop drawing the object through an iframe at all (§6, offscreen shared texture).

## 2. Process model for one heavy object

- **What shares what.** Every object on `*.obj.localhost` is one site, so they share one renderer process and therefore one Blink main thread. A heavy object's long tasks delay the rAF, timers and input of every other live object. The canvas page is a different site, so it runs in a different process and its main thread can't be blocked by an object (measured: canvas 144 fps with objects on screen, as long as no frame re-rasters, S11).
- **What is still shared.** Chromium places a same-site OOPIF in an existing process for that site ([process model doc](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/process_model_and_site_isolation.md)). Desktop Chromium has a "soft" process limit based on memory, and above it reuses same-site processes at random (same doc). `--renderer-process-limit` caps it hard ([content switch](https://chromium.googlesource.com/chromium/src.git/+/fafff21/content/common/android/java_templates/ContentSwitches.java.tmpl)).
- **The GPU process is shared by everyone.** Every renderer's GPU raster and viz compositing run there. Contexts default to `kNormal` priority, and `kHigh` is "used for UI contexts" and for contexts with outstanding sync-token waits ([scheduling_priority.h](https://chromium.googlesource.com/chromium/src/+/HEAD/gpu/command_buffer/common/scheduling_priority.h)). A heavy object's GPU raster (big blurs, filters, 6,000 px pages at scale) competes with the canvas page's raster at the same priority. **(inference)** This is how one heavy object can make the canvas drop frames even though it lives in another process.
- **Measured trade-off:** one process per object at 16 objects cost 3 × the CPU and 2.3 × the memory (S6), about 58 MB per extra renderer (934 MB / 16). A process for **one** heavy object costs one renderer, about 60 MB.
- **How to give one object its own process:** serve it from a distinct site, e.g. `<id>.localhost` (as in S6) instead of `<id>.obj.localhost`. Electron `webPreferences` has no per-iframe process option ([web-preferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences)). Changing an object's origin means reloading it, so decide at mount.
- **Bonus:** with its own process, the heavy object can be truly frozen and resumed in place with CDP `Debugger.pause` plus `Animation.setPlaybackRate 0`, which only freezes the whole process (10-benchmarks, CDP spike).
- **Frame priority:** no public Chromium source shows OOPIF processes getting a different OS priority than the main frame's. Electron's `--disable-renderer-backgrounding` (already set) stops invisible pages being de-prioritised ([switches](https://www.electronjs.org/docs/latest/api/command-line-switches)).

## 3. GPU flags on this machine (Intel UHD + RTX 4060, 144 Hz)

| Flag / setting | What it does | Verdict |
|---|---|---|
| `force-high-performance-gpu` (Chromium spelling; flags UI lists it `kOsWin`) | Appends the `FORCE_HIGH_PERFORMANCE_GPU` GPU workaround to the GPU process ([gpu_switches.cc](https://chromium.googlesource.com/chromium/src.git/+/HEAD/gpu/config/gpu_switches.cc), [gpu_process_host.cc](https://chromium.googlesource.com/chromium/src/+/HEAD/content/browser/gpu/gpu_process_host.cc), [Chrome WebGPU tips](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips)) | **Try.** Electron documents `--force_high_performance_gpu` (underscores) ([switches](https://www.electronjs.org/docs/latest/api/command-line-switches)). Set the hyphenated one with `app.commandLine.appendSwitch` and check `chrome://gpu` that the RTX is the active GPU. Hybrid laptops without a MUX copy every frame across adapters, so measure; don't assume. |
| Windows per-app GPU preference `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`, value `<exe path>` = `GpuPreference=2;` | OS picks the discrete GPU for that exe ([Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/3934761/how-to-force-windows11-to-prioritize-one-gpu-over), [ElevenForum](https://elevenforum.com/t/change-graphics-performance-preference-for-apps-in-windows-11.5675/)) | Fallback the user sets in Settings › Graphics. Community-documented, not an official API; only write it with the user's consent. |
| `--enable-gpu-rasterization` | Already on by default on Windows, subject to the GPU blocklist ([gpu_finch_features.cc](https://chromium.googlesource.com/chromium/src.git/+/fafff21/gpu/config/gpu_finch_features.cc)) | Not needed; confirm "Rasterization: Hardware accelerated" in `chrome://gpu`. |
| `--enable-zero-copy` | Only sets `use_zero_copy` ([layer_tree_settings.cc](https://chromium.googlesource.com/chromium/src/+/HEAD/third_party/blink/renderer/platform/widget/compositing/layer_tree_settings.cc)), which matters for software raster into GPU memory buffers (how cc works, Raster Buffer Providers) | No gain with GPU raster. Skip. |
| `--ignore-gpu-blocklist` | Overrides the blocklist | Only if `chrome://gpu` shows a feature blocklisted on these drivers. Otherwise it adds risk and no gain. |
| Skia Graphite | On by default on Apple Silicon Macs ([Google blog](https://blog.google/chromium/introducing-skia-graphite-chromes/)). On Windows it is "making progress", tested with Dawn's D3D11 ([skia-discuss, Dec 2025](https://groups.google.com/g/skia-discuss/c/Pd92csb5o4o)). Windows uses D3D11 unless `kSkiaGraphiteDawnUseD3D12` is set ([dawn_context_provider.cc](https://chromium.googlesource.com/chromium/src.git/+/main/gpu/command_buffer/service/dawn_context_provider.cc)) | Experiment only (`--enable-features=SkiaGraphite`), A/B in the bench. Don't ship it by default. |
| ANGLE backend | Default on Windows is D3D11 | Leave it. |
| `--disable-frame-rate-limit`, `--disable-gpu-vsync` | Uncap frames | **Don't.** Users report erratic 400–500 fps with the same stutter ([Arch forum](https://bbs.archlinux.org/viewtopic.php?id=257656)). They burn GPU time the heavy object needs, and make our fps numbers meaningless. 144 Hz vsync is already the target. |
| Tile memory | Desktop: at least 512 MB, scaled with screen size, capped at ¼ of RAM; overridable on the command line (layer_tree_settings.cc) | Fine at 16 GB. |

## 4. Throttling and pausing

- **What Chrome does for free.** Cross-origin iframes that are `display:none`, `visibility:hidden` or off-viewport stop rendering, and lose rAF and ResizeObserver, whether same-process or not ([PSA, M112](https://groups.google.com/a/chromium.org/g/blink-dev/c/op-z7fMMmWY); origins: [rAF](https://groups.google.com/a/chromium.org/g/blink-dev/c/_SRHebxivJs), [timers](https://groups.google.com/a/chromium.org/d/msg/blink-dev/_Lhz8THHk2Q/f8j8E49rAgAJ)). Timers keep running but are throttled. Visible small cross-origin frames with no interaction may get aligned timer wake-ups ([intent](https://groups.google.com/a/chromium.org/g/blink-dev/c/z3A3J3OZRvQ)). Note that `transform` off-screen doesn't count as visible.
- **`content-visibility: hidden` on the object box** keeps the box's rendering state but skips its rendering ([web.dev](https://web.dev/articles/content-visibility)). For a remote frame inside it, `RemoteFrameView::CanThrottleRendering()` includes `IsDisplayLockThrottled()` and is sent to the child as `UpdateRenderThrottlingStatus` (remote_frame_view.cc). That gives a zero-JS render pause with state kept; timers and media still need the stub's pause. **(inference from code; verify)**
- **IntersectionObserver v2** (`trackVisibility`, `delay ≥ 100 ms`) treats any non-trivial transform or opacity below 1 as "not visible" ([web.dev](https://web.dev/articles/intersectionobserver-v2)). Inside our scaled world every object would read as invisible. Not useful; our own budget pass is better.
- **Freeze APIs.** `Page.setWebLifecycleState` is top-level only, and `Emulation.setScriptExecutionDisabled` breaks rAF (10-benchmarks). `Debugger.pause` works, but per process (§2).
- **Electron `backgroundThrottling`** only affects the window being in the background ([web-preferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences)). We already turn it off on purpose.
- **Cheapest pause with state kept:** the stub's cooperative pause (rAF, timers, CSS animations: 0.7 cores for 16 objects, S8) plus `content-visibility: hidden` when the frame isn't on screen. For a heavy object in its own process, CDP freeze is the hard stop.
- **Rate cap instead of pause:** the stub can run a heavy object's rAF at 60 Hz (call through every other vsync at 144 Hz; GSAP has `gsap.ticker.fps()`). This roughly halves its main-thread and raster work while the canvas keeps 144. **(inference; risk: code that assumes rAF = display rate)**

## 5. What comparable products do

Gathered by a sub-research pass; sources are inline.
- **tldraw:** off-screen shapes stay mounted with `display:none`; the selected or edited shape is never culled. Of 10,000 shapes about 50 render. Above 500 shapes the zoom is held steady during camera moves. Embeds get `pointer-events:none` unless being edited (double-click) ([culling](https://tldraw.dev/sdk-features/culling), [performance](https://tldraw.dev/sdk-features/performance), [EmbedShapeUtil](https://raw.githubusercontent.com/tldraw/tldraw/main/packages/tldraw/src/lib/shapes/embed/EmbedShapeUtil.tsx)).
- **Excalidraw:** an iframe isn't created until it first enters the viewport, then off-screen it gets `display:none`. Only the one "active" embed takes input, and any tool change or pinch clears it ([App.tsx](https://raw.githubusercontent.com/excalidraw/excalidraw/master/packages/excalidraw/components/App.tsx)).
- **Figma:** C++/Wasm renderer on WebGPU, no live DOM in the canvas ([blog](https://www.figma.com/blog/figma-rendering-powered-by-webgpu/)). FigJam link previews are static unless the site supports embeds ([forum](https://forum.figma.com/t/unfurling-inline-video-with-oembed/73753)).
- **Polypane:** each pane costs about as much as an active tab and can't be throttled because it must stay live to sync ([docs](https://polypane.app/docs/performance/)). **Responsively:** one `<webview>` per device, all mounted, scroll mirrored over IPC ([source](https://raw.githubusercontent.com/responsively-org/responsively-app/main/desktop-app/src/renderer/components/Previewer/Device/index.tsx)). **Sizzy:** a performance toggle that turns off animations, GIFs and iframes ([docs](https://docs.sizzy.co/improving-performance)).
- **Onlook:** each frame is an Electron `<webview>` in one shared session; export uses `capturePage` ([glossary](https://raw.githubusercontent.com/onlook-dev/onlook/main/GLOSSARY.md), [AGENTS.md](https://raw.githubusercontent.com/onlook-dev/onlook/main/AGENTS.md)).
- **Storybook composition:** refs load lazily without injecting the iframe ([refs.ts](https://raw.githubusercontent.com/storybookjs/storybook/next/code/core/src/manager-api/modules/refs.ts)).
- **Framer, Webflow, Paper:** no public source on canvas internals.
- **Pattern:** one interactive embed at a time; cull off-screen with `display:none`; static stand-ins elsewhere. None documents hiding live embeds during zoom. Our "picture while zooming" is our own measured result (S11), not a ported technique.

## 6. Snapshots at scale

- **Capture.** CDP `Page.captureScreenshot` of the whole window takes about 40 ms and refreshes all visible objects at once (already shipped, 10-benchmarks). `capturePage` returned empty images for fully occluded windows on Windows until [electron#40186](https://github.com/electron/electron/pull/40186).
- **Offscreen rendering.** With `useSharedTexture`, frames stay on the GPU with no CPU copy; it's the fastest mode. The bitmap mode is capped at 240 fps, and no frames are made while the page is idle ([OSR tutorial](https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering)). The experimental `sharedTexture` module turns the handle into a `VideoFrame` in a renderer. Textures are limited in number, so release them promptly ([shared-texture API](https://electronjs.org/docs/latest/api/shared-texture)).
- **Where OSR could take us.** Draw the heavy object from an offscreen `WebContents` into a canvas texture. Zooming the canvas would then just scale a texture: no re-raster, no surface sync, and the object renders at its own 1:1 resolution and pace. The cost: input has to be forwarded (`sendInputEvent`), and CDP and CSS editing go through that `webContents`. **(inference; a larger design change)**
- **Decoding.** Chromium decodes `createImageBitmap(Blob)` off the main thread ([Mozilla bug comparing engines](https://bugzilla.mozilla.org/show_bug.cgi?id=1969390), [perfplanet 2025](https://calendar.perfplanet.com/2025/non-blocking-image-canvas/)). Each renderer's image-decode working set is **256 MB** on machines with 4 GB of RAM or more ([image_decode_cache_utils.cc](https://chromium.googlesource.com/chromium/src/+/HEAD/cc/tiles/image_decode_cache_utils.cc)).
- **Memory arithmetic (decoded RGBA = w × h × 4):**

| Tier | Size | 1,000 decoded |
|---|---|---|
| Far | 256 × 160 | 164 MB |
| Mid | 640 × 400 | 1.0 GB |
| Full | 1440 × 900 | 5.2 GB |

  At 1,000 objects only the smallest tier fits the 256 MB working set. Mid and full must be limited to what's on screen. **(arithmetic)**
- **Format.** WebP or AVIF cut disk and transfer size; decode cost scales with pixel count, so the size tier matters more than the codec. **(inference)**

## 7. DOM scale for 1,000 objects

- One transform on `.world` with `will-change` means panning and zooming move a single layer, so its children's count barely matters while they're static (S0: 144 fps; tldraw renders about 50 of 10,000 shapes).
- **Costs that do grow with N:** style and layout when anything in the world is invalidated (measured: writing `--inv` on `.world` cost 5 ms per frame, 23 → 123 fps once scoped), paint and raster of visible boxes, and decoded images.
- **Rules:**
  - `display:none` for boxes well outside the view (tldraw, Excalidraw).
  - `contain: layout paint` (or `strict` with a fixed size) on `.obj` so one object's change doesn't relayout others.
  - No `will-change` per object: each one is a layer with its own tiles from the ≥ 512 MB tile budget.
  - Never write a CSS variable on `.world` per frame.
  - A uniform grid index for the budget pass once a linear scan passes about 1 ms (planning/15).

## 8. Measuring

- **Inside an object (the stub):**
  - A rAF interval counter gives the object's own fps.
  - A `PerformanceObserver({type:'long-animation-frame', buffered:true})` gives LoAF entries (frames over 50 ms, with `blockingDuration`, `renderStart`, `styleAndLayoutStart`, script attribution). Chrome 123+ ([LoAF](https://developer.chrome.com/docs/web-platform/long-animation-frames)). Run it *inside* the object: from the canvas page a cross-origin frame gets no script attribution.
  - Post both to the canvas page every second.
- **Per target:** CDP `Performance.getMetrics` (`TaskDuration`, `ScriptDuration`, `LayoutDuration`, `RecalcStyleDuration`, `JSHeapUsedSize`, …) on each iframe session through `Target.setAutoAttach` ([CDP Performance](https://chromedevtools.github.io/devtools-protocol/tot/Performance/)).
- **Canvas fps:** the app page's rAF intervals (current method) are close to compositor fps when its main thread is idle. To count real presented and dropped frames, trace with Electron `contentTracing` ([API](https://www.electronjs.org/docs/latest/api/content-tracing)) and read `PipelineReporter` per frame (presented or dropped, and why) ([graphics-dev](https://groups.google.com/a/chromium.org/g/graphics-dev/c/vab1W1gP-iw), [debug-janks](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/speed/debug-janks.md)). The `disabled-by-default-viz.surface_id_flow` category traces `RemoteFrame::SynchronizeVisualProperties` (remote_frame.cc), so it counts surface re-syncs per gesture.
- **Live view:** DevTools Rendering › Frame rendering stats. It counts only frames that had new content but missed ([DevTools](https://developer.chrome.com/docs/devtools/rendering/performance), [fps meter PSA](https://groups.google.com/a/chromium.org/g/blink-dev/c/iHULoSyUxOQ)).

---

## What canvas-studio should do (ranked)

| # | Change | Expected gain | Risk | Verify with |
|---|---|---|---|---|
| 1 | **Heavy test object + metrics first.** Add a real heavy stand-in (GSAP ScrollTrigger, WebGL particles, video, `backdrop-filter` blur, 1440 × 6000) and stub telemetry: own rAF fps and LoAF count/`blockingDuration`. | Turns "runs properly" into numbers: object fps ≥ 55 while live, canvas pan/zoom ≥ 120, CSS edit-to-paint < 100 ms | None | `bench-scale.mjs` near view on the heavy object, alone and with 11 stand-ins |
| 2 | **Zoom shows pictures for big or heavy frames.** On zoom start, a frame that is heavy or covers more than about 25 % of the window swaps to its latest snapshot (`visibility:hidden` on the iframe, which Chrome throttles) and returns at settle. Small light frames stay as now (paused, visible). Pan doesn't swap. | Zoom over the heavy object from about 25–50 fps (S9 class) to about 130 (S11) | Picture is stale by the age of the last capture; take a fresh whole-window capture at gesture start if it is older than about 2 s | Zoom fps and p95 over the heavy object; count `SynchronizeVisualProperties` in the trace (should be ~0 during zoom) |
| 3 | **Own process for the heavy object.** Classify at mount (WebGL/video in source, or LoAF > X in its first seconds) and serve it from `<id>.localhost`; everything else stays on `obj.localhost`. | Its long tasks stop stalling the other 11 live objects; enables a true CDP freeze/resume in place | +~60 MB; reclassifying means a reload | Other objects' rAF fps and LoAF with the heavy object live: shared vs own process |
| 4 | **Discrete GPU.** `app.commandLine.appendSwitch('force-high-performance-gpu')`; log `app.getGPUInfo('basic')` at start; document the Settings › Graphics fallback. | Unknown on hybrid without a MUX; likely more raster headroom for blur/WebGL pages | Heat, battery; cross-adapter copy | Same bench, iGPU vs dGPU; `chrome://gpu` shows the active GPU |
| 5 | **Cap the heavy object at 60 Hz** through the stub's rAF (and `gsap.ticker.fps(60)` when GSAP is present), only while the camera moves or the object isn't focused. | Roughly halves its CPU/GPU share; more room for the canvas at 144 | Animations that count frames run slower | Canvas fps and object fps during pan, cap on vs off |
| 6 | **No frame-rate or blocklist flags; Graphite only as an A/B.** Keep vsync. | Avoids regressions and wrong numbers | — | One bench run with `--enable-features=SkiaGraphite`; adopt only if clearly better and stable |
| 7 | **`content-visibility: hidden` on paused and off-screen boxes**, alongside the stub pause. | Paused frames cost no rendering even if a page ignores the stub | Code-inferred; confirm the child really throttles | Idle cores with 16 paused objects (S8 baseline 0.73) |
| 8 | **Snapshot tiers and a decode budget.** 256 px tier for far zoom (WebP); mid and full only for on-screen objects; decode with `createImageBitmap(blob, {resizeWidth})`; keep decoded snapshot bytes under 200 MB. | 1,000 objects fit the 256 MB decode working set; no thrash or blank tiles | More files on disk | Fit-all pan/zoom fps and renderer memory at 500 and 1,000 |
| 9 | **DOM culling at scale.** `display:none` for boxes outside view + margin; `contain: layout paint` on `.obj`; no per-object `will-change`; grid index when the budget pass exceeds 1 ms. | Style/layout cost flat in N | Pop-in if the margin is too small | Main-thread style/layout ms per frame at 100 / 500 / 1,000 |
| 10 | **Later: render a focused heavy object offscreen** (`offscreen: { useSharedTexture: true }` → `sharedTexture` → `VideoFrame` drawn on the canvas). | Zoom and pan never re-raster it; it runs at native resolution independent of camera scale | Big: input forwarding, experimental API, editing path | Spike: zoom fps and object fps vs approach 2 |

Sources not linked inline above: none. Every claim links to its source in place.
