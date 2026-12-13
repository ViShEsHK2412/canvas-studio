# 12 · Comment captures: what the user saw, delivered to Claude

**Goal:** every comment reaches Claude with a picture of exactly what the user was looking at, plus a picture with the target marked. It must be there before the batch is delivered, and Claude must be able to re-check its fix against it.

Research: [research 11](../research/11-comment-captures.md). Part of Phase 5 ([roadmap](09-implementation-roadmap.md)).

## Today

- `POST /api/comments` creates the comment, then the server re-renders the target object offscreen (`ThumbRenderer.render({ clip })`) and stores one JPEG (long edge 1024px).
- `get_comments` returns each comment's JSON followed by that one image.

| Gap | Cause |
|---|---|
| Live state is lost (hover, scroll, typed text, script changes, unsaved CSS edits) | A fresh render |
| A fast Send can arrive before the picture | The render is async and Send doesn't wait |
| A group comment shows only the first object | `targetObjects(t)[0]` |
| Claude can't see which element was meant | No marker |
| The crop can drift | The rect is stored at pick time, then rendered later |
| No way to compare a fix with the original | `capture` renders the whole object, not the comment's region |

## Design

### 1. Live capture at draft time (the app)

- **When:** as soon as a target is chosen and the composer opens (`Comments.open()` for a new target). This is Stagewise's timing.
  - The capture runs while the user types and is stored as a promise on the draft.
  - Editing an existing comment keeps its original pictures.
- **How:**
  1. Put the app in a `capturing` state: the comment layer (outlines, chips, composer, batch panel), toasts, the picker hover and the selection ring are hidden for the capture.
  2. Wait two frames.
  3. Call `api.captureWindow()`, the same whole-window grab the snapshots use (`webContents.capturePage`, JPEG 90, device pixels).
  4. Leave the `capturing` state and crop on the client with an `OffscreenCanvas`.
  - Crop boxes are measured in that same frame (`frameBox`/`objectBox` × device scale `k = image.width / innerWidth`), so they can't drift.
- **What fills the frozen composer:** while hidden, the composer is `visibility: hidden`, not unmounted, so typing focus is kept. The hidden time is about 1–3 frames plus the IPC round trip, around 50–150ms.
- **Pictures** (pure geometry in `apps/canvas/src/comments/capture.ts`, unit-tested):

  | Target | Image 1 | Image 2 | More |
  |---|---|---|---|
  | element | **crop**: element + 24px, clean | **context**: the whole object (+16px) with a 2px #0D99FF outline round the element and the comment number in a chip | none |
  | object | **context**: the object (+16px), clean | none | none |
  | objects (group) | **context**: the whole group (+16px) with each object outlined and numbered 1..n | none | **crop** per object, up to 4 |

- **Visibility rule:**
  - If the box to crop is less than 90% inside the window, that image is not taken live. The server re-renders it instead, marked "re-rendered".
  - If an element is smaller than 48px on screen (zoomed out), the server also adds a sharper re-rendered **detail** crop.
- **Size:** each image is scaled so its long edge is at most 1456px and its area at most 1.15 MP, then encoded as JPEG 0.9. The window grab is already JPEG, so PNG would gain nothing.
- **Upload:** the images go in the `POST /api/comments` body, as `captures: [{ role, data, width, height, live, origin }]`.
  - `commit()` waits for the capture promise, up to 2s.
  - If it isn't ready, the comment is saved anyway and the server takes over.
- **Fallback:** if `captureWindow` fails (Chrome mode, or the window is minimised or covered), the app sends no captures, and the server re-renders as it does today.

### 2. Server: store, fill gaps, block delivery until ready

- `Comment.captures: { file, role: 'crop'|'context'|'detail', live: boolean, width, height }[]` replaces `capture`. On load, an old `capture` is read as `[{ role: 'context', live: false }]`.
- `checkCaptures()` validates what the app uploads (data from a browser):
  - JPEG magic bytes;
  - at most 6 images, at most 3MB each;
  - known roles only.
