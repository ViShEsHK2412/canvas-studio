# Planning 01 · System architecture

How the pieces fit. Built on [research 01](../research/01-product-requirements.md) (what and why) and research 02–09 (which options were compared). Names used here are defined once in [03 data model](03-data-model.md).

---

## 1. One picture

```text
 ┌──────────────────────────── Windows 11 laptop ───────────────────────────────┐
 │                                                                              │
 │  Terminal: Claude Code ──MCP (Streamable HTTP)──┐                            │
 │                                                 ▼                            │
 │  ┌──────────────── Node server  (apps/server, one process) ───────────────┐  │
 │  │  Host = 127.0.0.1:4317          Host = <id>.obj.localhost:4317          │  │
 │  │  ├─ /            app (Vite dev / built files)                          │  │
 │  │  ├─ /api/*       REST: workspace, objects, files, layout               │  │
 │  │  ├─ /ws          live events → app                                     │  │
 │  │  ├─ /mcp         MCP tools → same store as /api                        │  │
 │  │  └─ object files ◀────────────────── served per object, stub injected  │  │
 │  │                                                                        │  │
 │  │  Store ── workspace.json (layout, rounds) ── objects/<id>/ (source)     │  │
 │  │       └─ .canvas/ (history, thumbs, events.jsonl, lock)                │  │
 │  │  Watcher (chokidar) · Frame control (CDP, see 05) · Thumb renderer     │  │
 │  └───────────────────────────────▲────────────────────────────────────────┘  │
 │                                  │ http + ws (+ CDP to its own window)        │
 │  ┌──── Chrome --app window (own profile) ─────────────────────────────────┐  │
 │  │  App  http://127.0.0.1:4317   (apps/canvas, React 19)                   │  │
 │  │   ├─ Stage: camera, world layer (CSS transform), round rows, selection  │  │
 │  │   ├─ Frame manager: live / paused / unloaded per object                 │  │
 │  │   │    └─ <iframe src="http://object-007.obj.localhost:4317/">  × N     │  │
 │  │   └─ Code panel: CodeMirror 6 (index.html · styles.css · script.js)     │  │
 │  └────────────────────────────────────────────────────────────────────────┘  │
 └──────────────────────────────────────────────────────────────────────────────┘
```

Three processes the user cares about: **Claude Code**, **the Node server**, **the Chrome app window**. `npm start` launches the second and opens the third.

## 2. Components

| Component | Where | Responsibility | Built from |
|---|---|---|---|
| **Server core** | `apps/server` | HTTP routing by Host, REST, WebSocket events, lock file, startup/shutdown | legacy server: `security.ts`, `lock.ts`, `main.ts` parent-PID watchdog, Hono + ws stack |
| **Store** | `apps/server/src/store` | Read/write workspace and objects; revision compare-and-swap; atomic writes; history; events log | legacy `persist.ts` atomic write + journal ideas; Onlook `expectedUpdatedAt`; Canvi version model (ideas) |
| **Object host** | `apps/server/src/objects` | Serve `objects/<id>/` on `<id>.obj.localhost`; inject runtime stub into HTML; no-cache headers; path safety | Onlook `protocol.ts` path rules (Apache-2.0) |
| **Watcher** | `apps/server/src/watcher` | External edits (VS Code, git, agent writing files directly) → revision bump → events | legacy `watcher.ts` (chokidar) |
| **MCP server** | `apps/server/src/mcp` | The agent tools of [04](04-agent-api.md), on the same store | `@modelcontextprotocol` TS SDK; Onlook tool shapes; legacy research 03 |
| **Frame capture** | `apps/server/src/frames` | Launch the app window and capture one object's pixels over CDP (clip from the app page); pausing is the stub's job | Phase 1 decision ([05](05-object-runtime.md) §6, research 05 §5) |
| **Thumb renderer** | `apps/server/src/thumbs` | Headless render of objects that are not live (new, changed while unloaded) | stackedlol/DriftGrid pipeline ideas; Onlook `preview-cache.ts` limits |
| **Runtime stub** | `apps/server/src/objects/stub.js` | ~1–2 KB script injected into served HTML: channel handshake, errors/console, CSS hot swap, wheel/pinch relay, Escape, pause/resume fallback | research E §2.6 |
| **App shell** | `apps/canvas` | Window layout: stage + code panel + minimal toolbar | `packages/ui` design system (unchanged) |
| **Camera** | `packages/geometry` | Pan/zoom math, wheel model | existing `camera.ts`, `wheel.ts` (kept, tested); old `lod.ts` (live/parked/placeholder, no mount gate) is replaced by the live budget + frame manager |
| **Live budget** | `apps/canvas/src/frames/liveViews.ts` | Which objects may be live; mount gate; LRU eviction | Design Studio `liveViews.ts` (MIT), lifted with notice |
| **Frame manager** | `apps/canvas/src/frames` | Owns every iframe DOM node outside React; moves objects between live/paused/unloaded | Onlook pause pipeline + tldraw "parking lot" (`Node.moveBefore`) idea |
| **Code panel** | `apps/canvas/src/code` | CodeMirror 6 tabs, save with base revision, conflict banner, runtime errors as diagnostics | `@uiw/react-codemirror`, `@codemirror/lang-*`, lint, Emmet |

