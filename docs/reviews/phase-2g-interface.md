# Phase 2g interface review (align row, selection colours, presets, reset, typography overhaul, context menu, command palette)

This was a read-only review. No source was edited and nothing was committed. I ran my own Vite (`npx vite --port 5451 --strictPort` from `apps/editor`) in my own Chrome tab, then stopped it and closed the tab. No other server or tab was touched.

## Scope and coverage

**Scope:** the uncommitted work since `19dcdbe` (`git diff 19dcdbe --stat`: 45 files changed plus 15 new).

- **Properties panel:** the align and distribute row (`inspector/arrange.tsx`, `align.ts`), selection colours (`colors.tsx`), the ignore-auto-layout toggle, frame size presets and orientation (`sections.tsx`, `presets.ts`), reset per section (`reset.ts`, `packages/ui/src/components/panel.tsx`), select parent (`Inspector.tsx`), CSS sizes typed into W/H (`sections.tsx parseSize`, `fields.tsx parseText`), Shift+A wrap (`autoLayout.ts`), Ctrl-click padding, and document colours in the picker (`packages/ui/src/components/color.tsx`).
- **Text overhaul:** the Typography section, font picker, size presets, per-range styling, vertical align and paragraph spacing (`inspector/text.tsx`, `fontPicker.tsx`, `textStyle.ts`, `apps/editor/src/text/*`).
- **Canvas and commands:** the context menu, command palette, z-order, frame selection and group, flip, Alt-drag duplicate, the Hand toggle and spacing bands (`ui/ContextMenu.tsx`, `CommandPalette.tsx`, `shortcuts.ts`, `canvas/*`).

**Stack:** React 19, CSS Modules (`@layer app` and `@layer components`), the `@canvas/ui` controls, and Base UI (Combobox, Autocomplete, ContextMenu, Dialog, Select). The theme is dark-only monochrome, using the `DESIGN.md` tokens. The only hue is the canvas selection blue `#0D99FF`. A grep confirmed it appears only in `canvas/overlay.ts`, the new spacing bands included (`overlay.ts:379`).

**Specs of record:**

- `docs/plan-next.md` Step 1 (items 1–18, each with its reference).
- `docs/research/17-merged-ui-spec.md` §A to §G.
- `docs/research/18-feature-inventory.md`.
- `DESIGN.md`.
- The format of `docs/reviews/phase-2f-interface.md`.
- The user's rules: never invent controls, extremely minimal, dark only, labels on top, selection blue only on the canvas, a square toolbar, and **no layout shift**.

Every new control carries a source comment naming its reference (Penpot, open-pencil, Figma, Scootch, Excalidraw, doop or tldraw). No invented control was found.

**Boundary:**

