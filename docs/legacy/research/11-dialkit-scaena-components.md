# 11 — Component designs from DialKit and Scaena (darkroom.engineering's DialKit fork)

Researched 2026-12-01. Goal: borrow **component designs and behavior** for the editor UI. Constraints: strictly monochrome chrome, dark only, **minimal motion** (working interaction first, no decorative animation). Everything below is mapped onto the tokens in `DESIGN.md`.

Sources read:
- DialKit repo `github.com/joshpuckett/dialkit`, shallow clone at commit `a418874` (2026-11-14), `package.json` 2.2.0; npm `dialkit` latest = **2.2.1**. Files: `src/styles/theme.css` (3,181 lines, the only stylesheet), `src/components/Slider.tsx`, `SegmentedControl.tsx`, `Toggle.tsx`, `Folder.tsx`, `Panel.tsx`, `SelectControl.tsx`, `SpringVisualization.tsx`, `src/control-keyboard.ts`, `pointer-gesture.ts`, `numeric.ts`, `shortcut-utils.ts`, `dropdown-keyboard.ts`, `panel-drag.ts`, `docs/reference.md`.
- Scaena: live site `https://scaena.darkroom.engineering/` (viewed in Chrome; screenshots of slide 1 and "Full Pane"), plus its shipped bundle `assets/index-D5cB8pBz.css` (243 KB) and `assets/index-DZdLFuZ4.js`, read as data.

---

## (a) What each source is, and the license

### DialKit
- **What:** a floating "tuning panel" library by Josh Puckett (Interface Craft). You declare values in code (`useDialKit('Card', { blur: [24, 0, 100], … })`) and get a panel of live controls: slider, toggle, select, segmented, color, text, spring/easing editors, XY pad ("DialPad"), image picker, presets, versions, keyboard shortcuts and a timeline. It supports React, Solid, Svelte, Vue and vanilla.
- **Docs:** the README and `docs/reference.md` / `docs/timeline.md` in the repo (the README also links interfacecraft.dev and joshpuckett.me). npm: `dialkit` (2.2.1).
- **License:** **MIT**, "Copyright (c) 2026 Josh Puckett". We may copy CSS and code if we keep the MIT notice (add a credit line to `DESIGN.md` §14 and a header comment in any file holding copied rules).
- **Visual style:** a dark, glassy panel (`#212121`) with every control drawn as a **36px row on a 5% white fill, radius 8**. Text uses white at 70% for labels and 95% for active values. Values are set in Geist Mono. The whole UI is almost monochrome; the only hues are `#ff3b30` on the preset-delete hover, `#ef7777` for an invalid color value, and the color/hue tracks themselves.

### Scaena (`scaena.darkroom.engineering`)
- **What:** the page title is **"DialKit fork demo"**. It is an interactive, 17-slide walkthrough by darkroom.engineering. Each slide compares upstream **DialKit 2.0.2** ("Default") with **darkroom's fork** ("Fork"), and a "Walkthrough" mode plays a scripted cursor demo. It is not a separate component library: it is a DialKit fork plus a presentation shell. The slide ids and captions (from the bundle) list what the fork adds:
  `segmented-controls, transforms (XYZ fields), accordion-folders, help-mode (hold H), units, input-focus, motion-presets, conditional-controls, folder-reset, anchor-grid, color-picker, background (gradients/media), versions, timeline, sticky-folders, pad-value-drag, full-pane`.
- **Source:** **not public as far as I could find.** A search of the `darkroomengineering` GitHub org for "scaena" or "dialkit" found nothing. A GitHub repo search for "scaena" turned up only unrelated projects. The `joshpuckett/dialkit` fork list has no darkroom fork in its first 100 entries; the API then rate-limited me, so the rest of the list was not checked. The site serves no LICENSE file and no license banner.
- **License:** **unknown, so treat it as all rights reserved.** The bundle contains upstream DialKit code, which is MIT, but darkroom's additions (the `.dialkit-fields-*`, `.dialkit-anchor-*`, `.dialkit-hint-*`, `.dialkit-folder-reset`, `.dialkit-color-field*` and `.dialkit-background-*` rules and their JS) carry no stated license. **Do:** borrow the *ideas and interaction patterns*, which are not protected, and write our own CSS from our tokens. **Don't:** paste their minified rules verbatim. If they publish the fork under MIT later, this can be revisited.
- **Visual style:** the same structure as DialKit with **darker, quieter tokens**: panel `#0d0d0d`, dropdown `#1a1a1a`, control fill 3% white (`#ffffff08`), hover 6%, active 8%, divider 6%, labels at 60% white, tertiary text at 40%. Nested folders get a **dashed** divider (8px dash, 4px gap). This is already very close to our palette.

---

## (b) Per-component specs (as found)

Notation: "U" = upstream DialKit 2.2.x, "F" = the Scaena fork (only where it differs). Colors are given as found; the mapping to our tokens is in (c).

