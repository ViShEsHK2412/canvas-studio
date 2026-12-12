# Planning 07 · Performance strategy

Deal-breaker A from the interview: "it's sluggish". Target workload: **100 realistic objects** (20 rounds × 5), comfortable to 200; 500 and 1,000 are measured and reported honestly, not optimised for. Rule: **benchmark before optimising** (spec §8.5), and never claim more live documents than we measured (spec §10).

---

## 1. Budgets (targets, confirmed or corrected by Phase 1)

| Metric | Target at 100 objects | Hard fail |
|---|---|---|
| Pan/zoom frame rate (60 Hz display) | ≥ 58 fps median, p95 frame ≤ 20 ms | < 45 fps median |
| Time from agent `create_objects` (5 objects) to first live pixels | ≤ 1.5 s | > 3 s |
| CSS edit → visible in object | ≤ 50 ms after debounce | > 200 ms |
| HTML/JS edit → reloaded object | ≤ 600 ms after last keystroke | > 1.5 s |
| Paused → live (wake) | ≤ 100 ms, same state | reload or state loss |
| Unloaded → live | ≤ 1.2 s | > 3 s |
| Memory, whole app window | ≤ 2.5 GB | > 4 GB |
| Live JS runtimes | ≤ 12 live + ≤ 16 paused (Phase 1) | unbounded |

## 2. The object lifecycle (the main lever)

```text
            near + budget free                 idle / offscreen / over budget
 unloaded ───────────────────▶ live ────────────────────────────────▶ paused
    ▲  mount ≤ 1 per 150 ms      ▲                capture PNG → freeze   │
    │                            └──────────── wake (instant, same state) ┘
    └──────────── evict: least recently seen, 5 s grace, over the paused cap
```

| State | What's in the DOM | CPU | Memory | Shown |
|---|---|---|---|---|
| **live** | running iframe | full | full | the page itself |
| **paused** | iframe kept, frozen (JS + animations stopped) | ~0 | kept | its PNG (taken just before freezing) |
| **unloaded** | nothing | 0 | 0 | cached snapshot (from the last pause or the thumb renderer) |

- Who is live: Design Studio `liveViews.ts` rules (count + page-area budget, one mount per 150 ms, LRU with 5 s grace, sweep every 3 s), lifted as is.
- What non-live looks like: Onlook's idle pipeline (capture → freeze → show picture; nothing captured or frozen while the camera moves; wake reverses).
- Far zoom: an object narrower than ~240 screen px is never live; snapshots only (mips @96/@320/@full, stackedlol idea).
- Fallbacks if freezing is unavailable (Phase 1 decides): Chrome's own throttling of hidden cross-origin frames (`display:none` → rAF 0/s, timers ~1/s; measured headless in research 07, to be re-measured headed with the real GPU in Phase 1) as "parked", plus the stub's cooperative pause.

## 3. Camera and compositing

**Phase 1 result:** visible live frames cost 31–56 fps during zoom whatever their content, because each zoom step re-rasterises every out-of-process frame; hiding them during motion and showing snapshots gives 143 fps pan / 129 fps zoom (research 10 S11). So **no live frame is visible while the camera moves** ([06](06-rendering-pipeline.md) §2).


- One CSS `transform` on the world layer per frame; objects are absolutely positioned children; no per-object style writes during motion.
- `will-change: transform` on the world layer **only while moving**, dropped 180 ms after (pmx-canvas trick) so text re-rasterises sharp at rest.
- No React renders during pan/zoom: camera lives in a ref + rAF; React state updates once motion settles.
- Pointer events on iframes are off except for the one "entered" object, so the canvas gets every wheel/drag (shield model, tldraw/Onlook).

## 4. Spatial indexing

Linear scan of ≤ 1,000 rectangles is ~microseconds; use it. Add a uniform grid or `rbush` only if a profile shows the visibility pass > 1 ms.

## 5. Thumbnails

- Live/paused objects produce their own snapshot at pause time (exact state).
- Objects never seen live (just created while off screen, or changed while unloaded) get one from the **thumb renderer**: headless Chrome, concurrency 2, settle = `load` + `document.fonts.ready` + 300 ms, webp q≈82.
- Cache key = `contentHash` + viewport + DPR. Stale snapshots stay visible with a subtle "updating" mark until replaced.
- Disk cap 200 MB, memory cache ≤ 96 images / 32 MB (Onlook constants, re-measured).

## 6. Source-change detection

Writes through our store know what changed. External writes come from the watcher (chokidar, 100 ms debounce, own-write suppression by hash). Change → `contentHash` → CSS-only? hot swap : reload (if live) or mark snapshot stale (if not).

## 7. Measurement plan

`scripts/bench.mjs` drives the real app in Chrome via CDP for N ∈ {10, 50, 100, 500, 1000} stand-ins and records: objects stored, visible, live runtimes, pan fps and p95 frame time (scripted 10 s pan path), zoom fps, process memory (renderer + GPU + browser), object create time, update time (CSS and JS), wake latency, click-to-select latency. Output: `docs/research/10-benchmarks.md` table, re-run at the end of each phase from Phase 2 on.
