# Phase 3 review · Agent over MCP

Date: 2026-12-12 · Branch `restructure/code-canvas` · Not committed.

## What was built

- **`/mcp`**: MCP over Streamable HTTP, served by the same Node process as the app (`apps/server/src/mcp.ts`). It uses the official SDK: `@modelcontextprotocol/server` 2.5.0 and `@modelcontextprotocol/node` 2.1.2, with `zod` 4.6.7.
  - Stateless, and 2025-era clients are served too.
  - A present `Origin` must be exactly the app origin; there is no 308 redirect on `/mcp`.
  - The body limit is 20 MB.
- **Seven tools**, all going through the same `Store` as the app:
  - `get_workspace`: rounds, objects, the user's **selection** and **visible** set, zoom, and whether the app is open.
  - `get_object`: files, revision and recent runtime errors. Source is marked as data, not instructions.
  - `create_objects`: all or nothing, new or existing round, optional `capture`.
  - `update_object`: needs `base_revision`; exact-once `edits` or whole `files`; all or nothing; conflicts return the current files; optional `capture`.
  - `arrange`: moves or `reflow_round`. Layout only.
  - `delete_objects`: moves to the trash.
  - `capture`: `id`, `ids` or `visible`. At most 8 images; long edge 1,280 by default, 1,568 maximum.
- **`instructions`** (about 12 lines) set the conventions:
  - Call `get_workspace` first; "this" means the selection.
  - One round per request, named from the prompt.
  - `styles.css` for styles, so edits hot-swap.
  - Always pass `base_revision`; capture before saying done.
- **Capture**: on-demand rendering in the existing headless thumbnail Chrome (`ThumbRenderer.render`).
  - CDP `Page.captureScreenshot` with a clip scale, so no image library is needed.
  - A lock shares the single page between queued thumbnails and agent captures.
  - Page errors seen during the render come back in the result.
- **Parse check** (`objects/check.ts`): `node:vm` parses `.js` files and inline classic scripts. A failure comes back as `warnings` in the same tool result. The file is still written, because files are the truth.
- **Canvas**:
  - New objects fade in once (180 ms, opacity only, off under reduced motion).
  - Arrival toast: "3 new objects in ‹round›".
  - The status line shows object **names**, not ids.
  - Objects now answer `favicon.ico` with 204, so every capture no longer reports a 404.
- **README**: the `claude mcp add` line, example prompts, the tool list and a note on `/prototype` and `/variant`.

## Acceptance

| Test | How | Result |
|---|---|---|
| A3 create | SDK client (`mcp.test.ts`) | pass: round of 5, sizes, revision 1; a bad path creates nothing |
| A3 by hand | Claude Code 2.1.346 headless, temporary `--mcp-config`: "Make 5 variants of a pricing card on the canvas." | pass: round "Pricing card variants", 5 objects live on the canvas, each checked with `capture`; 4 turns, 55 s |
| A15 modify | SDK client | pass: edit, then stale revision → `conflict` with current files; missing `old_text` → nothing written |
| A15 by hand | Selected "Gradient Bold" in the app, then "Make the selected one tighter." | pass: only object-003 changed (rev 1 → 2); the canvas showed it live |
| A16 others intact | md5 of every other object folder plus revisions | pass in both |
| Security | `Origin: http://object-001.obj.localhost:…` | 403 |

Repo checks: `npm test` 14 files and 101 tests pass, `npm run typecheck` clean, `npx biome check .` clean.

## Skill loop (as you asked: emil-ui-review, then state-machine and break-ui on each state, fix all)

The states workbench is at `apps/canvas/states/`, a throwaway page left in place until you say to delete it.
- In dev, open `http://127.0.0.1:4317/states/`.
- 13 states: empty, one object, round of five, many rounds (60 objects), no pictures, hidden round, one selected, many selected, interacting, object error, reconnecting, load failed, objects arriving.
- A worst-case data toggle swaps in hostile names: 120-character round names, unbreakable, one letter, CJK with emoji, Arabic.

