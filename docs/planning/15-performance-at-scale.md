# Planning 15 · Performance at scale (Phase 8)

**Goal:** 100–200 objects stay smooth; 500 and 1,000 are measured and reported honestly ([07](07-performance-strategy.md) §1 budgets). Rule: **measure first**, fix only the bottlenecks the numbers show.

## What we have

- The lifecycle from Phase 1–2: live / paused / unloaded, a live budget, frames visible-but-paused while the camera moves, snapshots at far zoom ([research 10](../research/10-benchmarks.md)).
- Stand-ins: `scripts/standins.mjs` (5 realistic kinds, deterministic).
- One-off fps checks: `scripts/check-app.mjs fps` (2 s pan + 2 s zoom in the app page).
- Thumbnails: the server's `ThumbRenderer` renders objects never seen live; Electron passes its offscreen window as the shooter.

What's missing is a repeatable run across sizes in the real (built, Electron) app.

## Steps

1. **Bench harness** `scripts/bench-scale.mjs`. For each N: generate N stand-ins (`--offline`), launch the built desktop app on a spare port with that workspace, and record:
   - load: window open → all N objects in the engine;
   - snapshots: how many objects have a picture at load, after 30 s, and how fast the thumb queue drains (objects/s);
   - fit-all view: pan and zoom fps, p95 frame time, blank boxes on screen;
   - near view (two objects filling the window): pan and zoom fps, live / paused counts;
   - memory and CPU of the app's whole process tree, idle, at each view.
   Output one JSON per run and a Markdown table into research 10.
2. **Run 10 / 50 / 100 / 200 / 500 / 1,000** and write the table. Name the top bottlenecks from the numbers (and a performance trace where a number misses its budget).
3. **Fix the bottlenecks** the run found, one at a time, re-running the affected N after each. Candidates from the plan, only if the numbers point at them: thumb renderer concurrency + disk cache cap; visibility pass cost (grid index only if > 1 ms); DOM size at 1,000 (round labels, `.obj` boxes off screen).
4. **Never a blank box:** every object off the live set shows a picture or a sized placeholder with its name, and a stale mark while its picture updates.
5. **Find by round:** a round list to jump to any round (the C deal-breaker: "I can't find the thing I made").
6. **Skill loop** on the round list and placeholders; re-run the bench; Phase 8 review.

## Done when

- At 100 objects (built app, this machine): pan and zoom ≥ 58 fps median, p95 ≤ 20 ms, memory ≤ 2.5 GB.
- 500 and 1,000 published with live-runtime counts, whatever they are.
- No blank box at any zoom once the thumb queue has drained; a sized placeholder before that.
- Any round reachable in two clicks.

## Results so far (2026-12-14)

