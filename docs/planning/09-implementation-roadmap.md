# Planning 09 · Implementation roadmap

Phase by phase, in the order that proves the riskiest thing first and reaches the user's 4-step loop as early as possible. Each phase lists its goal, tasks, what it reuses, how we know it's done, and what it must not grow into.

Mapping to the spec's milestones: M1 canvas → Phase 2 · M2 objects → Phase 2 · M4 agent → Phase 3 · M3 editing → Phase 4 · M5 persistence → Phases 2 + 7 · M6 performance → Phases 1 + 8. Electron shell → Phase 6. The spec's PoC target (§12) is complete at the end of **Phase 4**.

Rules for every phase: reference repos first (never invent a control), npm only, design system unchanged, the skill loop at the end ([10](10-testing-strategy.md) §5), commit as the user with no co-author, only when asked.

---

## Phase 0 · Restructure and plan ✅ done (awaiting the user's review)

**Goal:** clean base and an agreed plan.

- [x] Branch `restructure/code-canvas`.
- [x] Old editor, server, Figma packages → `legacy/` (excluded from workspaces, build, lint, tests, types). Kept: `packages/geometry`, `packages/ui`, DESIGN.md.
- [x] Old docs → `docs/legacy/`.
- [x] Product interview → [research 01](../research/01-product-requirements.md).
- [x] Research 02–10 written from the five research reports, verification, the CDP spike and the Phase 1 benchmark.
- [x] Planning 01–10 written (this set).
- [x] New PLAN.md + README.

**Done when:** docs reviewed by the user; `npm test`, `npm run typecheck`, `npm run lint` green on the branch.

---

## Phase 1 · Runtime spike (risk #1: many live objects stay smooth) ✅ done 2026-12-12

**Outcome** ([research 10](../research/10-benchmarks.md), [05](../research/05-html-runtime-research.md)): shared `*.obj.localhost` process; live cap 12, ≥ 240 px; stub cooperative pause (method **B**, no CDP freeze — it would freeze every object in the shared process); CDP used for **capture only** (clip from the app page, ~40 ms); **live frames hidden and replaced by snapshots during camera motion** (143/129 fps vs 31–50). Electron not needed. Open: the user's own feel check of a 100-object pan.

**Goal:** measured answers before building UI: how many objects can be live, whether a single frame can be captured and frozen in the plain Chrome app window, and what the snapshot tier costs.

