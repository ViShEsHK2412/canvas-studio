# 10 · Benchmarks

Measured on the target machine. Re-run at the end of each phase from Phase 2 on (planning/07 §7).

**Machine:** Windows 11 build 26300, Intel UHD + RTX 4060 Laptop (hybrid), 15.6 GB RAM, Chrome 158.0.8127.108 stable, **144 Hz display** (so 144 fps is the ceiling and 6.9 ms the best frame).

---

## Phase 1 runtime spike — 2026-12-12

**Setup**
- Stand-ins: `node scripts/standins.mjs --out workspace-bench` — 100 objects in 20 rounds: 30 % static pricing cards, 25 % Tailwind-CDN hero sections, 20 % CSS-keyframe + GSAP motion grids with a rAF counter, 15 % full-viewport canvas particle animations (80–260 particles, DPR-sized), 10 % forms with SVG art.
- Server: `apps/server` (Host routing, `*.obj.localhost` or `*.localhost` per object, stub injected).
- Page: `scripts/spike/` — bare world layer + CSS transform camera, round labels, Design-Studio-style mount gate (1 per 150 ms), nearest-to-centre live budget.
- Driver: `scripts/spike/bench.mjs` — playwright-core, installed Chrome, **headed**, 1600×900 window, fresh profile per scenario, `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding`.
- **Frame times** are the app page's own `requestAnimationFrame` intervals during a scripted 4 s pan (±1,200 px) and a 3 s zoom (0.5×–2×). `fps` = 1000 / mean interval. `>33 ms` = frames slower than 30 fps.
- **Idle cost** = CPU cores (5 s average) and private MB of this run's Chrome processes (browser + GPU + renderers + utility), from `Win32_Process`.
- Cameras: **far** zoom 0.15 (objects 150–190 px wide, ~30 on screen); **near** zoom 0.35 (350–450 px, ~10 on screen).

**Results**

| # | Scenario | Live | Pan fps (p95 ms, >33 ms) | Zoom fps (p95 ms) | Idle cores | Idle MB (renderers) |
|---|---|---|---|---|---|---|
| S0 | no iframes (labels only) | 0 | **144** (7.1, 0) | **144** (7.1) | 0.12 | 249 (80) |
| S1 | far, shared process | 8 | 77 (34.7, 25) | 28 (41.1) | 8.2 | 470 (210) |
| S2 | far, shared process | 16 | 79 (34.8, 43) | 25 (41.7) | 4.6 | 533 (252) |
| S3 | far, shared process | 25 | 42 (34.8, 64) | 24 (41.8) | 7.3 | 645 (358) |
| S5 | all 100 mounted (offscreen ones throttled by Chrome) | 100 | 33 (41.7, 76) | 26 (83.4) | 5.8 | 968 (629) |
| S6 | far, **one process per object** (`<id>.localhost`) | 16 | 44 (55.4, 41) | 16 (104) | **13.7** | **1,227** (934) |
| S8 | far, shared, all **stub-paused** | 16 | 44 (41.6, 38) | 28 (48.5) | 0.73 | 468 (192) |
| S4 | near, shared, animated | 10 | 50 (34.8, 40) | 31 (41.7) | 5.5 | 405 (187) |
| S9 | near, shared, all stub-paused | 9 | 121 (13.9, 2) | 48 (41.6) | 0.59 | 345 (139) |
| S10 | near, only static/form/Tailwind kinds live | 5 | 117 (14.0, 3) | 56 (27.9) | 0.08 | 348 (113) |
| S11 | near, **live frames hidden while the camera moves** | 10 | **143** (7.0, 0) | **129** (13.9) | 4.2 | 406 (192) |
| S12 | near, hybrid: pan pauses frames, zoom hides them | 10 | 100 (20.8, 6) | 104 (20.8) | 4.3 | 410 (195) |
| S13 | far, hybrid | 25 | 36 (62.5, 50) | 71 (34.7) | 9.8 | 636 (355) |

(Idle cores vary with *which* stand-ins are nearest the view: the particle canvases dominate. Compare rows with the same camera.)

**What the numbers say**

1. **The canvas itself is free** (S0: 144 fps, 0.1 cores). All cost comes from live frames.
2. **Zooming over visible live frames is the worst case** — 24–56 fps in every scenario where frames stay visible, even when their JS is paused (S9) or they are static (S10). Each scale step makes every out-of-process frame re-rasterise at the new scale.
3. **Animated content slows panning** (S4 50 fps vs S9 121 fps): live animations compete for the GPU and the shared object renderer.
4. **Hiding live frames during camera motion restores full rate** (S11: 143 / 129 fps with animations still running underneath). This is the decisive result.
5. **One process per object is worse on every axis** (S6 vs S2: 3× CPU, 2.3× memory, lower fps). Its only benefit — Onlook's per-frame `Debugger.pause` freeze without freezing neighbours — is not worth that cost.
6. **The stub's cooperative pause works**: 16 paused objects idle at 0.7 cores vs 4.6–8 animated (S8, S9), state kept.
7. **Memory is not the constraint**: 100 mounted objects ≈ 1 GB for the whole browser; 16 live ≈ 0.5 GB.
8. **Far zoom must not be live**: 25 live at 150–190 px gives 36–42 fps pan even paused. Confirms the ≥ 240 px live threshold and snapshots-only far zoom.

## CDP frame-control spike — 2026-12-12

Separate test (12 objects, scripts kept in the session scratchpad `cdp-spike/`), summarised; details in [05](05-html-runtime-research.md) §5.

