# Phase 0 review: motion and feedback

Scope: `packages/ui/src` (tokens.css, components/*) and `apps/editor/src/ui` (editor.module.css, Editor.tsx, shortcuts.ts).
Lenses: skills `animate` and `web-animation-design` (Emil Kowalski, animations.dev), `stageshow`; fixed constraints from DESIGN.md §1.5 and §7.
Method: read the source, then checked the running app (`?__state=frame-selected#/states`) with `getComputedStyle` on every element and `document.getAnimations()`.

## Verdict

**Motion: compliant. Nothing to remove.** The motion budget is met exactly. The real gaps are in **feedback**: some actions finish with no visible sign, mostly because Phase 0 has no canvas.

Runtime check (frame-selected state, fine pointer, reduced motion off):

| Element | transition / animation |
|---|---|
| `.button`, `.iconButton`, `.switchRow` | `background-color, color 100ms ease-out` |
| `.field`, `.item`, `.select` | `background-color 100ms ease-out` |
| `.toggle` and its chevron svg | `color 100ms ease-out` |
| `.toast` | `@keyframes fade` (opacity only) `var(--dur-fade)` = 100ms |
| running animations | 0 (`document.getAnimations().length === 0`) |

There are no `transform`, `scale`, `blur` transitions, springs, sliding, loops or animated layout properties anywhere in scope (grep and the computed-style scan agree). `apps/editor/src/dev/*` adds no motion.

## Constraint check

| Rule (DESIGN §7 / skill) | Where | Status |
|---|---|---|
| Hover = 100ms color/background only | controls.module.css:19-21, 86-88, 136, 259, 298-300, 355; panel.module.css:29, 39; editor.module.css:105 | Pass |
| Hover only on fine pointers (`animate` › Accessibility) | Every `:hover` sits inside `@media (hover: hover) and (pointer: fine)`: controls.module.css:64, 119, 152, 278, 309, 385; panel.module.css:45; editor.module.css:126 | Pass |
| Press feedback without scale (DESIGN: "no scale on press") | controls.module.css:23, 44, 99 (`:active` background, instant) | Pass. It replaces the skill's `scale(0.97)` and is the right call under the constraint |
| Toast/popover opacity fade 100ms, exit instant | panel.module.css:87, 113-117. The toast unmounts with no exit animation | Pass |
| Collapse instant, no rotating chevron | panel.tsx:31 swaps ChevronUp/Down; panel.module.css:57 `[hidden]{display:none}` | Pass |
| Switch thumb does not slide | controls.module.css:325-341 (`left` changes with no transition) | Pass. Nothing animates a layout property |
| Waiting state does not loop | controls.module.css:420 (static hollow ring) | Pass |
| Reduced motion sets durations to 0 | tokens.css:105-110 | Pass. `animation: fade 0ms` resolves to no visible fade |
| Animate only transform/opacity | Only opacity (toast) is animated. Color and background transitions are paint-only, cheap, and allowed | Pass |

## Findings

Ordered by impact. The first three are feedback gaps, where an action gives the user no response. The rest are small.

| # | File:line | Current | Proposed | Rule / skill |
|---|---|---|---|---|
| 1 | shortcuts.ts:54-59, 60-61, 68-70 | With the connection down, Ctrl+Z, Ctrl+Shift+Z, F and Delete return silently. Ctrl+Z with an empty history also does nothing. Keyboard users get no response at all. | When `!online`, show one info toast ("Offline. Changes resume when reconnected."). The existing dedupe in app.ts:33 already stops it from repeating. Leave Ctrl+Z on an empty history silent, as Figma does. | `animate` › "feedback for every action"; DESIGN §1 "proper interaction" |
| 2 | shortcuts.ts:54-58; Editor.tsx:104, 112 | Undo and redo succeed with no visible sign when the undone change is off screen: a frame on another page, a rename of an unselected node, a deleted page brought back. With no canvas in Phase 0, most undos are invisible. | After a successful undo or redo, show an info toast with the label the store already has (`Undid ${history.undoLabel}`). That is 100ms opacity in, auto-dismissed, and inside the motion budget. Capture the label before `run`, because the label changes once the undo applies. | Feedback; `animate` › "preventing a jarring change" (a silent state jump) |
| 3 | fields.tsx:319-322 (TextField), controls.module.css:146-148 | A validation error shows as a 1px inset underline plus a `title` and a visually hidden span. Sighted users see a hairline and no message. NumberField's invalid state (fields.tsx:69, 190) also has no message. | Render the error text visibly under the field (12px `--fg-muted`, appears instantly), or keep the field and send the message to the existing error toast on a rejected commit. Keep the underline. | Feedback; nothing may change without explanation |
| 4 | Editor.tsx:131-139, 265-270, 420-426; shortcuts.ts:63-66 | Async commands (new page, new frame, delete) have no pending state. A double-click or a held F press (blocked by `!e.repeat`, but not by two quick presses) can create two frames. Over a slow local socket the button looks dead until the reply arrives. | Disable the button and set `aria-busy` while its `run` is in flight. No spinner (DESIGN: nothing loops). If a command can take more than about 400ms, add the §7 progress ring later. | Feedback; responsiveness |
| 5 | Editor.tsx:100-115 | Undo and Redo show only "Undo" when disabled because the app is offline. The disabled state gives no reason. | `title={online ? … : 'Offline'}`, as the Delete page button already does at Editor.tsx:305-309. | Feedback for disabled actions |
| 6 | panel.tsx:60-78, panel.module.css:62-74 | Toasts stack bottom-up. A new toast pushes older ones up instantly (no layout animation, which is correct). A deduped toast remounts at the end and fades again, which correctly signals a repeat. | No change. Note only: if this ever feels jumpy, the fix is to append at the top, never to animate the layout. | `animate` › "nothing jumping" (accepted; the layout change is instant by design) |
| 7 | tokens.css:98-100 | `--ease: ease-out` is used for hover. The skills prefer `ease` for hover and color changes. | Keep it. At 100ms the two curves cannot be told apart, and DESIGN §7 fixes `ease-out`. Not worth changing. | `animate` › Easing (no action) |
| 8 | tokens.css:98-110 | No `--dur-dialog` token yet. DESIGN §7 and §9.14 specify a 120ms dialog fade. There are no dialogs in Phase 0. | When the first Dialog lands, add `--dur-dialog: 120ms` with the other tokens and zero it in the reduced-motion block. Backdrop instant; the dialog fades with opacity only. | Constraint, planned ahead |
| 9 | controls.module.css:259, 267-270 | On a Segmented control, `color` transitions over 100ms while the checked `background` snaps instantly. So a click shows a split change (fill now, text 100ms later). | Either fine, or add `background-color` to the transition so both move together. Unused in Phase 0's editor. | `web-animation-design` › paired elements share timing (cosmetic) |

## Stageshow

Does not apply to Phase 0. The empty state is a working editor screen with a real button, so it should not get a faux illustration. The playground and the states workbench are dev tools. The README has no imagery. Revisit when there is a marketing page or README hero, after Phase 1 brings the canvas.
