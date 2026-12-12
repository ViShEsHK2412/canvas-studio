# Planning 05 · Object runtime

How an object runs, pauses, updates and reports errors. Decisions come from [research 05](../research/05-html-runtime-research.md) and the Phase 1 measurements in [research 10](../research/10-benchmarks.md).

---

## 1. Serving

- Object `object-007` lives at `http://object-007.obj.localhost:4317/` → `workspace/objects/object-007/`.
- `GET /` → `index.html` with the stub injected as the first `<script>` in `<head>`; other files are served as-is.
- `manifest.json` is not served (metadata, not page content). Paths are checked (no `..`, backslash, encoded separators, links out of the folder).
- Headers: `Cache-Control: no-store`, `Cross-Origin-Resource-Policy: same-site`, `X-Content-Type-Options: nosniff`.
- Implemented in Phase 1: `apps/server/src/objects/serve.ts`, `apps/server/src/security.ts`.

## 2. Host schemes

| Scheme | Host | Process | Use |
|---|---|---|---|
| shared (default) | `<id>.obj.localhost` | all objects in one renderer | everything |
| isolated | `<id>.localhost` | one renderer per object (~35 MB, more CPU) | reserved for a later per-object "isolate" toggle (e.g. a runaway object) |

The server accepts both; the app chooses.

## 3. The iframe

```html
<iframe src="http://object-007.obj.localhost:4317/"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads"
        tabindex="-1" style="pointer-events:none"></iframe>
```

- `pointer-events:none` except for the one **entered** object (double-click / Enter; Escape or click outside leaves). The canvas gets every other click, drag and wheel.
- Iframes are created and removed by the frame manager, never by React, and never re-parented (re-parenting reloads an iframe).

## 4. Stub (`packages/runtime/src/stub.js`)

| Message | Direction | Purpose |
|---|---|---|
| `canvas:connect` + port | app → object (`window.postMessage`, target origin = the object's) | handshake; stub accepts only from the app origin |
| `ready` | object → app | page loaded |
| `error` (`error` / `rejection` / `resource`), `console` | object → app | diagnostics with file:line |
| `wheel` (ctrl/⌘ only) | object → app | pinch-zoom over an entered object |
| `escape` | object → app | leave the entered object |
| `css` | app → object | hot swap one stylesheet |
| `pause` / `resume` → `paused` / `resumed` | both | cooperative freeze |
| `reload` | app → object | reload after HTML/JS changes |

## 5. Lifecycle (per object, in the frame manager)

```text
 unloaded ──mount (budget, gate 150 ms)──▶ loading ──ready──▶ live
    ▲                                                        │  ▲
    │                                     leave view / idle  │  │ back in view
    │                                                        ▼  │
    └────── evict (LRU, 5 s grace, over paused cap) ─────── paused
```

| Parameter | Value (Phase 1) | Source |
|---|---|---|
| Live cap | **12** | 10 S4/S12: ~10 visible at a normal zoom; heavier counts drop pan rate |
| Paused cap | 16 (kept in memory, resume instantly) | memory is not the constraint (10: 100 mounted ≈ 1 GB) |
| Min on-screen width to be live | 240 px (enter) / 200 px (stay) | 10 S3/S13; legacy LOD |
| Mount gate | 1 per 150 ms | Design Studio |
| Evict grace / sweep | 5 s / 3 s | Design Studio |

- **live → paused**: stub pause; a snapshot exists (taken when it settled), so nothing visible changes except the animation stops.
- **During camera motion**: all live frames are hidden (`visibility:hidden` on the frame — cheap, keeps state) and paused; their snapshots show; 150 ms after motion stops they return and resume.

## 6. Snapshots

| Source | When | How |
|---|---|---|
| App-window capture (CDP) | a live frame settles (load + 2 frames + 500 ms), after each hot update, and every 15 s while live and visible | server: `Page.captureScreenshot {clip}` on the app page session, JPEG q80, long edge ≤ 1,280 px; reject single-colour images |
| Thumb renderer (headless) | an object that has no snapshot and isn't on screen (new while off view, changed while unloaded) | playwright-core, installed Chrome, `Host`-routed load, settle = load + fonts + 300 ms; concurrency 2 |

Stored at `.canvas/thumbs/<id>/<contentHash>.jpg` (+ a 320 px mip). The app loads them from `/api/objects/<id>/snapshot?h=<contentHash>`.

## 7. Updates

| Change | Live object | Paused | Unloaded |
|---|---|---|---|
| CSS file only | stub `css` swap (no reload) | swap applies when resumed | snapshot marked stale → thumb renderer |
| HTML/JS/asset | reload (after parse check) | reload on resume | snapshot stale → thumb renderer |

## 8. Errors

Last 20 per object kept by the server (from the app), shown in the code panel as diagnostics, a small badge on the object, and returned by `get_object` to the agent.
