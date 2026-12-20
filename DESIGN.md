---
version: alpha
name: Canvas Studio
description: >-
  Editor chrome for an infinite code canvas. Modelled on scootch's design system (saniaio/scootch,
  MIT), made dark-only and square. The only colour is the selection blue; everything else is grey.
colors:
  # Primitives: scale names, no meaning. Components never use these directly.
  grey-0: "#020202"
  grey-50: "#0a0a0a"
  grey-100: "#121212"
  grey-150: "#171717"
  grey-175: "#1e1e1e"
  grey-200: "#292929"
  grey-250: "#303030"
  grey-300: "#393939"
  grey-400: "#464646"
  grey-500: "#595959"
  grey-600: "#878787"
  grey-700: "#a5a5a5"
  grey-900: "#dcdcdc"
  grey-750: "#8f8f8f"
  grey-800: "#d4d4d4"
  white: "#ffffff"
  blue-500: "#0d99ff"
  blue-600: "#0077ca"
  red-400: "#f87171"
  red-600: "#d94a33"
  green-300: "#86efac"
  amber-400: "#fbbf24"
  violet-400: "#b083ff"
  # Roles
  surface-base: "{colors.grey-0}"
  surface-canvas: "{colors.grey-50}"
  surface: "{colors.grey-100}"
  surface-raised: "{colors.grey-150}"
  fill-control: "{colors.grey-200}"
  fill-hover: "{colors.grey-250}"
  fill-active: "{colors.grey-300}"
  content-primary: "{colors.grey-900}"
  content-secondary: "{colors.grey-700}"
  content-tertiary: "{colors.grey-600}"
  content-disabled: "{colors.grey-500}"
  content-on-accent: "{colors.white}"
  content-on-accent-muted: "rgb(255 255 255 / 0.85)"
  border: "{colors.grey-250}"
  border-strong: "{colors.grey-400}"
  well: "{colors.grey-175}"
  line: "oklch(0.4 0 0)"
  ring: "rgb(255 255 255 / 0.1)"
  focus: "{colors.grey-700}"
  accent: "{colors.blue-500}"
  accent-faint: "rgb(13 153 255 / 0.5)"
  accent-tint: "rgb(13 153 255 / 0.1)"
  accent-solid: "{colors.blue-600}"
  danger: "{colors.red-400}"
  success: "{colors.green-300}"
  warning: "{colors.amber-400}"
  code-property: "{colors.grey-700}"
  code-value: "{colors.grey-900}"
  code-punctuation: "{colors.grey-600}"
  code-token: "{colors.violet-400}"
  box-margin: "rgb(246 178 107 / 0.45)"
  box-padding: "rgb(147 196 125 / 0.45)"
  box-gap: "rgb(236 94 170 / 0.45)"
  guide: "{colors.red-600}"
  measure: "{colors.red-400}"
  content-on-measure: "{colors.grey-0}"
  text-selection: "rgb(255 255 255 / 0.24)"
  backdrop: "rgb(0 0 0 / 0.55)"
  shade: "rgb(0 0 0 / 0.4)"
  scrollbar-thumb: "rgb(255 255 255 / 0.2)"
  checker-a: "{colors.grey-750}"
  checker-b: "{colors.grey-800}"
fonts:
  sans: '"Inter Variable", Inter, system-ui, -apple-system, "Segoe UI", sans-serif'
  mono: 'ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace'
typography:
  text-title: { fontFamily: sans, fontSize: 14px, fontWeight: 600, lineHeight: 20px }
  text-body: { fontFamily: sans, fontSize: 13px, fontWeight: 500, lineHeight: 18px }
  text-label: { fontFamily: sans, fontSize: 12px, fontWeight: 500, lineHeight: 16px }
  text-xs: { fontFamily: sans, fontSize: 11px, fontWeight: 500, lineHeight: 14px }
  text-code: { fontFamily: mono, fontSize: 12px, fontWeight: 400, lineHeight: 18px }
  text-tag: { fontFamily: mono, fontSize: 11px, fontWeight: 400, lineHeight: 14px }
rounded:
  none: 0px
spacing:
  space-0: 0px
  space-2: 2px
  space-4: 4px
  space-6: 6px
  space-8: 8px
  space-12: 12px
  space-16: 16px
  space-20: 20px
  space-24: 24px
  space-32: 32px
  space-40: 40px
  space-48: 48px
  space-64: 64px
