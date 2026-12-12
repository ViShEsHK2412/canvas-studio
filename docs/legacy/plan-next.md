# Plan: rest of Phase 2, then Phase 3 onward

Nothing here is built yet. Each item names the reference it follows (rule: never invent controls; docs/research/14–18) and whether it needs a new document property ("schema").

## How every item is built (definition of done)

1. **Reference first:** read how the reference repos do it (docs/research/14–18, Scootch for spacing/tokens); write the spec row with the source.
2. **Build** in small parts, one helper per set of files.
3. **Skill loop:** better-interface (+ accessibility, layout, writing, typography, colors, ui), stageshow, animate / web-animation-design / debug-animation (+ review-animations when you run it), state-machine workbench states, break-ui worst cases, manual break test.
4. **Audits on every workbench state** (65 panel + 12 shell, plus new ones): no horizontal scroll, nothing wider than its panel, labels above controls, rows on shared edges, no overlapping controls, no clipped text without a title, **no layout shift between states (0px column/toolbar movement)**.
5. **Fix, re-run, commit** as you, no co-author.

## Step 0: finish what's in flight (already requested)

| Item | Reference | Status |
|---|---|---|
| Layout shift of panels and toolbar on selection change | debug-animation loop; fixed columns (Figma/open-pencil) | helper running |
| Opacity = one field with icon handle (no slider block) | Figma UI3, open-pencil | helper running |
| Units (% ° px) right after the number everywhere | open-pencil NumberField mirror | helper running |
| Custom dropdowns on Base UI Select/Menu | research 00 §3.8, Penpot custom select, Scootch | helper running |
| No pointer lock (no Chrome "press Esc" bar) | open-pencil, Penpot (capture only) | helper running |

Then: audits, skill loop on these changes, commit.

## Step 1: Phase 2g — finish direct editing (inventory doc 18, ranked)

| # | Item | Reference | Schema? | Notes |
|---|---|---|---|---|
| 1 | Align (6) + distribute (2) at the top of the panel | Figma, open-pencil `AlignmentActionsMenu`, Penpot `align.cljs` | no | Also keyboard (Alt+A/D/W/S/H/V like Figma) |
| 2 | Context menu + z-order (bring forward/front, send back/backward) | Figma, tldraw menu groups, DESIGN §9.11 | no | Base UI Menu |
| 3 | Selection colours section | Figma, open-pencil, Penpot `color_selection.cljs` | no | Becomes the token-binding place in P4 |
| 4 | Flip H / V | Figma, open-pencil `flipX` | **yes** (`flipX`, `flipY`) | Renderer uses `scale(-1,1)` composed with rotation; hit-test and handles follow |
| 5 | Text vertical align, paragraph spacing | Figma, open-pencil, Penpot | **yes** | Lists (bullets/numbers) as a separate later item |
| 6 | Ignore-auto-layout toggle in Position | Figma, open-pencil `layoutPositioning` | no (`position` exists) | |
| 7 | Frame size presets (Desktop, Tablet, Mobile…) | Figma, open-pencil, Penpot | no | In the frame header menu |
| 8 | Group / ungroup, Frame selection (Ctrl+Alt+G) | Figma, open-pencil, tldraw | group = **yes** (node type); frame selection = no | |
| 9 | Command palette (Ctrl+K / Ctrl+/) over the existing command registry | Figma Actions, doop palette | no | |
| 10 | Alt-drag duplicate | Figma, Excalidraw | no | was deferred in 2b |
| 11 | Spacing bands on the canvas (drag padding/gap) | Figma auto-layout handles, Scootch spacing bands | no | token snapping arrives with P4 |
| 12 | Hand tool: press H again returns to the previous tool | Excalidraw | no | |
| 13 | Shift+A add auto layout; Ctrl-click a padding field = all sides | Figma, FigCraft | no | |
| 14 | Font family picker with search + previews | Figma, Penpot | no | Base UI Combobox |
| 15 | Document / recent colours row in the picker | Excalidraw, Penpot, Figma | no | |
| 16 | Reset per section (undo just that section's edits since selection) | Scootch `Heading onReset` | no | cheap: one op per section |
| 17 | "Select parent" button in the panel header | Scootch `ElementHead`, doop | no | Shift+Enter already does it |
| 18 | Type CSS sizes into W/H (`50%`, `fit-content`, `auto`) → Fixed/Hug/Fill or the `css` escape hatch | Scootch `SizeField` | no | |

Spacing bands (#11) are now specified from Scootch's `Boxes`/`SpacingScrub`: drag a padding or gap band; Ctrl = free px, Alt = opposite side too, Shift = all four, double-click = clear; token snapping waits for P4.

**Decisions needed from you before Step 1:**
- Rotation of auto-layout children: keep the panel disabling it, or change the renderer so the row reflows (Figma/Penpot behaviour)?
- Many images dropped: Excalidraw grid (√n columns) or cap at 5 per row (our own rule)?
- "Position" caption over X/Y: keep dropped (open-pencil) or bring back?
- Which of items 1–15 are in 2g and in what order (suggested: 1, 2, 6, 7, 3, 10, 12, 13 first — no schema; then 4, 5, 8; then 9, 11, 14, 15).

## Step 2: Phase 3 — agents via MCP (PLAN.md Phase 3, unchanged)

MCP over Streamable HTTP + stdio bridge; ~12 typed tools over the command registry; codec HTML parse (paste HTML as layers); streaming `append_html`; `edit_html`; conflicts with `baseRev` + server-side soft locks (client half done in 2f); agent presence on the canvas. Take from: open-pencil MCP (registration, schema), Scootch (notes pinned to elements that an agent applies), Lunagraph, doop (ideas).

## Later phases (from the inventory, by PLAN phase)

| Phase | Items from the inventory |
|---|---|
| P4 Tokens and lint | colour/text/effect styles, variables and modes; Scootch's token / matches-a-token / rogue state per value (shown with a name + glyph, not hue, to stay monochrome) with a token list in every field and one-click "use the token" fix; type-style lock + Detach; lint panel, missing-font warning |
| P5 Components (ask you for the design-system books first) | components, instances, variants, props, assets panel |
| P6 Export | export settings, slices, export dialog, page export |
| P8 Vectors | line, arrow, polygon, star, pen, boolean ops, caps/joins, markers, vector edit, insert icon |
| P9 Visual fidelity | mask, progressive blur, noise, glass, diamond gradient, image adjustments and crop, exact strokes, corner smoothing curve |
| Not planned (ask before adding) | section/slice tools, rulers + guides, layout grids, lists, OpenType/variable axes, layer search, version history |
| Non-goals | comments, plugins, prototype player, multiplayer, raster brushes, whiteboard tools |
