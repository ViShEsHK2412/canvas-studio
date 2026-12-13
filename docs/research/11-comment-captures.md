# 11 · Comment captures: how agents get a picture of what the user saw

When the user leaves a comment on the canvas (Phase 5), Claude gets the comment's text, its target (with CSS rules at file:line), and a picture. This note asks how 20 tools hand an agent a picture of a marked UI issue. The answers drive [planning 12](../planning/12-comment-captures.md).

Researched 2026-12-13 by four parallel passes:
- **A.** Agent-annotation tools.
- **B.** Canvas and design repos.
- **C.** Design-tool MCP servers and Anthropic's limits.
- **D.** Capture techniques, bug-report tools and visual-prompting research.

Labels:
- **[source]** = read in code (a clone, or the npm package installed in `interaction-lab`).
- **[doc]** = vendor documentation.
- **[3p]** = third-party write-up.
- **unverified** = not checked.

---

## TL;DR

- **The best tools capture the live screen, not a fresh render.**
  - Stagewise and Onlook (both Electron) use `webContents.capturePage(rect)` on the live page.
  - tldraw make-real asks the live iframe to draw itself.
  - We re-render the object offscreen, as Figma, Penpot, open-pencil, figcraft and Doop do. That loses hover, scroll, typed text, script changes and unsaved CSS edits.
- **Capture when the comment is drafted (Stagewise), and don't let delivery outrun it.** Penpot's MCP server waits a fixed 200ms as a workaround, which is the bad example.
- **One picture per target.**
  - Penpot's MCP server exports only the first selected shape, and agentation only describes the first element: the same bug as our group comments.
  - make-real, open-pencil and Excalidraw draw a group as one image of the area it spans.
- **Structure first, picture second.** Figma's guidance is: design context, then screenshot, then check against the screenshot. A Braintrust eval of Paper vs Figma found CSS and selector context drove correctness, while the number of self-check screenshots did not correlate with quality.
- **No tool draws a marker on the agent's image.** Research on visual prompting says marks help: Set-of-Mark numbers, red circles, drawn boxes.
- **Anchor = node + offset (+ optional region)**, as in Figma `FrameOffsetRegion`, Pencil and open-pencil. Computing the crop from the live rect in the same frame as the capture stops drift.
- **Long-edge caps chosen for models are 1000–1600px.** Claude doesn't resize images up to about 1.15 MP, and Claude Code limits MCP output to about 25k tokens.
- **Re-capture to check a fix** (tldraw `review`, figcraft `fix_comments`, Doop's nudge, Anthropic's computer-use advice). open-pencil also has a pixel diff.

---

## A · Agent-annotation tools

### Stagewise (Electron browser for agents) [source]
This is the closest prior art: it sends a live screenshot for each element.

- **Capture.** `apps/browser/src/backend/services/window-layout/browsing-tab-controller.ts` `captureElementScreenshot` calls `webContents.capturePage({x,y,w,h})` on the live tab.
- **Crop.** The element rect plus 20px, clipped to the viewport, capped at 2048px. The rect is scaled by zoom × device-emulation scale, and an element inside an iframe gets the iframe's offset in the main frame added.
- **Overlays.** It hides its own overlays through state, then waits 50ms before capturing.
- **Format.** JPEG, converted to WebP at quality 80 with sharp, stored as an attachment blob (`window-layout/index.ts` around line 2628).
- **Timing.** It captures when the element is added to the chat input, not on Send (`panel-footer.tsx` around line 1765), in parallel with serializing the element.
- **Per element.** Each element gets its own image, keyed in its `.swdomelement` JSON, and the chat badge shows a thumbnail. No marker is drawn.
- **Background shots.** It also takes a whole-tab capture every 15s, on resize and on focus.

