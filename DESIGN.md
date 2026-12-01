# Canvas Studio — Design System

The design system for the **editor's own UI** (panels, toolbar, menus, dialogs, canvas overlays). It is not the design system for the things you design on the canvas — that lives per project in `.canvas/system/`.

- **Source:** extracted from paper-mirror's `web/style.css` (MIT), the UI of Paper Mirror.
- **Change:** made strictly **monochrome**. Every hue is removed (no blue, green, amber, red). Hierarchy comes from lightness, weight, size, opacity and shape only.
- **Theme:** dark only, permanently.
- **Implementation:** `packages/ui/tokens.css` (§12) + CSS Modules on Base UI primitives.

---

## 1. Principles

1. **Quiet chrome, loud canvas.** The UI is near-black and low-contrast at rest so your designs are the brightest thing on screen.
2. **Monochrome only.** State is shown with lightness, fill, weight, icon shape and motion, never hue. The only "color" in the app is whatever you put on the canvas.
3. **Elevated, not floating.** Surfaces separate with a 1px hairline, not drop shadows. Only modal dialogs cast a shadow.
4. **Glass for things that float over the canvas** (tool pill, menus, tooltips), solid surfaces for docked panels.
5. **Fast, small, precise motion.** Things grow out of what opened them and leave faster than they arrive.
6. **Nothing jumps.** Labels and icons that swap share one grid cell, so widths never change.
7. **Respect preferences:** reduced motion and reduced transparency are first-class.

---

## 2. Extraction map (paper-mirror → monochrome)

| paper-mirror value | Role there | Canvas Studio value |
|---|---|---|
| `#020202` + grain | page background | `--bg-0` `#020202` (kept) |
| `#eceeec` | body text (green tint) | `--fg` `#fafafa` |
| `#a3a89f` `--muted` | muted text (green tint) | `--fg-muted` `#a3a3a3` |
| `#7ed5a1` `--accent` | success / live | removed → `--fg` + solid dot / check icon |
| `#2563eb` `--focus` | focus ring (blue) | `--focus` `rgb(255 255 255 / 90%)` |
| `#fbbf24`, `#e0af57` | waiting / warning (amber) | removed → pulsing `--fg-subtle` dot + icon |
| `#f0b1a8` | error text (red) | removed → `--fg` + filled alert icon + text |
| `#222620`, `#f3f5f1`, `#e1e5df`, `#101110`, `#222322` | tinted button/dialog colors | `--inverse-fg`, `--inverse-bg`, `--fg-2`, `--surface-1`, `--surface-2` |
| `rgb(32 33 32 / 80%)` `--surface` | badge surface | `--glass` |
| `saturate(160%)` in glass filter | glass | `saturate(100%)` so colorful frames behind don't tint the UI |
| `#171717`, `#262626`, `#a3a3a3`, `#d4d4d4`, `#e5e5e5`, `#fafafa`, `#737373`, `#525252`, `#8f8f8f` | neutral scale | kept as-is |

---

## 3. Color

### 3.1 Neutral scale (the only colors)

| Step | Hex | Luminance |
|---|---|---|
| 0 | `#020202` | 0.001 |
| 50 | `#0a0a0a` | 0.003 |
| 100 | `#171717` | 0.009 |
| 150 | `#222222` | 0.016 |
| 200 | `#262626` | 0.019 |
| 400 | `#525252` | 0.084 |
| 500 | `#737373` | 0.171 |
| 550 | `#8f8f8f` | 0.275 |
| 600 | `#a3a3a3` | 0.366 |
| 700 | `#d4d4d4` | 0.658 |
| 800 | `#e5e5e5` | 0.783 |
| 900 | `#fafafa` | 0.956 |
| 1000 | `#ffffff` | 1.000 |

### 3.2 Semantic tokens

