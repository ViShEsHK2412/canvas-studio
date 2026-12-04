# 17. Merged editor-UI spec (2d–2f polish)

Built from docs/research/14 (open-pencil, Penpot), 15 (tldraw, Excalidraw), 16 (Paper/paper-mirror, doop, Graphite, Onlook, FigCraft, Akira, DialKit) and the Figma UI3 screenshots the user shared. Every row names its source; nothing here is invented. Licences: open-pencil MIT, Penpot MPL-2.0, Excalidraw MIT, Graphite/Onlook Apache-2.0, FigCraft MIT/Apache (code may be adapted with notices); tldraw licence, doop AGPL, Akira GPL = ideas and values only.

Colours always map to our tokens (DESIGN.md §3). The only hue is the canvas selection blue `#0D99FF`.

## A. Properties panel anatomy (all sources agree)

| Rule | Value in our tokens | Source |
|---|---|---|
| Labels on top, never beside | caption 11px / 500, `--fg-muted`, 16px tall, 4px above its control | open-pencil `PropertyPanel` labels; FigCraft caption band; Figma UI3; Akira group titles |
| Number fields carry their own letter/icon, no caption needed | X, Y, W, H, R, rotation icon inside the field | Figma UI3, open-pencil, Penpot |
| Pairs share one caption | "Position" over X/Y, "Dimensions" over W/H | Figma UI3, FigCraft |
| Values left-aligned right after the handle, unit after the value | `X  2084`, `0°`, `100%` | open-pencil, Penpot, Figma |
| Field | 28px row (`--row-h`), radius 6, `--fill-control` | ours (DESIGN §9.3) — rows stay 28 (all sources 24–32) |
| Row grid | `1fr 1fr 28px` — every row has a trailing action lane | Graphite / FigCraft (16 §2), Penpot 8-col grid |
| Gaps | 4px inside a row, 8px between rows of a group, 12px between groups | Graphite related/unrelated spacing; open-pencil 6/12; Penpot 4/8 |
| Section header | 32px, title 12/600 `--fg-2`, actions always visible on the right; no chevrons on always-open sections | FigCraft, open-pencil (32px header), Figma UI3 |
| Empty list section (Fill/Stroke/Effects with none) | title dimmed `--fg-muted`; clicking the header or + adds the first item | FigCraft, Figma |
| Section padding | 12px sides, 12px bottom; 1px `--divider` between sections | open-pencil (12), Figma |

## B. Section contents

| Section | Layout | Source |
|---|---|---|
| Position | caption "Position": [X][Y][—]; caption "Rotation": [⟲ 0°][flip H][flip V][rotate 90°]; caption "Constraints" (nested free layers only): [Horizontal][Vertical] as two half-width selects | open-pencil Position (flip/rotate buttons), Figma UI3 |
| Layout / Size | caption "Dimensions": [W ▾][H ▾][lock ratio]; the ▾ inside W/H is the Fixed/Hug/Fill menu (+ add min/max) | open-pencil size field menu; Penpot ratio lock (disabled when mixed) |
| Auto layout | caption "Direction": segmented icons (→ ↓ grid) + wrap toggle in the trailing lane; caption "Gap": [gap field showing "Auto" for space-between]; caption "Alignment & padding": 3×3 grid (active cell = 4×12 bar showing direction) beside [H pad][V pad] + "each side" toggle → 4 fields; Clip content as a checkbox row | open-pencil + FigCraft (bar cell), Onlook padding toggle, Figma |
| Appearance | caption "Opacity": [field 0–100%] + slider; caption "Corner radius": [R][smoothing] + per-corner toggle; caption "Blend mode": full-width select | Figma UI3 screenshot, open-pencil |
| Fill / Stroke | one field per paint: swatch 16 · value · 1px divider · opacity 48px, then eye + minus in the trailing lane; type + eyedropper inside the picker. Stroke 2nd row: [position][width][each side][dashed] | FigCraft, open-pencil, Penpot (eyedropper in picker) |
| Effects | [type select][eye][minus]; shadow fields below in the same grid | open-pencil, Figma |
| Text | rows: family (full), [weight][size], [line height][letter spacing], align (icon segmented) + "…" toggle; the "…" popover (264px) holds case, decoration, italic, max lines, trim, resizing | Penpot "more options", FigCraft text popover |
| Layer | HTML tag select, Hidden/Locked as checkbox rows, Delete | ours (no repo has an HTML tag field) |