### Onlook (Electron design studio) [source]
- **Capture.** `apps/studio/src/main/canvas/agent-host/canvas-tools.ts` (around line 1380), tool `capture_frame`, uses `capturePage(undefined, {stayHidden, stayAwake})` on the live frame, even when it is off-screen.
- **Fallback.** It loads the frame fresh offscreen only when the frame isn't drawn (window minimised, another page, a tab behind). The result then says "Fresh load … not its previous live state."
- **Setup script.** An optional `setup_script` (open a menu, pause an animation, scroll) runs first and can return a promise the capture waits for.
- **Robustness.** Captures are queued one at a time per tab. If the compositor hasn't drawn yet it retries with doubling waits, and it detects images with repeated rows (`capture-view.ts`).
- **Unverified:** whether selecting an element attaches an image.

### agentation (v3.0.2) [source]
- **Output.** No image. `dist/index.mjs` `generateOutput` (around line 7412) produces markdown: selector/DOM path, classes, bounding box, computed styles, nearby text, React components, source file, viewport. The MCP tools in `mcp/src/server/mcp.ts` (`agentation_get_pending` and others) return text only.
- **Multi-select.** It says "Forensic data shown for first element of selection", the same first-object gap as ours.
- **Unused screenshot code.** The repo's HEAD has `package/src/utils/screenshot.ts`, which nothing imports. It uses modern-screenshot (DOM-to-image), crops to the region plus 32px, caps at 600px, saves JPEG at 0.85, hides the toolbar, and burns the user's pen strokes into the image.
- **Freeze.** It pauses CSS animations, Web Animations and video before you annotate.
- **Strokes as text.** Drawn strokes are classified (circle, box, underline, arrow) and the elements under them are listed.

### Twombly [source]
- **Comments are text only.** Each carries its frame plus x,y in the frame's pixels.
- **Delivery by hooks.** `UserPromptSubmit` checks for new comments, and `Stop` with `asyncRewake` long-polls up to an hour, then exits 2 to wake the agent. Our `scripts/comments-hook.mjs` follows this pattern.
- **Screenshots only for checking.** `add`/`update` return a `screenshot` path for the agent to check its own work.
- Source: github.com/materic-inc/plugins, `twombly/hooks/hook.mjs`.

### react-grab [source]
- **No image.** It sends element HTML, the component stack and file:line:col from the React fiber (via bippy).
- **Worth copying:** `utils/freeze-pseudo-states.ts` copies the current `:hover`/`:focus` computed values onto inline styles, so hover-revealed states survive while frozen.

### Others [doc]
- **Cursor Design Mode.** It sends element identity (xpath, component, computed styles, fiber props) plus a screenshot "for spatial context". The user can circle or box on a frozen frame, and the image is cropped to the element or the marked area. The capture method is undocumented. A forum report says the crop is wrong on scaled displays.
- **Vercel Toolbar.** A user can attach a screenshot to a comment manually. "Copy for Agents" and the MCP `get_toolbar_thread` are text only.
- **v0, Lovable, Builder.io Fusion.** No screenshot documented.

---

## B · Canvas and design repos

### tldraw agent starter (`templates/agent`) [source]
- **Capture.** `client/parts/ScreenshotPartUtil.ts` calls `editor.toImage(shapes, {format:'jpeg', bounds, pixelRatio:1})`, an SVG-to-raster export of the live store, cropped to the agent's viewport.
- **No markers.** Text parts carry the meaning instead: selected shape ids, each in-view shape's id, type, text and bbox, and the user's picked context items.
- **Prompt.** The image is labelled "the part of the canvas that you can currently see… not a reference image" (`shared/schema/PromptPartDefinitions.ts:428`).
- **Re-capture.** The `review` action (`client/actions/ReviewActionUtil.ts`) asks for a fresh screenshot of the review area on the next turn.

### tldraw make-real [source]
- **Selection.** `app/hooks/useMakeReal.ts` draws all selected shapes into one image of their combined area, longest side at most 1000px, JPEG.
- **Live iframes.** `PreviewShape.toSvg` (`app/PreviewShape/PreviewShape.tsx:238`) posts `take-screenshot` into the iframe. The injected script waits for `document.fonts.ready` plus 300ms, runs `html2canvas(document.body, {foreignObjectRendering:true})` and posts a PNG back. The parent gives up after 2s. This captures **live DOM state**.
- **Prompt.** It warns the screenshot may be inaccurate and treats red as annotation.