| Token | Value | Use |
|---|---|---|
| `--bg-0` | `#020202` | app background behind everything (+ grain) |
| `--bg-canvas` | `#0a0a0a` | infinite canvas |
| `--surface-1` | `#171717` | docked panels, menus, cards, tooltips (solid) |
| `--surface-2` | `#222222` | dialogs |
| `--hairline` | `#262626` | panel borders, dividers, card inset ring |
| `--line` | `rgb(255 255 255 / 8%)` | hairlines on glass |
| `--line-strong` | `rgb(255 255 255 / 16%)` | kbd chips, input borders |
| `--fill-hover` | `rgb(255 255 255 / 5%)` | row hover |
| `--fill-hover-2` | `rgb(255 255 255 / 8%)` | icon-button hover |
| `--fill-active` | `rgb(255 255 255 / 10%)` | pressed / open state |
| `--fill-selected` | `rgb(255 255 255 / 11%)` | selected segment thumb, selected row |
| `--fg` | `#fafafa` | primary text, titles, active icons |
| `--fg-2` | `#e5e5e5` | menu text, row labels |
| `--fg-3` | `#d4d4d4` | highlighted secondary, checked icons |
| `--fg-muted` | `#a3a3a3` | secondary text, descriptions |
| `--fg-icon` | `#8f8f8f` | idle icons on glass |
| `--fg-subtle` | `#737373` | idle icons, trailing hints (**not for body text**) |
| `--fg-faint` | `#525252` | underlines, disabled, decorative only |
| `--inverse-bg` | `#ffffff` | primary button, chips |
| `--inverse-fg` | `#0a0a0a` | text on inverse |
| `--focus` | `rgb(255 255 255 / 90%)` | focus ring |
| `--glass` | `rgb(23 23 23 / 72%)` | floating toolbar, menus, tooltips |
| `--glass-filter` | `blur(32px) saturate(100%) brightness(0.4)` | backdrop for glass |
| `--backdrop` | `rgb(0 0 0 / 55%)` | modal backdrop |

### 3.3 Contrast (WCAG 2.2, computed)

| Foreground | on `#171717` | on `#0a0a0a` | Allowed for |
|---|---|---|---|
| `#fafafa` `--fg` | 17.2 : 1 | 19.0 : 1 | all text |
| `#e5e5e5` `--fg-2` | 14.2 : 1 | 15.7 : 1 | all text |
| `#d4d4d4` `--fg-3` | 12.1 : 1 | 13.4 : 1 | all text |
| `#a3a3a3` `--fg-muted` | 7.1 : 1 | 7.8 : 1 | all text |
| `#8f8f8f` `--fg-icon` | 5.6 : 1 | 6.1 : 1 | text ≥ 12px, icons |
| `#737373` `--fg-subtle` | 3.8 : 1 | 4.2 : 1 | icons, large text, hints only |
| `#525252` `--fg-faint` | 2.3 : 1 | 2.5 : 1 | disabled + decorative only |
| `#0a0a0a` on `#ffffff` | 19.8 : 1 | — | inverse buttons/chips |

Rule: body and label text never goes below `--fg-muted`.

### 3.4 Communicating state without color

| State | How |
|---|---|
| Connected / live | solid `--fg` dot (8px) |
| Connecting / waiting | `--fg-subtle` dot pulsing (1.6s, opacity 1 → 0.35) |
| Stopped | static `--fg-subtle` dot |
| Success | check icon (+ icon-swap motion), no tint |
| Error | filled `circle-alert` icon + `--fg` text, weight 500 |
| Warning | outline `triangle-alert` icon |
| Info | outline `info` icon |
| Needs review | outline `eye` icon |
| Selected row | `--fill-selected` background + `--fg` text |
| Disabled | `--fg-faint` text/icons, `cursor: not-allowed`, opacity 0.6 on inverse buttons |

---

## 4. Typography