- **Bench harness done** (`scripts/bench-scale.mjs`, `scripts/heavy-landing.mjs`, `standins.mjs --heavy N`). It waits until the window really presents frames and logs a timeline of window fps next to pictures done.
- **The "1 fps" runs were a minimized test window**, not the app: the timeline showed the window minimized ~5 s in. Runs need the window left alone.
- **Found on the way: a minimized app kept rendering at full rate** (Electron's backgrounding switches, needed for captures). Fixed: main sends `canvas:visibility` on minimize/hide/restore/show (a browser tab uses `visibilitychange`); the engine pauses every live object and skips picture refreshes while hidden. Heavy landing page live: 2.65 cores visible → 0.05 minimized → live again on restore.
- **Thumbnails 1 → 2.9 per second**: a pool of 3 hidden windows (`CANVAS_THUMB_SLOTS`, slot per render in `ShotRequest`), what's on screen first (`session.visible`). At 100 objects, boxes on screen still blank after 30 s: 66 → 5. Tests in `frames/thumbs.test.ts`.
- **Heavy landing page with the window in front** (10 objects): its own animations 136–144 fps; canvas pan 129–139, zoom 76–108 around it.
- Dropped from step 4: a stale mark. Pictures now refresh within a second or two, and DESIGN.md has no such pattern to port.
- **Zoom stand-ins:** when a zoom starts, each live frame is swapped for a capture of itself and comes back 350 ms after the zoom ends. Zoom around a live heavy page went 35 → 75 fps at 100 objects.

## Results, second pass (2026-12-14)

The full run showed the canvas itself was slow at 1,000 objects, pictures or not. Five causes, each found in a trace:

| Cause | Fix | Where |
| --- | --- | --- |
| Opening a workspace re-recorded every object's history with crash-safe writes (1,000 × temp file, fsync, rename: 30 s, most of it Windows closing files) | The catch-up runs in the background after the server is up; any edit, restore, delete or history read of an object records its catch-up first | `store/store.ts` (`historyDue`, `catchUp`, `syncHistory`), 2 tests |
| Each picture was decoded at full size and re-encoded twice on the page | Done in two workers; a third, 256 px copy for boxes under 200 px on screen | `canvas/snap-worker.ts`, engine `shrinkSnapshot` |
| Each arriving picture repainted and re-layered every box | Arrivals during camera motion are applied together every 500 ms | engine `queueSnap` |
| Translation and scale on one composited layer: the browser culls paint in the world's own space, and at 2 % zoom its 4,000 px margin is 80 screen px, so most pan frames repainted everything | The camera's translation is its own layer (`.pan`); the world inside carries only the scale | engine `applyCamera`, `styles.css` |
| Far-apart objects each got a layer of their own (the browser won't merge sparse content), ~1,000 layers to re-layer per frame | An empty box under the whole world merges them when zoomed out; unloaded objects more than a screen off view are `display: none` (`.culled`) | `styles.css` `.world::before`, engine `cull` |

Bench, built app, one heavy landing page in the last round (fps, `bench/`):

| N | Load before → after | Fit-all pan / zoom before → after | Near pan / zoom before → after |
| --- | --- | --- | --- |
| 10 | – | 144 / 127 → 144 / 132 | 108 / 44 → 144 / 101 |
| 50 | – | 144 / 131 → 144 / 134 | 111 / 74 → 144 / 77 |
| 100 | 4.6 → 1.5–2.2 s | 144 / 129 → 144 / 121–144 | 144 / 61 → 144 / 61–83 |
| 200 | 9.9 → 1.4 s | 134 / 124 → 144 / 141 | 120 / 30 → 144 / 76 |
| 500 | 19.8 → 2.0 s | 66 / 85 → 144 / 143 | 130 / 26 → 144 / 84 |
| 1,000 | 33.9 → 2.2–3.5 s | 25 / 50 → 78–143 / 102–128 | 94 / 27 → 143 / 36 |

- Load is window open → every object on the canvas; the server alone now starts in ~2 s at 1,000 objects (was 32 s).
- Panning while 1,000 pictures load: 8 → 100–144 fps; all pictures in 11 s (was 16).
- No box blank on screen once the picture queue drained, at every size. Memory 0.6–1.1 GB.
- Runs vary with what else the machine is doing (the heavy page's own rate moved between 72 and 144 across runs at the same N); ranges are two runs.
- Still under budget: zooming close up at 1,000 objects (36 fps in the bench, 54–60 in a probe), and zoom right around a live heavy page at 200+ (33–66 fps).
- Tried and dropped: holding the cull still during motion (only un-hiding while moving). Same probe, same fps with and without it (54–60 vs 56–58), so the cull is not what limits close-up zoom.
- Already in place: a paused frame's stub pauses its running CSS animations and media and resumes only those (`packages/runtime/src/stub.js`), so the heavy page's cost during a zoom is elsewhere. Next candidates: the heavy page in its own process (research 14), the discrete GPU switch, measured A/B.
- Next: step 5 (round list), then the skill loop and the Phase 8 review.
