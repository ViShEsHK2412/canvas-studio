# Planning 10 · Testing strategy

"Done" means the whole workflow works on this Windows machine, proven by tests that drive the real app — not "it renders rectangles" (spec §10).

---

## 1. Layers

| Layer | Tool | Covers | Runs |
|---|---|---|---|
| Unit | Vitest 5 | camera math, `liveViews`, placement, CAS, text edits, history coalescing, path safety, Host/Origin checks, manifest salvage | `npm test`, every change |
| Integration | Vitest + real server on a temp workspace | REST, WebSocket events, watcher, MCP tools through the SDK's own client | `npm test` |
| End-to-end | Playwright driving installed Chrome (`channel: 'chrome'`, no browser download) against `npm start` on a temp workspace | the acceptance list below, with real iframes | `npm run e2e`, end of each phase |
| Performance | `scripts/bench.mjs` (CDP) | the table in [07](07-performance-strategy.md) §7 | `npm run bench`, end of each phase from Phase 2 |
| Manual | the user + the skill loop | feel, look, worst cases | end of each phase |

## 2. Acceptance tests (spec §10, each automated unless noted)

| # | Test | How it's checked |
|---|---|---|
| A1 | Launch locally on Windows | `npm start` opens the app window; health endpoint OK |
| A2 | Navigate the canvas | scripted wheel pan/zoom; camera values change; fps logged |
| A3 | Agent creates an HTML/CSS/JS object | MCP client calls `create_objects` |
| A4 | Object appears | frame for the id reaches `live`; pixel check ≠ blank |
| A5 | Source stored as real files | files exist under `objects/<id>/` with the exact bytes |
| A6 | Buttons and inputs work | click a button inside the frame, type in an input; DOM state read back from the frame target |
| A7 | JS executes | a counter set by `script.js` increments |
| A8 | Select the object | click → selection ring; `get_workspace` reports it |
| A9 | Open its code editor | panel shows the three files |
| A10–12 | Modify HTML, CSS, JS | type in each tab |
| A13 | Changes appear live | CSS: computed style changes without reload (a JS counter keeps its value); HTML/JS: new content after reload |
| A14 | Identity and position unchanged | id, x/y identical; source files changed, `workspace.json` positions not |
| A15 | Agent modifies the object | `update_object` with `base_revision` |
| A16 | Unrelated objects intact | every other object's files and revision byte-identical |
| A17 | Restart | stop server + window, start again |
| A18 | Workspace and sources preserved | same objects, positions, rounds, camera; files identical |
| A19 | Isolation | object A sets `body{background:red}`, a global `window.x`, `localStorage` key; object B unaffected; A can't read `parent.document` (throws) |

## 3. Interview deal-breakers as tests

| Deal-breaker | Test |
|---|---|
| **A · sluggish** | bench at 100 stand-ins meets [07](07-performance-strategy.md) §1 targets; regression fails the phase |
| **B · edits lost** | (1) user types in `styles.css`, agent `update_object` with an old base → `conflict`, user text intact; (2) agent writes, then user saves from a stale buffer → 409 + banner, agent text intact on disk; (3) VS Code edits the file while the panel is clean → panel reloads; while dirty → banner. No path ends with a silent overwrite. |
| **C · lost after 20 rounds** | 20 rounds × 5 stand-ins: zoom to fit shows every object as a snapshot (none blank), every round label readable; find-by-round-name in ≤ 2 actions |
| **D · setup** | fresh clone → `npm install` → `npm start` → one `claude mcp add` → A3 passes |

## 4. Stand-in content (`scripts/standins.mjs`)

The user's old variants are gone, so we generate realistic ones. 100 objects over 20 rounds, deterministic seed, mixed weight:

| Share | Kind | Weight |
|---|---|---|
| 30 % | static card/section, system fonts | light |
| 25 % | Tailwind (CDN play script) landing sections | medium; network |
| 20 % | GSAP / CSS keyframe motion, hover effects | medium-heavy CPU |
| 15 % | canvas/rAF animation (particles, charts) | heavy CPU/GPU |
| 10 % | forms with inputs + JS validation, local images (generated SVG/PNG) | light-medium |

An `--offline` flag swaps CDN scripts for local copies so benchmarks don't depend on the network.

## 5. Per-phase loop (user's standing rule)

Every phase ends with: the skill loop (stageshow, better-interface, animate, web-animation-design, state machine, break, break-ui) on what the phase added → fixes → unit + integration + e2e + bench → short review note in `docs/reviews/<phase>.md` → commit as the user (no co-author) when asked.