- **Family:** Inter Variable (100–900), self-hosted (`InterVariable.ttf`, OFL), `font-display: swap`.
- **Mono:** `ui-monospace, 'SF Mono', Menlo, Consolas, monospace` (code panel, command chips).
- **Rendering:** `-webkit-font-smoothing: antialiased`.
- **Base:** `16px / 1.5`.

| Role | Size / line height | Weight | Notes |
|---|---|---|---|
| Kbd, canvas chips | 11px / 1 | 500 | |
| Panel labels, tooltips, fine print | 12px / 1.5 | 400–500 | |
| Menu rows, layer names, body UI | 13px / 1.5 | 400 (500 for titles) | |
| Inputs, dialog body, commands | 14px / 1.5 | 400 | |
| Empty-state title | 18px / 22px | 500 | |
| Dialog heading | 18px | 650 | `letter-spacing: -0.01em` |

- Numbers in inputs: `font-variant-numeric: tabular-nums`.
- Paragraphs: `text-wrap: pretty`; short centered copy: `text-wrap: balance`.
- Links: inherit color, underline with `text-decoration-color: var(--fg-faint)`, `text-underline-offset: 3px`.

---

## 5. Space, size, shape

### 5.1 Spacing scale
`2 · 4 · 6 · 8 · 10 · 12 · 14 · 16 · 24 · 44` px.

### 5.2 Control sizes
| Control | Height |
|---|---|
| Icon button, panel input | 28 |
| Segmented / pill segment | 30 |
| Dialog button | 36 |
| Command pill | 38 |
| Menu row | 8px vertical padding (~36) |

### 5.3 Radii
| Radius | Use |
|---|---|
| 4 | kbd, small rows |
| 6 | menu rows |
| 8 | menus, cards, tooltips |
| 12 | inputs inside cards |
| 18 | dialogs |
| 999 | pills, icon buttons, toolbar, status dots |

### 5.4 Icons
Lucide, 16px, 1.5–2px stroke, `currentColor`. Icon lane in rows is always 16px wide. Optical fixes allowed (e.g. lift a glyph 0.5px).

---

## 6. Elevation & materials

| Layer | Treatment |
|---|---|
| Canvas | `--bg-canvas`, no grain inside the canvas area |
| Docked panel | `--surface-1`, 1px `--hairline` edge |
| Card / menu (solid) | `--surface-1` + `box-shadow: inset 0 0 0 1px var(--hairline)`, **no drop shadow** |
| Glass (tool pill, menus, tooltips over the canvas) | `::before` layer with `background: var(--glass)` + `backdrop-filter: var(--glass-filter)`, `outline: 1px solid var(--line)` |
| Dialog | `--surface-2`, 1px `--line` border, radius 18, `box-shadow: 0 24px 64px rgb(0 0 0 / 45%)`, backdrop `--backdrop` |

- The glass lives on a `::before` pseudo-element so menus nested inside can also blur (a `backdrop-filter` on the parent would block them).
- `@media (prefers-reduced-transparency: reduce)` → `--glass: #171717`, no backdrop filter.

### 6.1 Grain
A TV-static noise texture behind the app chrome (never over frames or the canvas):
- inline SVG `feTurbulence` (fractalNoise, baseFrequency 1, 3 octaves) tinted white, 160px tile, `opacity: 0.08`
- jumps to a random offset ~20×/s (`steps(1)` keyframes, 0.5s loop), GPU-only (`transform`)
- paused while panning/zooming, off under reduced motion, toggle in settings

---

## 7. Motion