sizes:
  size-control-s: 24px
  size-control-m: 28px
  size-control: 32px
  size-icon: 14px
  size-tool: 40px
  size-code-line: 18px
  size-label: 64px
  size-block: 380px
  size-block-head: 26px
  size-panel: 440px
shadows:
  shadow-ring: "0 0 0 1px {colors.ring}"
  shadow-popover: "0 8px 24px rgb(0 0 0 / 0.4), 0 2px 6px rgb(0 0 0 / 0.3), 0 0 0 1px {colors.ring}"
  shadow-panel: "0 24px 64px rgb(0 0 0 / 0.5), 0 8px 20px rgb(0 0 0 / 0.35), 0 2px 4px rgb(0 0 0 / 0.3), 0 0 0 1px {colors.ring}"
motion:
  dur-micro: 120ms
  dur-fast: 160ms
  ease-out: "cubic-bezier(0.22, 1, 0.36, 1)"
  dur-move: 240ms
  ease-move: "cubic-bezier(0.77, 0, 0.175, 1)"
layers:
  z-raised: 1
  z-toolbar: 10
  z-menu: 100
  z-toast: 400
---

# Canvas Studio design system

Dark, square, quiet. Built from scootch's tokens (spacing scale, control heights, sans + mono type,
grey mixes, rings instead of borders, short ease-out motion) with three changes: dark only, every
corner radius is 0, and the accent is the canvas selection blue `#0D99FF`.

`scripts/ds-theme.ts` turns the front matter into `packages/ui/src/theme.css` (generated, never edit
by hand). Add a token here, then run `node scripts/ds-theme.ts`.

## Colour

Components use roles only. Primitives exist so roles can point at them. Every role says what it is
for (Use); an Avoid line names the mistake and what to use instead.

- **surface-base**: Behind everything.
  - Use: the page background under the canvas and panels.
- **surface-canvas**: The infinite canvas.
  - Use: the canvas viewport only.
- **surface**: Panels and the CSS popup.
  - Use: CssRuleBlock, docked panels, dialogs.
- **surface-raised**: Things that float over a panel or the canvas.
  - Use: menus, tooltips, toasts, the InlineRuler box; always with `shadow-popover` or `shadow-ring`.
- **fill-control / fill-hover / fill-active**: Control fills at rest, hovered, and pressed or selected.
  - Use: buttons, rows, fields, segmented options, a focused scrub number.
- **content-primary**: Text you read and values (13.7:1 on `surface`).
  - Use: body text, field values, selectors.
- **content-secondary**: Secondary text (7.6:1).
  - Use: control labels at rest, CSS property names.
- **content-tertiary**: Labels, icons, metadata (5.2:1).
  - Use: section headings, line numbers, file names, hints.
- **content-disabled**: Disabled text (2.7:1, exempt).
  - Use: disabled controls only, instead of lowering opacity.
  - Avoid: anything still readable as content; it fails contrast. Use `content-tertiary`.
- **content-on-accent**: Text and icons on `accent-solid` (4.7:1).
  - Use: the element tag, the CssRuleBlock header file name, the ruler's value pill.
- **content-on-accent-muted**: A quieter mark on `accent-solid` (3.9:1, icons only).
  - Use: an unpressed icon button in the CssRuleBlock header.
  - Avoid: text; it misses 4.5:1. Use `content-on-accent`.
- **border**: Separators inside a surface.
  - Use: between sections, under a header.
- **border-strong**: Input outlines and dividers that must stay visible (2:1, pair with a fill).
  - Use: text field outlines, the code box outline.
- **well**: A sunken area inside a raised card.
  - Use: the When / Note block of a Skill flow step.
- **line**: Connector and tree lines (one token, see Depth).
  - Use: the Skill flow wires, ports and branch bars.
- **ring**: The 1px edge of raised surfaces, white at 10%.
  - Use: through `shadow-ring` / `shadow-popover`, never as a solid border.
- **focus**: Keyboard focus outline, 2px (7.6:1 on surface).
  - Use: `:focus-visible` on every control.
