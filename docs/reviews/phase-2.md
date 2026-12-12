# Phase 2 review — canvas + objects (2026-12-12)

## What was built

**Server (`apps/server`)**
- `store/`: `workspace.json` + per-object folders with `manifest.json`. Atomic writes (temp + fsync + rename with Windows retry), revision compare-and-swap (stale writes refused, never merged), exact text edits (must match once, all or none), all-or-nothing round creation via staging, history blobs + versions (user edits coalesce within 2 s) + `events.jsonl`. Load-time salvage: broken `workspace.json` set aside, broken manifests rebuilt, unknown folders adopted into "Found on disk", edits made while the server was off counted as external revisions, empty rounds dropped.
- Delete moves to `.canvas/trash` with a sidecar of where the object was; `restoreObjects` puts it back exactly.
- `watcher.ts`: chokidar; own writes recognised by content hash; changed paths passed through so the app can hot-swap CSS.
- REST + WebSocket on the single app origin `http://127.0.0.1:4317` (exact Origin check), objects on `<id>.obj.localhost`.
- `frames/window.ts`: launches `chrome --app` with its own profile and a loopback debugging port, captures on-screen frames with `Page.captureScreenshot` + clip. Closing the window stops the server.
- `frames/thumbs.ts`: headless Chrome renders snapshots for objects never shown live, one at a time, and closes when idle.

**App (`apps/canvas`)**
- `canvas/engine.ts`: imperative engine, no React in the camera path. Rounds as labelled rows (hide/show, re-flow), object boxes with snapshot + live iframe. Live cap 12 (enter ≥ 240 px, stay ≥ 200 px), paused cap 16 with the stub's cooperative pause, mount gate and evictions from Design Studio's `liveViews.ts` (MIT, see THIRD_PARTY_NOTICES.md). Frames hidden behind snapshots while the camera moves, restored 150 ms after it settles.
- Interaction: click / Shift-click select (#0D99FF ring), drag moves (layout only), double-click or Enter to interact, Escape to leave (also from inside the object), corner resize (sets the viewport), Shift+1 fit all, Shift+2 fit selection, Ctrl ± / 0 zoom, V / H tools, Space-drag pan, Tab / Shift+Tab through objects, Delete → trash, Ctrl+Z restores.
- Chrome: DESIGN §9.17 tool pill (ported from the legacy toolbar CSS) with Move, Hand, New object; zoom readout (click = fit); status line; toasts from `@canvas/ui`; empty state.

## Acceptance (planning/10) on `workspace-bench/` (100 stand-ins)

| Test | Result | How |
|---|---|---|
| A1 launch | pass | `npm start -- --workspace workspace-bench`: builds, serves `dist`, opens the window, `/api/health` → `{ok, window:true}` |
| A2 navigate | pass | scripted wheel pan/zoom; camera changes; fps in research 10 |
| A4 object appears | pass | frames reach `live` near; snapshots for all 100 at far zoom |
| A5 real files | pass | files under `objects/<id>/` with exact bytes (store tests + md5 before/after restart) |
| A6 buttons + inputs | pass | entered an object, clicked its button twice → count 2, typed → input value `hello` |
| A7 JS runs | pass | stand-in frame counters increment (1310 → 8610 between screenshots) |
| A8 select | pass (app side) | click → ring + selection; mirrored to the server via `/api/session` (MCP `get_workspace` is Phase 3) |
| A14 identity/position | pass | drag changes `workspace.json` only; source md5 and revision unchanged; external edits change revision, not position |
| A17/A18 restart | pass | closed the window (server exits 0), `npm start` again: objects, positions, rounds, camera, 310 source files identical |
| A19 isolation | pass | object A sets red body, `window.x`, localStorage; B sees none of it; A reading `parent.document` throws |

Tests: `npm test` 13 files / 94 tests; `npm run typecheck` and `npm run lint` clean.

## Bugs found and fixed while testing
- Counter-scale CSS variables written every frame: zoom near live frames at 23 fps → 109–123 (research 10).
- `dblclick` retargeted to the stage by pointer capture, so double-click never entered: now hit-tested by position.
- External edits reported no file list, so CSS edits reloaded the frame: watcher now passes changed paths; CSS-only changes hot-swap.
- `DevToolsActivePort` read while Chrome was still writing it (EBUSY): retried.
- Vite import by absolute Windows path failed: now a `file://` URL.
- Object labels clipped by `contain: paint`; round labels overlapped the first object.

## Skill loop
- **better-interface**: a trigger-focused pass on the rendered app, not a full six-domain review (the domain skills were not each loaded). Fixed: label and hint contrast (`--fg-subtle` / `--fg-faint` on `#0a0a0a` were under 4.5:1 → `--fg-muted`), focus ring on the focusable stage, keyboard path to objects (Tab), undo for delete (Ctrl+Z restores from trash).
- **break-ui** (worst-case data, done by hand): a 300-character mixed-script object name, a very long round name with Arabic, a one-letter name, an emoji name, 120 px and 4096 px viewports. Names truncate with an ellipsis and the full text is in the tooltip; nothing overlaps.
- **Not run this phase:** stageshow, animate, web-animation-design (the canvas has no animation by design), state-machine, break. Worth running at the start of Phase 3 together with a proper better-interface pass.

## Open for the user
- Your own feel check: `npm run dev -- --workspace workspace-bench` (or `npm run standins` to regenerate), pan and zoom around 100 objects.
- Labels grow and shrink with the world during a zoom gesture and snap back to their size when the camera stops (the price of finding 1). Say if that bothers you; the alternative is a separate screen-space label layer.
- The app has no favicon yet (one harmless 404 in the console).