### Shared tokens (U → F)
| DialKit var | U | F | Role |
|---|---|---|---|
| `--dial-glass-bg` | `#212121` | `#0d0d0d` | panel background |
| `--dial-dropdown-bg` | `#2a2a2a` | `#1a1a1a` | preset/shortcut menus |
| `--dial-surface` | `rgba(255,255,255,.05)` | `#ffffff08` (3%) | control rest fill |
| `--dial-surface-hover` | `.10` | `#ffffff0f` (6%) | control hover |
| `--dial-surface-active` | `.11` | `#ffffff14` (8%) | slider fill, selected segment, open trigger |
| `--dial-surface-subtle` | `.06` | `#ffffff0a` (4%) | dividers (U), kbd chip bg |
| `--dial-divider` | — | `#ffffff0f` (6%) | dividers (F) |
| `--dial-border` | `.10` | same | popover/dropdown border |
| `--dial-border-hover` | `.15` | same | slider fill while active, toggle "on" track |
| `--dial-text-root` | `#fff` | same | panel title |
| `--dial-text-section` / `-label` | `.7` | label `.6` (`#fff9`) | labels, section titles |
| `--dial-text-primary` | `.95` | same | active text, handles |
| `--dial-text-secondary` | `.6` | same | button text |
| `--dial-text-tertiary` | `.4` | same | placeholders, units, idle icons |
| `--dial-focus-ring` | `.6` | `#fff9` | 2px focus outline |
| `--dial-radius` | `8px` | same | every control |
| `--dial-row-height` | `36px` | same | every control row |
| `--dial-row-gap` | `6px` | same | gap between rows |
| `--dial-shadow` | `0 8px 32px rgba(0,0,0,.5)` | same | panel/popovers |
| `--dial-shadow-dropdown` | `0 8px 24px rgba(0,0,0,.4)` | same | dropdowns |
| Font | `system-ui` 13/500, values in **Geist Mono** 13/500 (Google Fonts import) | same | |

### Panel
| Prop | Spec |
|---|---|
| Width | 280 (`PANEL_WIDTH`), collapsed state = 42px circle |
| Container | `--dial-glass-bg`, 1px `--dial-border`, radius 14, padding `10px 12px` (top padding moves into the sticky header), `backdrop-filter: blur(20px)`, shadow `0 8px 32px rgb(0 0 0/.5)` |
| Position | fixed, 16px from the chosen corner; `max-height: calc(100vh - 32px)`; scrollbar hidden |
| Header | sticky, title 15/600 `#fff`, 6px bottom padding + 12px margin, 1px divider; the header is the drag handle (`cursor: grab` / `grabbing`); close/collapse icon 16px at top 12 / right 12, label color at 60% opacity |
| Toolbar row | 36px high, gap 6: preset select (flex) + 36×36 icon buttons; the "primary" copy button is inverse (`#fff` bg, panel-colored icon) |
| F additions | **All** folder headers stick and stack under the panel header. A 28px gradient fade (glass at 70%) appears at the top edge once a header is stuck (`[data-stuck]`) and at the bottom when more content is below (`[data-more]`). Uses `container-type: scroll-state`. |

### Folder (collapsible group)
| Prop | Spec |
|---|---|
| Header | `height: 36` (row height), flex space-between; title 13/600, `letter-spacing: -0.01em`, color label (70%/60%); chevron 20×20 with 2px padding, label color at 60% opacity |
| Dividers | 1px `--dial-surface-subtle` above and below each folder; margin 4; adjacent folders share one divider (`margin-top: -10px`, no top border) |
| Body | flex column, `gap: 6`, `padding-bottom: 10` |
| Behavior | the whole header is a `role="button"`; Enter/Space toggles; focus ring is 2px inset (`outline-offset: -2px`), radius 5 |
| Motion (U) | height 0↔auto with spring `visualDuration .35, bounce .1`; chevron rotates 180° with spring `.35/.15` |
| F additions | header **hover turns title and chevron white**; **accordion** (opening one closes its siblings); **dashed divider** for nested folders; **reset icon** (20×20, tertiary color, hover = white on 6% fill) shown only once a value in the folder has changed; `folder-meta` trailing text (13/500 tertiary); `folder-actions` slot (padding `0 2px 0 6px`) |