- **Missing images are re-rendered:**
  - an element comment with no crop: its rect + 24px;
  - an element comment with no context: the whole object (no marker: the server doesn't draw);
  - an object with no context;
  - a group: one render per object, up to 4, as `crop` images;
  - plus a detail crop when the app asks for one.
- Each render is tracked in a `pending` map (comment id to promise).
- `send()` awaits the batch's pending renders, up to 5s, before marking it sent and waking the hook.
- `GET /api/comments/:id/capture?i=N` serves image N (the old URL without `i` serves the first).

### 3. MCP: `get_comments` and checking the fix

- **Output per comment:**
  1. The JSON, as now, plus `captures: [{ i, role, live, width, height, what }]`, where `what` is a short sentence. For example: "context: the whole object; the blue outline and chip 2 mark the element".
  2. The images in that order.
  3. If something is missing: "comment c7: no picture (capture failed); use capture on object-012".
- **Budget:** at most 24 images per call. Past that, each comment keeps only its first image, and the result says so.
- **`capture` gets a `comment` argument.**
  - It re-renders the comment's target region: for an element, the stored rect + 24px of its object; otherwise its object(s).
  - It returns the new picture after the comment's original first picture, both labelled "before (what the user saw)" and "after".
  - INSTRUCTIONS: "after each fix call capture with comment: <id> and compare before resolving".

### 4. Not in this plan

- Freezing animations and hover state before capturing (agentation, react-grab). The live grab already shows whatever was on screen.
- Pixel diffs (open-pencil `diff_pixels`).
- Drawing tools for the user.
- A "retake" button. The capture happens when the target is chosen, which is the moment the user points at the problem.

## Steps

1. **Geometry module and tests.** `capture.ts`:
   - `planCaptures(target, boxes, viewport)` returns the crops and marks;
   - `fitEdge(w, h)` returns the output size.

   Test it in vitest (crop, padding, clamping, the visibility rule, the group cap, the size cap).
2. **App capture.** The `capturing` state and CSS, the draft capture promise, the crops drawn with marks, `commit()` waiting up to 2s, and `api.addComment(target, text, captures)`.
3. **Server.**
   - Captures in the record, plus migration of the old field.
   - Validation.
   - Gap re-renders with the pending map.
   - `send()` waiting.
   - The `?i=N` route.
   - Pruning and remove delete every file.
4. **MCP.** `get_comments` (meta, order, budget, missing notes), `capture { comment }`, and the INSTRUCTIONS wording.
5. **Tests.** `comments.test.ts`:
   - uploaded captures are stored and returned in order with their meta;
   - missing ones are filled by a stub renderer and labelled `live: false`;
   - `send` waits for a slow render;
   - `get_comments` budget;
   - `capture { comment }` returns before and after.
6. **Checks in the real app.**
   - **Electron** (`scripts/check-desktop.mjs` on a spare port):
     - an element comment comes back with `live: true` crop and context images;
     - an iframe's pixels are present in the crop (not blank: pixel variance above a threshold);
     - scale is correct (crop size ≈ box × device scale);
     - a group comment has a context image plus one crop per object.
   - **Chrome mode:** the fallback is labelled `live: false`.
   - **Covered window:** still captured (the app already disables background throttling).
7. **Docs.** Roadmap Phase 5 status line; DESIGN.md is untouched (the marker uses the selection blue).

## Done when

- [x] An element comment made over a typed-into object reaches `get_comments` showing that state (live), with a clean crop and a marked context image. (Electron spike, 125% scaling. Hover was not checked: the comment tool's picker sits over the page.)
- [x] Saving right after picking still delivers every picture: the grab runs while the user types (saved 37ms after Enter); Save waits up to 2s, Send up to 5s for server renders (`comment-captures.test.ts`).
- [x] A group comment shows every object, numbered, plus a crop of each.
- [x] Off-screen objects fall back to re-rendered pictures, labelled as such (Electron). A plain browser tab asks `/api/health` first and leaves every picture to the server (unit-tested; not run in a real browser).
- [x] `capture { comment }` returns before and after.
- [x] typecheck, vitest and biome are clean, and the desktop check passes (15/15).

## What changed while building

- Overlays hide with `opacity: 0`, not `visibility: hidden`: a hidden composer lost focus and the user's typing went into the object.
- `::after` can't sit inside `:is()`; the hide rule lists it separately.
- The context margin is 24px, not 16px, so the number chip fits outside the outline.
- Group crops carry their object id, so the server re-renders only the ones the app could not take.
- The server doesn't draw marks: a re-rendered context picture has no outline, and its label says so.
