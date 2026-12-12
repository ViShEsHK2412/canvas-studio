# Planning 02 · Component breakdown

Repo layout after the restructure, file by file, with what each piece owns and where it comes from. "Lift" means copied with attribution (licence noted); "port" means rewritten from a design we read; "keep" means existing code in this repo.

---

## 1. Repo layout

```text
canvas-studio/
  apps/
    server/          Node 24, Hono + ws, MCP SDK                (new; pieces from legacy/apps/server)
    canvas/          React 19 app, Vite                         (new)
  packages/
    geometry/        camera, wheel, lod math                    (keep)
    ui/              design-system components + tokens          (keep, unchanged)
    runtime/         the object stub (plain JS) + its protocol types, shared by server and app   (new)
  scripts/
    start.mjs        npm start: server (+ Vite in dev) + open the Chrome app window
    standins.mjs     generate stand-in objects for tests/benchmarks
    bench.mjs        performance runs (10 … 1,000 objects)
  workspace/         default workspace (git-ignored)
  legacy/            old Figma-style editor + packages (excluded from build, lint, tests, types)
  docs/research · docs/planning · docs/legacy
  THIRD_PARTY_NOTICES.md   attribution for lifted code (Apache-2.0 NOTICE, MIT notices)
```

npm workspaces only (`packages/*`, `apps/*`). No pnpm, no Bun.

## 2. `apps/server`

| File | Owns | Source |
|---|---|---|
| `src/main.ts` | args (`--workspace`, `--port`), lock, start, parent-PID watchdog, graceful stop | keep: legacy `main.ts`, `lock.ts` |
| `src/http.ts` | Host-based routing: app host vs `*.obj.localhost` | new |
| `src/security.ts` | Host/Origin checks extended for `*.obj.localhost` | keep: legacy `security.ts` + tests |
| `src/store/workspace.ts` | load/save `workspace.json`, rounds, placement | new |
| `src/store/objects.ts` | create (all-or-nothing), update (CAS + text edits), delete-to-trash, manifest salvage | port: Onlook `expectedUpdatedAt`, Claude `edit_version` semantics |
| `src/store/history.ts` | blobs, versions, coalescing, restore, `events.jsonl` | port: Canvi model (ideas only) |
| `src/store/atomic.ts` | temp + fsync + rename writes | keep: legacy `persist.ts` helpers |
| `src/watcher.ts` | chokidar on `objects/**`, debounce, own-write suppression | keep/adapt legacy `watcher.ts` |
| `src/objects/serve.ts` | file serving per object, path safety, MIME, no-store, stub injection | port: Onlook `protocol.ts` path rules (Apache-2.0) |
| `src/api.ts` | REST for the app | new |
| `src/events.ts` | WebSocket broadcast | keep pattern: legacy `server.ts` |
| `src/mcp/server.ts`, `tools.ts` | the 7 tools of [04](04-agent-api.md) | new on the MCP SDK; Onlook tool shapes |
| `src/frames/control.ts` | capture + pause/resume of one object frame in the app window | port: Onlook `frames/activity.ts` (Apache-2.0); method per Phase 1 ([05](05-object-runtime.md) §5) |
| `src/thumbs/render.ts`, `cache.ts` | headless capture queue (concurrency 2), webp mips, cache by content hash | port: Onlook `preview-cache.ts` limits; DriftGrid/stackedlol ideas |

## 3. `apps/canvas`

| File | Owns | Source |
|---|---|---|
| `src/main.tsx`, `App.tsx` | layout: stage + code panel (resizable split) + toolbar | `packages/ui` |
| `src/state/store.ts` | zustand: workspace mirror, selection, panel state | new |
| `src/state/sync.ts` | REST + WebSocket client, optimistic layout writes | new |
| `src/stage/Stage.tsx` | pointer/wheel → camera; world layer transform | keep: `packages/geometry` camera + wheel |
| `src/stage/RoundRows.tsx` | round labels (visible at every zoom), collapse | new |
| `src/stage/Selection.tsx` | #0D99FF ring, drag-to-move, marquee (later) | DESIGN.md tokens |
| `src/frames/liveViews.ts` | live budget, mount gate, LRU eviction | **lift: Design Studio (MIT)** |
| `src/frames/manager.ts` | owns iframe nodes outside React; state machine per object; parking lot | port: Onlook pause pipeline; tldraw `moveBefore` idea |
| `src/frames/channel.ts` | MessageChannel per frame; origin checks | research E §2.2 |
| `src/frames/Snapshot.tsx` | image for paused/unloaded/far objects, mip choice | stackedlol mip idea |
| `src/code/CodePanel.tsx` | CM6 tabs (index.html · styles.css · script.js), save, conflict banner, diagnostics | `@uiw/react-codemirror` |
| `src/code/live.ts` | CSS hot swap, HTML/JS debounce + parse check + reload | research E §4.2 |

## 4. `packages/runtime` — the object stub

Plain ES2022, no dependencies, ≤ 2 KB minified. Injected by the server as the first `<script>` of every served HTML response (never written to disk). Responsibilities:

1. Wait for the app's `MessagePort` (checks `event.origin === app origin`).
2. Forward `error`, `unhandledrejection`, resource errors, throttled `console.*` → app.
3. CSS hot swap: replace `<link href="styles.css">` with/update a `<style data-file>`.
4. Wheel/pinch relay: `ctrl+wheel` → `preventDefault` → post to the app (camera zoom works over a live object).
5. `Escape` → post "exit object".
6. Cooperative pause/resume (fallback path, [05](05-object-runtime.md) §5).
7. Report document size changes (for "fit to content" later).

## 5. What stays out

Lexical, the Figma codec/schema/ops/commands, the inspector panels, auto-layout, text tools: all in `legacy/`, not imported anywhere.