### Slider (scrub row) — the signature control
| Prop | Spec |
|---|---|
| Box | full-width row, 36 high, `--dial-surface` fill, radius 8, `overflow: hidden`, `cursor: pointer`, `touch-action: none` |
| Fill | absolute from left, width = value%, `--dial-surface-active` (11%); while hovered/dragging/focused it becomes `--dial-border-hover` (15%) |
| Handle | 3×20 pill, `--dial-text-primary`; left = `max(5px, calc(pct% − 9px))`; opacity 0 at rest, 0.5 on hover, 0.9 while dragging, 0.1 when it would overlap the label or value ("value dodge") |
| Hash marks | 1×8, radius 999, centered vertically; 9 decile marks (or one per step when there are ≤10 steps); invisible at rest, `--dial-border-hover` when active |
| Label | inside the bar, `left: 10`, 13/500, label color, nudged up 0.5px |
| Value | inside the bar, `right: 12`, Geist Mono 13/500, label color → white when active, nudged down 0.5px |
| Pointer | press = start; if the pointer moves >3px it becomes a **drag** (absolute position → value, live update, rounded to step). If not, it is a **click**: the value jumps to the click point, snapping to the nearest step when there are ≤10 steps, otherwise to the nearest decile when within 3.125%. Pointer capture plus window listeners; **Escape cancels the drag and restores the start value**; primary button only. Positions are measured in CSS px against `offsetWidth`, so it works under CSS transforms (zoomed canvases). |
| Edit value | hovering the value for **800ms** underlines it (`cursor: text`); a click swaps in a text input (`4ch`, min 3ch, max 6ch, right-aligned, underline in label color). **Enter** on the focused slider opens the editor directly. Enter commits (parse → clamp → round), Escape cancels, blur commits; focus returns to the slider. |
| Keyboard | Arrows ±1 step, Shift+Arrow or PageUp/Down ±10 steps, Home/End = min/max; steps are counted from `min`; `role="slider"` with `aria-valuemin/max/now/text` |
| Shortcuts | an optional key held while you scroll, drag or move adjusts the slider; `fine` = 1% of range, `coarse` = 10%; a kbd pill (10/600, tertiary on 6% fill, radius 4, `padding: 1px 5px`) sits after the label |
| Motion (U) | click-to-value **spring** (stiffness 300, damping 25, mass 0.8); **rubber-band** stretch of up to 8px when dragging past the ends (32px dead zone, sqrt curve), springing back (`.35/.15`); handle scaleX 0.25→1 and scaleY 0.75 springs; hash marks fade over 200ms; colors over 150ms |
| F changes | the **unit** follows the value in tertiary color (`°`, `×`, `s`, `%`, 2px gap when spaced). The edit state becomes an **inset box** instead of an underline: `top/right: 4`, `height: calc(100% − 8px)`, `padding: 0 8px 1px`, radius `calc(radius − 4px)` = 4. A pointer focus lights the field; only keyboard focus draws the 2px ring (`[data-pointer-focus]`). Values turn white under the pointer. |

### Number fields row ("Transforms", F only)
| Prop | Spec |
|---|---|
| Layout | a caption row (label 13/500 + reset 20×20 + lock 20×20 pushed right), then a grid of N equal fields, `gap: 4` |
| Field | 36 high, radius 8, `--dial-surface`, `padding: 0 8px`, gap 4, hover/focus-within/scrubbing → `--dial-surface-hover` |
| Axis letter | 13/500, label color, **`cursor: ew-resize`, drag to scrub**, `user-select: none`, `touch-action: none`, max 50% width |
| Value | Geist Mono 13/500, right-aligned, `cursor: text`; click → input (`color: focus`), **click selects all** |
| Lock | `aria-pressed`; when pressed the icon is white and all axes scale together (uniform scale) |
| Divider | 1px top divider (dashed inside nested folders) with `padding-top: 6` |

This is effectively our `Input / NumberField` with a scrub label, so we adopt it nearly 1:1.

### Labeled control row / Toggle
| Prop | Spec |
|---|---|
| Row | 36 high, `padding: 2px 10px 2px 12px`, `--dial-surface`, radius 8, gap 12, label 13/500 (line height 17) on the left, control on the right |
| Toggle (U 2.x) | **rendered as an `Off \| On` segmented control** inside that row (no switch). Legacy CSS still ships a switch: track 36×20 radius 10 (`.11` off / `.15` on), thumb 16×16 at top 2, `--dial-text-primary`. |

### Segmented control
| Prop | Spec |
|---|---|
| Container | `padding: 2`, transparent, radius 8; inside a labeled row it uses `margin-right: -6px` |
| Button | `padding: 6px 8px`, 13/500, transparent; active = primary (95%), inactive = label (70%); F adds `:hover` = primary, and an icon variant (16×16 icon) |
| Thumb | one absolute pill at `top/bottom: 2`, `--dial-surface-active`, radius 6 (F: `radius − 4` = 4), measured from the active button's `offsetLeft`/`offsetWidth` |
| Keyboard | `role="radiogroup"`/`radio`, roving tabindex, arrows wrap, Home/End, the selection follows focus |
| Motion | thumb `left/width 200ms cubic-bezier(.25,1,.5,1)`, skipped on first render |
| F | lists of ≤ ~4 options automatically become a segmented control instead of a dropdown |

### Select / dropdown
| Prop | Spec |
|---|---|
| Trigger | full row, 36 high, `padding: 0 12px`, label left, value + chevron (20×20, opacity .6) right with gap 8, hover → surface-hover, open → surface-active |
| Popup | portaled to body, glass bg, 1px border, radius 8, `padding: 4`, shadow `0 8px 24px rgb(0 0 0/.4)`; placed below the trigger, or above it when there is no room (`dropdown-position.ts`) |
| Option | `min-height: 36`, `padding: 8px 10px`, radius 6, 13/500 label color; hover = surface-hover; selected = primary text + surface-active |
| Keyboard | Enter/Space/↑/↓ open; arrows, Home/End and **typeahead** move; Enter/Space selects; Escape closes and returns focus to the trigger; **Tab closes and continues the panel's tab order** (not the portal's). ARIA `listbox` / `option` / `aria-selected`. |
| Motion (U) | popup springs in from y ±8 and scale .95 (`.15s`, bounce 0); chevron rotates 180° (spring `.2/.15`) |