Fixed:
1. **Touch and pen panned the page or selected text** unless the canvas had keyboard focus: `touch-action` and `user-select` only applied under `:focus-visible`.
2. **A hidden round could only be shown again by hover.** Its actions now show when the round holds the selection, when it is hidden, and always on touch screens. Tab now stops on hidden rounds and focuses their Show button.
3. **Fit-all ignored hidden rounds**, so their label (and Show button) could stay off screen.
4. **"Esc to leave" was cut off** by a long object name. Now only the name truncates.
5. **Load failure showed "No objects yet. Ask Claude Code…"** under an error toast. It now says what failed and offers **Try again**, and retries by itself when the connection comes back.
6. **Far zoom: labels covered the row above** (at 7% the stack is taller than the gap between rows). Object names now hide below a 44 px row gap and round names below 20 px.
7. **The "· error" label stuck forever**, even after the agent fixed the script. It now resets when the content changes, and a reload reports again if the object is still broken.
8. **Fit placed objects under the toolbar.** Fit now uses the area above it.
9. **Undo-delete and + showed two toasts** ("Restored 3 objects" and "3 new objects"). Your own creates are now quiet.
10. **The arrival toast with a 120-character round name ran to three lines.** The name is now shortened to 48 characters in the toast; the canvas shows it in full.
11. Resize handle hit area went from 8 px to 16 px. Status names are capped with a title tooltip. Object and round names use `dir="auto"`, so Arabic truncates correctly.

Held up: Unicode and emoji names, one-letter names, multi-select ring and status, error label (colour plus text), reconnecting indicator, placeholders for objects with no picture, round counts (tabular), long round names (truncated, with the full name and prompt in the tooltip).

## Same loop on Phases 1 and 2 (only the states not covered above)

New workbench states: Runtime (`live-near`, `paused-over-cap`, `camera-moving`, `overview-pictures`)
and Interaction (`hand-tool`, `dragging`, `resizing`, `deleted-undo`, `new-object`). Each was
checked at 1540px and 320px wide and at 200% zoom, with normal and worst-case data. Fixes:

1. **The delete toast had no way to undo without a keyboard.** It said "Ctrl+Z to undo" and had no
   button. The shared `Toasts` now take an optional action, and the delete toast has an **Undo**
   button that restores exactly what that delete removed. The toast stays up for 8s (plain notices
   still go after 4s). Clicking it brought the object back (4 objects → 5) and closed the toast.
2. **No size shown while resizing.** A blue `W × H` readout now sits under the object during the
   resize, as Figma does. It keeps its size at any zoom.
3. **The status line ran off the left edge at 320px.** It is now capped to the window width, and
   only the name gives way.
4. Workbench only: at narrow widths the state list turns into a select above the toolbar, so it
   no longer covers the page.

What held up: the live cap holds (6 live near, 12 live over the cap, the rest show pictures), the
camera keeps already-live frames live while moving and wakes none, overview pictures are right,
dragging and the hand tool work with worst-case names, and a new object arrives selected with its
label.



- **Flaky tests:** 4 of about 20 full runs had 1–3 failures in `store.test.ts` or `mcp.test.ts` (A3). I didn't capture the error text. 13 later runs passed, including two suites at once. Possibly Windows file locking under load. It needs the failure text next time it happens.
- "Keep last good on JS parse error" is done on the server (warnings to the agent), not in the live frame. The frame still reloads into the broken page, and the label shows "· error".
- Capture takes about 3 s per object on a cold start (headless Chrome launch), then about 1 s.
- Decision for you: the arrival toast could carry a **Show** action that fits the new round. Today, objects created off-screen are announced but not shown.
- Decision for you: a hidden round keeps its empty space on the canvas (its layout is kept for Show). The alternative is to collapse the gap.
