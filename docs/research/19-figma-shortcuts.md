# 19 — Figma keyboard & modifier interactions: gap table (Windows)

Goal: every Figma Design keyboard shortcut and modifier-drag interaction, compared with what Canvas Studio has today.

## Sources

- Figma Help, "Use Figma products with a keyboard": https://help.figma.com/hc/en-us/articles/360040328653 (a11y keys: Ctrl+F6, Ctrl+Space box select, arrow pan, Ctrl+Shift+? panel)
- Figma Help, "View layer outlines" (updated June 2025; Ctrl+Shift+O, Shift+O only with the "Use old shortcuts for outlines" preference), mirrored at https://figma-signup.helpjuice.com/file-utilities/view-layer-outlines-in-figma-design
- Figma Help, select inverse (Ctrl+Shift+A) and "Select all with…" menu: https://help.figma.com/hc/en-us/articles/360040449873
- Figma Help, text properties / lists (Alt+< > letter spacing; lists): https://help.figma.com/hc/en-us/articles/360039956634 and https://figma-signup.helpjuice.com/create-bulleted-and-numbered-lists
- Figma forum, staff post "hold Ctrl to temporarily disable all snapping" (Little Big Updates, Mar 2023): https://forum.figma.com/t/temporarily-disable-snapping/3358/11
- Figma forum, layer-order key change reports (Oct 2025, Ctrl+Alt+↑/↓ rotates): https://forum.figma.com/share-your-feedback-26/problem-bring-forward-shortrcut-cmd-alt-up-down-rotates-the-object-46254
- Noble Desktop, Figma PC shortcut list (transcribed from Figma's in-app panel; its tool-letter rows for Hand/Comment/Eyedropper/Resources are shuffled and were corrected here): https://www.nobledesktop.com/shortcuts/figma/pc
- TutorialTactic Windows/Mac list: https://tutorialtactic.com/keyboard-shortcuts/figma-shortcuts/
- WP Dean list (notes source disagreements): https://wpdean.com/figma-keyboard-shortcuts/
- open-pencil (MIT, Figma UI3 clone): https://github.com/open-pencil/open-pencil — `packages/docs/reference/keyboard-shortcuts.md`, `packages/vue/src/editor/commands/registry.ts`, `packages/vue/src/editor/keyboard/shortcuts.ts`

Figma does not allow remapping, and its defaults assume US QWERTY. Third-party lists disagree on a few keys, and Figma changed several of them in 2025. Rows marked **(uncertain)** need checking in Figma's own panel (Ctrl+Shift+?) before we copy them.

Ours = `apps/editor/src/ui/shortcuts.ts` (COMMANDS), `ui/keys.ts`, `canvas/Canvas.tsx` (camera keys, pointer modifiers `mods.current`), `text/textEdit.ts` (FORMAT_KEYS), `text/fontSize.ts`, `ui/layers/LayersPanel.tsx`, `packages/ui/src/components/fields.tsx`, `packages/geometry/src/wheel.ts`.

Status values: **have**, **differs**, **missing-wiring** (the feature exists, only the key is missing), **missing-feature: X**, **phase 5** (components), **n/a** (multiplayer, prototyping, Dev Mode, FigJam, cloud files).

## 1. Tools

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Move | V | V | have | |
| Hand | H (hold Space) | H toggles; Space held | have | H restores previous tool (Excalidraw) |
| Frame | F or A | F | missing-wiring | add `KeyA` alias (open-pencil does) |
| Section | Shift+S | — | missing-feature: sections | |
| Slice | S | — | missing-feature: slices/export | |
| Rectangle | R | R | have | |
| Ellipse | O | O | have | |
| Line | L | — | missing-feature: line tool | |
| Arrow | Shift+L | — | missing-feature: line/arrow tool | |
| Polygon / Star | (flyout only) | — | missing-feature: polygon/star | no default key |
| Pen | P | — | missing-feature: vector pen | |
| Pencil | Shift+P | — | missing-feature: pencil | |
| Text | T | T | have | |
| Scale tool | K | — | missing-feature: scale tool | scales strokes, effects, text with the box |
| Image/video | Ctrl+Shift+K | Ctrl+Shift+K | have | |
| Eyedropper | I | — | missing-feature: eyedropper | inspector color picker might host it |
| Resources / insert instance | Shift+I | — | phase 5 | |
| Comment | C | — | n/a | multiplayer |
| Zoom tool (hold) | Z; Alt+Z zoom out | — | missing-feature: zoom tool / marquee zoom | |
| Keep tool after drawing | — | Q | have (extra) | Not a Figma key; no conflict |

## 2. View and zoom

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Zoom in / out | Ctrl+= / Ctrl+-, also bare + / - | same | have | Canvas.tsx keyboard effect |
| Zoom to 100% | Shift+0 (also Ctrl+0) | Shift+0, Ctrl+0 | have | |
| Zoom to fit | Shift+1 | Shift+1 | have | |
| Zoom to selection | Shift+2 | Shift+2 | have | |
| Next / previous frame | N / Shift+N | — | missing-wiring | top-level frames + `cameraActions.fitSelection` style |
| Next / previous page | Page Down / Page Up | — | missing-wiring | pages exist (`addPage`) |
| Pan canvas | Space+drag, middle drag, wheel | same | have | |
| Pan canvas with keys | Arrows with nothing selected (Shift = faster) | — | missing-wiring | nudge() returns when the selection is empty |
| Horizontal scroll | Shift+wheel | Shift+wheel | have | `wheel.ts shiftToHorizontal` |
| Zoom by wheel / pinch | Ctrl+wheel, pinch | same | have | |
| Rulers | Shift+R | — | missing-feature: rulers & guides | |
| Layout grids / guides | Shift+G **(uncertain**: older Windows lists give Ctrl+Shift+4; Mac Ctrl+G) | — | missing-feature: layout grids | |
| Pixel grid | Shift+' | — | missing-feature: pixel grid overlay | |
| Snap to pixel grid | Ctrl+Shift+' | — | missing-feature: pixel-snap toggle | we always round to whole px |
| Show outlines | Ctrl+Shift+O (Shift+O with the legacy preference) | — | missing-feature: outline render mode | Ctrl+Y appears only in old lists |
| Pixel preview | Ctrl+Alt+Y | — | missing-feature: pixel preview | |
| Show/hide UI | Ctrl+\ | — | missing-feature: hide-panels mode (small) | |
| Show/hide left sidebar | Ctrl+Shift+\ **(uncertain)** | — | missing-feature: collapsible sidebar | |
| Layers / Assets / Libraries panel | Alt+1 / Alt+2 / Alt+3 | — | missing-wiring (Alt+1 only) | focus the layers tree; others phase 5 |
| Design / Prototype panel | Alt+8 / Alt+9; Shift+E toggles | — | n/a (Alt+8 could focus Properties) | |
| Multiplayer cursors | Ctrl+Alt+\ | — | n/a | |
| Show comments | Shift+C | — | n/a | |
| Dev Mode | Shift+D | — | n/a | |
| Switch file tabs | Ctrl+Tab | — | n/a | single document |

## 3. Selection

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Select all (in parent) | Ctrl+A | Ctrl+A | have | |
| Select inverse | Ctrl+Shift+A | — | missing-wiring | open-pencil has it; Figma applies it to the whole page, ignoring the parent frame |
| Select matching layers | Ctrl+Alt+A | — | missing-feature: matching-layer heuristic | |
| Select all with same fill/stroke/effect/font… | menu only (no key) | — | missing-feature: "select all with" | |
| Select children | Enter | Enter → **first child only**; text → edit | differs | Figma selects all direct children |
| Select parent | Shift+Enter or \ | Shift+Enter, Esc | missing-wiring (`\`) | |
| Next / previous sibling | Tab / Shift+Tab | same (canvas focus only) | have | |
| Deselect | Esc | Esc (tool → parent → clear) | have | |
| Find layers | Ctrl+F | — (palette searches layers) | missing-wiring | open the palette in layer mode |
| Actions / quick search | Ctrl+K or Ctrl+/ | Ctrl+K, Ctrl+/ | have | Figma also uses Ctrl+K for a link while typing |
| Keyboard box selection | Ctrl+Space, then Ctrl+arrows | — | missing-feature: keyboard marquee | a11y |
| Focus toolbar | Ctrl+F6 | — | missing-wiring | a11y |
| Place new object from keyboard | Enter (with a draw tool) | — | missing-feature: keyboard insertion | a11y |

## 4. Edit and clipboard

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Undo / redo | Ctrl+Z / Ctrl+Shift+Z | same, plus Ctrl+Y | have | Ctrl+Y is not Figma's redo; old Mac lists use Cmd+Y for outlines. Harmless now |
| Copy / cut / paste | Ctrl+C / X / V | same | have | |
| Paste over selection | Ctrl+Shift+V | Ctrl+Shift+V = paste as plain text | differs (conflict) | In Figma, Ctrl+Shift+V pastes on top of the selection at the same spot on the canvas, and pastes and matches style while typing |
| Paste to replace | Ctrl+Shift+R | — | missing-feature: paste-to-replace | replace each selected layer, keeping its position |
| Copy as PNG | Ctrl+Shift+C | — | missing-feature: raster export | |
| Copy / paste properties | Ctrl+Alt+C / Ctrl+Alt+V | same | have | |
| Duplicate | Ctrl+D | Ctrl+D | have | Figma repeats the last Alt-drag offset on Ctrl+D; we don't **(verify)** |
| Delete | Delete / Backspace | same | have | |
| Rename selection | Ctrl+R | F2 (layers tree only) | missing-wiring | prevent browser reload; start the layers-tree rename on the selected row |
| Export | Ctrl+Shift+E | — | missing-feature: export | |
| Save / version history | Ctrl+S / Ctrl+Alt+S | — | missing-feature: named versions | Ctrl+S: confirm the autosave flush |
| Opacity 10…100% | 1…9, 0 = 100%; 0 0 = 0%; two quick digits = exact (e.g. 2 5 → 25%) | — | missing-wiring | layer `opacity` exists in schema and inspector |
| Remove fill | Alt+/ | — | missing-wiring | fills exist |
| Remove stroke | Shift+/ | Shift+/ = shortcuts help | differs (conflict) | Figma opens help with Ctrl+Shift+? (we have both) |
| Swap fill and stroke | Shift+X | — | missing-wiring | |
| Lighten / darken hex | Shift+↑/↓ in a hex field | — | missing-feature: color stepping (small) | |

## 5. Transform and nudge

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Nudge 1 / 10 px | Arrows / Shift+arrows | same | have | in auto layout, arrows reorder (matches Figma) |
| Flip horizontal / vertical | Shift+H / Shift+V | same | have | |
| Rotate 90° | no documented default **(uncertain)**; users report Ctrl+Alt+↑/↓ rotating since Oct 2025 | — | missing (undocumented) | don't copy until confirmed |
| Scale tool | K | — | missing-feature: scale tool | |
| Flatten | Ctrl+E | — | missing-feature: vectors | |
| Outline stroke | Ctrl+Alt+O | — | missing-feature: vectors | |
| Boolean union / subtract / intersect / exclude | Alt+Shift+U / S / I / E **(uncertain on Windows; from open-pencil)** | — | missing-feature: boolean ops | |
| Use as mask | Ctrl+Alt+M | — | missing-feature: masks | |
| Crop image | Alt+double-click image; Ctrl+resize | — | missing-feature: on-canvas crop | crop exists only as an image fit mode |
| Vector edit / join / heal / bend / paint bucket | Enter, Ctrl+J, Shift+Del, hold Ctrl, B | — | missing-feature: vector editing | |

## 6. Arrange, align, distribute

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Bring forward / send backward | Ctrl+] / Ctrl+[ | same | have | |
| Bring to front / send to back | ] / [ (current panel); older Windows lists give Ctrl+Shift+] / [ | Ctrl+Alt+] / [ | differs | Ctrl+Alt is AltGr on many Windows layouts. Add `]`/`[` plus `Ctrl+Shift+]`/`[` and keep ours |
| Align left / right / top / bottom | Alt+A / D / W / S | same | have | |
| Align h / v centers | Alt+H / Alt+V | same | have | |
| Distribute h / v spacing | Alt+Shift+H / Alt+Shift+V | same | have | |
| Tidy up | Ctrl+Alt+Shift+T | — | missing-feature: tidy up | grid snap of the selection |

## 7. Layers, groups, frames

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Group / ungroup | Ctrl+G / Ctrl+Shift+G | same | have | |
| Ungroup (alt) | Ctrl+Backspace | — | missing-wiring | |
| Frame selection | Ctrl+Alt+G | same | have | |
| Add auto layout | Shift+A | Shift+A (toggles) | have | |
| Remove auto layout | Alt+Shift+A | — (Shift+A toggles off) | missing-wiring | |
| Suggest auto layout | Ctrl+Alt+Shift+A | — | missing-feature: AL inference | |
| Show / hide | Ctrl+Shift+H | same | have | |
| Lock / unlock | Ctrl+Shift+L | same | have | |
| Collapse all layers | Alt+L **(uncertain)** | — | missing-wiring | layers tree has open state |

## 8. Text

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Edit selected text / stop | Enter / Esc | same | have | |
| Bold / italic / underline | Ctrl+B / I / U | same (layer and while typing) | have | |
| Strikethrough | Ctrl+Shift+X | same | have | |
| Font size ±1 | Ctrl+Shift+> / < | same; Ctrl+Alt+Shift ±10 | have | the ±10 step is ours, not Figma's |
| Font weight ± | Ctrl+Alt+> / < | — | missing-wiring | weights per font come from the font picker |
| Line height ± | Alt+Shift+> / < | — | missing-wiring | `lineHeight` in schema/inspector; sources disagree on direction |
| Letter spacing ± | Alt+> / < | — | missing-wiring | `letterSpacing` exists |
| Align left / center / right / justify | Ctrl+Alt+L / T / R / J | — | missing-wiring | `align` in schema |
| Numbered / bulleted list | Ctrl+Shift+7 / Ctrl+Shift+8 | — | missing-feature: text lists | Tab / Shift+Tab indent in lists |
| Create link | Ctrl+K (while typing) | Ctrl+K = palette | missing-feature: text links | let a text session take Ctrl+K first, as Figma does |
| Paste and match style | Ctrl+Shift+V (while typing) | Ctrl+Shift+V = plain text | have (close) | |
| Text to outlines | Ctrl+E | — | missing-feature: vectors | |

## 9. Components (phase 5)

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Create component | Ctrl+Alt+K | — | phase 5 | |
| Create component set | (open-pencil: Ctrl+Shift+K) | — | phase 5 | **conflict**: Ctrl+Shift+K is Figma's Place image; don't copy open-pencil |
| Detach instance | Ctrl+Alt+B | — | phase 5 | |
| Insert instance | Shift+I | — | phase 5 | |
| Swap instance | Alt while dragging a component | — | phase 5 | |

## 10. Prototype, help, misc

| Action | Figma keys (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Present / preview prototype | Ctrl+Alt+Enter / Shift+Space | — | n/a | |
| Shortcuts panel | Ctrl+Shift+? | Ctrl+Shift+?, Shift+? | have | Shift+? conflicts with Figma's Shift+/ remove stroke |

## 11. Pointer and modifier interactions

| Action | Figma (Windows) | Ours | Status | Notes |
|---|---|---|---|---|
| Add / remove from selection | Shift+click | same | have | |
| Additive marquee | Shift+drag empty canvas | same | have | |
| Deep select | Ctrl+click | same (`candidateAt 'deep'`) | have | hover follows Ctrl too |
| Deep marquee | Ctrl+drag | — | missing-wiring | marquee ignores Ctrl |
| Select layer menu | Ctrl+right-click | right-click (Ctrl = deep target) | missing-feature: layer picker menu | |
| Select frame by its body | Ctrl+click a blank part of a frame **(uncertain)** | — | missing-wiring | |
| Marquee: enclosed only | — | Alt+drag | have (extra) | not a Figma behaviour |
| Duplicate by dragging | Alt+drag | same | have | |
| Constrain move to axis | Shift+drag | same | have | |
| Disable snapping | hold Ctrl while dragging | Ctrl (move, resize) | have | Ctrl also places absolutely over auto layout (ours) |
| Don't nest / don't leave frame | hold Space after starting the drag | — | missing-wiring | `updateStructure` can already skip reparenting |
| Reposition while drawing | hold Space while drawing | — | missing-wiring | **(uncertain)**: Illustrator/Figma behaviour |
| Draw square / circle | Shift+drag | same | have | |
| Draw from center | Alt+drag | same | have | |
| Resize keeping ratio | Shift+resize | same | have | |
| Resize from center | Alt+resize | same | have | |
| Ignore constraints | Ctrl+resize | same | have | |
| Rotate in 15° steps | Shift+rotate | same | have | |
| Hug / fill from an edge handle | double-click handle | same; Alt = fill | have | |
| Measure to hovered layer | hold Alt + hover | same | have | |
| Measure inside groups | Ctrl+Alt + hover | Ctrl+Alt (deep hover) | have **(verify)** | |
| Scrub a number field | drag the label/icon; Alt+drag on fields without one | drag the handle | differs | no Alt+drag on the field body |
| Step a number field | ↑/↓ ±1, Shift ±10 | same | have | `fields.tsx stepMultiplier` |
| Math in fields | type `12*2`, `+10` | same | have | |
| Pan | Space+drag, middle mouse | same | have | |
| Edit text at a point | double-click text | same | have | |

## Counts

| Status | Rows |
|---|---|
| have (incl. 2 rows that are ours only: Q tool lock, Alt enclosed-only marquee) | 60 |
| differs | 5 |
| missing-wiring | 24 |
| missing-feature (incl. 1 undocumented rotate key) | 41 |
| phase 5 | 6 |
| n/a | 7 |

## What to build, ranked

### A. Wiring only (feature exists; add the key)

1. **Enter → select all children** (fix `enter` in shortcuts.ts; today it selects only `firstChild`).
2. **Ctrl+Shift+A**: select inverse.
3. **`]` / `[`**: bring to front / send to back. Also add **Ctrl+Shift+] / [** for Windows and keep Ctrl+Alt+] / [.
4. **`\`**: select parent (alias of Shift+Enter).
5. **Alt+Shift+A**: remove auto layout.
6. **Ctrl+Backspace**: ungroup (alias).
7. **1…9, 0**: layer opacity 10…100%, 0 0 → 0%, two quick digits → exact value.
8. **Ctrl+R**: rename the selection (start the layers-tree inline rename and preventDefault the browser reload).
9. **A**: Frame tool alias.
10. **N / Shift+N**: zoom to the next / previous top-level frame.
11. **Page Down / Page Up**: next / previous page.
12. **Ctrl+Alt+L / T / R / J**: text align, on layers and while typing (textEdit FORMAT_KEYS).
13. **Alt+Shift+> / <**: line height ±.
14. **Alt+> / <**: letter spacing ±.
15. **Ctrl+Alt+> / <**: font weight ± (step through the font's available weights).
16. **Shift+X**: swap fill and stroke.
17. **Alt+/**: remove fill.
18. **Shift+/**: remove stroke (first move our Shift+? help, see conflicts).
19. **Ctrl+F**: find layers (palette in layer mode).
20. **Space while moving**: don't reparent into or out of frames.
21. **Ctrl+drag marquee**: deep select.
22. **Arrows with nothing selected**: pan the canvas (Shift = faster).
23. **Alt+1**: focus the layers panel (and Alt+8 → Properties).
24. **Space while drawing**: move the shape being drawn.
25. **Alt+L**: collapse all layers. **Ctrl+F6**: focus the toolbar.

### B. Need a feature first (feature named)

- Raster/vector export: Ctrl+Shift+E export, Ctrl+Shift+C copy as PNG, S slice.
- Show-outlines render mode: Ctrl+Shift+O. Pixel preview: Ctrl+Alt+Y. Pixel grid + snap toggle: Shift+' and Ctrl+Shift+'.
- Rulers & guides: Shift+R. Layout grids: Shift+G (key uncertain).
- Hide-UI mode: Ctrl+\ (small).
- Paste to replace: Ctrl+Shift+R. Paste over selection: Ctrl+Shift+V (needs the plain-text paste moved).
- Text lists: Ctrl+Shift+7/8. Text links: Ctrl+K while typing.
- Vector stack: P pen, Shift+P pencil, L/Shift+L line/arrow, Ctrl+E flatten, Ctrl+Alt+O outline stroke, Alt+Shift+U/S/I/E booleans, Ctrl+Alt+M mask, vector-edit keys.
- Scale tool K; Zoom tool Z / Alt+Z; Eyedropper I; Section Shift+S.
- Tidy up: Ctrl+Alt+Shift+T. Select matching layers: Ctrl+Alt+A. Suggest auto layout: Ctrl+Alt+Shift+A.
- Layer-picker context menu (Ctrl+right-click); on-canvas image crop (Alt+double-click); hex lighten/darken (Shift+↑/↓); keyboard box selection (Ctrl+Space) and keyboard insertion (Enter).
- Version history (Ctrl+Alt+S).

## Conflicts to resolve

| Key | Figma | Ours | Suggestion |
|---|---|---|---|
| Ctrl+Shift+V | paste over selection (canvas); paste and match style (typing) | paste as plain text | Match Figma on the canvas; keep plain text while typing |
| Shift+/ (= ?) | remove stroke | open shortcuts help | Help on Ctrl+Shift+? only (Figma); Shift+/ = remove stroke |
| Ctrl+Alt+] / [ | Mac ⌥⌘ equivalent; on Windows it is AltGr on many layouts | bring to front / send to back | add `]`/`[` and Ctrl+Shift+]/[ |
| Enter on a frame | all children | first child | select all children |
| Ctrl+K | Actions; create link while typing | palette | text session claims Ctrl+K once links exist |
| Ctrl+Y | not redo (old Mac outlines key) | redo alias | keep (harmless on Windows); don't add an outlines meaning |
| Ctrl+Shift+K | place image (open-pencil uses it for component set) | place image | keep; pick another key for component set in phase 5 |
| Ctrl+R | rename | — (browser reload) | preventDefault in the app shell |
| Bare digits 0–9 | opacity | free | free to take |
