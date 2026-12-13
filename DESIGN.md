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
- **ring**: The 1px edge of raised surfaces, white at 10%.
  - Use: through `shadow-ring` / `shadow-popover`, never as a solid border.
- **focus**: Keyboard focus outline, 2px (7.6:1 on surface).
  - Use: `:focus-visible` on every control.
- **accent**: Selection only (6.3:1 on surface).
  - Use: the picked element's outline, selection ring, active marker, the caret, comment outlines
    and number chips, and the one `Button variant="accent"` (Send to Claude).
  - Avoid: any other fill under white text (3.0:1). Use `accent-solid`. Send to Claude is the
    user's deliberate exception (comments variant 10, 2026-12-13).
- **accent-faint**: Hover outline while picking.
  - Use: the element under the pointer before it is picked.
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

## Shape and space

- **radius**: `rounded.none` (0). Nothing in the editor chrome is rounded. Canvas objects keep their own.
- **space-***: Scootch's scale. Gaps between controls 4, inside sections 12, section padding 12.
- **size-control-s / -m / control**: 24 (small icon buttons), 28 (rows, icon buttons), 32 (inputs, buttons).
  Hit areas reach 40px on desktop and 44px on touch through a `::before`, never by growing the control.
- **size-tool**: Canvas toolbar tools (40). **size-code-line**: One line of `text-code`; code rows, the caret band and the InlineRuler step by it.
- **size-icon**: 14px lucide icons at lucide's default stroke 2 (1.17px on screen), round caps.
  Icons lucide lacks live in `packages/ui/src/icons.ts`, drawn to the same rules (24 grid, stroke 2):
  `RulerNeedle` is the CssRuleBlock switch that makes numbers draggable.
- **size-label**: Label column in two-column rows.
- **z-raised / z-toolbar / z-menu / z-toast**: The only z-index steps (1, 10, 100, 400). A toast sits over menus and the dialog backdrop on purpose: it reports what just happened. Dialogs and popovers use the browser top layer and need none. Inside a component, prefer `isolation: isolate` over a new number.
- **size-block**: CssRuleBlock width. **size-block-head**: its blue header height. **size-panel**: files panel default width.

## Depth

Raised surfaces separate from what's behind them with a 1px `ring`, plus layered black shadows.
Separators inside a surface use `border`. No glass, no blur.

- **shadow-ring**: Edge only (cards on a panel).
- **shadow-popover**: Menus, tooltips, toasts.
- **shadow-panel**: The popup and docked panels.

## Motion

Minimal. Hover and colour changes fade over `dur-micro`; a popup or the picker outline fades in over
`dur-fast`; state changes (pressed, selected, checked) are instant. Everything uses `ease-out`,
except something already on screen that travels to a new place (objects re-flowed or arranged by
Claude, toasts making room for each other): it moves over `dur-move` on `ease-move`, so the eye can
follow it. Nothing started from the keyboard animates. Under `prefers-reduced-motion` all three
durations are 0.

## Components

The system is `packages/ui/src/components` (exported from `@canvas/ui`). Each component has a
`*.meta.ts` next to it saying when not to use it and its limits. Product code (`apps/canvas`) builds
from these and the roles above; it does not restyle them.

Picking (Phase 4) is built from three of them, drawn by the canvas in screen space over the object:
`PickOutline` (the hover box in `accent-faint`, dashed for a deep pick, and the picked outline in
`accent`, with an `accent-solid` Tag naming the element and its size), `Funnel` (the dotted join to
the block), and `CssRuleBlock` (the element's rules as file lines; `at` shows a rule's `@media`,
`others` says "also styles N others", `readOnly` when its own rule can't be written). Every rule from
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