### Button / action button / icon button
| Prop | Spec |
|---|---|
| Button | `padding: 10px 16px` (≈36 high), 13/500, secondary text (60%) on `--dial-surface`, radius 8; hover = surface-hover + primary text; `:active` = surface-active (**no scale**) |
| Action button | the same, 160px wide, stacked with a 6px gap next to a label |
| Icon button | 36×36 (row height), surface fill, 16px icon in label color, hover = surface-hover; "on" state = surface-active + white icon |
| Small icon (F reset/lock) | 20×20, `padding: 3`, radius 5, tertiary → white + surface-hover on hover/focus |

### Text input
| Prop | Spec |
|---|---|
| Row | 36 high, `padding: 9px 12px` (`(36−18)/2`), surface fill, radius 8; label left, input right-aligned, 13/500, `line-height: 18` |
| Input | transparent, no border; focus = white text; `:focus-visible` = 1px underline drawn with a background gradient; placeholder tertiary |
| Multiline | auto-grows (height transition 180ms, off under reduced motion); thin 6px scrollbar in tertiary |

### Color control + picker
| Prop | Spec |
|---|---|
| Row | 36 high, `padding: 0 12px`, label + value input (Geist Mono 13/500, right-aligned) + **swatch 20×20, radius 5, 1px `--dial-border-hover`, inset 1px 8% white ring, checkerboard under transparency**; open state = surface-active + inset 1px border-hover ring + white text |
| Popover | fixed, `padding: 10`, radius 14, glass bg, 1px border, big shadow, grid gap 6 |
| Plane | SV area 160 high, radius 8, `cursor: crosshair`, inset 1px 10% black ring; marker 12×12, 2px white border, `0 2px 4px rgb(0 0 0/.3)` shadow |
| Tracks | rows 36 high with a 52px label; native range, track 16 high radius 4; thumb 16×24, radius 5, 2px white border |
| Formats | segmented control with 3 equal parts (hex/rgb/hsl) plus a CSS text input |
| Invalid | U: red `#ef7777` text, which we must replace |
| F | Hex/RGB/HSL/OKLCH/P3 modes; **one field per channel** (12px mono, letter at 60% opacity, `cursor: ew-resize` scrub, a % scrub on opacity, arrows); hex is upper-case and **click selects all**; an **eyedropper** button 36×36 beside the fields |
| Motion | popover keyframe `opacity 0 → 1, translateY(3px) scale(.98)`, 160ms ease-out; swatch `:hover scale(1.08)` |

### XY pad (DialPad)
| Prop | Spec |
|---|---|
| Caption | 36 high row, label 13/500 |
| Surface | square (`aspect-ratio: 1`), surface fill, radius 8, `cursor: crosshair`; inner plane inset 12; grid lines 1px border color at 65%; center dot 3×3 tertiary |
| Point | 12×12 circle, primary color, `0 2px 4px #0003`; dragging adds a 6px halo in border-hover; `cursor: grab` / `grabbing` |
| Fields | 3-up grid of 36-high fields (axis letter + mono value) |
| Keys | arrows per axis, Shift ×10, Home resets, **Shift while dragging locks one axis**, Escape cancels |
| F | hidden caption box; axis labels spread to the edges and their values are draggable |

### Curve / spring / easing editors
| Prop | Spec |
|---|---|
| Spring viz | SVG 256×140 on a surface fill, radius 8; a 4×4 grid at 8% white; a dashed rest line at 15% (`4,4`); curve 2px at 60% white, round caps |
| Easing viz | `aspect-ratio: 256/180`; reference diagonal 1px dashed `3 4` tertiary at 40%; tangents 1px tertiary; curve 2px primary; endpoints secondary |
| Bézier handle | 24×24 hit target (`transform: translate(-50%,-50%)`), a 10×10 visual circle, 1.5px secondary ring on surface fill; hover/focus/drag = filled primary; `cursor: grab` / `grabbing`; arrows ±0.01, Shift ±0.1, Escape cancels |
| Spring control | a folder holding a viz + Simple (`visualDuration`, `bounce`) or Advanced (`stiffness`, `damping`, `mass`) sliders, switched by a segmented control; each mode's values are cached |
| F | Defaults/Custom preset tabs with named curves and springs; copy and paste a curve between transitions |

### Tooltip / help ("hint", F only)
| Prop | Spec |
|---|---|
| Trigger | **hold H**: the hovered control explains itself and the rest of the panel dims to 70% (a "hole" cut with a 100vmax box-shadow). It replaces browser `title` tooltips. A footer tip points to H until the first press. |
| Bubble | `max-width: 255`, `padding: 6px 8px`, radius 8, dropdown bg, 1px border, dropdown shadow, 12/500, line height 1.4, `text-wrap: pretty` |
| Motion | opacity + scale .9→1 over 120ms ease-out; the dim hole moves over 150ms |

### Lists: presets / versions / shortcuts menu
| Prop | Spec |
|---|---|
| Menu | dropdown bg, 1px border, radius 12, `padding: 4` (8 for shortcuts), min-width 200 |
| Row | 32 high, `padding: 0 10px`, gap 8, radius 8, hover surface-hover, active surface-active + primary text; trailing delete 24×24 at opacity 0 → .6 on row hover/focus-within → 1 on its own hover |
| Section title | 11/600 uppercase, `letter-spacing: .05em`, tertiary, `padding: 4px 8px 8px` |
| Kbd | 11/600 mono, secondary on 6% fill, `padding: 2px 6px`, radius 4, min-width 28 |
| Inline input | `padding: 6px 8px`, 13px, surface fill, 1px border, radius 6; focus = border in label color |
| F versions | rename/lock/delete behind one "more" menu; **drag to reorder**; locked versions are read-only |

