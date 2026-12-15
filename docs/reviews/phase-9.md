# Phase 9 review · Polish pass and full acceptance

Date: 2026-12-15 · Branch `restructure/code-canvas` · Roadmap: [09](../planning/09-implementation-roadmap.md). Your polish ideas were already done, so they were left out of this phase.

## What was built

### Hang guard

Every object page runs in one shared renderer (research 07 §4), so one page stuck in a loop freezes every object. It never freezes the canvas.

- **Detection.** The canvas pings each page once a second, and the stub answers with `pong`. A page silent for 5 s counts as hung. A page that never finishes loading counts as hung after 20 s, but only while no other page answers. A hidden window or a late tick resets the clock.
- **Blame** (`apps/canvas/src/frames/hang.ts`, 6 tests).
  - Pages started after the renderer's last answer were waiting behind the hang, so they are cleared.
  - Of the rest, the guard blames one page only when that is clear: it is the only one, or it was loaded, changed or used more than 2 s after all the others.
  - Otherwise nobody is blamed. The suspects run again one at a time, 8 s each, so the next hang names the page.
- **Stopping.**
  - The page that hung is unloaded and its label reads "· not responding" in `--danger`, beside the existing "· error" mark. A notice names it.
  - The canvas then asks the desktop shell to end the object renderer (`POST /api/objects/stop-renderer` → `op: 'stop-objects'` → `process.kill` on the frames' pid, never the window's own). The shell waits until the process has exited, then the canvas reloads the other pages.
- **Running it again.** A stopped object runs again when its code changes (agent, panel or outside edit) or when you double-click it.
- **Remembered across restarts.** Stops are saved in `localStorage` with the code that hung (`canvas-studio:hung`), so a restart doesn't run that code again. Changed code clears its stop.
- **Pictures.**
  - A page that isn't answering is never captured as an object's picture. A capture taken while the renderer was ended had saved blank pictures; this is now fixed.
  - The offscreen picture window gives up after 15 s and is rebuilt, so a looping object can't hold a picture slot for good.

### Acceptance, end to end

`npm run e2e` runs `scripts/acceptance.mjs`. It builds the canvas, launches the desktop app on a fresh temp workspace on port 4332, and drives it through Playwright's Electron driver and an MCP client. Then it restarts the app, checks the workspace, and deletes it. `--dev` runs against the Vite build instead, and `--keep` keeps the workspace.

### Other

- `store.test.ts` "finishes the history catch-up in the background" waited a fixed 50 ms for background work and failed on a busy machine. It now polls for up to 3 s. The assertion is unchanged.
- README: status, the desktop scripts, `npm run e2e`, the hooks, the tool list and the hang guard. PLAN.md's phase table now matches the roadmap.

## Results

| Check | Result |
|---|---|
| `npm test` | 33 files, 308 tests pass |
| `npm run typecheck` | clean |
| `npm run e2e` (built app) | 23/23, three runs in a row |
| A1 launch | window and health in 1.4–10 s (cold start) |
| A2 pan and zoom | camera moves; 140–145 fps idle |
| A3–A7 | agent creates; object live; exact bytes on disk; clicks and typing inside the frame; `script.js` counter runs |
| A8 | click shows the selection ring, and `get_workspace` reports it |
| A9–A13 | panel shows index.html, styles.css and script.js; typed CSS applies with no reload (the counter kept counting); HTML and JS edits reload the page |
| A14–A16 | id and position unchanged; agent `update_object` lands; the bystander object's files and revision are byte-identical |
| A17–A18 | close stops the server; after the restart: same objects, positions, rounds, camera and files |
| A19 | the intruder's red body, `window.x` and localStorage key don't reach the bystander; `parent.document` throws |
| B · edits lost | stale `update_object` returns a conflict; stale save returns 409; an outside edit reloads the clean panel; no overwrite on any path |
| A · sluggish | Phase 8 bench, built app ([15](../planning/15-performance-at-scale.md)): at 100 objects, pan 144 fps and zoom 121–144 fps fit-all; not re-run here |
| C · lost after 20 rounds | snapshots never blank (Phase 8), and long round labels truncate with the full name as a tooltip. **Closed 2026-12-15:** the round strip on the right edge (commit b558eb4) is the round jump; no separate search by name |
| D · setup | A3 passes through a fresh MCP client against a fresh workspace; a fresh clone + `npm install` wasn't run |

### Hang guard, in the app (Electron, throwaway workspace)

- A loop that starts 6 s after load: only that object is stopped. The counters in the others keep running, and the shell logged one renderer ended.
- A loop at load time: caught, renderer ended, the others reloaded and kept running 25 s later.
- An app restart with a load-time loop **and** a delayed loop on screen, nothing remembered: the trials stopped exactly those two, two runs in a row. The other 11 run.
- A second restart: both stops remembered, no renderer ended, the others run.
- Fixing the code over REST: the object runs again, and its mark clears.
- Double-click on a stopped looper: it runs, hangs 6 s later and is stopped again; the others keep running.
- An agent `capture` of a page that loops at load: fails after 15 s with "the page stopped responding". The next captures take about 1 s.

### Worst-case data (break-ui)

| Case | Result |
|---|---|
| 140-character round name | truncates with an ellipsis; full name as a tooltip |
| 76-character unbroken object name | truncates; full name as a tooltip |
| Arabic + emoji + accents name, RTL content | renders and truncates cleanly |
| One-letter name | fine |
| Broken HTML (unclosed tags) | renders what the browser makes of it |
| `script.js` that throws | label shows "· error" |
| 6000×4000 viewport, -5×1e9 viewport, 1×1 viewport | stored clamped to 120–4096 px; all render |
| No index.html, empty round name | refused with a clear message (`Every object needs index.html`, `round.name is required`) |

### Versions tab (the Phase 7 loose end)

List, selected version and compare all checked in the app. Quick edits merge into one version (2 s), and timestamps use tabular figures. The list scrolls. Hover is gated to fine pointers, and focus and the selected row are visible. A long label truncates in the row, but opening the version shows it in full in the bar. No changes needed.

## Open

1. **Find-by-round** (deal-breaker C, ≤ 2 actions). It would be a new control. Port it from a reference rather than invent one: a candidate is a rounds list beside the zoom menu, like tldraw's pages menu or Figma's frame list. This needs your call.
2. Deal-breaker D needs a fresh clone on a clean machine to prove `npm install` → `npm start` → `claude mcp add`.
