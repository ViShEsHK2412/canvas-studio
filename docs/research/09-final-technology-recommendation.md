# 09 · Final technology recommendation

Answers to the spec's twelve questions (§7 "Final research conclusion"), each with the document that backs it.

---

**One recommendation:** a **browser app (React 19 + TypeScript) in a Chrome `--app` window, served by one local Node 24 server.** Each object is a real folder served on its own origin (`<id>.obj.localhost`) into a cross-origin iframe. Our own camera moves a CSS-transformed world layer. A live budget keeps ~12 objects running near the view; the rest are paused or unloaded and shown as snapshots, and **every live frame is swapped for its snapshot while the camera moves**. CodeMirror 6 edits the real files beside the selected object. Claude Code connects over MCP (Streamable HTTP) to the same server. Plain files on disk are the truth.

| # | Question | Answer | Backed by |
|---|---|---|---|
| 1 | Best overall architecture | Architecture **D**: browser app + DOM camera + isolated iframes + snapshot LOD + local Node server. Scored 82/90 vs 64 (B), 60 (A), 44 (C). | [08](08-architecture-comparison.md) |
| 2 | Best existing infinite canvas engine | **None fits.** tldraw (licence gate/watermark, culled shapes stay mounted), React Flow (unmounts → iframe state loss), Excalidraw (never unmounts), Pixi/Konva/Fabric (cannot host live HTML), GPUCanvas (main-document nodes, no isolation). Keep our tested `camera.ts` + `wheel.ts`. | [03](03-canvas-engine-comparison.md) |
| 3 | Best HTML rendering strategy | Real Chromium rendering of each object in an out-of-process iframe, composited by Chrome's GPU compositor; snapshots (images) for far zoom, non-live objects and during camera motion. | [05](05-html-runtime-research.md), [10](10-benchmarks.md) |
| 4 | WebGPU sufficient, or direct WGPU? | **Neither is needed for v1.** The browser compositor is already GPU-accelerated; the measured bottleneck is frame re-rasterisation, solved by swapping to snapshots, not by a custom renderer. Isolated frames cannot be drawn by our GPU code anyway (HTML-in-Canvas draws cross-origin frames blank). | [04](04-gpu-rendering-research.md) |
| 5 | Is GPUI worth using? | **No.** It cannot host HTML; its Windows path has no WebView embedding; it would mean Rust plus a second runtime for no measurable gain (spec Rule 4). | [04](04-gpu-rendering-research.md), [07](07-windows-compatibility.md) |
| 6 | Best independent object runtime | Cross-origin iframe on `*.obj.localhost` (shared object process), served from real files, with a ~2 KB injected stub (errors, CSS swap, pause, wheel relay). | [05](05-html-runtime-research.md) |
| 7 | Best code editor | **CodeMirror 6** via `@uiw/react-codemirror` 4.25 + lang-html/css/javascript + lint + Emmet (~4× smaller than Monaco, no CDN loader). | [05](05-html-runtime-research.md) §6, research E |
| 8 | Best agent integration | **MCP Streamable HTTP** on the same server (`@modelcontextprotocol/server` 2.5 + `@modelcontextprotocol/node` 2.1), 7 tools, revision-checked writes, user-scope `claude mcp add`. | [06](06-agent-integration-research.md), [planning 04](../planning/04-agent-api.md) |
| 9 | Reusable repositories | **Lift:** Design Studio `liveViews.ts` (MIT); Onlook `preview-cache.ts` and path rules from `protocol.ts` (Apache-2.0, with NOTICE); Twombly/materic Stop hook for later pins (MIT). **Keep from this repo:** `packages/geometry` camera/wheel, `packages/ui`, legacy server's `security.ts`, `lock.ts`, atomic writes, watcher. **Ideas only:** Canvi versions, stackedlol mips, DriftGrid thumbnail staleness, Onlook idle pipeline. | [02](02-existing-project-analysis.md) |
| 10 | What needs custom implementation | Frame manager (live/paused/unloaded + motion swap), the stub, the object store with revisions and history, round rows and placement, the MCP tool layer, the code panel's live loop and conflict banner. All small; none exists ready-made. | [planning 02](../planning/02-component-breakdown.md) |
| 11 | Technologies to avoid | Rust/GPUI/wgpu, Tauri, WebView2-per-object, Electron (until a native need appears), tldraw SDK, React Flow as the canvas, Monaco, Sandpack/WebContainers, Shadow DOM or same-origin iframes as the runtime, HTML-in-Canvas for isolated objects, one process per object, CDP `Debugger.pause` freezing. | 03–08 |
| 12 | Main technical risks | (1) Snapshot freshness during motion (stale frame of an animation) — cosmetic. (2) A runaway object stalls all objects in the shared process — hang guard. (3) CDP capture hiccups (first capture slow/blank once in the spike; hangs when minimized) — timeouts + ink check + skip when hidden. (4) Windows file locking on rename — retries. (5) CDN-dependent objects offline. | [05](05-html-runtime-research.md), [planning 09](../planning/09-implementation-roadmap.md) |

## What changed from the first research pass

- "Freeze idle frames with CDP like Onlook" → **rejected after the spike**: per-frame freeze needs one process per object, which costs 3× CPU and 2.3× memory. The stub's cooperative pause does the job.
- "Keep up to 16–30 live" → **~12 live near the view**, and **no visible live frames while the camera moves** (the benchmark's decisive result).
- HTML-in-Canvas moved from "origin trial" to shipped (Chrome 157), but still cannot draw isolated frames, so the conclusion is unchanged.