## 3. Pipelines

### 3.1 Rendering (every frame of camera motion)

1. Pointer/wheel → `camera` (pure math) → one `transform: translate() scale()` on the world layer. Objects never re-layout during pan/zoom.
2. Per animation frame while the camera moves: no React render, no frame state changes (Onlook: "a gesture has nothing to hold still for").
3. 150 ms after motion stops: visibility pass → live budget decides who mounts/pauses/unloads → frame manager applies, one mount per 150 ms.
4. Far zoom (object narrower than the snapshot threshold on screen): every object shows its snapshot image; no iframe is visible.

Details: [06 rendering pipeline](06-rendering-pipeline.md).

### 3.2 Object creation (agent)

```text
Claude Code ─create_objects(round, [files…])─▶ MCP ─▶ Store.createRound()
   validate all → write all folders to a temp dir → rename into objects/ → append to workspace.json → history v1
   └─▶ ws event "objects.created" ─▶ app places round row ─▶ frame manager mounts (budget permitting)
   └─▶ (optional) capture after load ─▶ PNG returned to the agent
```

All-or-nothing: if any object fails validation, nothing is written.

### 3.3 Object update (agent or external editor)

```text
update_object(id, base_revision, edits) ─▶ Store: base == current? ─ no ─▶ conflict + current files
                                                      └ yes ─▶ atomic write → revision+1 → history → event
event "object.changed" ─▶ app: CSS-only change? ─ yes ─▶ stub swaps <style>, no reload
                                         └ no ─▶ reload frame (keep last good if JS fails to parse)
```

### 3.4 Code editing (user)

```text
keystroke ─▶ CodeMirror state ─▶ debounce (CSS 120 ms, HTML/JS 400 ms)
   CSS: postMessage to stub (instant)  +  PUT file with base revision
   HTML/JS: parse check → PUT file with base revision → server event → reload frame
PUT returns 409 ─▶ conflict banner: "The agent changed styles.css" [Use theirs] [Keep mine] [Compare]
```

### 3.5 Agent ↔ canvas context

`get_workspace` returns the user's **selection**, the **visible objects** and the **round names**, so "make this one tighter" resolves without the user describing it. The agent never moves the user's camera ("the view is the person's", Twombly).

### 3.6 Persistence

Plain files are the truth. `workspace.json` = layout + rounds + camera. `objects/<id>/` = source + manifest. `.canvas/` = derived or recoverable (history, thumbnails, events, lock). Deleting `.canvas/` loses history and thumbnails but never source or layout. See [03](03-data-model.md).

## 4. Decisions and why

| Decision | Choice | Rejected | Why (research doc) |
|---|---|---|---|
| Shell | Chrome `--app` window, own profile, launched by the server | Electron, Tauri, GPUI/wgpu | zero packaging, same Chromium; Phase 1 showed Electron's extra (hidden-frame capture) isn't needed (05, 07, 08) |
| Object runtime | Cross-origin iframe per object on `*.obj.localhost`, stub pause, snapshots during motion | same-origin iframe, Shadow DOM, srcdoc, WebView2, process per object, CDP freeze | JS+CSS isolation, real files, one shared process; measured (05, 10) |
| Canvas engine | Own camera (existing code) + DOM world layer | tldraw, React Flow, Excalidraw, Pixi, GPUCanvas | none does live-near/snapshot-far; licence/unmount issues (03) |
| GPU | Browser compositor (CSS transforms, image layers) | custom WebGPU renderer, HTML-in-Canvas | isolated frames cannot be GPU-drawn (blank in HTML-in-Canvas); compositor already GPU (04) |
| Editor | CodeMirror 6 | Monaco | 4× smaller, no CDN loader, enough for HTML/CSS/JS (02, 05) |
| Agent link | MCP Streamable HTTP on the same server | stdio-only, WebMCP, CLI-only | Claude Code native; one store for UI and agent (06) |
| Storage | Files + one JSON layout + append-only history | SQLite, git-per-edit | spec: "no database if files suffice" (03 data model) |