### Excalidraw [source]
- **AI capture.** `excalidraw-app/components/AI.tsx` calls `exportScene({type:'jpeg', exportingFrame})`.
- **Multi-select.** Loose selections are wrapped in a magic frame with 50px padding first (`App.tsx` `onMagicframeToolSelect`), so they are captured as one region.
- **Comments.** Only in Excalidraw+, which is closed source (unverified).

### Penpot [source]
- **Comments.** Threads have a position, a board and a `seqNumber` pin label. No image is stored.
- **MCP export.** `mcp/packages/server/src/tools/ExportShapeTool.ts` `export_shape {shapeId|'selection'|'page'}`. 'selection' means **only the first selected shape**.
- **Timing workaround.** It waits a fixed 200ms "because updates are asynchronous" (penpot-mcp#27).

### open-pencil [source]
- **Image export.** `export_image` (`packages/core/src/tools/vector/export.ts:146`) renders the combined area of all the ids. Scale 0.1–4, `maxEdge` 64–4096, **default 1280** "for bounded model input". It returns width, height and scale with the image.
- **Pixel diff.** `diff_pixels` (`tools/analyze/diff/visual.ts`) marks changed pixels in red over a faded source, "to confirm an edit only touched the intended area".
- **Comment anchors.** `list_comments` returns the layer id plus an offset from it.

### figcraft (storytold/figcraft) [source]
- **Screenshots.** `screenshot {ids?, scale?, maxSize? default 1600, window?}`. With `window:true` it grabs the live app window natively.
- **Comment briefs.** `comment.prompt` returns a Markdown brief per thread.
- **Fix prompt.** `fix_comments` runs: inspect, smallest change, reply, **verify with a screenshot**, resolve.
- **Waiting.** `wait_for_changes` long-polls comment events.

### Graphite
No first-party agent or screenshot feature found.

---

## C · Design-tool MCP servers and Anthropic's limits

### Figma MCP [doc: developers.figma.com/docs/figma-mcp-server/tools-and-prompts]
- **`get_screenshot`.** One node per call, PNG, URL or base64. It "always re-renders". No size cap documented.
- **Workflow.** From github.com/figma/mcp-server-guide: `get_design_context` first, then `get_screenshot`, and "validate the final UI against the Figma screenshot before marking complete".
- **Comment anchors.** REST `client_meta` is `FrameOffset` (node_id + node_offset) or `FrameOffsetRegion` (adds region_width/height).
- **Comment images.** `get_comments` returns threads with links to any images the user attached. It draws no marker and renders no capture.

### Paper.design
- **Tools (unverified, [3p]).** `get_screenshot(nodeId)` returns base64 at scale 1x or 2x, alongside `get_jsx` and computed CSS.
- **Braintrust eval** (braintrust.dev/blog/paper-vs-figma-mcp):
  - Agents took 3.4 (Paper) and 2.4 (Figma) self-check screenshots per session, uncorrelated with quality.
  - Figma agents "verified" a frame that was wrong once exported.
  - Conclusion: structured CSS context beats pictures.

### Pencil (pen.dev) [tool-desc]
- **No screenshot tool** in the current server.
- **Comments.** Anchored to a node plus an x,y offset, filterable by node, at most 8 threads per call, with any images the user attached.

### Doop [source: github.com/doop-design/doop]
- **Screenshots.** `get_frame_screenshot` renders headlessly with puppeteer (PNG, up to 2x).
- **Comments.** Selector, HTML snippet and text. No image.
- **Nudge.** Write-tool results remind the agent it "hasn't seen its design yet".

### Framer, DialKit
No capture or agent-handoff feature found.

### Anthropic limits [doc: platform.claude.com/docs/en/build-with-claude/vision, …/computer-use-tool]
- **Cost.** ⌈w/28⌉ × ⌈h/28⌉ tokens.
- **Size limits.** Standard models: long edge 1568px, about 1.15 MP. Claude 4.7+: 2576px long edge, 4784 tokens.
- **Downscaling.** Larger images are downscaled silently, except in computer-use tool results, which are rejected.
- **Hard caps.** 10MB per image, 8000px max. With more than 20 images, keep each side at or under 3000px.
- **Computer use.** Recommended resolution 1280×800 or 1366×768. "After each step, take a screenshot and carefully evaluate."
- **Claude Code.** User reports show a ~25k-token limit on MCP tool output that oversized base64 images hit.

---

## D · Capture techniques and research

### Bug-report tools [doc]
- **Jam.dev.** A **full-page context shot alongside every cropped shot**, plus console, network and viewport.
- **Marker.io.** Renders on its server by default, with an optional native-capture mode for accuracy.
- **BugHerd.** Compares an extension (pixel-accurate), html2canvas (an "interpretation", which they rejected) and copy-to-server (may not match).
- **Sentry feedback.** Uses `getDisplayMedia`, which Electron denies by default.
- **Shared pattern:** a pixel capture of what the browser drew, a crop plus a full context shot, and structured metadata as text.

### Capture methods
- **`webContents.capturePage(rect)`.** Copies the compositor surface, so out-of-process iframes should be included (unverified, but our window snapshots suggest so). Hidden or occluded windows can return blank images (electron#27883, #39730). Units: `rect` in DIP, image in device pixels (unverified).
- **CDP `Page.captureScreenshot`.** Has `clip` with scale and `captureBeyondViewport`.
- **html2canvas, html-to-image, modern-screenshot.** They cannot read cross-origin iframes, and fonts and video are unreliable. They don't fit our app: every object is a cross-origin iframe.
- **rrweb.** Structure (DOM, scroll, input values), not pixels. It needs a recorder injected into each child frame.

### Visual prompting
- **Set-of-Mark** (arXiv 2310.11441): numbered marks greatly improve GPT-4V grounding.
- **"What does CLIP know about a red circle?"** (ICCV'23): a red circle steers attention while keeping context.
- **ViP-LLaVA** (arXiv 2312.00784): models read drawn boxes and arrows.
- **Gap.** No study compares a marked image with a clean crop plus a context image for LLMs. Marks cover pixels, so sending both is the safe choice.

### Agent browser tools [doc]
- **Playwright MCP** `browser_take_screenshot`: PNG, viewport by default, element optional, CSS scale.
- **Chrome DevTools MCP** `take_screenshot`: PNG/JPEG/WebP, element or full page, max width and height caps.
- **Verification.** Both assume the agent re-screenshots after a change. Neither ships a visual diff.

---

## What this means for us

| Our gap | Fix, with its source |
|---|---|
| A fresh render loses live state | Live `capturePage` of the app window (Stagewise, Onlook, figcraft `window:true`). Keep the fresh render as a fallback and say so (Onlook). |
| A fast Send can miss the capture | Capture at draft time (Stagewise), and make Send wait with a timeout (make-real's 2s). `get_comments` marks anything missing as pending. |
| Group comments picture only the first object | One image covering the group with numbered marks (make-real, open-pencil, Set-of-Mark), plus one crop per object (Stagewise). |
| No marker | A context image with an outline and a number (Set-of-Mark, red circle), plus a clean crop (Jam's crop plus context). |
| The crop drifts | The rect comes from the live element box in the same frame, × zoom × screen scale, plus the iframe offset (Stagewise). Anchors are node + offset (Figma, Pencil). |
| Size | Long edge about 1456px. Return width, height, scale and crop origin (open-pencil). Keep the batch under the MCP output limit. |
| Checking the fix | Re-capture the same region and return the original next to it (tldraw `review`, figcraft, open-pencil `diff_pixels`). |
