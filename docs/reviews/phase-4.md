# Phase 4 review · CSS-first code panel

Date: 2026-12-13 · Branch `restructure/code-canvas` · Not committed. Plan: [11](../planning/11-css-first-code-panel.md).

## What was built

- **Design system** (step 0): `packages/ui` tokens, components with `.meta.ts`, the kitchen sink at `/kitchen-sink/`, and `scripts/ds-validate.ts` (every component must be rendered there).
- **Picker and inspector** (step 4):
  - Ctrl+Shift+C or the toolbar's "Pick an element" picks inside the object (`packages/runtime/src/inspect.js`).
  - The picked element is found again after an HTML reload by its path. If it's gone, the block says so.
- **CSS block** (step 5):
  - The element's rules in cascade order, overridden lines struck through, with `style=""` and `<style>` rules read-only.
  - Every rule from a `.css` file is editable; a click or Enter moves the editor to it.
  - Edits are live in about one frame, with no reload. Broken CSS is never saved, and the last good rules stay on screen.
  - Hints cover every property Chrome supports, with values from the W3C grammar (4,861 values, 0 rejected by Chrome) and "no effect" tags.
- **Files panel** (steps 1–3), `apps/canvas/src/code/FilesPanel.tsx` with `@canvas/ui` `FilePanel` / `FileBanner` / `FileList`:
  - A right panel with tabs per file plus assets.
  - The splitter follows the APG window splitter: drag, arrow keys, Home/End, double-click to reset. Width 320 px to 60% of the window, remembered.
  - Ctrl+Shift+E toggles it. The CSS block's `file:line` opens the file at that line.
  - CodeMirror 6 (lazy loaded) with Emmet, token-only theme, and lint marks.
  - Saves 400 ms after typing. CSS also goes live as you type, batched to once per frame.
  - **Never saves what doesn't parse**, on every path (typing, the flush before switching, Keep mine).
    - CSS uses the same check as the block.
    - JS uses lezer plus the browser's own parser, compiling without running, so `function (` is caught.
  - Line endings are kept byte for byte: a `\r\n` file stays `\r\n`, a mixed file stays mixed.
  - Conflicts:
    - A file changed elsewhere while clean updates in place.
    - While dirty, it shows a banner ("changed by Claude / the CSS block / outside") with Use theirs, Keep mine and Compare (merge view).
    - If only other files changed, it rebases and saves silently.
  - Switching objects with unsaved text that can't be saved asks first ("Keep editing" / "Discard and switch"). Closing the window warns too.
  - Runtime errors from the object show on their file's tab.
- **Add rule and Only this one** (step 6):
  - The runtime sends two selectors with every pick: `add`, DevTools' "New style rule" (the id, else the tag with its classes), and `only`, which matches this element alone.
  - `only` is raised by repeating the id or a class, or by `:root`, until its specificity ties or beats every unlayered rule on the element. It is appended last, so a tie wins.
  - With no rule, the block shows **Add rule**. On a shared rule, an **Only this one** text link sits after "also styles N others".
  - Either one appends the rule in the file's line endings, creates and links `styles.css` if there's none, and moves the editor to the new rule.
- **Claude** (step 7): `get_workspace` returns the picked element with its selector and rule lines.

## Acceptance (plan 11 §6, plus test plan 10 §3 B)

| Test | How | Result |
|---|---|---|
| E2 live edit | Playwright, typing in the block and the panel | pass: in the object's `<style>` within a frame, no reload |
| E3 Only this one | `h1.t` and `h2.t` share `.t`; Only this one, then `color: green` | pass: h1 green, h2 unchanged |
| E4 Add rule | `#n` with no rule; Add rule, then `color: red` | pass: `#n {…}` appended, applied, editor focused on it |
| E5 Claude | MCP test (step 7) | pass |
| E6 re-find | HTML edited around the picked h2, then h2 removed | pass: still picked; then "no longer on the page" |
| E7 half rule | `.mid{color:red ` typed at line 1 | pass: not saved, note names line 1, object keeps last good CSS |
| B1 agent writes with old base | `update_object` with an old revision | pass: `conflict`, user text intact (server test) |
| B2 stale save | Panel dirty, file changed by REST | pass: banner; Keep mine and Use theirs both end with no silent overwrite |
| B3 outside edit | Change while panel clean / dirty | pass: reloads in place / banner |
| Bad JS | `function (` and `if (` typed in `script.js` | pass: not saved, tab dot and banner explain, undo saves clean |
| Guard | Switch objects with unparseable JS | pass: dialog names the problem; nothing saved either way |
| Line endings | CRLF file edited in the panel and through `writeRule` / `appendRule` | pass: byte-exact |
| Jump to line | `styles.css:4` from the block, panel open and closed | pass: caret on line 4 both ways |

`vitest` 160/160, `tsc` clean in all four projects, biome clean (only the git-ignored `.alignment/` report is flagged), `ds-validate --ci` exit 0, `css-hints-check` 0 rejected.

## Worst-case pass (break-ui)

| Case | Result |
|---|---|
| 4,000-rule `styles.css` plus a 3,000-character line | Opens in ~250 ms. Typing was ~50 ms per key, because the syntax check takes ~15 ms on that file; batching to one check and post per frame brought it down. Long lines scroll inside the editor. |
| 700 px window | Panel 420 px (60% cap), stage 260 px, no page scroll, tabs fit, toolbar centred on the stage |
| Mixed line endings | Saved byte-exact |
| Half rule at the end of the file | Saved, which is correct: CSS closes a block at end of file and nothing after it is swallowed |

## Fixed during review

- JS parse check missed `function (`; the browser parser now backs up lezer.
- The flush before switching objects saved unparseable text; every save path now checks.
- `writeRule` wrote `\n` into `\r\n` files; it now uses the file's own line ending (test added).
- Jump to line did nothing when that file was already open.
- Ligatures off in the editor (`=>` drew as one arrow).

## Not done

- The panel's states were checked with scripts against a test object, not added to the `apps/canvas/states/` workbench, which is being left as it is.
- Mixed-line-ending files show a bare `\n` inside a line in the editor (kept byte-exact on save). It's rare enough to leave.