- **accent**: Selection only (6.3:1 on surface).
  - Use: the picked element's outline, selection ring, active marker, the caret, comment outlines
    and number chips, the full-screen bar's Comment icon and its 4px top line while commenting is
    on, the outlines that flash around links between screens (dashed when the design is missing), and the one `Button variant="accent"` (Send to Claude).
  - The full-screen bar's other open or shown parts (a tab, the width menu) use the same top line in
    `content-primary`, never blue (user's choice, 2026-12-20).
  - Avoid: any other fill under white text (3.0:1). Use `accent-solid`. Send to Claude is the
    user's deliberate exception (comments variant 10, 2026-12-13).
- **accent-faint**: Hover outline while picking.
  - Use: the element under the pointer before it is picked, and the x-ray outlines (X).
- **accent-tint**: A 10% blue wash.
  - Use: the caret line's band in CssRuleBlock.
  - Avoid: the only cue for a state; it is too faint to see alone. Pair it with an `accent` edge.
- **accent-solid**: Filled accent under white.
  - Use: the element tag, the CssRuleBlock header, the ruler's pill and needle.
- **danger / success / warning**: Errors, saved, needs attention.
  - Use: always with an icon or words, never colour alone.
- **code-property / code-value / code-punctuation / code-token**: CSS in the popup.
  - Use: the same colours in every mode (typing, read-only, scrubbing). `code-token` marks `var(--…)`.
- **box-margin / box-padding / box-gap**: Spacing bands drawn over the picked element.
  - Use: the canvas overlay only (scootch's colours).
- **guide**: Ruler guides (Shift+R), Figma's guide red (5.4:1 under `content-on-accent`).
  - Use: the guide line, after align-ui: solid when locked (clicked, so it keeps measuring), dashed at 55% when loose, full while pointed at or dragged, 2px when pinned, 3px end handles when selected. Also its mark and value chip on the ruler, the live guide's chip (value, what it snapped to), and the spacing lint's on-scale wash (18%).
  - Avoid: anything that isn't a ruler guide or on-scale spacing; it is not a second accent or an error colour.
- **measure**: Measurements and snap lines, align-ui's measuring red, kept apart from the selection blue so a distance never reads as a selection.
  - Use: distance lines with their end caps, dashed extension stubs, the dotted edges of the element being measured, snap lines while dragging, the fill of a distance's value chip, and off-scale spacing in the spacing lint (16% wash, hatched at 60%, its fix on a chip).
  - Avoid: outlines of anything selected or picked; those stay `accent`.
- **content-on-measure**: Text on a `measure` chip (7.9:1); white on `measure` is too faint.
  - Use: the value in a measurement or spacing-lint chip only.
- **text-selection**: Selected text in editor inputs.
  - Use: `::selection` in fields and the code editor.
- **backdrop**: Scrim behind a dialog.
  - Use: the dialog backdrop only.
- **shade**: Black at 40%, darkens what's behind it.
  - Use: the part of an InlineRuler past the value's range.
  - Avoid: a modal scrim. Use `backdrop`.
- **scrollbar-thumb**: Thin scrollbars inside small scrollers.
  - Use: `scrollbar-color` in the code block and menus; the page scrollbar stays native.
- **checker-a / checker-b**: The transparency checkerboard.
  - Use: behind colour swatches and alpha tracks only.

## Type

One sans (Inter) for UI and one mono for code and element names. Weight carries hierarchy, never a
second family. Numbers that change use `font-variant-numeric: tabular-nums` (`.num`).

- **text-title**: Dialog and panel titles. One per surface.
- **text-body**: Default UI text, menu items, toasts.
- **text-label**: Section headings, field labels, buttons.
- **text-xs**: Hints, counts, captions.
- **text-code**: CSS lines in the popup and code views.
- **text-tag**: Element tags (`h1.title`), selectors, sizes on the canvas.

**Copy**

- **Panels, popovers and pickers carry no helper copy.** No explanatory sub-line under a panel header,
  no hint beside a section title, no key-hint footer, no "Saved to…" line, no context line at the top of a
  picker restating where the choice goes ("After building · at the end"). An empty state is only its action ("Add step").
  A label stays only when the UI is ambiguous without it.
  Why: every extra line costs attention, and the structure should explain itself.
  <!-- 2026-12-14: "remove all the texts that are not needed only keep whats absolutely necessary"; then "remove this text" on the skill picker's context line -->

## Shape and space

- **radius**: `rounded.none` (0). Nothing in the editor chrome is rounded. Canvas objects keep their own.
  That covers swatches, slider thumbs, checkboxes, chart handles and markers: all square. Icon strokes use
  square caps wherever an icon is drawn for a square surface.
  <!-- 2026-12-17: "im choosing halftones , squares make the next designs based on the design taste" -->
- **Texture and data marks are halftone: 2px dots on a 4px grid**
  (`radial-gradient(circle, currentColor 0 1px, transparent 1.2px)` at `background-size: 4px 4px`).
  Use it for chart areas and bands, slider tracks and research ranges, and any "fixed / not editable" mark
  (a 12×12 halftone square). Never draw these as solid fills, gradients or hatching.
  Why: the user chose the dot language of the Dot bands chart (object-206) as the Studio's texture.
  <!-- 2026-12-17: "im choosing halftones , squares" -->
- **Swatches in a palette strip sit 4px apart, each its own square. Never joined into one bar,
  never split by 1px seams.**
  Why: joined strips gave uneven 1px seams at fractional display scales, and the user dropped the idea.
  <!-- 2026-12-17: "drop the join idea of joining the palette strip revert back to the gaps" -->
- **space-***: Scootch's scale. Gaps between controls 4, inside sections 12, section padding 12.
- **size-control-s / -m / control**: 24 (small icon buttons), 28 (rows, icon buttons), 32 (inputs, buttons).
  Hit areas reach 40px on desktop and 44px on touch through a `::before`, never by growing the control.
- **size-tool**: Canvas toolbar tools (40). **size-code-line**: One line of `text-code`; code rows, the caret band and the InlineRuler step by it.
- **size-icon**: 14px lucide icons at lucide's default stroke 2 (1.17px on screen), round caps.
  Icons lucide lacks live in `packages/ui/src/icons.ts`, drawn to the same rules (24 grid, stroke 2):
  `RulerNeedle` is the CssRuleBlock switch that makes numbers draggable.
- **size-label**: Label column in two-column rows, for forms whose labels run longer than one word.
  One-word labels (When, If, Note) never get a column: they sit inline before their text.
  Why: a fixed column leaves empty space wherever the label is shorter than the column.
  <!-- 2026-12-14: "this weird gap on left fix it" (the "If" column in the Skill flow) -->
- **z-raised / z-toolbar / z-menu / z-toast**: The only z-index steps (1, 10, 100, 400). A toast sits over menus and the dialog backdrop on purpose: it reports what just happened. Dialogs and popovers use the browser top layer and need none. Inside a component, prefer `isolation: isolate` over a new number.
- **size-block**: CssRuleBlock width. **size-block-head**: its blue header height. **size-panel**: files panel default width.

**Measuring and balance**

- **Every UI build is measured with `/alignment` at 2x before it is shown.** Paddings, gaps and margins
  stay on the 4px scale. The only exception is the 2px icon-side offset.
  Why: gaps and proportions that are eyeballed come out uneven.
  <!-- 2026-12-14: "look at the propotions and gaps u havent used /alignment properly anywhere" -->
- **Every nested control (a pill inside a track, a thumb inside a switch, an option inside a
  segmented control) picks its inset per Windows display scale, so every length lands on whole device
  pixels and the leftover splits evenly top and bottom. Never a single px inset for all scales, never a
  padding nudge on the label.** `Switch`, `Segmented`, the canvas tool button and the anchor grid in
  `packages/ui/src/components/controls.module.css`, and the Slider's edit box in `slider.module.css`,
  are the reference implementations; copy them, don't reinvent:
  `.segmented { --b: 2px; padding: var(--b); gap: var(--b); height: 28px }`, then
  `@media (resolution: 1.25dppx) { --b: 1.6px }` (2 + 31 + 2 device px) and
  `@media (resolution: 1.75dppx) { --b: calc(3px / 1.75) }` (3 + 43 + 3). The option fills the rest of
  the fixed track height and centres its label with `display: grid; place-items: center`.
  In Inter Variable that is even at every scale with nothing else. A per-scale label shift
  (`padding-top: calc(2px / 1.75)` at 175%) is only for a surface rendering a fallback font, such as a
  canvas object that doesn't load Inter Variable, and only at the scale where the screenshot shows it off.
  Centre a floating bar with `margin-inline: auto`, not `translate: -50%`: half of an odd width lands on
  half a device pixel and blurs every edge inside it.
  Prove it in pixels at 125% (most Windows laptops) and 175%: screenshot, count the rows of track above
  and below the pill and of empty pill above and below the letters. They must match. Font-metric maths is
  not proof, and a 100% screenshot taken on a 125% screen is resampled and can't be measured.
  Why: an optical issue. The top looked wider than the bottom.
  What went wrong first: the label was nudged with bottom padding (2px, then 1px), then trimmed with
  `text-box`. Neither touched the real fault: at 125% the 2px inset is 2.5 device px, so the pill itself
  sat 3 device px from the top of the track and 2 from the bottom. The per-scale inset fixed it, and the
  user confirmed it: "finally its correct".
  <!-- 2026-12-14: "the top feels more wide then bottom this maybe a optical alingment issue fix it"; then "the switcher is still not proportional top and bottom dude its worse improve this"; then "use /emil-ui-polish and /alignment on this fix it optically"; then, pointing at the Switch, "how did u set this up for it to be top and bottom perfectly proportional"; then "apply the same fix to the design system segmented finally its correct" -->
- **Controls that sit side by side in one row share one height and one surface.** An icon button next
  to the 28px segmented control is 28×28 with the same `fill-control`.
  Why: mismatched neighbours make a row look misaligned even when it is centred.
  A close button only takes `fill-control` when filled controls sit beside it; a close standing alone in
  a panel header is a bare icon (see Components).
  <!-- 2026-12-14: "why not same size" (close button beside Edit / Last build) -->
- **Paired actions (Back/Next, Previous/Next, Cancel/Confirm) always get the same treatment, never one
  ghost beside one filled.** In a wizard footer both are ghost: transparent, `content-secondary`, and
  `fill-hover` with `content-primary` on hover. A dialog may still give its one primary action the fill.
  Why: the pair has equal standing, so different weights suggest a hierarchy that isn't there.
  <!-- 2026-12-16: "the back being ghose and next not being ghost is werid both are equal" (c44); 2026-12-17: "make back and next ghost buttons" (c46) -->
- **A panel's header, body and footer share one inset (16px each side), and the last glyph on each edge
  sits on it optically.** Pull a trailing icon (the close ✕, a Next chevron) with a negative margin equal
  to the empty space inside the icon, so the visible strokes line up. Never align the button boxes instead.
  Why: the eye sees strokes, not boxes, so aligned boxes still look ragged.
  <!-- 2026-12-16: "alignment issues are still there" with guides showing the ✕ and the Next chevron off one edge (c44) -->
- **Nothing in a panel moves or resizes when its content changes** (stepping a wizard, switching tabs, a
  different number of findings). Reserve the tallest state's height so the footer stays put. Buttons keep
  one size in every state, and only colour changes. Paired buttons share a `min-width` (64px for
  Back/Next), never a fixed `width`, so a longer translated label can grow instead of clipping.
  `/alignment` checks include stepping through every state.
  Why: a control that moves between clicks gets misclicked and looks unfinished.
  <!-- 2026-12-17: "why are they changing heights based on the contetnts due to this the back and next are changing size are not consistent" (c46) -->
- **A hierarchy is shown by one device only: indentation or gap size, never both.** When indentation
  shows nesting, every vertical gap is the same: sibling to sibling, parent to first child, last child
  to the next item (12px in the Skill flow).
  Why: mixing both reads as unequal and confusing.
  <!-- 2026-12-14: "keep one thing if u are deciding branches thorugh gap keep gaps if u are deciding through indentation keep that dont mix both" -->

## Depth

Raised surfaces separate from what's behind them with a 1px `ring`, plus layered black shadows.
Separators inside a surface use `border`. No glass, no blur.

- **shadow-ring**: Edge only (cards on a panel).
- **shadow-popover**: Menus, tooltips, toasts.
- **shadow-panel**: The popup and docked panels.

- **Connector and tree lines are hairlines** (1px, 0.5px on 2x screens) in one line token. They run all
  the way into the element they join, with no stubs, gaps or overshoot.
  Why: lines that stop short or sit heavy look cheap and unfinished.
  <!-- 2026-12-14: "the lines look shit and feel so cheap improve their quality" -->
- **"Floating" means a gap, not a box.** A floating element (a picker, a popover's content) sits close
  to what it belongs to, separated only by space. No backing card behind it, and no white or light
  background on its elements.
  Why: an added box reads as a container and breaks the float the user asked for.
  <!-- 2026-12-16: "what part of make it floating u dident get why u added a box behind it?"; "flaoting means gap bw the picker and other elements dude"; "remove the white background my guy on elements and even if its floating keep it closer" -->
- **Controls inside a strip are sized to the strip and sit inside it.** A slider thumb is the strip's
  height and never overflows it. No dark ring or shadow border around thumbs.
  Why (inferred): an overflowing, ringed thumb looks pasted on top of the strip instead of part of it.
  <!-- 2026-12-16: "instead of these slider overflowing out make them the same size as their strips so they fit perfectly inside"; "this black shadow border around them remove it" -->

## Motion

Minimal. Hover and colour changes fade over `dur-micro`; a popup or the picker outline fades in over
`dur-fast`; state changes (pressed, selected, checked) are instant. Everything uses `ease-out`,
except something already on screen that travels to a new place (objects re-flowed or arranged by
Claude, toasts making room for each other): it moves over `dur-move` on `ease-move`, so the eye can
follow it. Nothing started from the keyboard animates. Under `prefers-reduced-motion` all three
durations are 0.

## Components

The system is `packages/ui/src/components` (exported from `@canvas/ui`). Each component has a
`*.meta.ts` next to it saying when not to use it and its limits.

- **A colour swatch copies its value when clicked, with no copy button. In a strip that opens on
  select, only a click on the swatch that is already open copies; the first click just opens it.
  "Copied" never shows on the swatch itself.**
  Why (inferred): a separate copy button is extra chrome, and copying on the opening click copies by accident.
  <!-- 2026-12-16: "remove copy instead of it when we click palette color it copies"; "dont show copied there place it somewhere else"; "even if i click the close strip its copying it must only copy when i press a open strip" -->

- **Editable text never gets a fill on hover or focus.** This covers inline fields, conditions, notes
  and code lines. At rest it is `content-secondary`; on hover it goes to `content-primary`; while editing
  it stays `content-primary` with the caret. Placeholders are `content-tertiary`.
  Why: a fill turns quiet text into a box and makes the panel busy. Lighter text is enough to say "editable".
  <!-- 2026-12-14: "instead of highlighting full only make the text lighter and greyed out before" -->

- **Each status or count appears once in a view.** When a panel header shows the error and warning
  totals, no badge, body line or footer repeats them; the entry button's badge hides while its panel is
  open; each finding carries its own icon instead of a separate "2 errors" line.
  Why: repetition is noise and makes people wonder whether the numbers differ.
  <!-- 2026-12-16: "even the errors are shown multipe times besides the design system and below as well why need of repition" (c43) -->
- **A close (✕) standing alone in a panel header is a bare 14px icon in `content-tertiary` that turns
  `content-primary` on hover.** No fill, no box; the 28px button and its `::before` keep the 40px hit area
  and the focus ring.
  Why (inferred, not yet confirmed): a filled box makes a small dismiss control heavier than the title beside it.
  <!-- 2026-12-16: "instead of x being a full ghost button make it grey and just lighten it when hovered" (c44) -->

Product code (`apps/canvas`) builds
from these and the roles above; it does not restyle them.

Picking (Phase 4) is built from three of them, drawn by the canvas in screen space over the object:
`PickOutline` (the hover box in `accent-faint`, dashed for a deep pick, and the picked outline in
`accent`, with an `accent-solid` Tag naming the element and its size), `Funnel` (the dotted join to
the block), and `CssRuleBlock` (the element's rules as file lines; `at` shows a rule's `@media`,
`others` feeds the shared note above the edited rule, `readOnly` when its own rule can't be written). Every rule from
a `.css` file is `editable`: the editor sits on one at a time (`editIndex`), and a click or Enter on
another moves it there (`onEditRule`). Other editable rules show only a text cursor: no hover fill and
no tooltip. Rules from `<style>` and `style=""` stay read-only. When the edited rule styles other
elements too, `onOnlyThis` adds a bar floating 8px above the block: "Also changes N other elements."
with an **Only this one** text action, greyed out until hovered (Webflow's shared-class notice). The host appends a rule
for this element alone, specific enough to win and keeping the rule's state (`input:hover` gives
`#email:hover`), and moves the editor to it. With
no rule at all, the host shows "Add rule" (a secondary `Button`) in place of the block.

Typing in the block opens `CssHintList`. It knows every property Chrome supports, with values from the
W3C grammar that Chrome accepts (`scripts/css-data-gen.ts` generates them, `scripts/css-hints-check.ts`
checks them). It also offers the object's own names (`namesFrom`: keyframes, grid areas, containers,
fonts, counters, `var(--…)`). Property rows that can't affect the picked element are dimmed and
tagged "no effect" (`noEffect`, from the runtime's element facts), and the tag's title says why.
Inherited properties are never tagged.

The kitchen sink at `http://127.0.0.1:4317/kitchen-sink/` renders every token and component.

## History

The previous monochrome system (paper-mirror and DialKit extraction) is kept for reference in
`docs/legacy/DESIGN-v1-monochrome.md`.
