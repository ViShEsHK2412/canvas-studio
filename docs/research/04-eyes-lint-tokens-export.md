# Research 04: Agent eyes (screenshots, diff, tokens, lint) and Export

Scope: PLAN.md Phase 4 (render service, `get_screenshot`, `diff_screenshot`, `compare_to_reference`, tokens, lint) and Phase 6 (HTML/CSS, React + Tailwind, PNG/JPG/PDF/SVG export).
Date of research: 2026-12-01. Versions were checked against the npm registry and upstream changelogs on that date.

Reference code read: open-pencil `packages/core/src/tools/analyze/{lint.ts,colors.ts,diff/visual.ts}`, `packages/core/src/lint/{presets.ts,rules/color-contrast.ts}`, `tools/codegen/{component-map.ts,tokens.ts}`, `tools/prompts/codegen.md`, `io/formats/{design-tokens,pdf,svg,html}`.

---

## TL;DR: decisions

| Area | Recommendation |
|---|---|
| Browser driver | **Playwright 1.65.x** with `chromium-headless-shell` (`npx playwright install --only-shell chromium`). Use a CDP session (`context.newCDPSession(page)`) only for the hot path: `Page.captureScreenshot` with `optimizeForSpeed`, and `Emulation.setDeviceMetricsOverride`. Puppeteer has nothing worth switching for. Raw CDP is not worth the maintenance. |
| Render model | One browser, one context, **2 to 3 warm "shell" pages** (not `setContent` per render). Each shell loads fonts, tokens CSS and frame-runtime once. A render job sends the node tree with `page.evaluate`, and frame-runtime builds the DOM. |
| Screenshot budget | Each image is ⌈w/28⌉×⌈h/28⌉ visual tokens. The long-edge cap is **1568 px** (standard tier) or **2576 px** (Claude 4.7+ high-res tier). Default to a long edge ≤ 1568, never more than 2000 px on any side (Claude Code's limit when a session holds many images). Use an "overview + zoom" pattern instead of huge captures. |
| Marks | **Off by default.** Always return the JSON element map. When marks are on, draw them as an in-page DOM overlay, limited to top-level or interactive nodes (≤ ~40). The evidence that marks help is modest, and grids and noise can hurt. |
| Visual diff | **pixelmatch 8** (OKLab/HyAB metric, AA detection, `diffMask`, `ignoreMask`, `windowSize`). Compute change **regions** (connected components on a coarse grid) and map them to node ids. Add odiff 4.5 (`ODiffServer`) only if large diffs become slow. |
| Reference compare | No pixel diff against mockups. Return a side-by-side or onion-skin composite, an SSIM score and an edge-overlay image, and let the model judge. |
| Tokens | Store **DTCG 2025.10** format (stable, published 2025-10-28) in `.canvas/tokens.json`. Use a small in-house compiler to CSS variables. Use **Terrazzo** (2.11, full 2025.10 + resolver + Tailwind v4 plugin) as the reference implementation and the export path, not as a runtime dependency. |
| Contrast | WCAG 2.2 ratios are the gating rule. Measure against the **real rendered background**: render once with text knocked out and sample the pixels under each text line box. APCA Lc is info only (WCAG 3 has **not** adopted APCA). |
| Near-duplicate colors | culori 4 `differenceCiede2000` (ΔE00 ≤ 2 → safe merge, 2 to 5 → info) or ΔEOK. Say which metric "ΔE < 3" means. |
| Touch targets | 24×24 CSS px (WCAG 2.2 SC 2.5.8 AA) = warning everywhere. 44 (Apple) / 48 (Material) only for mobile-width frames. Not 44 for every frame. |
| React export | Emit **arbitrary-value Tailwind candidates**, then pass them to Tailwind v4's own `designSystem.canonicalizeCandidates(classes, { rem: 16, collapse: true })`, loaded from the user's theme CSS. This turns `p-[16px]` into `p-4` and `bg-[#0a0a0a]` into the theme color. Then `getClassOrder` sorts them. No hand-written reverse-mapping table, and no `css-to-tailwindcss` (that package is Tailwind v3-only). |
| Export verification | Automated: compile the exported React+Tailwind, render it in the same headless pool, and pixel-diff it against the canvas render. This turns the Phase 6 "looks identical" criterion into a test. |
| PDF | `page.pdf` with exact page size, `printBackground`, `tagged`, `outline`, and `emulateMedia({ media: 'screen' })`. Do multi-frame PDFs per frame and merge with `pdf-lib`. |
| SVG | Real SVG only for vector/icon nodes (Phase 8). HTML frames cannot be exported to faithful SVG. Drop "SVG of a frame" or make it explicitly "via PDF → SVG (mupdf, AGPL)". |

---

## 1. Render service

### 1.1 Driver choice: Playwright vs Puppeteer vs raw CDP

- **Playwright 1.65.1** (npm latest on 2026-12-01). Since 1.57 Playwright uses Chrome for Testing builds. Headless runs use **`chromium-headless-shell`**, a separate build that follows the old headless mode and is lighter, and `--only-shell` skips the headed download ([release notes](https://playwright.dev/docs/release-notes), [1.49 headless change](https://github.com/microsoft/playwright/issues/33566)).
- `page.screenshot` already provides most of what determinism needs ([Page API](https://playwright.dev/docs/api/class-page)):
  - `animations: 'disabled'` fast-forwards finite CSS and Web Animations and resets infinite ones
  - `caret: 'hide'` is the default
  - `style` injects a stylesheet only for the capture, and it pierces iframes and shadow DOM. Use it for text knockout and for hiding overlays.
  - `scale: 'css' | 'device'`, `clip`, `omitBackground` (transparent PNG), `type: 'png'|'jpeg'|'webp'`, `quality`, `mask`
- **Puppeteer 25.19** offers the same CDP underneath, with `optimizeForSpeed` and `captureBeyondViewport` passed straight through. It has no capture-time `style` and no animation disabling, and it would be a second browser stack next to the Playwright you already use for visual tests. **Not worth it.**
- **Raw CDP** is only worth it for the few knobs Playwright hides. Get it from `const cdp = await page.context().newCDPSession(page)`:
  - `Page.captureScreenshot({ format, quality, clip: {x,y,width,height,scale}, captureBeyondViewport, optimizeForSpeed })`. `optimizeForSpeed` is experimental: it only speeds up encoding (lower zlib effort) and gives bigger files ([CDP Page domain](https://chromedevtools.github.io/devtools-protocol/tot/Page/)). Encoding is the dominant cost for large PNGs at DSF 2, so turn it on for internal captures such as diff inputs and lint knockouts, and leave it off for images sent to the model or written to disk.
  - `Emulation.setDeviceMetricsOverride({ width, height, deviceScaleFactor, mobile:false })` changes DSF per job without creating a new context. Playwright fixes DSF per context.

**Recommendation:** Playwright for lifecycle, routing, `emulateMedia`, PDF and most screenshots. Use a CDP session for per-job DSF and fast internal captures. Hide both behind a `RenderBackend` interface (`render(tree, opts) → {png, map, measurements}`) so Phase 10 can swap in Electron `webContents.capturePage` / offscreen windows.

### 1.2 Fastest way to render many screenshots

1. **Warm shell pages instead of `setContent`.** Each pool page does `page.goto('http://127.0.0.1:<port>/__render/shell.html')` once. The shell contains:
   - `@font-face` rules pointing at the server (`/__assets/fonts/...`)
   - the token CSS
   - the codec's base CSS
   - frame-runtime

   A job then runs `page.evaluate(runtime.render, { tree, width, height, theme })`, followed by a "ready" promise. This skips document teardown, CSS re-parse and font re-decode. `setContent` is fine as a fallback, but it rebuilds the document every time. Never use `waitUntil: 'networkidle'`, which Playwright itself discourages.
2. **Readiness**, inside the page after the DOM patch:
   ```js
   await document.fonts.ready;
   await Promise.all([...document.images].map(i => i.complete ? i.decode().catch(()=>{}) : i.decode().catch(()=>{})));
   await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
   ```
   `document.fonts.ready` only covers fonts that are actually used. To get layout without FOUT, call `document.fonts.load('400 16px Inter')` for each family/weight pair the tree references, before you build the DOM. Recent Playwright versions also wait for web fonts in `screenshot`, but don't rely on that alone for the measurement pass.
3. **Viewport = frame box.** Set the viewport to the frame's width and its content height, measured after layout. Then capture without `fullPage`. Chromium textures cap at about 16k px, so tile anything taller than ~8–10k CSS px.
4. **Crop with `clip`, not by post-processing,** when you need a node. Take the node rect from the measurement pass and expand it by the effect bounds (shadow offset + blur + spread, filter blur) so drop shadows aren't cut. Figma does the same for exports.
5. **One measure + capture round trip per job.** Return the measurements from the same `evaluate` that did the render (section 1.5).
6. **Concurrency.** Rasterization is CPU-bound in headless (software GL/SwiftShader on Windows). Use 2 pages by default and `min(4, cores/2)` at most, with a FIFO queue. Deduplicate by `(frameId, rev, width, dsf, theme)` and cache results in an LRU keyed by revision. Repeated `get_screenshot` calls on an unchanged frame are then free.
7. **Encode and resize with `sharp` 0.35** (libvips, Windows prebuilds). Use it for resizing to the LLM budget, decoding PNG to RGBA for the diff, and JPEG/WebP thumbnails. Draw marks in the DOM, not with a canvas library (section 2.4).

### 1.3 Deterministic rendering

- **Fonts:** serve real font files (Inter Variable, plus user fonts copied into `.canvas/assets/fonts`) with `@font-face` in both the editor iframes and the render shell. **Never use `local()`** in either. Then "agent sees what you see" holds on the same machine. Font discovery from paper-mirror should copy or serve the file, not reference it by name.
- **Launch flags** (community-sourced; Chrome guarantees none of them; [Argos guide](https://argos-ci.com/docs/learn/reliability-and-flakiness/flaky-tests/stabilize-text-rendering), [Chromium sRGB CL](https://codereview.chromium.org/2941393002)):
  `--force-color-profile=srgb` (no monitor-profile dependence), `--hide-scrollbars`, `--disable-lcd-text`, `--font-render-hinting=none` (mostly affects Linux and makes text slightly blurrier; skip it on Windows unless baselines flake), `--disable-renderer-backgrounding`, `--disable-background-timer-throttling`, `--disable-backgrounding-occluded-windows`. Do **not** force `--disable-gpu` for correctness. Headless-shell is already software-rendered.
- **Media emulation:** `page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme })`. Also inject `*,*::before,*::after{transition:none!important;animation-play-state:paused!important}` through the shell for measurement, plus `animations:'disabled'` at capture.
- **DSF:** 1 for lint and diff, 2 for "detail" views and exports, 3 only for exports.
- **Cross-machine determinism** (CI baselines) needs a pinned Playwright version and the same OS. Store visual-test baselines per platform (`*-win32.png`), which Playwright does by default.

### 1.4 Serving assets to the headless page

Load the shell from the local server's own origin (`127.0.0.1:<port>`), so assets are plain HTTP GETs that hit the HTTP cache. Images in the tree use `/__assets/<hash>.<ext>` URLs. Use `page.route` only to block anything external (`**/*` that isn't localhost → abort) so a render can never stall on the network. Don't use `data:` URIs for big images; they bloat every evaluate payload.

### 1.5 Measuring many rects and styles in one call

Use a single `evaluate` that walks `[data-id]` elements and returns **columnar arrays** (cheap to serialize):

```js
const els = document.querySelectorAll('[data-id]');
for (const el of els) {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);           // read only the ~15 props lint needs
  out.push([el.dataset.id, r.x, r.y, r.width, r.height,
            cs.color, cs.backgroundColor, cs.backgroundImage, cs.opacity, cs.fontSize, cs.fontWeight,
            cs.lineHeight, cs.overflow, cs.position, cs.visibility,
            el.scrollWidth > el.clientWidth + 1, el.scrollHeight > el.clientHeight + 1]);
}
// text nodes: Range#getClientRects() → actual line boxes (for contrast sampling, overflow and overlap)
```

- Do all reads first and no writes, so there is no layout thrash.
- Effective opacity is the product of the ancestors' `opacity`. Compute it in the same walk with a parent map.
- About 1–3k nodes take well under 50 ms.
- Line boxes from `Range.getClientRects()` are what axe-core uses to find where text actually sits. They are also the right sampling areas for contrast.

### 1.6 Memory/CPU budget on Windows

These are planning estimates; measure them in the Phase 7 benchmark:
- headless-shell browser process: ~100–150 MB
- each warm page with a medium frame: ~60–150 MB, rising with images

**Budget:** 2 pages ≈ 400–500 MB peak. Launch lazily on the first render, and close the browser after 10 minutes idle. Recycle a page after N renders (e.g. 200) or when `performance.memory`/CDP `Memory.getDOMCounters` grows. Restart the browser on crash (`browser.on('disconnected')`) with a queued retry.

---

## 2. Screenshots for LLMs

### 2.1 Anthropic vision limits (verified 2026-12-01, [Vision docs](https://platform.claude.com/docs/en/build-with-claude/vision))

- **Cost:** `⌈width/28⌉ × ⌈height/28⌉` visual tokens. The old `w·h/750` formula is obsolete.
- **Tiers:**

  | Tier | Long edge | Tokens | Models |
  |---|---|---|---|
  | Standard | 1568 px | 1568 | — |
  | High-res | 2576 px | 4784 | Claude 4.7 and later, automatic |

  Images over the limit are downscaled with the aspect ratio kept. High-res can cost about 3× more tokens.
- **Request limits:**
  - Max 8000×8000 px, 10 MB base64 per image on the API, 5 MB on Bedrock.
  - Above 20 images in one request, a stricter per-image dimension limit applies. The docs say to keep each side ≤ 3000 px. Claude Code users report a hard **2000 px** limit that breaks sessions with many large screenshots ([issue](https://github.com/anthropics/claude-code/issues/36535)).
  - Claude Code also caps MCP output with `MAX_MCP_OUTPUT_TOKENS` (default 25k).
- **Formats:** JPEG, PNG, GIF, WebP. The docs warn that lossy compression hurts text legibility.

Worked examples:

| Capture | Tokens (high-res tier) |
|---|---|
| 1440×900 frame @1× | 52×33 = **1716** (standard tier downsizes it to ≈1568) |
| 375×812 mobile @2× = 750×1624 | 27×58 = 1566 |
| 1440×5000 landing page | downscaled to 742×2576 → 4784 tokens, but text becomes unreadable |
| Thumbnail 512 px long edge | ≈ 19×12 = 228 |

### 2.2 Best resolution and format for UI critique

- **Default** `get_screenshot`: render at DSF 1, resize so the long edge is ≤ 1568 (`maxEdge` param, ≤ 2000 hard cap). Use **PNG** for UI. Use JPEG q≈85 or lossy WebP only when the frame is mostly photographic and the PNG would be > ~1.5 MB.
- **Tall frames:** use an **overview + zoom** pattern, the same one the computer-use tools use:
  1. Return an overview with the long edge ≤ 1568. Layout and rhythm are visible, small text is not.
  2. Return the element map.
  3. The agent calls `get_screenshot({ target: nodeId | rect, scale: 2 })` for crops.

  The alternative is auto-tiling into viewport-height tiles (e.g. 1440×1600, ≈2.9k tokens each), but cap it at 3 tiles per call.
- **Coordinates in the element map must be in the returned image's pixel space**, after resize. Also include `scale` so the agent can convert to frame coordinates. Mismatched coordinates are the most common bug in this kind of tool.
- **Auto-thumbnail after large writes:** WebP or JPEG, long edge 512, about 230 tokens. Make it opt-out per call and globally, because images add up fast in long agent sessions.

### 2.3 Multi-width responsive captures

`widths: [375, 768, 1440]` renders each width (only the viewport changes; the tree stays the same). Return **one contact-sheet image** (side by side, each scaled to the same height, labeled by width) rather than 3 images. That saves image count and keeps you under the 20-image threshold. Also run the layout-overflow lint per width (section 5.5) and return the findings as text.

### 2.4 Set-of-marks: does it help?

- **SoM** ([Yang et al. 2023](https://arxiv.org/pdf/2310.11441)) overlays numbered marks so the model answers with ids instead of coordinates. It gave big gains for GPT-4V grounding in 2023.
- On realistic web tasks the gain is small. In **VisualWebArena**, SoM moved GPT-4V from about 15.05% to 16.37% ([paper](https://arxiv.org/html/2401.13649v2)). A follow-up ablation found that visuals with SoM alone are insufficient, and that dropping the text representation hurts a lot ([arXiv 2409.12089](https://arxiv.org/pdf/2409.12089)).
- **OmniParser** (v1/v2) shows that marks plus *local semantics* (a caption per box) beat raw SoM ([arXiv 2408.00203](https://arxiv.org/abs/2408.00203)).
- For **UI critique** specifically, UICrit found that a **grid overlay made results worse than no prompting** because of visual noise. Patch numbering and edge coordinates helped box placement ([UICrit](https://arxiv.org/html/2407.08850v3)). A follow-up got the best results by iteratively refining with **zoomed-in patches** of candidate regions ([arXiv 2412.16829](https://arxiv.org/html/2412.16829v2)).

**Recommendation:**
- Keep the plan's `marks` option, **off by default**.
- Always return the text element map `[{ mark, id, name, type, box, text? }]`. This is the equivalent of the "text representation" that the benchmarks show matters.
- When marks are on:
  - mark only the chosen depth (default: direct children of the frame plus interactive nodes)
  - cap at about 40 marks
  - draw small inverse chips (white on black, 11 px) at the element's top-left, outside the box when there is room, with a 1 px outline box at 60% opacity
  - draw them in the page as a DOM overlay so they use the same fonts and DPR, and remove the overlay after capture
- Never use grids.
- For critique, encourage the agent's "zoom" step (crop at 2×) rather than denser marks.

---

## 3. Visual diff

| Lib (version) | Engine | Speed | AA handling | Output | Notes |
|---|---|---|---|---|---|
| **pixelmatch 8.0.0** (2026-10) | JS, typed arrays | Fast for frame-sized images; JS ceiling on ~18 MP+ | Intensity-slope AA detector, ignored by default (`includeAA`) | diff RGBA, `diffMask` (transparent bg), `diffColorAlt` (added vs removed), `ignoreMask`, `windowSize` (max mismatches in any N×N window) | Now compares in **OKLab with HyAB distance** ([README](https://raw.githubusercontent.com/mapbox/pixelmatch/main/README.md)). Zero deps; works on raw buffers from sharp. |
| **odiff-bin 4.5.0** | Zig + SIMD | About 5.5–6.7× faster than pixelmatch on full-page and 8K images (vendor benchmarks); slower on small images per Vizzly | `antialiasing: true` | file or buffer output, `ignoreRegions`, `diffOverlay`, `outputDiffMask`, `captureDiffLines/Cols` (gives the bbox) | `ODiffServer` keeps a process alive; `compareBuffers()` ([repo](https://github.com/dmtrkovalenko/odiff)). Native binary adds a packaging step for Electron later. |
| **@blazediff/core 2.0.3** | JS (plus native/wasm variants) | Claims ~7× pixelmatch | pixelmatch-compatible entry (`@blazediff/core/pixelmatch`) | same as pixelmatch | Self-reported benchmarks. Use it as a drop-in if pixelmatch is ever a bottleneck. |
| **looks-same 10** | JS (CIEDE2000 via color-diff) | Slower | `ignoreAntialiasing`, `ignoreCaret` | `getDiffArea`-style bounds, diff image | Stagnant (last release 2025-08). No reason to pick it. |

**Recommendation:** keep **pixelmatch 8** as in PLAN.md. Frame diffs at DSF 1 are 1–5 MP, which is the size where pixelmatch is competitive.

Make the tool output useful to an agent. open-pencil's `diff_pixels` returns ratio + one bbox + overlay; improve on it with regions:

1. Render before and after with the same width, DSF and theme. Pad the smaller image to the union size and report `sizeChanged`. open-pencil `padImage` does the same.
2. `pixelmatch(a, b, out, w, h, { threshold: 0.1, diffMask: true, diffColorAlt: [0,128,255] })` → count. Use `windowSize: 8` to compute a "max local change" that ignores dithering noise. Use it as the "significant change" signal.
3. **Regions:** downsample the mask into an 8×8 px cell grid, then run a connected-components pass with 8-neighbour flood fill and merge regions within 16 px. That gives `changedRegions[]`, sorted by area, max 10.
4. **Map regions to nodes:** intersect each region with the after-render element map and report the deepest node(s) that cover ≥ 50% of it: `changedNodes: [{id, name, coverage}]`. This tells the agent "your edit also moved the footer".
5. Output:
   - `{ changedRatio, changedPixels, changedRegions, changedNodes, sizeChanged }`
   - **one composite image**: before | after | overlay. The overlay is the after image at 30% plus the red/blue mask. Downscale it to the LLM budget.

**`compare_to_reference(frame, image)`:** a pixel diff against a mockup made in another tool is mostly noise: different text rendering, sub-pixel offsets, different content. Instead:
- align by scaling the reference to the frame width
- return a **side-by-side** image plus an **onion-skin** (50% blend) or edge-overlay (Sobel edges of the reference in one color over the render)
- return a global similarity score (SSIM via `ssim.js`, MIT) and per-region SSIM on a coarse grid to point at the worst areas

The model does the semantic judgment. Mark it clearly as "approximate".

---

## 4. Design tokens

### 4.1 Status of the standard

- **DTCG Format Module 2025.10 is the first stable version**, published 2025-10-28 ([announcement](https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/), [TR index](https://www.designtokens.org/tr/2025.10/)). It ships with the **Color Module** and the **Resolver Module** (Final CG Report).
- Format essentials ([format](https://www.designtokens.org/tr/2025.10/format/)):
  - **Files:** `.tokens.json`, media type `application/design-tokens+json`.
  - **Token properties:** `$value` (required), `$type` (inherited from groups, never inferred), `$description`, `$deprecated`, `$extensions` (reverse-domain keys; tools must preserve unknown data).
  - **Groups:** `$root` and `$extends`.
  - **Aliases:** `"{color.brand.500}"` points at a whole token, and JSON Pointer `$ref` can reach sub-values. Chains are allowed, cycles are errors.
  - **Types:**

    | Type | Value |
    |---|---|
    | `color` | object `{ colorSpace, components, alpha?, hex? }`, not a hex string |
    | `dimension` | `{ value, unit: 'px'\|'rem' }` |
    | `duration` | `{ value, unit: 'ms'\|'s' }` |
    | `fontFamily` | string or array of strings |
    | `fontWeight` | 1–1000 or named alias |
    | `cubicBezier` | array of 4 numbers |
    | `number` | JSON number |

    Composites: `strokeStyle`, `border`, `transition`, `shadow` (object or array), `gradient`, `typography`.
- **Modes and themes** live in the **Resolver Module** ([resolver](https://www.designtokens.org/tr/2025.10/resolver/)): a `*.resolver.json` with `version: "2025.10"`, `sets`, `modifiers` (e.g. `theme` with `contexts: { light: [...], dark: [...] }`, `default`) and `resolutionOrder`. You resolve with an input such as `{ "theme": "dark" }`, and later entries win.

### 4.2 Tooling (versions 2026-12-01)

- **Terrazzo 2.11** (`@terrazzo/cli`, `plugin-css`, `plugin-tailwind`): states full 2025.10 support **including resolvers**. The Tailwind plugin writes a v4 theme file (`tailwind-theme.css` by default) and leaves the rest of the Tailwind setup to you ([docs](https://terrazzo.app/docs/integrations/tailwind/), [plugin npm](https://www.npmjs.com/package/@terrazzo/plugin-tailwind)).
- **Style Dictionary 5.8.0** (2026-11-03): v5 made DTCG its base format, and its outputs use `.tokens.json` ([zeroheight note](https://help.zeroheight.com/hc/en-us/articles/48049028236187)). It has no first-party Tailwind v4 `@theme` format, so you would write a custom format.
- **open-pencil** `export_design_tokens` already writes `css` (`:root` plus mode scopes), `tailwind` (v4 namespaces in `@theme`, with `@custom-variant` per mode) and `dtcg` (one file per collection mode plus a resolver). It's a good shape to copy.

**Recommendation:** don't put Style Dictionary or Terrazzo in the hot path. The canvas needs live CSS variables on every token edit, and a ~200-line in-house compiler for the types you use is simpler and synchronous. Validate files with Valibot schemas that mirror DTCG. Write the user-facing export (Phase 6) so its output round-trips through Terrazzo, and add a Vitest that runs `@terrazzo/parser` on your export.

### 4.3 How to store `tokens.json`

Keep **one file** for agent ergonomics: one read and one write, which matches the plan. Make it DTCG-valid and put modes in `$extensions`:

```json
{
  "$schema": "https://www.designtokens.org/schemas/2025.10/format.json",
  "color": {
    "$type": "color",
    "neutral": { "950": { "$value": { "colorSpace": "srgb", "components": [0.039,0.039,0.039], "hex": "#0a0a0a" } } },
    "surface": {
      "$value": "{color.neutral.950}",
      "$extensions": { "dev.canvas-studio.modes": { "light": "{color.neutral.50}" } }
    }
  },
  "space": { "$type": "dimension", "4": { "$value": { "value": 16, "unit": "px" } } },
  "radius": { "$type": "dimension", "md": { "$value": { "value": 8, "unit": "px" } } },
  "shadow": { "$type": "shadow", "dialog": { "$value": { "color": "{color.black-45}", "offsetX": {"value":0,"unit":"px"}, "offsetY": {"value":24,"unit":"px"}, "blur": {"value":64,"unit":"px"}, "spread": {"value":0,"unit":"px"} } } },
  "$extensions": { "dev.canvas-studio": { "modes": ["dark", "light"], "defaultMode": "dark" } }
}
```

Mode values in `$extensions` follow the convention Terrazzo/Cobalt used before resolvers existed. On export, split them into standard resolver files (`tokens/base.tokens.json`, `tokens/light.tokens.json`, `tokens.resolver.json`) so other tools see pure 2025.10.

**Compile to CSS:**
- `:root { --color-surface: #0a0a0a; --space-4: 16px; ... }` and `[data-theme="light"] { --color-surface: #fafafa; }`
- Aliases become `var(--color-neutral-950)`, so alias edits propagate live.
- Emit `color()` / `oklch()` only when `colorSpace` isn't sRGB, plus a `hex` fallback.

**Bind nodes to tokens:**
- `tokenBindings: { "fills.0.color": "color.surface", "layout.gap": "space.4", "radius": "radius.md" }`. Keys are prop paths from the codec mapping table, values are DTCG token paths. Store the bound value too, as a cache of the resolved value, so files stay readable and the codec works without tokens. On load, re-resolve. If a binding is broken, keep the cached value and lint `broken-token-binding`.
- The renderer emits `var(--color-surface)` for bound props, so a mode switch or token edit restyles without touching nodes. Agent HTML may write `var(--color-surface)` or a Tailwind-ish `bg-surface`. The codec parses both into a binding.
- **Tailwind v4 mapping** for export ([theme docs](https://tailwindcss.com/docs/theme)):
  - `color.*` → `--color-*`
  - spacing: Tailwind uses one `--spacing` base and multiplies it. Your scale 2·4·6·8·10·12·14·16·24·44 is exactly `0.5…11 × 4px`, so keep `--spacing: 0.25rem` and let the spacing lint enforce the subset.
  - `radius.*` → `--radius-*`
  - type scale → `--text-*` with `--text-*--line-height`
  - `--font-*`, `--font-weight-*`, `--shadow-*`, `--tracking-*`, `--leading-*`
  - Modes: put semantic colors in `:root` / `.dark` and alias them in `@theme inline { --color-surface: var(--surface); }` (the shadcn v4 pattern), plus `@custom-variant dark (&:where(.dark, .dark *));`.

---

## 5. Lint

### 5.1 Contrast: WCAG 2.2 vs APCA

- **WCAG 2.2 SC 1.4.3** (AA): 4.5:1 for normal text, 3:1 for large text (≥ 24 px, or ≥ 18.66 px when bold ≥ 700). AAA is 7:1 and 4.5:1. **SC 1.4.11** (non-text, 3:1) covers UI component boundaries and icons. Add it as a rule for inputs, outline buttons and icon buttons with no fill. open-pencil's `color-contrast` uses the same constants and takes the **strictest run** in mixed-style text. Copy that.
- **APCA is not in WCAG 3.** WCAG 3 is still a Working Draft (updated 2026-03 and 2026-09). Its editor's note says the contrast algorithm is "yet to be determined", and APCA was pulled from the draft in July 2023 ([Roselli, Apr 2026](https://adrianroselli.com/2026/04/wcag3-contrast-as-of-april-2026.html), [W3C WCAG3](https://www.w3.org/WAI/WCAG3)). `apca-w3` is under a non-OSI "Limited W3 License". If you want Lc as an extra info field, `colorjs.io` 0.7 (MIT) has `contrast(…, 'APCA')`. **Gate on WCAG 2.2 only.**

### 5.2 Contrast against the *real* rendered background

Three ways to find the background:
1. **Computed-style compositing.** Walk the stack under the text (`document.elementsFromPoint` at a few points per line box), composite solid backgrounds with alpha and opacity, and give up on gradients, images, `backdrop-filter`, `filter`, blend modes and pseudo-elements. axe-core 4.14 does this and returns **"incomplete / needs review"** for gradients, background images and pseudo-elements ([axe rule](https://dequeuniversity.com/rules/axe/4.9/color-contrast), [axe#708](https://github.com/dequelabs/axe-core/issues/708)). open-pencil does geometric polygon clipping on the scene graph, which is fine for solid fills only.
2. **Pixel sampling with text knockout (recommended):**
   - Take a second capture of the frame with a capture-time `style` that makes text invisible but keeps layout: `[data-id]{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}`. Also hide carets and the mark overlay.
   - For each text node, sample the knockout image inside its line boxes (from `Range.getClientRects`) on a 2–4 px grid.
   - The foreground is the computed `color` × effective opacity, composited over each sampled background pixel.
   - Report the **worst 5th-percentile contrast** and the median. Fail on the percentile, so a few dark pixels in a photo don't fail the whole text.

   This handles gradients, images, blur, blend and pseudo-elements without special cases. The cost is one extra DSF-1 capture per lint run, using `optimizeForSpeed`.
3. **Hybrid:** fast path (1) when every layer is solid, (2) otherwise. Use (1) for live per-op lint summaries, which return in milliseconds without a capture, and (2) for full `lint`.

Run `axe-core` 4.14 headless in the same page (`axe.run(frameDoc, { runOnly: ['image-alt','button-name','link-name','label','heading-order','aria-*','list','listitem','landmark-*'] })`) for **semantic** checks only. Turn its `color-contrast` off, since your pixel method supersedes it. Map axe results back to `data-id`s. This gives a cheap, mature a11y pass that matters for export quality.

### 5.3 Near-duplicate colors

- Use **culori 4** (MIT): `differenceCiede2000()` and `differenceEuclidean('oklab')`.
  - ΔE00 ≈ 1 is just noticeable, and ≤ 2 is "same color" for UI purposes.
  - ΔEOK ≈ 0.02 is about the same threshold.
- Rules:
  - `near-duplicate-color`: ΔE00 ≤ 2 → warning, safe fix merges to the most-used or token-bound one. 2 < ΔE00 ≤ 5 → info with a suggestion.
  - `color-close-to-token`: unbound color within ΔE00 ≤ 2 of a token → safe fix binds the token.
- **Compare alpha separately.** Composite over the actual background before comparing, or treat colors with different alpha as distinct.
- open-pencil clusters with a custom distance at threshold 15. Use a perceptual metric with documented units instead. Update PLAN.md: ΔE < 3 → **ΔE00 ≤ 2**.

### 5.4 Touch targets

- **WCAG 2.2 SC 2.5.8 (AA): 24×24 CSS px minimum**, or enough spacing that 24 px circles centered on the targets don't overlap. Inline links in text are exempt.
- SC 2.5.5 (AAA) and Apple HIG: 44×44 pt. Material: 48×48 dp.
- open-pencil's recommended preset: 24, warning. Strict/a11y: 44, error. Recommended defaults here:
  - 24 px → warning on all frames, with the spacing exception computed from rects
  - 44 px → warning only when the frame width ≤ 480 (mobile), configurable in `lint.json`

  The plan's blanket 44×44 would flag every desktop toolbar icon.
- An "interactive element" means: tag `button`, `a`, `input`, `select`, `textarea`, `[role=button]`, `[onclick]` from agent HTML, or names matching /button|btn|link|tab|toggle|chip|icon-button/i, or component instances with an interactive behaviour.

### 5.5 Layout bugs

- **Text overflow/clipped:** `scrollWidth > clientWidth + 1` or `scrollHeight > clientHeight + 1` on the text element or its nearest clipping ancestor (`overflow != visible`).
  - With `-webkit-line-clamp` / `maxLines`, clipping is intended. Report info only if `text-overflow: ellipsis` is absent.
  - For `text-wrap: nowrap` auto-width text inside a fixed parent, compare the text line-box right edge with the parent's content box.
- **Child outside frame:** the node rect isn't contained in the frame rect (1 px tolerance). Error if the frame clips (content hidden), info if it doesn't.
- **Unintended overlap:** compare sibling pairs only (O(n²) per parent, fine). Overlap area > 1 px² where at least one is text or interactive, both are visible, and neither is `position:absolute` with an explicit z-order intent such as a badge or decoration named /badge|decor|bg|overlay/. In auto-layout parents any overlap is a bug, except negative gap (Phase 9).
- **Fixed widths that break:** render at 375 and 1440 (or the frame's declared breakpoints) and flag `documentElement.scrollWidth > innerWidth` (horizontal scroll), new text overflow, and children overflowing their parent. Only for frames marked "responsive"; otherwise it's noise.
- **Absolute inside auto-layout used to fake layout:** ≥ 2 absolute children whose rects line up in a row or column with near-equal gaps → suggest auto-layout.

### 5.6 Tools to learn from

- **axe-core 4.14**: rule metadata model (`id`, `impact`, `tags`, `helpUrl`) and the three-way result (pass / violation / **incomplete**). Adopt "incomplete" so the agent knows when to look at the picture.
- **Design Lint** (Figma plugin, open source): missing styles (fills, strokes, effects, text, radius) by node with "select all matching" and a fix-by-style picker. This is the model for your design-system rules.
- **Stark**: contrast plus vision simulations. A simulation is optional; skip it.
- **open-pencil lint**: presets (`recommended` / `strict` / `accessibility`), `fix` (safe) vs `suggestions` (needs judgment), `lint_fix` with `suggestions: true` to apply first suggestions, and a `remaining` summary. Copy this API shape directly.

### 5.7 Severity and fix model

```
Finding { rule, severity: 'error'|'warning'|'info', status: 'violation'|'needs-review',
          nodeId, nodeName, path, message, measured?: {...}, fix?: Op[] (safe), suggestions?: {label, ops}[] }
```

- **error:** ships broken or inaccessible. Contrast fail, clipped text, content outside a clipping frame, image without alt (in export).
- **warning:** probably wrong. Off-scale values, target < 24, near-duplicate colors, overlap.
- **info:** hygiene. Unbound tokens, naming, deep nesting.

**Safe fix** = deterministic and visually ≤ 1 px or ≤ ΔE00 2: bind an exact or near token, snap to the nearest scale value within tolerance, merge near-duplicates.
**Suggestion** = changes appearance: raise contrast (pick the nearest token color that passes, by OKLCH lightness search), grow a target with padding, convert to auto-layout.

`lint_fix` applies safe fixes as one undo step, then re-measures and returns the remaining summary. The per-mutation summary uses only the fast path: no capture, counts plus the top 3 errors.

---

## 6. React + Tailwind export (and HTML/CSS)

### 6.1 How others do it

- **Figma Dev Mode:** Figma explicitly moved codegen to a secondary "augment, don't automate" role, with about 80 codegen plugins ([Figma blog](https://www.figma.com/blog/figma-dev-mode-codegen-plugins/)). The **Figma MCP server** `get_design_context` returns **React + Tailwind as reference code**, plus `get_screenshot`, `get_metadata` (XML outline), `get_variable_defs` and Code Connect mappings so the agent uses your real components ([tools](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/)). That is the same split PLAN.md has (deterministic export plus `get_jsx` for agent-assisted export). Keep it.
- **Builder Visual Copilot:** AI flattens design into a hierarchy, the open-source **Mitosis** compiler emits multi-framework code, an LLM pass refines it to your framework and styling, and AI maps components to your repo's components ([Builder](https://www.builder.io/blog/figma-to-code-visual-copilot)).
- **Locofy / Anima:** they rely on designer **tagging** (this layer is a button, input, component; responsive rules) plus LLM passes. Vendor claims, not verified here.
- **v0:** LLM generation from prompt or screenshot onto shadcn/ui + Tailwind. Idiomatic, but not faithful to a design.
- **FigmaToCode** (open source): deterministic, Tailwind v3/v4, optional "round to nearest Tailwind token", **no invented semantics or accessibility**, warns when something doesn't translate, and calls its output "editable starter code" ([README](https://raw.githubusercontent.com/bernaferrari/FigmaToCode/main/README.md)).
- **open-pencil `codegen.md`:** prompt-driven. Survey (tokens, typography, spacing), then decompose (clusters → components, props, variants, slots), then generate bottom-up, then verify. For Tailwind, only semantic colors become CSS variables, everything else uses utilities. It adds default hover, focus and active states.

**Common pitfalls:**
- div soup and lost semantics
- absolute positioning copied from design coordinates
- fixed pixel widths everywhere, so nothing is responsive
- magic numbers instead of the scale
- missing `min-w-0` on flex children, so text overflows
- Figma's inside or center strokes changing box size
- letter-spacing in % vs em
- unitless vs px line-height
- icons exported as `<img>` with fixed colors
- no alt or labels
- duplicated variant markup

### 6.2 Pipeline (deterministic)

1. **IR:** node tree → `{ tag, attrs, styles: Record<cssProp, value>, children, nodeRef }`, using the **same codec mapping table** as the renderer, so export can't drift from the canvas. Strip the editor-only parts: the `data-id`s are kept only when the user asks for them, and the stroke overlay pseudo-elements become `box-shadow: inset` / `outline` with offset.
2. **Semantic inference**, in order of precedence:
   - (a) the tag preserved from agent HTML (store `tag` on the node; agents already write `<button>`, `<nav>`)
   - (b) explicit semantics set in the properties panel (Phase 6 field: `semantic: 'button'|'link'|'heading'|'list'|...`)
   - (c) heuristics:
     - largest text per frame → `h1`, then the ranked size tiers → `h2`/`h3`
     - a short single-line text in a padded, filled or stroked frame of height ≤ 56 → `button`
     - ≥ 3 structurally identical siblings → `ul > li`
     - a top horizontal bar with ≥ 3 link-like texts → `header > nav`
     - an image node → `img` with `alt` from the node name (lint if the name is a default name)
     - an SVG with a single color → icon component

   Mark heuristic guesses with a comment, or list them in an export report.
3. **Styles → Tailwind:**
   - For each declaration, emit an **arbitrary candidate**: `p-[16px]`, `gap-[12px]`, `bg-[#0a0a0a]`, `rounded-[8px]`, `[corner-shape:superellipse(1.5)]`. Token-bound props emit `bg-(--color-surface)`.
   - Load the target project's Tailwind CSS (its `@import "tailwindcss"; @theme{…}` plus your exported token theme) with `__unstable__loadDesignSystem(css, { base })` from `tailwindcss` 4.3.5.
   - Call `designSystem.canonicalizeCandidates(classes, { rem: 16, collapse: true, logicalToPhysical: true })`. Since 4.1.15 this has been heavily developed: arbitrary values to bare/theme values, matching hex against theme colors, collapsing `mt-2 mr-2 mb-2 ml-2` to `m-2`, combining `text-*`/`leading-*`, and the 4.3.x canonicalization fixes ([CHANGELOG](https://github.com/tailwindlabs/tailwindcss/blob/main/CHANGELOG.md); `DesignSystem` in `packages/tailwindcss/src/design-system.ts` exposes `canonicalizeCandidates`, `candidatesToCss`, `getClassOrder`). The public CLI equivalent is `tailwindcss canonicalize` (present in 4.3.4).
   - The canonicalizer uses the **user's** theme, so `p-[16px]` becomes `p-4` only when the spacing base allows it, and `bg-[#0a0a0a]` becomes `bg-neutral-950` (or `bg-surface` with your theme). Anything off-scale stays arbitrary, which is what PLAN.md asks for.
   - **Verify** each element's class list with `candidatesToCss` and compare the declarations to the IR. If they don't match, fall back to the arbitrary form.
   - Sort with `designSystem.getClassOrder` (the same order prettier-plugin-tailwindcss uses).
   - The API is `__unstable__`: pin the tailwindcss version and wrap it in one adapter module. If it breaks, shell out to the `tailwindcss canonicalize` CLI.
   - **Do not use `css-to-tailwindcss`** (1.1.2 depends on tailwindcss ^3.2, so it's v3-only).
4. **Layout mapping notes:**
   - fill on the main axis → `flex-1 min-w-0` (or `min-h-0`)
   - fill on the cross axis → `self-stretch`
   - hug → no size
   - fixed on the root frame → `w-full max-w-[1440px] mx-auto` (configurable "responsive root"), not `w-[1440px]`
   - absolute children → `absolute` with a `relative` parent
   - `clip` → `overflow-hidden`
   - text auto-width → `whitespace-nowrap`
   - letter-spacing % → `em`
   - line-height px → `leading-[…]`, or canonicalized to the `text-*/…` modifier
5. **Components** (Phase 5 model → files):
   - one `.tsx` per main component, PascalCase from the name
   - `type Props = { variant?: 'primary'|'secondary'; size?: 'sm'|'md'; disabled?: boolean; label: string; icon?: ReactNode; className?: string }`
   - variant styles as a typed `const variants = { primary: '…', secondary: '…' } as const` lookup. No runtime dependency; offer `cva` as an option.
   - boolean props → `{showIcon && …}`
   - text props → string children or props
   - instance-swap props → `ReactNode`
   - `className` merged last
   - instances → `<Button variant="primary" label="Buy" />`
   - repeated identical subtrees that aren't components: don't auto-extract by default (it surprises people). Offer it as an export-report suggestion (open-pencil `analyze_clusters` idea).
6. **Assets and icons:**
   - images copied to `public/` or `assets/` with content-hash names, plus `width`/`height` attributes to avoid layout shift
   - SVG vectors: run svgo, replace a single fill color with `currentColor`, emit `export function IconArrow(props: SVGProps<SVGSVGElement>)` with `aria-hidden` by default and `role="img"` + `<title>` when the node is marked meaningful
   - fonts: emit the `@font-face` CSS and copy WOFF2 files, or note "uses Inter from your app"
7. **Accessibility:**
   - `alt` on every `img`
   - `type="button"` on buttons
   - `aria-label` for icon-only buttons (from the node name)
   - real `<label>` for inputs when a nearby text node is the label
   - `focus-visible:` ring utilities on interactive elements (open-pencil adds hover, active and focus defaults; do it only behind an option, since deterministic export shouldn't invent visuals)
8. **Formatting:** call `prettier.format(code, { parser: 'typescript', plugins: [await import('prettier-plugin-tailwindcss')], tailwindStylesheet: './app.css' })` with Prettier 3.10 and prettier-plugin-tailwindcss 0.8. Classes are already sorted, so the plugin is a safety net. Generate code from strings or `@babel/generator`, then run Prettier once per file.
9. **Verification (strongly recommended):** compile the exported tree with `@tailwindcss/node` (or the CLI), mount it in a render-pool page (React 19 `renderToStaticMarkup` is enough: no JS behaviour needed), screenshot it at the frame width, and pixel-diff it against the canvas render with the same section 3 machinery. The export report lists regions that differ. This makes "drops into Next.js and looks identical" a test you can check.

### 6.3 HTML/CSS export

- Same IR. One class per styled node, named from the layer name (kebab-case, deduped with a suffix), BEM-ish under a frame root class. Merge identical declaration blocks.
- Tokens as CSS variables in `:root` plus `[data-theme=…]` blocks, and bound props as `var(--…)`.
- Emit `index.html` + `styles.css` + `assets/` + `fonts/` (`@font-face` with relative URLs).
- Optional `lightningcss` pass for minify and vendor prefixes.
- Keep the semantic tags from 6.2 step 2. `data-id` off by default.

---

## 7. Image, PDF and SVG export from headless Chromium

- **PNG/JPG/WebP:**
  - `screenshot` with a `clip` on the node rect, expanded by the effect bounds
  - DSF 1/2/3 via a per-job device-metrics override
  - `omitBackground: true` for transparent PNGs. The frame root background must be transparent in the export render.
  - JPEG `quality` 90 default
  - per-layer export settings `{ format, scale, suffix }` stored on the node, as in Figma
- **PDF** (`page.pdf`, Chromium only; [Page API](https://playwright.dev/docs/api/class-page)):
  - `await page.emulateMedia({ media: 'screen' })` so print styles don't kick in
  - `width`/`height` = frame px, `margin: 0`, `printBackground: true`, `tagged: true` (accessible PDF), `outline: true` (both since Playwright 1.42), `preferCSSPageSize: false`
  - Text stays real, selectable text with embedded subset fonts.
  - Caveats: `filter`, `backdrop-filter`, blur shadows and some blend modes are rasterized or approximated. `position: fixed` repeats per page. Keep `break-inside: avoid` on the root so it stays one page.
  - Multi-frame: render each frame to its own PDF and merge with **pdf-lib** (MIT). This avoids mixed page sizes in one print job.
- **SVG:**
  - HTML/CSS has no faithful SVG representation. A `<foreignObject>` wrapper only renders in browsers and is useless in Figma or Illustrator.
  - **satori** 0.64 (MPL-2.0) supports only a CSS subset.
  - **dom-to-svg** has been unmaintained since 2021.
  - The faithful route for frames is **PDF → SVG with mupdf** 1.28 (`mupdf` npm, AGPL-3.0; fine for personal use, but it makes the project AGPL if shared). Text becomes glyph paths and effects become embedded rasters.
  - **Recommendation:** SVG export for vector, icon and boolean nodes (Phase 8, straight from the path model; open-pencil `io/formats/svg` is a good reference). For frames, offer PNG and PDF. Add "SVG (outlined, via PDF)" only if someone actually needs it.

---

## 8. Proposed changes to PLAN.md

1. **Tech stack:**
   - "Playwright Chromium" → "Playwright 1.65+ with `chromium-headless-shell`, CDP session for per-job DSF and fast captures"
   - add `sharp` (resize, encode, decode)
   - "Image diff: pixelmatch" → "pixelmatch 8 (OKLab), regions + node mapping"
   - add `culori` (ΔE00), `axe-core` (semantic a11y checks only)
   - export: `tailwindcss` design-system canonicalizer, `prettier` + `prettier-plugin-tailwindcss`, `pdf-lib`
2. **Phase 4 render service:** "pool of headless pages" → "2–3 warm shell pages that load fonts, tokens and frame-runtime once, with trees patched via `evaluate`". Add LRU caching by `(frameId, rev, width, dsf, theme)`, lazy launch and idle shutdown.
3. **`get_screenshot`:**
   - add `maxEdge` (default 1568, hard cap 2000)
   - element-map coordinates in returned-image space plus `scale`
   - `marks` off by default, capped at ~40, depth-limited
   - `widths[]` returns one contact sheet
   - document the overview + zoom workflow in `get_guide`
4. **`diff_screenshot`:** return `changedRegions[]` and `changedNodes[]` plus a single before|after|overlay composite, not just one box.
5. **`compare_to_reference`:** side-by-side or onion-skin plus SSIM, labeled approximate. No pixelmatch.
6. **Tokens:** `tokens.json` = **DTCG 2025.10** (color objects, `{value,unit}` dimensions, `{alias}` refs), modes in `$extensions["dev.canvas-studio.modes"]`, export to the standard resolver layout. `tokenBindings` values are DTCG paths, with cached resolved values.
7. **Lint catalog:**
   - "Interactive < 44×44" → "< 24×24 (WCAG 2.5.8) warning; 44 on mobile-width frames"
   - "ΔE < 3" → "ΔE00 ≤ 2 merge (safe), 2–5 info"
   - add **non-text contrast 3:1 (1.4.11)**, **broken token binding**, and **axe semantic checks** (alt, names, headings, lists)
   - contrast measured by **text-knockout pixel sampling** (5th percentile), with a solid-color fast path for per-op summaries
   - add the `needs-review` status
   - presets `recommended / strict / accessibility` as in open-pencil
8. **Phase 6:**
   - React export uses arbitrary candidates → Tailwind `canonicalizeCandidates` + `getClassOrder` against the target theme
   - semantic tag preserved from agent HTML plus a `semantic` node field
   - add **automatic export verification** (render the export, pixel-diff against the canvas)
   - SVG export limited to vector nodes. Frame "SVG" is dropped or behind mupdf.
   - multi-frame PDF via pdf-lib merge
9. **Section 2 data model:** add `tag?: string` / `semantic?:` and per-node `exportSettings?: {format, scale, suffix}[]`.

---

## Sources

- Anthropic Vision docs (token formula, tiers, limits): https://platform.claude.com/docs/en/build-with-claude/vision
- Anthropic vision coordinates / resizing: https://platform.claude.com/docs/en/build-with-claude/vision-coordinates
- Claude Code large-image session issue: https://github.com/anthropics/claude-code/issues/36535
- Playwright release notes: https://playwright.dev/docs/release-notes ; Page API: https://playwright.dev/docs/api/class-page
- Playwright headless-shell change (1.49): https://github.com/microsoft/playwright/issues/33566
- CDP Page domain: https://chromedevtools.github.io/devtools-protocol/tot/Page/
- Text rendering stabilization: https://argos-ci.com/docs/learn/reliability-and-flakiness/flaky-tests/stabilize-text-rendering
- Chromium force sRGB for tests: https://codereview.chromium.org/2941393002
- Set-of-Mark prompting: https://arxiv.org/pdf/2310.11441
- VisualWebArena: https://arxiv.org/html/2401.13649v2 ; element-ordering ablation: https://arxiv.org/pdf/2409.12089
- OmniParser: https://arxiv.org/abs/2408.00203 ; v2: https://www.microsoft.com/en-us/research/articles/omniparser-v2-turning-any-llm-into-a-computer-use-agent/
- UICrit: https://arxiv.org/html/2407.08850v3 ; Visual prompting with iterative refinement: https://arxiv.org/html/2412.16829v2
- pixelmatch README: https://raw.githubusercontent.com/mapbox/pixelmatch/main/README.md
- odiff: https://github.com/dmtrkovalenko/odiff ; benchmark discussion: https://vizzly.dev/blog/honeydiff-vs-odiff-pixelmatch-benchmarks
- blazediff: https://jsr.io/@blazediff/core@2.0.0
- DTCG stable announcement: https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/
- DTCG 2025.10 reports: https://www.designtokens.org/tr/2025.10/ ; format: https://www.designtokens.org/tr/2025.10/format/ ; resolver: https://www.designtokens.org/tr/2025.10/resolver/
- Terrazzo Tailwind: https://terrazzo.app/docs/integrations/tailwind/ ; https://www.npmjs.com/package/@terrazzo/plugin-tailwind
- Style Dictionary v5 / DTCG (zeroheight): https://help.zeroheight.com/hc/en-us/articles/48049028236187 ; changelog: https://github.com/amzn/style-dictionary/blob/main/CHANGELOG.md
- Tailwind theme variables: https://tailwindcss.com/docs/theme
- Tailwind CHANGELOG (canonicalization, 4.3.5): https://github.com/tailwindlabs/tailwindcss/blob/main/CHANGELOG.md
- Tailwind DesignSystem source: https://github.com/tailwindlabs/tailwindcss/blob/main/packages/tailwindcss/src/design-system.ts
- eslint-plugin-better-tailwindcss canonical classes rule: https://raw.githubusercontent.com/schoero/eslint-plugin-better-tailwindcss/HEAD/docs/rules/enforce-canonical-classes.md
- WCAG 3 contrast status (Roselli, Apr 2026): https://adrianroselli.com/2026/04/wcag3-contrast-as-of-april-2026.html ; W3C WCAG 3 intro: https://www.w3.org/WAI/WCAG3 ; March 2026 draft: https://www.w3.org/WAI/news/2026-03-03/wcag3
- axe-core color-contrast: https://dequeuniversity.com/rules/axe/4.9/color-contrast ; background-range discussion: https://github.com/dequelabs/axe-core/issues/708
- Figma Dev Mode codegen: https://www.figma.com/blog/figma-dev-mode-codegen-plugins/ ; Figma MCP tools: https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/
- Builder Visual Copilot: https://www.builder.io/blog/figma-to-code-visual-copilot
- FigmaToCode: https://raw.githubusercontent.com/bernaferrari/FigmaToCode/main/README.md
- npm registry (versions checked 2026-12-01): playwright 1.65.1, puppeteer 25.19.0, pixelmatch 8.0.0, odiff-bin 4.5.0, @blazediff/core 2.0.3, looks-same 10.0.1, culori 4.0.2, colorjs.io 0.7.1, apca-w3 0.1.9 (Limited W3 License), axe-core 4.14.1, tailwindcss 4.3.5, prettier 3.10.1, prettier-plugin-tailwindcss 0.8.1, style-dictionary 5.8.0, @terrazzo/* 2.11.0, css-to-tailwindcss 1.1.2 (tailwindcss ^3), sharp 0.35.6, satori 0.64.2, dom-to-svg 0.12.2 (2021), mupdf 1.28.6 (AGPL), @modelcontextprotocol/sdk 1.32.2 — https://registry.npmjs.org/
- open-pencil (local reference): packages/core/src/tools/analyze/diff/visual.ts, lint.ts, colors.ts; packages/core/src/lint/presets.ts, rules/color-contrast.ts; tools/codegen/tokens.ts, component-map.ts; tools/prompts/codegen.md; io/formats/design-tokens/types.ts, pdf/export.ts
