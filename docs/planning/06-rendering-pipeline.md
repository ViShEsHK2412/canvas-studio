# Planning 06 · Rendering pipeline

What happens on screen, frame by frame. Numbers from [research 10](../research/10-benchmarks.md).

---

## 1. Layers (bottom to top)

```text
#stage (fixed, fills the canvas area, receives pointer + wheel)
 └─ #world  (one CSS transform: translate(x,y) scale(z); transform-origin 0 0)
     ├─ round labels       (counter-scaled so they stay readable at any zoom)
     ├─ object boxes       (absolute, world px; background, outline, name)
     │   ├─ <img> snapshot (always present once one exists)
     │   └─ <iframe>       (only while mounted; above the snapshot)
     └─ (nothing else in world space)
#overlay (screen space, same size as #stage): selection ring #0D99FF, hover outline, drag ghost
```

The overlay is screen-space and redrawn from model numbers in the same frame as the camera, so the selection ring never lags or swims (legacy FEEL.md rule 4).

## 2. Per frame while the camera moves

1. Input (wheel / drag / pinch relay) → camera math (`packages/geometry`) → write `#world.style.transform` once.
2. First motion frame: add `moving` class → live iframes `visibility:hidden` (snapshots show), stub `pause` to each; `will-change: transform` on `#world`.
3. Overlay re-positions selection from model rects.
4. No React render, no budget pass, no capture, no mount.

Measured: 143 fps pan / 129 fps zoom on a 144 Hz display with ~10 live objects (research 10 S11) — vs 31–50 fps when frames stay visible.

## 3. When the camera settles (150 ms after the last change)

1. Remove `moving`; drop `will-change` (text re-rasterises sharp).
2. Resume + show frames still in the live set.
3. Budget pass: visible set, on-screen widths, `liveViews` decides mounts (gated 1 / 150 ms), pauses, evictions.
4. Mirror visible set + selection to the server (debounced 300 ms) for `get_workspace`.
5. Save camera (debounced 1 s).

## 4. Zoom levels

| On-screen width of an object | Shows |
|---|---|
| < 200 px | snapshot only (never live) |
| 200–240 px | stays live if already live, else snapshot |
| ≥ 240 px | candidate for live (nearest to view centre first, up to the cap) |

Round labels: fixed screen size (counter-scaled), always visible, so 20 rounds stay findable at overview zoom (deal-breaker C).

## 5. Interaction

| Action | Result |
|---|---|
| Click object | select (ring), code panel shows it |
| Drag object | move; writes layout only, on release |
| Double-click / Enter | **enter** the object: its iframe gets pointer events + focus; others stay inert |
| Escape (from stub or app) / click outside | leave |
| Wheel | pan; Ctrl+wheel / pinch: zoom at cursor (Windows wheel model in `wheel.ts`) |
| Space+drag, middle drag | pan |
| Shift+1 / Shift+2 | zoom to fit all / zoom to selection |

## 6. Code-panel live loop (Phase 4, summarised)

Keystroke → debounce (CSS 120 ms / HTML·JS 400 ms) → CSS: `css` message to the stub (≤ 50 ms) + save with `baseRevision`; HTML/JS: parse check → save → server event → frame `reload`. A 409 shows the conflict banner (Use theirs / Keep mine / Compare).
