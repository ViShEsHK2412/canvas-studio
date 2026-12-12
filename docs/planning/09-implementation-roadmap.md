# Planning 09 · Implementation roadmap

Phase by phase, in the order that proves the riskiest thing first and reaches the user's 4-step loop as early as possible. Each phase lists its goal, tasks, what it reuses, how we know it's done, and what it must not grow into.

Mapping to the spec's milestones: M1 canvas → Phase 2 · M2 objects → Phase 2 · M4 agent → Phase 3 · M3 editing → Phase 4 · M5 persistence → Phases 2 + 5 · M6 performance → Phases 1 + 6. The spec's PoC target (§12) is complete at the end of **Phase 4**.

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

## Phase 5 · Comments (next after Phase 4; was Phase 8 "Pins", moved up 2026-12-13)

**Goal:** point at something on the canvas, write a note, and it reaches Claude Code; Claude makes the change in front of the user and the comment shows it's done. Decided with the user 2026-12-13: comments are the only way to ask from the canvas (no separate prompt box: bigger requests go in the Claude Code terminal, and a comment on empty canvas covers "make something here"). The + "New object" button was removed from the toolbar the same day; the comment tool takes its place.

Tasks
- Comment tool in the toolbar, shortcut **C**. One click places a comment on:
  - **a spot** in an object (point relative to the object, follows it when moved or resized),
  - **a whole object** (click its label or edge),
  - **empty canvas** (a world point: "add a dark version here"; Claude places the new round near it).
- Comment model in `workspace.json`: id, target (spot / object / canvas), text, status (open, working, done), created, resolved by.
- Minimal UI (DESIGN.md, reference repos first: tldraw / Excalidraw / Figma comment pins): a small pin, a one-field composer (Enter sends, Shift+Enter new line, Esc cancels), open pins numbered, done pins dimmed and hideable.
- MCP: `get_comments` (open ones, with the object's file context and a capture of the spot) and `resolve_comment`; the INSTRUCTIONS text says to resolve after the change lands.
- Waking the session: a Claude Code Stop hook that waits for new comments (Twombly `hooks/hook.mjs` pattern, MIT, notice kept), so a comment reaches the running session without the user typing in the terminal.
- States in the workbench (open, working, done, orphaned when the object is deleted) and the skill loop.

**Done when:** a comment on a spot, on an object and on empty canvas each reaches Claude Code by hand with no terminal typing, Claude's change lands, and the pin turns done; MCP test through the SDK client; skill loop done.

**Not:** no threads or replies, no multiple users, no prompt box.

---

## Phase 6 · Persistence hardening + history (M5 complete)

**Goal:** nothing is ever lost, and earlier versions can be brought back.

Tasks
- History coalescing (2 s user edits), restore-as-new-revision, trash restore.
- Crash safety: kill the server mid-write in a test loop; workspace always loads.
- Watcher edge cases: VS Code save patterns (rename + write), git checkout of many files, files deleted underneath.
- Minimal history UI: per-object "Versions" list in the code panel (time, by, restore).

**Done when:** A17/A18 pass under fault injection; restore works; skill loop done.

---

## Phase 7 · Performance at scale (M6)

**Goal:** 100–200 objects stay smooth; 500/1,000 measured and honest.

Tasks
- Thumb renderer service (headless, concurrency 2, cache by content hash, disk cap).
- Bench at 10/50/100/500/1,000; fix the actual top bottlenecks found.
- Snapshot overview polish: mip choice, no blank boxes ever, stale mark.
- Find-by-round: round list / jump (C deal-breaker test).

**Done when:** [07](07-performance-strategy.md) §1 targets met at 100; 500/1,000 results published in research 10 with live-runtime counts.

---

## Phase 8 · Polish pass + full acceptance

**Goal:** the user's daily driver.

- Full skill loop across the whole app; worst-case data (break-ui) on round labels, names, huge objects, broken HTML, infinite loops in `script.js` (hang guard: frame unresponsive → unload + mark).
- The user's polish ideas (collected at Phase 4 review).
- Full A1–A19 + deal-breaker tests green; README updated.

---


## Later (parked, in this order unless the user re-orders)

1. Stars / "hand-edited" badge (N2 — discuss with the user first; notes became Phase 5 comments).
2. tango items from legacy research 22: `mark_baseline` / `get_changes`, variations helpers.
3. Fork object into a new round.
4. Electron shell — only if a native need appears (tray, global hotkey) or Phase 1 chose C.
5. HTML-in-Canvas GPU drawing — only if Chrome ever paints isolated frames (re-test each Chrome major).

## Risks and their phase

| Risk | Phase that retires it |
|---|---|
| Live frames too heavy at 100 | 1 |
| Per-frame freeze/capture impossible in plain Chrome | 1 (fallbacks B/C pre-planned) |
| Agent and user overwrite each other | 3–4 (CAS + tests) |
| CRLF / Windows file-watch quirks | 2, 6 |
| CDN-dependent objects slow or offline | 1 (`--offline` stand-ins), 7 |
| Infinite-loop object freezes the shared object renderer | 8 (hang guard) — and measured in 1 |