### Anchor grid (F only)
A 3×3 grid of cells, each 26 high, in a surface-filled box with `padding: 4` and radius 8. Each cell has a 5×5 dot: tertiary at rest, secondary on hover, primary when checked. The selected cell gets a pill (`inset: 2px 4px`, radius 4, surface-active); hover draws the same pill in surface-hover. `aria-checked` is set per cell, keyboard focus draws a 3px ring around the dot, and one click sets both the horizontal and vertical alignment. A good fit for our auto-layout alignment control.

---

## (c) Proposed merged spec for Canvas Studio (mapped to `DESIGN.md`)

**Direction.** Take **DialKit's structure and interaction model**: every control is a filled row with the label inside it, values in tabular figures, scrub-by-label and click-to-type. Take **the fork's quieter palette and its editor-grade additions**: number-field rows, per-channel color fields, the anchor grid, reset-when-changed, accordion folders, dashed nested dividers, and pointer-vs-keyboard focus. Then **compress to our density** (28px rows, 12px text) and **strip the motion** (see (d)).

### c.1 Token changes for `tokens.css`

| Action | Token | Value | Why |
|---|---|---|---|
| **add** | `--fill-control` | `rgb(255 255 255 / 4%)` | control rest fill. U uses 5%, F 3%; 4% splits the difference on `#171717`. Replaces the literal `rgb(255 255 255 / 5%)` in §9 Input. |
| **reuse** | `--fill-hover` (5%) → **change to 7%** | `rgb(255 255 255 / 7%)` | hover must read clearly above a 4% control fill; rows without a fill still read fine at 7% |
| keep | `--fill-hover-2` 8% | — | icon-button hover |
| **reuse as slider fill** | `--fill-active` 10% | — | slider value fill at rest (U `.11`) |
| **add** | `--fill-track-active` | `rgb(255 255 255 / 16%)` (= `--line-strong`) | slider fill while hovered/dragged/focused (U `.15`) |
| keep | `--fill-selected` 11% | — | segment thumb, selected option, anchor pill |
| **add** | `--divider` | `rgb(255 255 255 / 6%)` | in-panel section dividers (F `--dial-divider`); `--hairline` stays for panel edges |
| **add** | `--divider-dash` | `repeating-linear-gradient(90deg, var(--divider) 0 8px, transparent 0 12px) 1` | dashed divider for nested folders (border-image) |
| keep | `--fg-muted` `#a3a3a3` | — | **control labels** (≈ F's 60% white on our surface) |
| keep | `--fg-subtle` `#737373` | — | **units, placeholders, idle small icons** (≈ 40% white) — never body text |
| keep | `--fg` | — | values while hovered, active or editing; selected segment text |
| keep | `--focus` 90% | — | ring stays brighter than DialKit's 60%, for WCAG 2.2 focus appearance |
| **add** | `--row-h` | `28px` | one row height for every inspector control (DialKit 36 → our dense 28); `--control-28` already exists, so alias it |
| **add** | `--row-gap` | `4px` | DialKit uses 6 at 36; 4 at 28 keeps the same rhythm |
| **change** | control radius | `--radius-6` for rows (already used by Input) | DialKit uses 8 at 36 high; 6 at 28 keeps the proportion |
| **add** | `--radius-inner` | `4px` | thumbs and edit boxes inset 2px inside a 6px row (F's `radius − 4` rule adapted) |
| **add** | `--font-num` | `var(--font-sans)` + `font-variant-numeric: tabular-nums` | numeric values. Recommendation: **Inter tabular** rather than Geist Mono, to avoid a second font; Geist Mono (OFL) is fine to self-host if we want the DialKit look. Never load it from Google Fonts (privacy, offline use). |
| **remove** | all hue in imported rules | — | U `#ff3b30` (delete hover) → `--fg` + filled trash icon; U `#ef7777` (invalid) → `--fg` text, 1px `--fg` underline, `aria-invalid`, and the `circle-alert` icon from §3.4 |
| **motion tokens** | see (d) | — | |

### c.2 Components (replace / extend `DESIGN.md` §9)

**Panel section (Folder)** — *replaces the §11 "panel section headers" line*
- Header: `--row-h` high, title 12/500 `--fg-muted` (DialKit's 13/600 is too loud for a dense inspector), chevron 16px `--fg-subtle`. Whole-header hover → title and chevron go to `--fg` (F). It is a `button` with `aria-expanded`; Enter/Space toggles.
- Trailing slots, in order: **reset** IconButton 20×20 (shown only when a value differs from its default: `visibility` toggle, no animation), optional **actions**, then the chevron.
- Dividers: 1px `--divider` between top-level sections; `--divider-dash` for nested sections. Adjacent sections share one line.
- Body: flex column, `gap: var(--row-gap)`, `padding: 0 0 8px`.
- Sticky: section headers stick under the panel header (F). Show a 1px `--divider` under a stuck header; **no gradient fade** (a static line is enough).
- Accordion: off by default (users compare sections); offer `accordion` as an option for the Export and Code tabs.
- Open/close: **instant** (no height animation); chevron swaps between `chevron-down` and `chevron-up`, no rotation.

**Slider row (ScrubSlider)** — *new; used for opacity, blur, radius and other bounded values*
- Box: `--row-h`, `--fill-control`, radius 6, `overflow: hidden`, `cursor: ew-resize` (DialKit uses `pointer`; `ew-resize` says what dragging does), `touch-action: none`.
- Fill: from the left, `--fill-active`; while hovered, dragged or focused → `--fill-track-active`.
- Handle: 2×16 pill `--fg`, hidden at rest, shown (opacity 1) on hover/drag/focus; hidden when it would overlap the label or value. **No scale.**
- Ticks: 1×6 `--line-strong`, deciles (or one per step when there are ≤10 steps), only while active.
- Label inside, `left: 8`, 12/500 `--fg-muted`; value inside, `right: 8`, 12/500 `--font-num` `--fg-muted` → `--fg` when active; unit after the value in `--fg-subtle` with a 1px gap (F).
- Pointer: copy DialKit's logic exactly: a 3px click/drag threshold; drag maps absolute position to value; a click jumps (snapping to steps when there are ≤10, otherwise to deciles within 3.125%); pointer capture; **Escape restores the start value**; primary button only; measure against `offsetWidth`.
- Edit: **double-click the value or press Enter** to edit. Drop the 800ms hover delay (it is hidden and slow). The editor is an inset box (F): `inset: 2px 2px 2px auto`, radius `--radius-inner`, `padding: 0 6px`, background `--fill-hover`. Enter/blur commits, Escape cancels, Tab commits and moves on. Accept math (`12*2`), which matches our NumberField.
- Keyboard: DialKit's set (Arrow ±step, Shift ±10 steps, PageUp/Down, Home/End). **Alt+Arrow = ±0.1 step** (fine) is our addition, consistent with NumberField.
- Focus: keyboard focus → `outline: 2px solid var(--focus); outline-offset: -2px`; pointer focus → no ring (F's `data-pointer-focus` rule).

**NumberField / Fields row (X · Y · W · H · rotation)** — *extends §9 Input / NumberField*
- Row: grid of equal fields, `gap: 4`. Field: `--row-h`, radius 6, `--fill-control`, `padding: 0 6px`, gap 4. Hover, `:focus-within` and scrubbing → `--fill-hover`.
- Leading axis letter or icon (12/500 `--fg-subtle` → `--fg-muted` on hover) is the **scrub handle**: `cursor: ew-resize`, `user-select: none`, `touch-action: none`. Use pointer lock while scrubbing so the cursor never hits the screen edge (our addition). Shift = ×10, Alt = ×0.1.
- Value: right-aligned, `--font-num` 12/500, `--fg-2`; a click focuses it and **selects all** (F); hovering turns it `--fg` (F).
- Lock toggle (`aria-pressed`) for proportional W/H and uniform scale: `link`/`unlink` icon, `--fg-subtle` → `--fg` when pressed (shape + lightness, no hue).
- Mixed selection shows `Mixed` in `--fg-muted` (unchanged).

**SegmentedControl** — *replaces the §9 spec*
- Container: height `--row-h` (28; was 30), `padding: 2`, `--fill-control` background, radius 6.
- Options: `padding: 0 8px` (text) or 24×24 (icon, 16px glyph), 12/500. Unselected `--fg-muted`, hover `--fg-2`, selected `--fg`.
- Thumb: the selected option itself gets `--fill-selected` and radius `--radius-inner`. **No separate sliding thumb element** (one less moving part, no measuring code). Drop the −4px overlap.
- Keyboard: `radiogroup`, roving tabindex, arrows (wrap), Home/End, selection follows focus (DialKit).
- Rule from F: enum props with ≤4 options use a segmented control; ≥5 use a Select.

**Toggle (boolean)** — *new*
- Default in the inspector: a **28×16 switch**. Track radius 999. Off: track `--fill-active`, thumb 12×12 `--fg-subtle`. On: track `--inverse-bg`, thumb `--inverse-fg`. The on state is a full lightness inversion, so it reads without hue. The thumb **jumps** (no slide).
- Alternative (DialKit's choice): an `Off | On` segmented control in a labeled row. Use it for booleans inside the tuning/prototype panel, where text is clearer than a switch.
- Labeled row: `--row-h`, `padding: 0 4px 0 8px`, label 12/500 `--fg-muted`, the whole row clickable, `role="switch"`, `aria-checked`, Space toggles.

**Select** — *new (Menu already exists)*
- Trigger: `--row-h`, `padding: 0 6px 0 8px`, `--fill-control`, radius 6; value 12/500 `--fg-2`, chevron 16px `--fg-subtle`. Hover `--fill-hover`; open `--fill-selected`.
- Popup: our Menu spec (glass over the canvas, solid `--surface-1` + inset hairline inside panels, radius 8, padding 4). Options are CardRows at 28 high with `padding: 0 8px`, radius 4; selected = check icon + `--fg`.
- Keyboard: copy DialKit's `dropdown-keyboard` behavior (↑/↓ open, typeahead, Home/End, Escape returns focus, Tab continues the owner's tab order). Use Base UI's Select, which already provides most of this.

**Color field + picker** — *extends §9 ColorField*
- Row: `[swatch 16×16 radius 4, 1px --line ring, checkerboard under alpha] [hex field, upper-case, selects all on click] [opacity % field, scrub on "%"]` + an optional 28×28 eyedropper IconButton (F).
- Picker popover: `--surface-1`, radius 8, `padding: 8`, gap `--row-gap`. SV plane 160 high, radius 6, `cursor: crosshair`, marker 12×12 with a 2px white ring and a 1px black outer ring (dual stroke so it reads on any color, as in §10). Hue/alpha tracks 12 high, radius 4; thumb 12×16, radius 3, 2px white + 1px black ring. The format switch is a SegmentedControl (Hex · RGB · HSL · OKLCH). Channel fields follow F: one field per channel with a scrubbable letter.
- Only the swatches, plane and tracks show color; all chrome stays neutral. Invalid input follows the rule in c.1.

**Anchor / alignment grid** — *new (from F); for auto-layout alignment and constraints*
- 3×3 grid inside a `--fill-control` box, `padding: 2`, radius 6, cells 20 high. Dot 4×4: `--fg-faint` at rest, `--fg-muted` on hover, `--fg` when selected. The selected cell gets `--fill-selected` (`inset: 2px`, radius `--radius-inner`).
- Keyboard: `radiogroup` with 2D arrow navigation; the ring goes on the dot (`box-shadow: 0 0 0 2px var(--focus)`).

**Curve editor (easing) and spring editor** — *new; for prototype transitions*
- Surface: `aspect-ratio: 256/180`, `--fill-control`, radius 6. Grid 1px `--line`; reference diagonal 1px dashed (`3 4`) `--fg-faint`; tangents 1px `--fg-subtle`; curve 2px `--fg`, round caps.
- Handles: 24×24 hit target, a 10×10 ring 1.5px `--fg-muted` on `--surface-1`; hover/focus/drag = filled `--fg`; `cursor: grab` / `grabbing`; arrows ±0.01, Shift ±0.1, Escape cancels.
- Spring: SVG 256×140, rest line dashed `--line-strong`, curve 2px `--fg-3`; Simple/Advanced SegmentedControl; per-mode value cache (DialKit). Numeric params are ScrubSlider rows.
- The curve preview is **static**: no playing ball or looping preview animation. A "Preview" button can play the motion once on the canvas selection.

**XY pad** — *optional (e.g. shadow offset, gradient center)*
- Square, `--fill-control`, radius 6, `cursor: crosshair`, inner plane inset 8, center cross 1px `--line`, point 10×10 `--fg` with a 1px `--bg-0` ring; dragging adds `box-shadow: 0 0 0 4px var(--fill-track-active)`. A Fields row with X and Y below it. Keys and Shift-axis-lock as in DialKit.

**Buttons** — *adjusts §9 Button / IconButton*
- In-panel buttons: `--row-h`, `padding: 0 10px`, 12/500, `--fg-2` on `--fill-control`, radius 6; hover `--fill-hover` + `--fg`; `:active` `--fill-active`. **No press scale** (DialKit and F don't use one either).
- Small inline icon buttons (reset, lock, more): 20×20, `padding: 2`, radius 4, `--fg-subtle` → `--fg` + `--fill-hover` on hover or focus-visible (F).
- IconButton stays 28×28, but its radius changes from 999 to **6** inside panels (rows are rounded rectangles; circles stay for the floating tool pill only).

**Tooltip / help** — *refines §9 Tooltip*
- Keep native-free tooltips: delay 500ms on the first one, then **0ms while moving between triggers** (skip-delay window 300ms); `padding: 4px 8px`, radius 6, 12/500 `--fg-2` on `--surface-2`, 1px `--line`, `max-width: 240`.
- Adopt F's **"hold H for help"** idea as optional: while H is held, the hovered control shows its description. **Don't dim the rest of the panel**: an outline on the target and the bubble are enough.

**Lists (presets, versions, layers)** — keep CardRow / Tree. Adopt DialKit's trailing delete that appears at opacity 0 → visible on row hover/focus-within (instant). Versions: reorder by drag with an **insertion line** (2px `--fg`), not sliding rows.

**Kbd chip** — unchanged (already matches DialKit's shortcut pill: 11/500, radius 4).

### c.3 What we deliberately don't take
- The panel collapsing into a 42px circle, glass blur on docked panels, and the 14px panel radius (our panels are docked; §6 stays).
- The rubber band, springs, appshot "fly into the panel", the version gallery hover lift, and the scroll-state gradient fades.
- `font-weight: 600` section titles and 15px panel titles (too loud next to the canvas).
- Geist Mono via Google Fonts (if we use it at all, self-host it).

---

## (d) Motion to remove from the current `DESIGN.md` (to meet "minimal")

Rule replacing §1 principle 5: **"Instant by default. Animate only to explain a change you would otherwise miss: one property, ≤120ms, no scale, no blur, no springs. Exits are instant."**

| `DESIGN.md` item | Today | Change |
|---|---|---|
| §7 Popover/menu enter | 200ms, opacity + **scale 0.97→1**, custom curve | **opacity only, 100ms `ease-out`**; keep `transform-origin` positioning (anchor to trigger) but no scale |
| §7 Popover/menu exit | 100–120ms `ease-in` | **instant** |
| §7 Tooltip enter | 160ms opacity + **220ms scale 0.6→1** | **instant**, or opacity 80ms; no scale |
| §7 Tooltip exit | 100–120ms | **instant** |
| §7 Hover color/background | 150ms `ease` | **≤100ms** `ease-out` on `background-color`/`color` only, or instant. Never on `transform`. |
| §7/§8 Press | 150ms, **`scale: 0.96`** | **remove**; pressed state = `--fill-active` |
| §7 Icon/label swap | 260ms, **opacity + scale 0.5 + blur(3px)** | **instant swap**; keep the shared-grid-cell technique (principle 6) so widths don't jump |
| §7 Segmented thumb | **240ms sliding thumb** | **remove**; the selected option gets `--fill-selected` instantly |
| §7 Dialog in/out | 220ms **scale 0.96→1** / 150ms, backdrop fade | **opacity only 120ms in, instant out**; backdrop appears instantly |
| §7 Status pulse | **1.6s infinite loop** | **remove**: connecting = hollow 8px ring (1.5px `--fg-subtle`), connected = solid `--fg` dot, stopped = solid `--fg-subtle` dot. Shape carries state; nothing loops. |
| §7 Progress ring | 200ms linear `stroke-dashoffset` | keep (it reports real progress) |
| §6.1 Grain | **animated** ~20×/s jump loop | **static grain** (no keyframes); keep the settings toggle (default **off**) |
| §9 SegmentedControl text | "slides between options (240ms)" | delete that sentence |
| §9 Menu | "Opens from its trigger with the popover motion" | → "anchored to its trigger; fades in 100ms" |
| §9 Tooltip | "Grows from its trigger" | → "anchored to its trigger" |
| §9 IconButton / Button | "press scale 0.96" | delete |
| §13 Do/Don't | "Use … motion for state", "Grow popovers from their trigger", "Make exits faster than entrances" | → "Use lightness, weight and icon shape for state", "Anchor popovers to their trigger", "Exits are instant" |
| §12 tokens | `--ease-out-soft`, `--ease-swap`, `--ease-in-out-cubic`, `--dur-enter: 200ms`, `--dur-exit: 120ms`, `--dur-swap: 260ms`, `--dur-thumb: 240ms`, `--dur-fast: 150ms` | **replace with** `--dur-hover: 100ms; --dur-fade: 100ms; --ease: ease-out;` |
| §7 Reduced motion | "drop scale/blur, keep opacity ≤100ms…" | → "`prefers-reduced-motion: reduce` sets `--dur-hover` and `--dur-fade` to `0ms`" |

### Motion from DialKit/Scaena that we must not import
| Source motion | Replace with |
|---|---|
| Slider click-to-value spring (stiffness 300, damping 25, mass .8) | jump to the value |
| Slider rubber band past the ends (≤8px, spring back `.35/.15`) | clamp; no stretch |
| Handle scaleX .25→1 / scaleY .75 springs; opacity tween .15 | show/hide instantly |
| Hash-mark fade 200ms; fill color 150ms | instant (or the 100ms color token) |
| Folder height 0↔auto spring `.35/.1`; chevron rotate spring | instant; icon swap |
| Panel collapse to a 42px circle (size/radius morph, spring `.15/.3`); icon swap scale .8 | not used (docked panels) |
| Select popup spring in (y ±8, scale .95); chevron rotate | opacity 100ms; icon swap |
| Color/image popover keyframe (translateY 3px, scale .98, 160ms) | opacity 100ms |
| Swatch hover `scale(1.08)` | hover ring `--line-strong` |
| Segmented pill `left/width 200ms` | static selected fill |
| Text area autosize height 180ms | instant resize |
| XY pad point halo `box-shadow .15s` | instant halo |
| F: reset icon in/out spring (rotate −180°, scale .6, overshoot `linear()` .453s) | `visibility` toggle |
| F: hint bubble scale .9→1 + dim hole slide 150ms; panel dim | instant bubble; no dim |
| F: conditional controls "slide in and out" (scale .92, opacity) | instant show/hide (reserve no space) |
| F: anchor highlight slides to the pick | static fill |
| F: version rows slide aside while dragging | insertion line |
| F: sticky header gradient fade `opacity .15s` | static 1px divider |
| U/F: version gallery spring hover lift, appshot fly-in, timeline flag `top .12s` | not used |

---

## Licensing summary
- **DialKit (MIT):** we may copy CSS rules and logic (slider gesture, keyboard maps, dropdown keyboard, numeric rounding) verbatim with attribution. Add "Interaction patterns and some control logic adapted from DialKit by Josh Puckett (MIT)" to `DESIGN.md` §14 and keep the MIT notice in any file that copies code.
- **Scaena / darkroom's fork (no license found):** re-implement the ideas (fields row, anchor grid, per-channel color fields, reset-when-changed, accordion, dashed nested dividers, pointer vs keyboard focus, hold-H help) in our own CSS and code. Don't copy their minified CSS or JS. Credit as inspiration: "Ideas from darkroom.engineering's DialKit fork demo."