## C. Controls

| Control | Behaviour | Source |
|---|---|---|
| Number scrub | keep ours (pointer lock, Shift ×10, Alt ×0.1, math, Mixed+10). Fix: clamp the accumulated drag at min/max (no dead zone coming back); ignore the first movementX after the lock (can spike ~1000px); unchanged result = no commit; `50%` = half of max | Graphite (clamp, first-move), open-pencil (`50%`) |
| Segmented | icon options where a word doesn't fit; press-and-slide across options = one undo step; mixed state = none selected | tldraw style panel, Penpot |
| Selects | labels on top; blend-mode list previews on the canvas while hovering an option (custom popup) | Penpot |
| Tooltips | DESIGN §9.13 for real: 500ms first, 0ms within 300ms of the last, hides on pointer-down, 6px above, `--surface-2` + `Kbd` | Excalidraw (500/300), tldraw (hand-off) |
| Focus after pointer edits | Enter in a number/hex field and pointer edits return focus to the canvas so single-key tools work | tldraw |

## D. Toolbar

| Rule | Value | Source |
|---|---|---|
| Hit targets with no gaps | buttons 40×40, `gap: 0`, `padding: 2px`; visible 36×36 fill on `::after { inset: 2px }` (looks identical, no dead pixels) | tldraw (48 hit / 40 visible) |
| Shape group | one Rectangle button whose face is the last shape used; a 6px chevron in its bottom-right corner opens Rectangle / Ellipse | Penpot, open-pencil, FigCraft flyout |
| Divider after Hand | 1×20 `--line-strong` | tldraw |
| Tool lock | `Q` keeps the tool after drawing; shown as a 4×4 `--inverse-fg` dot on the active button | tldraw, Excalidraw |
| Real tooltips with key caps | per C | tldraw, Excalidraw |

## E. Behaviour (2f)

| Area | Change | Source |
|---|---|---|
| Paste | if nothing pasted would be in view, centre it in the viewport; Ctrl+Shift+V = paste as plain text | tldraw |
| Duplicate | Ctrl+D repeats the offset the last copy was moved by | tldraw `duplicateProps`, Figma |
| Text editing | keep editing when the pointer goes to the panels (style changes apply to the text); start editing on the local preview, not after the server reply; fixed-width text only after 150ms and `|dx| ≥ 24/zoom` | Excalidraw, tldraw |
| Images | centre on the drop point; several in a row with 20px gaps; placeholder while uploading; first size ≤ 50% of the viewport height; pan if off-screen | Excalidraw, tldraw |
| Shortcuts sheet | CSS columns with `break-inside: avoid` + a filter field | tldraw layout (+ filter, ours) |

## F. Layers panel

| Rule | Value | Source |
|---|---|---|
| Indent | 16px per level (we use 12) | all sources |
| Rows | 28px; long names fade over 20px instead of an ellipsis | open-pencil |
| Selection | `--fill-track-active` when the panel has focus, `--fill-selected` when not; descendants of the selection get a 4% tint | open-pencil, Penpot |
| Drag | dragged row at 30% opacity; zones 25/50/25; the insertion line starts at the target depth's indent; a collapsed frame opens after 600ms of hover | open-pencil, FigCraft |
| Eye/lock drag | press on an eye or lock and drag down the rows to set them all (one undo step) | FigCraft |

## G. Not taken

Hand-drawn style, purple/blue/mint active fills and rounded shadowed islands (tldraw/Excalidraw/Penpot looks); numeric tool keys (clash with Figma's opacity digits); keybinding badges on buttons; toast slide-ins, pulsing dots, zoom animations; embeds, Mermaid/chart paste, colour hotkeys; whole-field scrub surfaces (open-pencil/Penpot) — the handle-only scrub stays.