| Motion | Duration | Easing | Detail |
|---|---|---|---|
| Popover / menu enter | 200ms | `cubic-bezier(0.32, 0.72, 0, 1)` | opacity 0→1, scale 0.97→1, `transform-origin` = trigger |
| Popover / menu exit | 100–120ms | `ease-in` | leaves faster than it arrives |
| Tooltip enter | 160ms opacity / 220ms scale | `ease-out` / `cubic-bezier(0.32, 0.72, 0, 1)` | scale 0.6→1 from its button |
| Tooltip exit | 100–120ms | `ease-in` | |
| Hover color/background | 150ms | `ease` | |
| Press | 150ms | `ease-out` | `scale: 0.96` |
| Icon / label swap | 260ms | `cubic-bezier(0.25, 0.1, 0, 1)` | leaving: opacity 0, scale 0.5, `blur(3px)`; arriving: sharp |
| Segmented thumb | 240ms | `cubic-bezier(0.645, 0.045, 0.355, 1)` | one thumb slides between options |
| Dialog in / out | 220ms / 150ms | curve / `ease-in` | scale 0.96→1, `@starting-style`, backdrop fades |
| Status pulse | 1.6s loop | `ease-in-out` | opacity 1→0.35 |
| Progress ring | 200ms | `linear` | `stroke-dashoffset` |

Reduced motion: drop scale/blur, keep opacity-only transitions ≤100ms, stop pulses and grain.

---

## 8. Interaction states

| State | Treatment |
|---|---|
| Rest | transparent background, `--fg-icon` / `--fg-2` |
| Hover (fine pointers only) | `--fill-hover` (rows) or `--fill-hover-2` (icon buttons), icons → `--fg-3` |
| Active / pressed | `--fill-active`, `scale: 0.96` |
| Open (menu trigger) | `--fill-active` background, icon to full opacity |
| Selected | `--fill-selected` |
| Focus-visible | `outline: 2px solid var(--focus)`; offset 2–3px (−2px inside rows) |
| Disabled | `--fg-faint`, no hover, no press scale |

Hover styles are wrapped in `@media (hover: hover) and (pointer: fine)` so touch doesn't get sticky hovers.

---

## 9. Components

### Button
| Variant | Background | Text | Border |
|---|---|---|---|
| Primary | `--inverse-bg` | `--inverse-fg` | none |
| Secondary | transparent | `--fg-2` | 1px `--line` |
| Ghost | transparent | `--fg-2` | none, hover `--fill-hover-2` |
Height 36 (dialog) or 28 (panel), padding `0 14px`, radius 9 (dialog) / 999 (pill), 14px / 600 in dialogs, 12–13px / 500 in panels. Copy→Check swaps use the stacked-label pattern.

### IconButton
28×28, radius 999, padding 6, 16px icon. Rest transparent; hover `--fill-hover-2`; open `--fill-active`; press scale 0.96. The "primary toggle" variant (e.g. play/pause) is `--inverse-bg` with `--inverse-fg` icon.

### SegmentedControl
Container height 30, radius 999. Options 30×30 (icon) or auto (text), overlapping by −4px. One absolutely-positioned thumb (`--fill-selected`) slides between options (240ms). Unselected option `rgb(255 255 255 / 45%)`, hover 80%, selected `--fg`.

### Menu / ContextMenu
Width ~240–310px, padding 2–4px, radius 8. Glass when over the canvas, solid `--surface-1` + inset hairline inside panels. Rows use CardRow. Sections separated by a 1px `--line` top border with 4px padding. Shortcuts shown as Kbd at the trailing edge. Opens from its trigger with the popover motion.

### CardRow
Grid `16px icon · 10px gap · 1fr text [· 16px trailing]`, padding `8px 10px`, radius 6 (menus) / 4 (cards). Title `--fg` 500, detail `--fg-muted` 400 with line height 140%. Hover `--fill-hover`, active `--fill-active`, checked `--fill-hover` + check icon `--fg-3`.

### Tooltip / Hint
Max width 220px, padding `6px 8px`, radius 8, glass, 12px `--fg-2`. Grows from its trigger. Hover-cards get an invisible 10px bridge so they don't close while the pointer travels.

### Dialog
Width `min(400px, 100vw − 32px)`, padding 24, gap 14, radius 18, `--surface-2`. Heading 18/650, body 14 `--fg-muted`. Actions right-aligned, gap 8, buttons 36 high.