Tasks
1. `scripts/standins.mjs`: 100 stand-ins over 20 rounds ([10](10-testing-strategy.md) §4), `--offline` option.
2. Minimal server: Host routing, `*.obj.localhost` file serving, stub injection (handshake, errors, wheel relay, CSS swap).
3. Bare page: world layer + camera from `packages/geometry`, 100 iframes in round rows, no React.
4. Measure (headed, real GPU): pan fps/p95, memory, live count vs fps curve (8/16/24/30/50/100 live), cost of `display:none` parking.
5. **Frame control decision:** try per-frame capture + freeze through CDP on the app window (results from the CDP spike, [05](05-object-runtime.md) §5). Pick one:
   - **A. CDP from the server** (preferred if it works): capture + `Debugger.pause`/`Animation.setPlaybackRate 0` per frame target.
   - **B. Cooperative stub pause** + capture from the thumb renderer (no debug port; state isn't exact for the picture).
   - **C. Electron shell** (Onlook's exact method) if A fails and B is too weak.
6. Snapshot tier: headless thumb of 100 objects — time per capture, disk size per mip.
7. Wheel relay latency over a live object (pinch feel).

Reuse: research E bench script, Onlook `frames/activity.ts`, Design Studio `liveViews.ts` constants as starting values.

**Done when:** `docs/research/10-benchmarks.md` has the numbers; live budget, paused cap and frame-control method are fixed in [05](05-object-runtime.md) and [07](07-performance-strategy.md); the user has seen a 100-object pan and agreed it feels smooth.

**Not:** no app UI, no editor, no MCP.

---

## Phase 2 · Canvas + objects (M1, M2, core of M5) ✅ done 2026-12-12

**Outcome** ([review](../reviews/phase-2.md), [research 10](../research/10-benchmarks.md)): server (store with CAS + history + salvage, watcher, REST, WebSocket, Vite middleware, Chrome `--app` launcher with CDP capture, headless thumbnail renderer) and `apps/canvas` (imperative engine, rounds, live/paused/unloaded with `liveViews.ts`, snapshots hidden-frame motion, select/drag/enter/resize, New object, delete to trash + Ctrl+Z restore, Tab through objects). Acceptance A1, A2, A4–A8, A14, A17–A19 pass on stand-ins (A8's "`get_workspace` reports it" is wired as `/api/session`; the MCP tool itself is Phase 3). Changes against this plan: `scripts/start.mjs` became the npm scripts `start` / `dev`; round labels counter-scale only when the camera is still.

**Goal:** a real app where objects from the workspace show up in round rows, live near and snapshot far, can be selected and dragged, and everything survives restart.

Tasks
- **Server:** `main.ts` (lock, args, watchdog), `http.ts`, `security.ts` (+ tests for `*.obj.localhost`), store (`workspace.json`, objects, atomic writes, CAS, manifest salvage), watcher, REST, WebSocket events, history v1 (versions + events log; no UI).
- **App shell:** `apps/canvas` with `packages/ui`; stage + empty code-panel slot + minimal toolbar (DESIGN §9.17 pill).
- **Stage:** camera (existing), wheel model (existing), world layer, `will-change` only while moving, zoom-to-fit, zoom-to-selection.
- **Rounds:** auto-placement, labels readable at every zoom, collapse/expand, "re-flow round".
- **Frames:** frame manager (iframes owned outside React), `liveViews.ts` lifted with notice, the three states with the method chosen in Phase 1, snapshots with mips, far-zoom snapshot-only.
- **Interaction:** click select (#0D99FF ring), drag to move (writes layout only), double-click or Enter to "enter" an object (pointer events on, Escape out), resize from the edge (changes `viewport`).
- **Dev objects:** "New object" button (empty three files) for manual testing without the agent.
- `scripts/start.mjs`: one command starts the server (Vite middleware in dev) and opens `chrome --app` with its own profile.

**Done when:** acceptance A1, A2, A4–A8, A14, A17–A19 pass on stand-ins; bench at 100 meets targets; skill loop done.

**Not:** no editor, no MCP, no history UI.

---

## Phase 3 · Agent (M4) → steps 1, 2, 4 of the loop ✅ done 2026-12-12

**Goal:** Claude Code creates rounds, reads, edits and arranges through MCP, and knows what the user selected.

Tasks
- MCP server on `/mcp` (Streamable HTTP, SDK), Host/Origin checks, `instructions` text.
- Tools: `get_workspace`, `get_object`, `create_objects` (all-or-nothing, optional captures), `update_object` (CAS + exact text edits), `arrange`, `delete_objects` (trash), `capture`.
- Selection + visible set mirrored from the app to the server.
- Live update path for agent writes (CSS swap vs reload; keep last good on JS parse error).
- New object/round entrance: no animation beyond a short fade (minimal motion rule).
- Docs: setup line for `claude mcp add`; a tiny usage note for the `/prototype` and `/variant` skills ("write variants as a round on the canvas").

**Done when:** A3, A15, A16 pass through the MCP SDK client **and** by hand from Claude Code: "5 variants of a pricing card" → a named round appears live; "make the selected one tighter" edits that one only.

**Not:** no pins, no history tools.

**Outcome:** `/mcp` serves the seven tools through the official SDK (`@modelcontextprotocol/server` 2.5.0, stateless, legacy clients served). A3/A15/A16 pass through the SDK client (`apps/server/src/mcp.test.ts`) and by hand from Claude Code 2.1.346: "Make 5 variants of a pricing card" → round "Pricing card variants" with 5 live objects (4 turns, 55 s); "Make the selected one tighter" → only the selected object changed (rev 1 → 2), the other four byte-identical. `capture` renders through the headless thumbnail Chrome (CDP clip scale, no image library). "Keep last good on JS parse error" is done server-side: writes still land, but a script that does not parse comes back as `warnings` in the same tool result. Review: [phase-3](../reviews/phase-3.md).

---

## Phase 4 · Code panel (M3) → step 3 of the loop · **PoC complete** · in progress

**Status 2026-12-13**: Phase 4 done, all eight steps of plan 11 §5 (design system, files panel, saving and conflicts, HTML/JS live loop, picker, CSS block, Add rule and Only this one, Claude), with CSS hints for every property Chrome supports. Review: [phase-4](../reviews/phase-4.md). Next: Phase 5 · Comments.

> **Planned in detail: [11 · CSS popup with element picking](11-css-first-code-panel.md)** (decided 2026-12-12). Click an element inside an object and a scootch-style popup shows only its CSS, grouped by area (Type, Fill, Border, Layout, Spacing…), typed as code with no property tools, written live into the winning rule in `styles.css`; whole files are a second-tier panel. Built on the design system in `DESIGN.md`. Plan 11's steps and checks (A9–A13, B1–B3, E0–E7) replace the task list below.

**Goal:** click an object, its code opens beside it, edits show live and save to the real files, and nothing the agent does can silently eat the user's edit (or the reverse).

Tasks
- Code panel: resizable split; tabs `index.html` · `styles.css` · `script.js` (+ assets list read-only); CodeMirror 6 lazy-loaded with lang-html/css/javascript, Emmet, lint, search, CRLF preserved.
- Live loop: CSS hot swap (≤ 50 ms), HTML/JS debounce 400 ms + parse check + reload, keep last good.
- Saves with `baseRevision`; conflict banner (Use theirs / Keep mine / Compare) — the B deal-breaker tests.
- Runtime errors → diagnostics at file:line + small badge on the object.
- Panel follows selection; unsaved-change guard when switching objects.

**Done when:** acceptance A9–A13 and the B tests pass; the full spec §12 PoC runs end to end by hand; skill loop done. **Stop and show the user.**

**Not:** no Figma-style controls, no format-on-save by default.

---

## Phase 5 · Comments (in progress since 2026-12-13; look = variant 10 "Outline + Queue", finalized by the user)

**Progress (2026-12-13):**
- Built: `apps/server/src/comments.ts` (record in `.canvas/comments.json` + captures in `.canvas/comments/`, kept out of `workspace.json` so the object store's schema is untouched), `/api/comments` routes, `/api/hook/wait` (long-poll; one live wait, a newer Stop hook replaces the older) and `/api/hook/check`, MCP `get_comments` + `resolve_comment` + INSTRUCTIONS, `scripts/comments-hook.mjs` (wait = Stop hook, asyncRewake; check = UserPromptSubmit), comment captures via `ThumbRenderer.render({ clip })`.
- Canvas: comment tool (C, toolbar), element target through the CSS block's picker (one click picks), object target by its label, group by box or C with 2+ selected; solid 1px outline + number chip (element and group chip outside top-left, object chip top-right); composer = crumb + field (Enter adds, Shift+Enter new line, Ctrl+Enter adds and sends, Esc cancels, empty text deletes); Batch panel bottom-right with Send to Claude (Ctrl+Enter); sent rows grey, done comments disappear.
- Box selection (step 4): plain drag on empty canvas, Shift adds, Shift+Ctrl removes, fully inside counts; pan = Space + drag, middle button, hand tool, two-finger scroll. Shift-press on a selected object now deselects on release (drag keeps the group).
- Checked: `comments.test.ts` (hook exit 2 on send, replaced waits, "go" check, get/resolve in order) and a Chrome run on a test server: element/object/group comments → Send → hook woke → get_comments gave 3 items with 3 captures → rows "working" → resolve cleared the canvas.
- Comment pictures ([plan 12](12-comment-captures.md), [research 11](../research/11-comment-captures.md)), 2026-12-13: the app grabs the live window when a target is chosen (overlays hidden at opacity 0 for the grab, so the composer keeps focus) and crops a clean picture of the target plus a context picture with the blue outline and number; a group gets one picture with every object numbered plus a crop of each (up to 4). Anything off screen, or a plain browser tab, is re-rendered by the server and labelled not live; Send waits up to 5s for renders; `get_comments` labels each picture; `capture { comment }` returns before and after. Checked in Electron at 125% scaling: iframe pixels included, crop size = box × scale, typed text kept, group and off-screen fallback correct; desktop check 15/15; `capture.test.ts` + `comment-captures.test.ts`.
- Hooks: `.claude/settings.json` has the Stop (wait, `asyncRewake`) and UserPromptSubmit (check) hooks in exec form (`command: node`, `args`); checked against the Claude Code hooks docs 2026-12-13 (valid; node on PATH).
- States (step 6): all 17 comment states in the workbench (Batch, Composer, Worst case: drafts, sent, working, could not do, minimized, Send/Save fails, deleted target, 40 comments) render with no errors after the picture work (2026-12-13).
- **Wake-up pass (2026-12-13): 10/10.** On the 4317 server, a real Claude Code session that was sitting idle got woken by the Stop hook each time a comment batch was sent, with no terminal typing. Each run: get_comments, fix, capture with comment (before and after), resolve. No missed or doubled wake-ups.
- **Bench 2 acceptance (2026-12-13): passed with one could-not-do.** One batch of 6 (4 element comments, 1 object comment, 1 group comment) was fixed in order, each checked with capture before and after, and each disappeared once resolved. The group comment built a new round. The title-weight comment came back as could not do: Georgia has no 600 weight, so the change does not show. Seen along the way: once an element moves, the after crop of the same rect misses it (the label says so; a whole-object capture covered it). Every picture in this pass was re-rendered (`live:false`) because the comments were posted from a script; the live grab was checked earlier in the Electron spikes.
- **Left:** none for Phase 5 comments.

**The user's loop** (product interview 2026-12-13): the terminal is used **once at the start** (the prompt, with references) and **once at the end** ("apply this to the codebase"). Everything in between happens on the canvas: batch 1 appears → the user walks it and leaves comments → Claude makes batch 2 or the fixes → small fixes with the CSS picker → repeat until satisfied. Today the user does the middle part by typing element descriptions in the terminal and pasting screenshots by hand; comments replace both.

**The one idea:** from the canvas the user sends Claude a numbered batch of comments, each pinned to an exact element, an object or a group of objects, with a capture attached; Claude fixes them on the live canvas while the user watches.

Decisions (rules)
1. **A comment always carries its exact target and a capture of it.** Claude looks at the capture again after its change, before resolving. (Describing the element and seeing the mistake both change output quality.)
2. **Comments pile up as a numbered batch.** Nothing goes to Claude until the batch is sent. Claude works in the user's order.
3. **Send** from the canvas (button "N comments · Send", plus a shortcut) or by saying "go" in the terminal; both reach the running Claude Code session.
4. **The canvas is the review.** No before/after view, no approve step, no replies: if a fix is still wrong, the user leaves a new comment in the next batch.
5. **Done comments disappear** from the canvas. The record (text, target, capture, what Claude changed) stays in `workspace.json`; no history UI now.
6. **Targets:** an element inside an object (the picker's element identity), a whole object (click its label or edge), or **a group of objects** (shift-click or marquee, one comment on all of them → Claude builds a new round next to the source round). **No empty-canvas comments**: building new things starts in the terminal.
7. Single user (just the user for now); no onboarding polish.

**Chain of must-be-trues, proved in this order** (only the link under test is built properly; the rest stays deliberately rough):
1. **Send wakes the running Claude Code session by itself**, no terminal typing. ← first
2. Element + capture leads Claude to the right rule or object, and it re-checks the capture.
3. Nothing reloads under the cursor while the user is commenting; each comment disappears as its fix lands.
4. A group comment produces a good new round next to its source.

Steps
1. **Wake-up spike, no UI:** a script writes a fake batch into `workspace.json` while Claude Code sits idle; a Stop hook that waits for sent batches (Twombly `hooks/hook.mjs` pattern, notice kept) wakes the session; Claude fixes and resolves. Pass = 10 runs in a row, terminal untouched.
2. **Comment record + MCP:** `workspace.json` comments (id, n, target {element | object | objects}, text, capture path, status draft → sent → working → done, created, resolved note); `get_comments` (the sent batch with each target's file context and capture) and `resolve_comment`; INSTRUCTIONS: work in order, re-capture, resolve after the change lands.
3. **Rough UI to drive link 1–3:** comment tool (**C**), plain marker, one-field composer (Enter adds to the batch, Shift+Enter new line, Esc cancels), "N comments · Send" + shortcut, done comments removed.
4. **Group selection** (decided 2026-12-13: **plain drag on empty canvas draws the box, like Figma**; panning moves to Space + drag, middle mouse and two-finger scroll; Shift adds, Shift+Ctrl removes; objects count when fully inside; open-pencil `marquee.ts` + `press.ts` deselect-on-release fix, MIT) and group comments (link 4).
5. **Design the comment look** only after link 1 passes (reference repos first; the four first variants, round 24, were rejected).
6. States in the workbench (draft, sent, working, done, target deleted mid-batch) and the skill loop.

**Done when:** a batch of 5 comments on Bench 2 (elements and the whole object) and one group comment reach Claude Code with no terminal typing; every fix lands in order with its capture re-checked; each comment disappears as it's done; MCP test through the SDK client; skill loop done.

**Decided 2026-12-13** (the user took the recommendations):
- While a batch runs: the number chip pulses on "working" and each comment disappears when done; no counter.
- A second batch sent while the first runs waits in line; Claude takes it after the first (the hook hands over undelivered batches in order).
- A comment whose object is deleted or rebuilt mid-batch: Claude resolves it as "could not do" with the reason; it stays (red) until the user closes it.
- A group comment's new round goes where automatic placement puts it (below the source when there's no room beside it).

**Not:** no threads or replies, no before/after or approve UI, no empty-canvas comments, no history UI, no multiple users, no prompt box.

---

## Phase 6 · Electron app (decided by the user 2026-12-13; researched the same day)

**Status 2026-12-13: built.** Steps 2–7 done; what's left is listed under Progress.

**Goal:** Canvas Studio becomes a desktop app on Electron instead of a Chrome `--app` window, and **nothing that works today gets worse**: same canvas, same object runtime, same MCP address for Claude Code, same speed.

Why here (after comments, before persistence and performance): comments prove the agent loop first; persistence and the performance numbers are then hardened and measured in the shell that ships.

**Baseline:** Electron 45.7 (Chromium 156, **Node 24.23**, the same Node we run today from `node_modules/node`).

What stays exactly as it is
- `apps/canvas`, `packages/runtime` (stub, picker, wheel relay, pause), `packages/ui`, the store, the watcher, the MCP server, Vite middleware and HMR.
- The window loads **`http://127.0.0.1:4317/`** over plain http. Never `file://` or a custom `app://` scheme: Origin would change, `security.ts` would answer 403 and the stub's origin check (`stub.js`) would fail.
- Objects stay on `objectId.obj.localhost:4317`. Same-site iframes still share one renderer (Chromium site isolation, same as Chrome), so live cap 12 and the stub pause hold. Never turn on `--isolate-origins` (one process per object).
- MCP stays at `http://127.0.0.1:4317/mcp` on a fixed port; if 4317 is busy, fail with the existing message.
- `CANVAS_PARENT_PID` watch (`main.ts`): the server dies with its parent.

What changes
| Today (Chrome) | Electron |
|---|---|
| `frames/window.ts` finds and spawns chrome.exe with `--app` | `apps/desktop/main.mjs` opens one `BrowserWindow`; Chrome launcher kept behind `--chrome` until every check passes |
| Server started by `npm run dev` directly | Electron main spawns the **same** server as a child (`node_modules/node/bin/node.exe apps/server/src/main.ts`, with `CANVAS_PARENT_PID`): zero server changes. Later `utilityProcess.fork` + an esbuild bundle for packaging (Node won't strip types inside asar/node_modules) |
| CDP over `--remote-debugging-port` (`window.ts` capture) | `webContents.debugger.attach('1.3')` in main, same `Page.captureScreenshot` calls; the server asks main over IPC. No debug port (local attack surface) |
| Headless thumbnail Chrome (`frames/thumbs.ts`, playwright-core) | Kept at first; later a hidden `BrowserWindow({show:false, webPreferences:{offscreen:{deviceScaleFactor:2}}})` + `capturePage` (offscreen default scale is 1.0 since Electron 42, so set it), image scaled with `NativeImage.resize` |
| `.canvas/chrome-profile` | `app.setPath('userData', …)` before `ready`; the old Chrome profile does not carry over |
| Close window = stop server; "profile already open" | `app.requestSingleInstanceLock()` + focus on `second-instance`; `window-all-closed` stops the server, answers pending long-polls (Phase 5 `/hook`), then quits |
| `scripts/check-app.mjs`, `close-app.mjs` (connectOverCDP) | Playwright `_electron.launch()` + `firstWindow()`; `window.__canvas` hooks unchanged; bench gets an Electron variant beside the Chrome baseline |

Must-handle (what breaks if skipped)
1. **Permissions:** Electron grants every permission by default → `setPermissionRequestHandler` and `setPermissionCheckHandler` deny all, or objects get camera, mic, location.
2. **Menu:** the default menu takes Ctrl+Z/Y, Ctrl+R (reload loses canvas state), Ctrl+W (closes the app), F11 and the zoom keys (page zoom breaks capture crops) → `Menu.setApplicationMenu(null)` or a minimal menu without reload/zoom; DevTools on F12 in dev only.
3. **Throttling:** `backgroundThrottling:false` + switches `disable-renderer-backgrounding`, `disable-backgrounding-occluded-windows`, or captures stall when the window is covered. Paused objects still stop rAF (same as Chrome, wanted).
4. **Navigation:** `setWindowOpenHandler → deny`, `will-navigate` (main frame) and `will-frame-navigate` (iframes) allow only `127.0.0.1:4317` and `*.obj.localhost:4317`.
5. **Zoom:** `setVisualZoomLevelLimits(1,1)`, ignore `zoom-changed`; pinch must still arrive as Ctrl+wheel to the canvas.
6. **Defaults kept:** `contextIsolation`, `sandbox`, `nodeIntegration:false`, `nodeIntegrationInSubFrames:false`, `webSecurity`; no preload needed (the app talks plain HTTP).
7. **Server never fetches `*.obj.localhost` itself** (Windows' resolver doesn't map localhost subdomains; only Chromium does).

Steps (each ends with a checkpoint)
1. **Spikes, riskiest first, throwaway code:**
   **Ran 2026-12-13 (Electron 45.7.0, Chromium 156, Node 24.23), all pass:** a. objects load, handshake ok, 5 processes flat at 1/3/12 live (all objects share one renderer, 103→118 MB); b. `capturePage()` 11 ms visible / 15 covered / 18 minimized and fresh, CDP 28 ms but **hangs when minimized** → `capturePage` is the main path, CDP only for clip; c. type stripping on in main and `utilityProcess` (`server.ts` graph imports in ~180 ms) → child process for step 2, `utilityProcess` later is low risk; d. offscreen DPR 2 renders correctly (~30 ms capture; first capture needs a painted frame or throws `UnknownVizError`); e. with `Menu.setApplicationMenu(null)` every key reaches the page and Ctrl+R doesn't reload (with the default menu it does). Gotchas: handle `window-all-closed` (offscreen windows closing quit the app), `sendInputEvent` wheel deltaY is inverted, `zoom-changed` still fires (ignore). `npm i electron` needed `node node_modules/electron/install.js` for the binary.
   a. `*.obj.localhost` loads in an Electron window, renderer count stays flat at 1/10/20 objects, stub handshake + CSS swap + picker work.
   b. Capture through `webContents.debugger` vs `capturePage`: time (target ≈ 40 ms like today), covered and minimized window, HiDPI crop.
   c. Electron's Node imports `apps/server/src/main.ts` directly (type stripping on?) → decides child process vs `utilityProcess` now.
   d. A hidden offscreen window renders an object correctly (animations, fonts) at scale 2.
   e. Ctrl+wheel pinch, Ctrl+Shift+C / Ctrl+Shift+E / Ctrl+Z reach the canvas; menu keys don't fire.
2. **`apps/desktop`:** main spawns the server, opens the window, single-instance lock, menu, guards, permissions. ✔ Phase 2–4 checks pass inside Electron.
3. **Captures over IPC:** snapshots, MCP `capture`, Phase 5 comment captures. ✔ captures match Chrome's.
4. **Test drivers:** `check-app` / `close-app` / e2e on `_electron`. ✔ acceptance scripts green.
5. **Bench:** live cap 12, pan fps with snapshots. ✔ at least Chrome's numbers.
6. **Thumbnails without Chrome:** offscreen window replaces playwright-core Chrome. ✔ works with Chrome uninstalled.
7. **Ship (Windows first):** `npm run dev` / `npm start` open Electron; installer via Electron Forge (Squirrel, per-user) or electron-builder (NSIS/portable), decided at this step; unsigned for personal use (SmartScreen warning), Azure Artifact Signing only if it's ever shared. Remove the `--chrome` fallback only after every check passes.

Reuse: Onlook v2 (Apache-2.0, Electron 43): `picture.ts` capture ideas, `frames/activity.ts`; Pond (MIT, Electron 44) for scaffolding. Sources: Electron docs (webContents, webPreferences, menu, utilityProcess, offscreen rendering, env vars), Chromium site-isolation docs, Playwright Electron docs, electron#40186 (occluded capture fix).

**Progress (2026-12-13)**
- Built: `apps/desktop/main.mjs` forks `apps/server/src/main.ts` with an IPC channel (`CANVAS_SHELL=electron`, `CANVAS_PARENT_PID`); `frames/shell.ts` is the server's half: window capture = `capturePage` of the app window, object pictures (thumbnails, MCP `capture`, comment captures) = a hidden offscreen window at scale 1 behind the new `Shooter` interface in `thumbs.ts` (headless Chrome stays the default outside Electron). Guards: permissions deny all but clipboard write/fullscreen from our origins, `window.open`/navigation/redirect/webview blocked off `127.0.0.1:<port>` and `*.obj.localhost:<port>`, no menu, visual zoom locked, background throttling off, single instance per workspace (`userData` = `<workspace>/.canvas/electron`), closing the window asks the server to stop (long-polls answered) and kills it after 5 s.
- `npm run dev` / `npm start` open Electron; `dev:chrome` / `start:chrome` keep the Chrome window. `npm run desktop:build` → esbuild server bundle + built app + electron-builder NSIS per-user installer (`apps/desktop/build/dist/Canvas Studio Setup 0.1.0.exe`, 117 MB, unsigned, asar off); `--dir` for unpacked. Packaged default workspace is `Documents/Canvas Studio` (`--workspace` to change); the server reads `stub.js`/`inspect.js` from `CANVAS_RUNTIME_DIR`.
- Checked with `scripts/check-desktop.mjs` (Playwright `_electron`): 15/15 from source (dev) and 15/15 on the packaged exe: window, live objects, geolocation denied, `window.open` and off-site navigation blocked, Ctrl+= no zoom, no menu, window capture, offscreen thumbnails with no headless Chrome under the app, comment captures (object + element clip), MCP capture (~950 ms), no console errors, server gone after close. `check-app.mjs --electron` drives any step in the app.
- Bench (`workspace-bench`, same script, 2 runs each): Electron pan 144 fps / zoom 123–143 fps (p95 7–14 ms); Chrome pan 144 / zoom 121–143 (p95 7–21 ms). Zoom sweep: live tops out at 12, 5 processes flat (browser, GPU, utility, app, offscreen), peak 864 MB. 100 thumbnails from scratch: 107 s (~1.0 s each, Chrome ~1.2 s).
- Left: the real Claude Code wake-up run inside Electron (Phase 5 link 1), installing the installer on a clean machine, removing `--chrome` (kept until the user has used the app a while), skill loop.

**Done when:** one command opens the Electron app; Phases 1–5 checks pass inside it (objects, picker, CSS block, MCP from Claude Code, comments with captures and the wake-up); bench at least matches Chrome; thumbnails work without Chrome; a Windows build installs and runs; skill loop done.

**Not:** no rewrite of the canvas or runtime, no custom protocol, no preload API, no GPU shared-texture drawing (parked), no auto-update, no Mac build yet, no tray unless a real need appears.

---

## Phase 7 · Persistence hardening + history (M5 complete)

**Goal:** nothing is ever lost, and earlier versions can be brought back.

Tasks
- History coalescing (2 s user edits), restore-as-new-revision, trash restore.
- Crash safety: kill the server mid-write in a test loop; workspace always loads.
- Watcher edge cases: VS Code save patterns (rename + write), git checkout of many files, files deleted underneath.
- Minimal history UI: per-object "Versions" list in the code panel (time, by, restore).

**Done when:** A17/A18 pass under fault injection; restore works; skill loop done.

Plan: [13 · persistence and history](13-persistence-history.md), research [12](../research/12-persistence-history.md).

Results (2026-12-14)
- Crash test (`store/crash.test.ts`): 40 kills mid-write on one folder, the workspace checked after each restart. It finds 4 kinds of damage in the old code (a temp file read as a version, history missing the last edit, temp and staging leftovers) and passes on the new code.
- Recovery on start: our own temp files swept, creates roll forward from a commit marker or back without one, a torn last line of `events.jsonl` dropped, a last good `workspace.json` kept as the fallback, history made to end with what is on disk.
- Watcher (`watcher.test.ts`, 8 tests): Vim and JetBrains save patterns, a 200-file checkout, files deleted underneath, and a folder removed and brought back keeping its place and round. 3 of these fail on the old code.
- Restore a version: store + API (`versions.test.ts`, 7 tests). It adds a new revision, is revision-checked and never merges with the next edit.
- Versions tab in the files panel: pick a version to compare it with now (both sides read-only), Restore, then Undo from the toast. Checked in the app on port 4330. That check found and fixed an existing bug: a file deleted underneath was written back empty by the panel.
- Left: the skill loop on the Versions tab.

---

## Phase 8 · Performance at scale (M6)

**Goal:** 100–200 objects stay smooth; 500/1,000 measured and honest.

Tasks
- Thumb renderer service (headless, concurrency 2, cache by content hash, disk cap).
- Bench at 10/50/100/500/1,000; fix the actual top bottlenecks found.
- Snapshot overview polish: mip choice, no blank boxes ever, stale mark.
- Find-by-round: round list / jump (C deal-breaker test).

**Done when:** [07](07-performance-strategy.md) §1 targets met at 100; 500/1,000 results published in research 10 with live-runtime counts.

---

## Phase 9 · Polish pass + full acceptance ✅ done 2026-12-15 ([review](../reviews/phase-9.md))

**Goal:** the user's daily driver.

- Full skill loop across the whole app; worst-case data (break-ui) on round labels, names, huge objects, broken HTML, infinite loops in `script.js` (hang guard: frame unresponsive → unload + mark).
- The user's polish ideas (collected at Phase 4 review).
- Full A1–A19 + deal-breaker tests green; README updated.

---


## Later (parked, in this order unless the user re-orders)

1. Stars / "hand-edited" badge (N2 — discuss with the user first; notes became Phase 5 comments).
2. Comment history view (the records are already kept by Phase 5).
3. tango items from legacy research 22: `mark_baseline` / `get_changes`, variations helpers.
4. Fork object into a new round.
5. HTML-in-Canvas GPU drawing — only if Chrome ever paints isolated frames (re-test each Chrome major).

## Risks and their phase

| Risk | Phase that retires it |
|---|---|
| Live frames too heavy at 100 | 1 |
| Per-frame freeze/capture impossible in plain Chrome | 1 (fallbacks B/C pre-planned) |
| Agent and user overwrite each other | 3–4 (CAS + tests) |
| CRLF / Windows file-watch quirks | 2, 7 |
| CDN-dependent objects slow or offline | 1 (`--offline` stand-ins), 8 |
| Infinite-loop object freezes the shared object renderer | 9 (hang guard) — and measured in 1 |
| Objects, picker or capture behave differently in Electron than in Chrome | 6 (Chrome launcher kept as fallback until every check passes) |
| Claude Code session can't be woken without typing | 5 (wake-up spike first) |