- `better-interface` hands change reviews to `interface-review`, which is user-invoked. This review therefore covers the files the caller named, as 2f did.
- `stageshow` was used only for its eye on whether a surface reads as a real product.
- The editor shell at 320px and 200% zoom is still out of scope.
- The workbenches are read-only (an Add fill click changed nothing), so the edit flows were judged from source and are marked as such.

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | Accessible names, `aria-disabled` and reasons on the align row in 9 states (read live). Ignore-auto-layout `aria-pressed` in 4 states. The context menu (focus inside, `Canvas actions` name, disabled rows). Command palette open with Ctrl+K and Escape (focus returns to the canvas). Font picker combobox ARIA (live). Document-colour roving toolbar. The H / H Hand toggle (live). "More colors" focus, from source | 3 findings |
| Layout | The six-check audit plus layout shift across all 81 + 12 workbench states (below). The text options popover geometry. The reset-button header geometry, from source | 2 findings. The six audit checks are **Clear** |
| Writing | Every new toast, announcement, inline error, command label and empty state in the scope | 3 findings |
| Typography | New captions, group labels, the font-preview rows, Kbd, tabular `W × H` details | 1 finding |
| Colors | New text pairs against their tokens (`--fg-muted` #a3a3a3 on `--surface-1` #171717, about 7.3:1). Font-picker chevron `--fg-subtle` on the field, about 3.4:1 at rest (passes 1.4.11). The context-menu glass. Text-selection colour in panel inputs (live) | 1 finding |
| UI polish and motion | Align row (28px buttons, 2px gaps, 8px between groups), chips, the select `detail` column, the palette and menu surfaces, the Ctrl-click cue. Motion: popups fade only, and the palette has none | 2 findings. Motion is **Clear** |

## Findings

| # | Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | HIGH | Writing | `apps/editor/src/ui/inspector/sections.tsx:492`, `:498`, `:503`; `apps/editor/src/ui/inspector/align.ts:132`, shown at `:270`, `:286` | Inline W/H errors that say why but not what to do: `'Hug (fit-content) works on text and auto layout frames'`, `'Fill works inside an auto layout frame'`, `'A % size needs a parent frame on screen'`. The toast `Can’t align: placed by auto layout.` (also the reason in the button's tooltip and description) | Say the next step: "Hug works on text and auto layout frames. Add auto layout (Shift+A), or type a number." / "Fill works inside an auto layout frame. Type a number, or move the layer into one." / "A % size needs its parent frame on screen. Scroll to it, or type a number." / "Can’t align: auto layout places these layers. Select layers in one auto layout frame, or turn on Ignore auto layout." | Escalation trigger: an error that names no way to recover. The default message on the same field ("Enter a size, such as 120, 50%, fit-content or fill") already shows the right form |
| 2 | MEDIUM | Layout | `packages/ui/src/components/panel.tsx:84-104` with `panel.module.css:82-87` (`.emptyRow`) | In an empty list section, the whole header is one button with the `+` at its right end. When Reset appears (for example, after the last fill is deleted), `<ResetButton>` joins the row, the `<h2>` shrinks by 24px, and the `+` jumps 24px left, out of the trailing lane | Keep the `+` in the trailing lane in both states. Put Reset before a fixed 20px `+` slot (render the `+` outside the header button with `aria-hidden`, since the header button already carries the "Add fill" name), so only Reset appears and nothing moves | The user's no-layout-shift rule. The `+` is the target the user just used, and it moves under the pointer. Non-empty sections are fine: there, Reset is inserted to the left of fixed actions |
| 3 | MEDIUM | Accessibility | `apps/editor/src/ui/inspector/colors.tsx:180-184` | `{keys.length > FIRST && !more ? <Button variant="ghost" onClick={() => setMore(true)}>More colors</Button> : null}`. The focused button unmounts on activation, so keyboard focus falls to `<body>` | On click, move focus to the fourth row's swatch button (a ref on `ColorRow` index 3). Name the button with the count: "Show all 7 colors" | WCAG 2.4.3 focus order: a keyboard user is sent back to the top of the document. Penpot's reference button reveals rows; it doesn't drop focus |
| 4 | MEDIUM | Writing | `apps/editor/src/ui/inspector/paints.tsx:200` | `'The text has more than one colour. Press + to give it one fill.'` beside "Selection colors", "Document colors", "Select the layers that use this color" and "Color format" | "The text has more than one color. Press + to give it one fill." | One vocabulary: the UI spells it "color" everywhere else, and this string was added in 2g |
| 5 | MEDIUM | Colors | No `::selection` rule anywhere (grep). Seen live in the font picker (`fontPicker.tsx:185` selects on focus) and the padding field after Ctrl-click | Selecting text in any panel input paints the browser's default blue highlight (screenshot). The font picker and the number fields select their whole value on focus, so blue appears on almost every click in the panel | One rule in the tokens layer: `::selection { background: var(--fill-selected); color: var(--fg) }` (inside panels only, if the canvas text editor should keep its own) | The user's rule: blue only on the canvas. This pre-dates 2g, but 2g's select-on-focus fields make it constant |
| 6 | LOW | Accessibility | `apps/editor/src/ui/inspector/arrange.tsx:77` | `role="toolbar"` around 8 `IconButton`s that are all `tabIndex=0` (read live: 8 Tab stops), with no arrow-key handling | Give it roving focus (one Tab stop; arrows, Home and End move), as the document-colour toolbar in `color.tsx` already does. Or drop `role="toolbar"` and keep 8 plain buttons | APG toolbar pattern (a recommendation, not a criterion). The role promises arrow keys the row doesn't have, and adds 8 Tab stops at the top of the panel |
| 7 | LOW | Accessibility | `apps/editor/src/ui/inspector/sections.tsx:205` | `aria-pressed={allAbsolute}`: with a mixed selection (`ignore-auto-layout-mixed`), it reads "not pressed" (live) | `aria-pressed={allAbsolute ? true : p.nodes.some((n) => n.position === 'absolute') ? 'mixed' : false}` | A screen reader hears "off" when some layers are already absolute. Mixed is part of the toggle-button pattern |
| 8 | LOW | Writing | `apps/editor/src/ui/shortcuts.ts:352` | `label: 'Add auto layout (wrap the selection, or toggle on a frame)'`. It is shown verbatim in the command palette (screenshot) and the shortcuts sheet, and it also removes auto layout | "Add or remove auto layout". Move the explanation into `keywords: 'wrap toggle'` | A command name is a verb phrase, not a sentence with an aside (Figma lists "Add auto layout" and "Remove auto layout") |
| 9 | LOW | Layout | `apps/editor/src/ui/inspector/text.tsx:349-379` inside `.popover` (`inspector.module.css:139-145`) | The "Paragraph spacing / Maximum lines" `FieldsRow` keeps the panel's `1fr 1fr 28px` grid. In the 264px popover, the fields end 32px short of the Case and Decoration segmented controls above them, and the two captions sit 6px apart (screenshot `text-runs`) | Use a two-column row with no trailing lane inside the popover (`FieldsRow columns={2}`, or the variant used for the popover), so both rows share the right edge at 240px | Align to shared edges. The crowded captions are also the first to clip when translated |
| 10 | LOW | UI | `apps/editor/src/ui/inspector/inspector.module.css:125-128`; `sections.tsx` (`linked`) | After a Ctrl-click, every padding field gets `outline: 1px solid var(--focus)`. That is the focus colour, so both fields look focused, and the unfocused one keeps showing its old value (32 / 16, seen live) until commit | Mark the all-sides state with the selected fill (`background: var(--fill-selected)`) on the linked fields, not the focus colour. Have the other fields preview the typed value | Focus and "linked" must not share one cue. Today the field that will be overwritten shows a number that is about to be wrong |
| 11 | LOW | Typography | `apps/editor/src/ui/commandPalette.module.css:71` | `font: 500 11px / 1 var(--font-sans)` | `font: 500 var(--text-11) / 16px var(--font-sans)` (same as `.groupLabel` in `select.module.css` and `fontPicker.module.css`) | One type scale. It is the only raw size in the new CSS, and the only group label of the three without the 16px line |

**Clear, worth noting:**

- **No layout shift on selection change:**
  - The panel column is `220–500` in 81 of 81 inspector states.
  - The align row is at the same 8 positions in all 80 states that have a selection.
  - The first section header and its Select parent button are at the same spot in 80 of 80 states. Select parent stays visible and dimmed at the top level, with its reason.
  - In the shell, both side columns are identical in 12 of 12 states, and the toolbar's 7 buttons are identical in all 9 states that render it.
- **2f findings fixed:**
  - #5: the flyout no longer overlaps Rectangle. There are 0 toolbar overlaps.
  - #13: long names now carry `title`. `wc-name-200` was measured at 1130/211px with `title` set.
- **Align row:** its edges match the section content edges, at 232 and 488. An unavailable button stays focusable with `aria-disabled` and its reason in the description (`align-locked`, `distribute-three`). The toast reasons for "select three or more layers" and "locked" name their fix.
- **Font picker:** it is a real combobox, with `aria-expanded` and `aria-activedescendant`, the `Font` label above, and "In this file" and "Default" groups. Rows are 28px, each set in its own face, with 0 clipped rows. The typed-name path has an inline error that names its fix.
- **Context menu (screenshot):**
  - It matches tldraw's groups with Figma's words, 19 rows in 7 groups.
  - Every key is read from the registry, so it matches the shortcuts sheet.
  - Disabled rows stay visible, as Ungroup, Select parent and Paste properties do.
  - It is 200px wide and 594px tall, with glass over the canvas. Focus moves into the menu.
- **Command palette (screenshots):**
  - Ctrl+K opens it with the field focused. Results filter live with a Kbd per row.
  - The empty state names the query.
  - Escape returns focus to the canvas.
  - There is no animation, by the frequency rule.
- **Hand toggle:** T, then H, then H returns to Text (live).
- **Document colours:** 20px chips spaced ≥24px centre to centre, so the 2.5.8 spacing exception holds. Roving focus. `aria-pressed` on the current colour.

## Verification

**Live, in my own Chrome tab.** I used tab 63110518, created by me and closed afterwards. The pre-existing tab was never touched. Vite was started from `apps/editor` with `npx vite --port 5451 --strictPort`. No lock blocked it, so no config copy was needed. It was stopped afterwards (the process listening on 5451 was killed).

**Layout audit:** each state was loaded in a hidden same-origin iframe at 1536×695, at most 10 states per JS call.

- Inspector workbench: 81 states (`/?__state=<key>#/inspector-states`, keys read from the switcher links). This includes the new `align-*`, `ignore-auto-layout-mixed`, `preset-*`, `selection-colors*`, `text-runs`, `text-vertical-align`, `wc-selection-colors-40` and `wc-align-1000-apart`.
- Shell workbench: 12 states (`/?__state=<key>#/states`, keys from the `<select>`).

| Check | Inspector (81) | Shell (12) |
| --- | --- | --- |
| Horizontal scroll on any panel scroller | 0 | 0 |
| Element wider than its panel's content box | 0 | 0 |
| Label not above its control (`label[for]` and `aria-labelledby`) | 0 | 0 |
| Section-body rows off the body's left and right content edges | 0 | 0 |
| Overlapping interactive elements | 0 | 2 states, `notice-info` and `notice-errors`: the toast's Dismiss over the focusable canvas. This is by design (an overlay), not a finding |
| Text clipped with no `title` | 0 | 0 |
| Layout shift between consecutive states (panel columns, first header, align row, toolbar) | 0px: one geometry for every state with a selection | 0px |

**Interactive checks:**

- **Typography popover** (`text-runs`): 264px, nothing outside it, nothing clipped. Finding 9 is the row-edge mismatch.
- **Size presets list** (`preset-custom-landscape`): it has grouped headings and `W × H` details.
- **Picker with Document colors** (`selection-colors`): 240×372, inside the viewport.
- **Ctrl-click on Horizontal padding** (`layout-row`): finding 10.

**Screenshots (stageshow read):**

- The Typography section (`text-styled`, `text-runs`), the font picker open, and the size presets list.
- Selection colours and the colour picker with Document colors.
- The context menu on a frame, and the command palette (empty, filtered and no match).

Everything reads as one quiet product. The only colour is on the canvas (selection and the size chip), the align row sits on the panel's edges, and the menu and palette share one surface. The weak spots are the bright-blue text selection in panel inputs (finding 5) and the popover row that stops short (finding 9).

**Not verified:**

- **Edit flows**, because the workbenches don't commit:
  - Reset appearing and running (the header shift in finding 2 is computed from the CSS).
  - Selection-colour recolouring.
  - Preset and orientation resizing, and CSS sizes in W/H.
  - Shift+A wrap, and per-range styling while typing.
- **Canvas interactions:** Alt-drag duplicate, spacing-band dragging, edge sizing, flip rendering, z-order and frame selection. There is no server, and a hidden window throttles rAF.
- **Whether the font list previews the family under a resting pointer** when it opens. Live, the row under the pointer was highlighted on open (Helvetica), but the canvas preview could not be seen in the workbench.
- **Alt+letter align keys** against browser menu access keys on Windows (for example, Alt+D).
- **Real screen-reader output** (NVDA or JAWS).
- **200% zoom and 320px reflow** of the editor shell (out of scope).

## Verdict

**Block.** One HIGH finding remains: the W/H inline errors and the "placed by auto layout" align reason name no way to recover (finding 1). It is a string-only fix.

All six domains were inspected.