### Kbd
Min 16×18, radius 4, `box-shadow: inset 0 0 0 1px var(--line-strong)`, 11px/500 `--fg-muted`.

### Command pill
Height 38, padding 4, radius 999, `rgb(255 255 255 / 5%)` + inset `rgb(255 255 255 / 6%)` ring, `backdrop-filter: blur(100px)`. Holds a segmented switch, centered mono command and a 56px inverse Copy chip.

### StatusDot
8px circle (7px in tags), per §3.4. Tag variant: pill, padding `4px 12px`, 13px text, dot with a 4px `rgb(255 255 255 / 12%)` halo.

### Input / NumberField (editor-specific)
Height 28, radius 6, background `rgb(255 255 255 / 5%)`, inset 1px `--line`, focus → inset 1px `--line-strong` + focus ring. Text 12–13px `--fg`, tabular nums. Leading label/icon in `--fg-subtle` acts as the **scrub handle** (cursor `ew-resize`). Supports math (`12*2`, `Mixed+10`) and shows `Mixed` in `--fg-muted` for multi-selection.

### ColorField
Swatch 16×16 radius 4 with 1px `--line` ring, hex/OKLCH text, opacity %. The picker UI itself is monochrome chrome; only the swatches show color.

### Tree (layers)
Row height 28, indent 12px per level, 16px type icon in `--fg-subtle`, name 12–13px `--fg-2`. Hover `--fill-hover`, selected `--fill-selected` + `--fg`, hidden layers at 50% opacity, locked shows a lock icon.

### Floating tool pill
Glass, radius 999, padding 2, gap 2, `outline: 1px solid var(--line)`, IconButtons inside, bottom-center of the canvas, draggable (`cursor: grab` / `grabbing`).

### Toast
Glass, radius 12, padding `10px 14px`, 13px, leading status icon, bottom-center above the tool pill.

---

## 10. Canvas overlays (editor-specific)

Designs on the canvas can be any color, so overlays must read on white and black without a hue. Drawn on a screen-space, DPR-aware canvas2D.

| Overlay | Spec |
|---|---|
| Selection outline | 1px `#ffffff` inner + 1px `#000000` outer |
| Hover outline | same, 50% opacity |
| Resize handles | 8×8 `#ffffff`, 1px `#0a0a0a` border, radius 1 |
| Rotation zone | invisible 16px ring outside corners, rotate cursor |
| Snap guides, spacing, red-lines | 1px lines on a second canvas with `mix-blend-mode: difference` |
| Measurement labels | inverse chip: `#ffffff` bg, `#0a0a0a` text, 11px/500, radius 4, padding `2px 4px` |
| Frame titles | 12px `--fg-muted` above the frame, `--fg` when selected |
| Agent presence | 1px dashed dual stroke + inverse chip "Claude · writing…" |
| Insertion indicator (auto-layout drop) | 2px line, difference blend |
| Marquee | 1px `rgb(255 255 255 / 60%)` stroke, `rgb(255 255 255 / 4%)` fill |

---

## 11. Editor layout

```
┌────────────────────────────────────────────────────────────────────────────┐
│ ▤ Project ▾                                        100% ▾  ● Claude  ⚠ 3   │  top bar (40)
├───────────┬──────────────────────────────────────────────────┬─────────────┤
│ Pages     │                                                  │ Design│Lint │
│ Layers    │                 infinite canvas                  │ │Code│Export│
│ Assets    │                 (--bg-canvas)                    │             │
│           │                                                  │ properties  │
│  240px    │        ┌─────────────────────────────┐           │   280px     │
│           │        │  ▸  ▢  T  ◰  ✎  ✋          │ tool pill │             │
└───────────┴────────┴─────────────────────────────┴───────────┴─────────────┘
```
- Panels are resizable (min 200 / max 400), collapsible with `Ctrl+\`.
- Panel section headers: 12px/500 `--fg-muted`, 8px padding, optional trailing IconButton.
- Divider between sections: 1px `--hairline`.

---

## 12. `tokens.css` (drop-in)

```css
@font-face {
  font-family: Inter;
  src: url('/fonts/InterVariable.ttf') format('truetype');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}