| Question | Answer |
|---|---|
| Are object iframes separate CDP targets in a plain Chrome `--app` window? | Yes: 12/12 `iframe` targets via `Target.setAutoAttach {flatten:true}` (set it **after** load). |
| Capture one frame | `Page.captureScreenshot` on the iframe session: refused (top-level only). **On the app page with `clip` = the frame's rect: works, median 39–43 ms PNG, 35 ms JPEG.** Offscreen → blank; minimized window → hangs. |
| Freeze one frame (Onlook's calls: `Debugger.enable` → `Animation.setPlaybackRate 0` → `Debugger.pause`) | Works, resumes in the same state with no reload — **but only with one process per object**. With shared `*.obj.localhost` it freezes every object in that process. |
| Other freeze methods | `Page.setWebLifecycleState`: top-level only. `Emulation.setScriptExecutionDisabled`: breaks rAF permanently. CPU throttling: whole process. |
| Input to a frozen frame | Dropped (not queued). Wake before routing input. |

## Phase 2 app — 2026-12-12

The real app (`apps/canvas` + `apps/server`, dev mode) on `workspace-bench/` (100 stand-ins, 20 rounds), headed Chrome `--app` window, 144 Hz display, 1540×846 CSS px at DPR 1.25. Driven over the window's own CDP port by `scripts/check-app.mjs` (`fps` step: 2 s scripted wheel pan, then 2 s ctrl-wheel zoom, frame times from rAF in the app page). Runs are noisy on this machine (other apps open); medians of 2–4 runs.

| View | Live / paused | Pan fps (p95 ms) | Zoom fps (p95 ms) |
|---|---|---|---|
| Fit all (2.9 %), snapshots only | 0 / 0 | 139–142 (7.1) | 123–134 (7–14) |
| Two objects (62 %) | 4–6 / 0–12 | 138–144 (7.1) | 109–123 (14) |
| Same, **before** the fix below | 4 / 12 | 138 (7.1) | **23 (111)** |

| Resource (app window, all Chrome processes of its profile) | Value |
|---|---|
| Near view, 6 live incl. particle canvas + GSAP objects | 1.76 cores, 801 MB, 9 processes |
| Headless thumbnail renderer, 100 objects first run | ~1.2 s per object, sequential; closes itself 15 s after the queue empties |

Findings
1. **Writing the counter-scale CSS variables (`--inv`, `--z`) every camera frame cost zoom 23 → 123 fps.** They restyle and repaint every label and ring in the world. Now written only when the camera settles; labels scale with the world for the length of a gesture.
2. Snapshots at far zoom: a small copy (≤ 640 px, downscaled once in the browser with `createImageBitmap`) is shown by default and the full JPEG only when the object is wider than 640 px on screen. The measured gain was within noise on a warm page; kept for memory and decode cost.
3. CSS-only file changes hot-swap without a reload (verified: same iframe, 0 `load` events, new rule applied); any other file change reloads the frame.

## Zoom smoothness fix — 2026-12-12

The user saw a white stripe on object edges and a flicker on every zoom. Causes and fixes, measured with a headless 2 s zoom gesture over the 24-ticker load test (5 live), fps / p95 frame time / main-thread style recalc:

| Version | fps | p95 | style |
|---|---|---|---|
| Before: frames swapped for snapshots while moving, `--inv` only on settle | 131–137 | 7–14 ms | 40 ms |
| Frames stay visible (paused), `--inv` on `.world` every frame | 94–99 | 21 ms | 843 ms |
| …with labels on their own layer (`will-change`) | 78–91 | 21–28 ms | — (worse; reverted) |
| **Shipped:** frames stay visible (paused), `--inv` written only on visible labels (and selected objects, round labels) while moving, back on `.world` at settle | **142–143** | **7 ms** | 203–232 ms |
| Shipped, big zoom-out with every object selected | 119–132 | 7 ms | 187–256 ms |

- White stripe: `.obj` had a white backing that showed through whole-pixel rounding at in-between zooms; removed.
- Pop at start/end of each zoom: the live frame was swapped for its JPEG snapshot during motion. Paused frames stay visible instead (S9/S12 already showed paused frames are cheap).
- White flash when frames go live after a zoom: a new iframe was shown before its page painted. It now stays hidden over its snapshot until two animation frames after the stub's `ready` (1.5 s fallback).
- Names and rings jumped at the end of a zoom: `--inv` is now written every zoom frame, scoped to the elements on screen (a write on `.world` restyled every element: ~5 ms/frame).


### The real flicker: clipped captures of the visible window — 2026-12-12

The user's screen recording (`bug/` folder) showed the canvas window shrinking to a 447×300 box in its top-left corner, or one object filling the window, for a moment. Cause: the app refreshes object pictures (on settle when stale, and every 15 s per live object) with CDP `Page.captureScreenshot` **with a `clip`** on the visible app window. Chrome implements the clip by resizing the page's view to the clip for the capture, and the window shows that. Recorded over CDP screencast: a capture produced one frame of device size 190×120 (the clip) in a 1536×794 window.

Fix: the server captures the **whole** window (no clip; `POST /api/window/capture`), and the app crops every settled, visible live frame out of that one picture with `OffscreenCanvas` and uploads it (`PUT /api/objects/:id/snapshot`). One capture now refreshes all visible objects. Verified on the real window: 10 forced captures, 10 pictures saved, 0 odd-size frames (before: 1 per capture).