:root {
  color-scheme: dark;

  /* neutrals */
  --bg-0: #020202;
  --bg-canvas: #0a0a0a;
  --surface-1: #171717;
  --surface-2: #222222;
  --hairline: #262626;
  --line: rgb(255 255 255 / 8%);
  --line-strong: rgb(255 255 255 / 16%);
  --fill-hover: rgb(255 255 255 / 5%);
  --fill-hover-2: rgb(255 255 255 / 8%);
  --fill-active: rgb(255 255 255 / 10%);
  --fill-selected: rgb(255 255 255 / 11%);
  --fg: #fafafa;
  --fg-2: #e5e5e5;
  --fg-3: #d4d4d4;
  --fg-muted: #a3a3a3;
  --fg-icon: #8f8f8f;
  --fg-subtle: #737373;
  --fg-faint: #525252;
  --inverse-bg: #ffffff;
  --inverse-fg: #0a0a0a;
  --focus: rgb(255 255 255 / 90%);
  --glass: rgb(23 23 23 / 72%);
  --glass-filter: blur(32px) saturate(100%) brightness(0.4);
  --backdrop: rgb(0 0 0 / 55%);

  /* type */
  --font-sans: Inter, system-ui, -apple-system, 'Segoe UI', sans-serif;
  --font-mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  --text-11: 11px; --text-12: 12px; --text-13: 13px; --text-14: 14px; --text-18: 18px;

  /* space */
  --space-2: 2px; --space-4: 4px; --space-6: 6px; --space-8: 8px; --space-10: 10px;
  --space-12: 12px; --space-14: 14px; --space-16: 16px; --space-24: 24px; --space-44: 44px;

  /* radius */
  --radius-4: 4px; --radius-6: 6px; --radius-8: 8px; --radius-12: 12px; --radius-18: 18px;
  --radius-pill: 999px;

  /* sizes */
  --control-28: 28px; --control-30: 30px; --control-36: 36px; --control-38: 38px;

  /* motion */
  --ease-out-soft: cubic-bezier(0.32, 0.72, 0, 1);
  --ease-swap: cubic-bezier(0.25, 0.1, 0, 1);
  --ease-in-out-cubic: cubic-bezier(0.645, 0.045, 0.355, 1);
  --dur-fast: 150ms; --dur-enter: 200ms; --dur-exit: 120ms; --dur-swap: 260ms; --dur-thumb: 240ms;

  /* shadow (dialogs only) */
  --shadow-dialog: 0 24px 64px rgb(0 0 0 / 45%);

  font: 16px/1.5 var(--font-sans);
  background: var(--bg-0);
  color: var(--fg);
  -webkit-font-smoothing: antialiased;
}

@media (prefers-reduced-transparency: reduce) {
  :root { --glass: #171717; --glass-filter: none; }
}
```

---

## 13. Do / Don't

| Do | Don't |
|---|---|
| Use lightness, weight, icons and motion for state | Introduce any hue in the UI chrome |
| Keep text at `--fg-muted` or brighter | Put body text in `--fg-subtle` / `--fg-faint` |
| Use hairlines to separate | Add drop shadows to menus or panels |
| Grow popovers from their trigger | Fade things in from nowhere |
| Make exits faster than entrances | Use bouncy springs in UI chrome |
| Stack swapping labels in one grid cell | Let buttons change width on state change |
| Wrap hovers in `(hover: hover) and (pointer: fine)` | Rely on hover for essential info |
| Let canvas content be the only color | Tint overlays — use dual strokes and difference blend |

---

## 14. Credits

Derived from Paper Mirror's stylesheet (`web/style.css`, MIT, github.com/maybepratikk/paper-mirror). Inter (OFL), Lucide (ISC).
