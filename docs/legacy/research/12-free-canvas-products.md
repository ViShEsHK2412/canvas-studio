# 12 — Free canvas and design products we had not researched

> Research date: 2026-12-01. Scope: free (fully free, free tier, or free for personal use) canvas and design tools, **excluding** everything already covered in 00–11 (Figma, Paper, Penpot, open-pencil, FigCraft family, doop, Onlook, GrapesJS, Puck, tldraw, Excalidraw, Leafer, Konva, Fabric, Pixi, Grida, Graphite, Polotno, Webstudio, Plasmic, Frameground, Easel, UICanvas, Open Design, Inkscape, Lunagraph, paper-mirror, DialKit/Scaena).
> Method: web search plus vendor pages. Prices in 2026 move fast and aggregators disagree; where only third-party sources exist, this is flagged.

---

## TL;DR

- **Status changes this year:** **Motiff has been discontinued** (its homepage says so; one source dates the shutdown to June 2026). **Visily may have shut down on 2026-10-31** (single competitor source, unconfirmed). **Akira** (Linux) is dormant (last Debian upload 2022). Drop all three.
- **Most relevant to Canvas Studio, in order:** **pen.dev** (formerly Pencil.dev), **Lunacy**, **Affinity by Canva**, **Framer**, **Claude Design**, **Google Stitch**, **Subframe**. Then Webflow, v0, Rive, Jitter, Spline. Sketch is not free (30-day trial only).
- **New finding:** **Lunacy now ships an MCP server and a bring-your-own-model AI chat** (v12–v15, 2026). Together with pen.dev, that makes two "local-first canvas + agent via MCP" products. pen.dev's `.pen` schema is the closest published analogue to our node tree.
- **Try these for ~10 minutes each before building:** Lunacy, pen.dev, Affinity (Vector studio), Framer, plus Claude Design if the user's Claude plan includes it. What to watch for is at the end.

---

## 1. pen.dev (formerly Pencil.dev): the closest analogue

- **URL:** https://www.pen.dev, docs at https://docs.pen.dev
- **What:** an "agentic canvas". It is a vector/UI design editor whose `.pen` files live next to your code and are edited both by people and by coding agents.
- **Price:** Free plan at $0: full local-first editor, local `.pen` files, MCP access, CLI/headless editor, components/variables/themes/scripts/shaders, HTML/code export. The limits are **"5 days / month designing with an agent"**, "1 agent at a time" and 25 image/SVG generations a month. Pro is $16/user/mo (3 parallel agents) and Ultra $48 (6 parallel agents). The page states that "the editor and MCP access are included on every plan" ([pricing](https://pen.dev/pricing)). Older reviews that call it "completely free" are out of date.
- **Open source:** no. The `.pen` schema is published as a "live spec" (TypeScript schema is authoritative) with no license stated.
- **Platform:** desktop app (macOS/Windows/Linux), web at app.pen.dev, VS Code/Cursor extension, Chrome extension (webpage → editable layers), and a CLI.
- **Agent workflow (the key part):** an external MCP client talks to the server over stdio. The server reaches the **running app** through a Unix socket or a Windows named pipe. Tools are `get_style`, `read_skill`, `get_app_state`, `execute`, `save`, `comments` (AI posts carry an `[AI]` prefix, and "only the owner can resolve"), `browser`, and opt-in `spawn_agents` ([AI integration](https://docs.pen.dev/getting-started/ai-integration)). Note the very small tool surface. A single `execute` tool plus a `read_skill` tool that teaches the agent the schema replaces dozens of granular tools. The docs tell agents to call `get_app_state()` first to confirm which document is active. The app must be running for external agents to work.
- **Document model** ([.pen format](https://docs.pen.dev/for-developers/the-pen-format)):
  - Node types: `frame, group, rectangle, ellipse, path, polygon, text, note, icon, script, browser, ref, variants`.
  - Layout: absolute by default, or `layout: horizontal|vertical` with `gap/padding/justifyContent/alignItems`. Sizing is `fit_content` / `fill_container` with a fallback such as `fit_content(100)`.
  - Components: `reusable: true` makes a component and a `ref` node makes an instance. Overrides go in a `descendants` map keyed by ID paths like `"ok-button/label"`, and "/" is therefore banned in IDs. `slot` frames list suggested components.
  - Variables: `$color.background` references, multi-value variables resolved by **theme axes** (`mode`, `spacing`). A `theme` property on a node applies to its whole subtree.
  - The file carries a schema `version`, and old files are migrated on open.
- **What it does best for us:** it validates our plan almost one-for-one (Figma vocabulary, JSON doc, local files, MCP, one canvas for human and agent). Worth borrowing: (1) the **`descendants` override map keyed by ID path**, (2) **theme axes** for variables, (3) a **`read_skill` tool** so the agent pulls the schema and guidance on demand instead of carrying it in every tool description, (4) `get_app_state` as the first call, (5) `[AI]`-tagged comments. Its renderer is a custom **WebGL** pipeline ("thousands of layers stay smooth"), so unlike us it is *not* real DOM. It exports HTML/Tailwind rather than rendering it, which is the main contrast with our A2 decision.
- **Doesn't fit:** paid team tiers and hosted models, shared links. The user already has the `pencil` MCP server connected in this environment, so it is trivial to try.

## 2. Lunacy (Icons8): free, offline, and now agent-ready

- **URL:** https://icons8.com/lunacy, web version at lunacyapp.com
- **Price:** "completely free, both for personal and commercial use" ([docs](https://lunacy.docs.icons8.com/raw/subscriptions.md)). Paid add-ons cover high-res/SVG assets without attribution ($9.99/mo) and unlimited cloud documents ($4.99/mo; free cloud allows 10 docs).
- **Open source:** no (freeware).
- **Platform:** Windows, macOS, Linux (.deb, Flatpak, Snap), plus a web version. Works offline with local files. The built-in icon/photo/illustration catalogue is searchable offline as of v15.
- **2026 changes** ([release notes](https://lunacy.docs.icons8.com/release-notes/)):
  - v12 (Feb 9): drag-reorder of auto-layout children on canvas, progressive loading of huge pages, the full web version, AI chat (Claude/Gemini/OpenAI/Grok, "no API keys required, free"), and new MCP methods.
  - v13 (Mar 3): reads and writes **Sketch stack layouts**, Linux installer.
  - v14 (Apr 29): **snapping to auto-layout wrap, frame padding and frame bounds**, improved vector snapping, a divide-selection operation, rendering speedups.
  - v15 (Nov 28): auto layout **10–100× faster** on large pages, BYO OpenAI-compatible model, MCP tools to "manage documents and pages, edit components, styles, and variables".
- **What it does best for us:** it proves a **native desktop, offline, account-optional Figma-like editor** can feel fast. Its native format is `.sketch`, it imports Figma, and it has built-in assets. Its snapping list in v14 (padding edges, wrap rows, frame bounds) is a good checklist for our snapping work. "Drag to reorder inside auto layout" is a must-have interaction. The BYO model plus MCP combination is the same direction as ours.
- **Doesn't fit:** built-in AI generators (avatars, upscaler, text generator) and cloud/team features. It is a C#/native app, not HTML rendering.

## 3. Affinity by Canva: the best "feel" benchmark, now free

- **URL:** https://www.affinity.studio
- **Price:** Canva relaunched Affinity on 2025-10-30 as one app (Designer + Photo + Publisher merged) that is **free for everyone**. A free Canva account is required on first launch, and it works offline afterwards. AI features (generative fill, upscale, object selection, etc.) need Canva Pro (~$120/yr). Reviewers call it "more freemium than free" ([TechRadar 2026 review](https://www.techradar.com/pro/affinity-by-canva-2026-review), [MacRumors](https://www.macrumors.com/2025/10/31/canva-relaunches-affinity-free-app/), [Engadget](https://www.engadget.com/apps/affinity-resurfaces-as-an-all-in-one-illustration-photo-editing-and-layout-app-204833289.html)).
- **Open source:** no. **Platform:** native macOS and Windows desktop. Reports conflict on whether an iPad version is out yet.
- **2026 releases:** 3.1 (Mar), 3.2 (Apr), and 3.3 (Sep 15, "60+ features"). 3.3 adds a **Scripting Studio, a dedicated JavaScript workspace where one script runs across Pixel, Vector and Layout studios** ([CG Channel](https://www.cgchannel.com/2026/09/canva-releases-affinity-3-3/)). It shipped alongside the "Canva ProSuite" bundle (Affinity + Cavalry + Flourish + Leonardo).
- **What it does best for us:**
  - **Studios (formerly personas):** Vector, Pixel and Layout workspaces that switch mid-document without saving. You can clone a studio and trim it to the tools you want. This is a clean model for "modes" without separate apps. For us that could mean a Design mode and an Inspect/Code mode.
  - **Editing feel:** Affinity is known for smooth pan/zoom at extreme zoom and for its snapping candidates and snapping manager (configurable snap sources and a candidate list). The Trace tool (raster → vector) is rated "remarkably good". It auto-creates a layer when you draw in an unlayered area. Tools hidden in a group open as a floating flyout that follows the active tool, and tooltips are rich with "learn more" links.
  - **Scripting Studio** shows a desktop design app moving toward scriptability, which is our "one command registry" in another form.
- **Doesn't fit:** raster painting, RAW development, print layout. It is a native vector engine, not HTML. Use it to calibrate feel, not as an architectural reference.

## 4. Framer: layout model and the "agent edits the live site" workflow

- **URL:** https://www.framer.com
- **Price:** Free plan with Framer subdomain and no custom domain. Framer's June 2026 pricing post says Free includes **500 AI credits that "reset every day"** (capped monthly below Basic's 1,000, roughly two landing pages a day) and that agents are available "on every plan" ([Framer blog](https://www.framer.com/blog/ai-credits-simpler-plans-and-lower-prices/)). Paid plans are Basic $10 and Pro $30. Trackers report Framer flipping free credits between one-time and recurring during 2026 ([PricingSaaS](https://pricingsaas.com/companies/framer/diffs/2026W47)).
- **Open source:** no. **Platform:** web plus a desktop wrapper. Hosted only.
- **Agents/MCP:** an official remote MCP server at `https://mcp.framer.com/mcp` (Streamable HTTP + OAuth). Agents "create pages, edit layouts, update content, manage CMS collections" and code components. **"Framer can stay closed while the agent works"**, and you review changes on the canvas afterwards ([Framer help](https://www.framer.com/help/articles/getting-started-with-framer-mcp/)). The older local `@framer/agent` CLI bridge still covers more, such as localization. The homepage now positions Framer as "the design agent", with a canvas-native agent and side-by-side layout variants.
- **What it does best for us:**
  - **Layout that is literally CSS:** Stacks (flex) and Grid, Fixed/Relative/Fit/Fill sizing, breakpoints as side-by-side frames, sticky/absolute positioning. The canvas renders real DOM, so it is the nearest shipping product to our A2 decision. Notice how Framer surfaces flex in a panel without CSS jargon, and how dragging into a stack shows insertion lines.
  - **Agent works while the editor is closed** matches our "server owns the document" principle.
  - Code components on the canvas.
- **Doesn't fit:** hosting/CMS/publishing, multiplayer, cloud-only files, and no local file ownership.

## 5. Claude Design (Anthropic Labs)

- **URL:** https://claude.ai (Claude Design), announced 2026-04-17 ([Anthropic](https://www.anthropic.com/news/claude-design-anthropic-labs), [TechCrunch](https://techcrunch.com/2026/04/17/anthropic-launches-claude-design-a-new-product-for-creating-quick-visuals/))
- **Price:** not free standalone. It is included with Claude Pro/Max/Team/Enterprise and draws on subscription limits, so it is "free" only if the user already pays for Claude. Research preview.
- **Open source:** no. **Platform:** web (hosted).
- **Workflow:** chat on one side and a live canvas on the other. You refine by **inline comments on specific elements, direct text edits, and "adjustment knobs" for spacing/color/layout**, including "custom sliders (made by Claude)". You can then ask Claude to apply a change across the whole design. During onboarding it reads your **codebase and design files to build a design system**, and you can keep several. Exports are PDF, PPTX, standalone HTML and Canva. A **handoff bundle passes to Claude Code with one instruction**. A later update added direct on-canvas edits and better design-system consistency.
- **What it does best for us:** two ideas map onto our plan. (1) **Agent-generated sliders**, where the agent exposes the knobs it thinks matter. This is DialKit-style tuning driven by the agent and fits our Properties panel plus agent tools. (2) **Comment pinned to an element → agent applies** as the main loop.
- **Doesn't fit:** hosted only, slides and one-pagers, Canva integration.

## 6. Google Stitch

- **URL:** https://stitch.withgoogle.com
- **Price:** free (Google Labs). Google has not published firm generation caps.
- **Open source:** no. **Platform:** web.
- **2026:** the March 18 "vibe design" update ([Google blog](https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/)) brought an **AI-native infinite canvas** that holds every iteration, a design agent with an "Agent manager" for parallel explorations, voice critique via Gemini Live, an **MCP server and SDK**, and **DESIGN.md**: "an agent-friendly markdown file" extracted from any URL that carries design rules between tools. Exports go to HTML/CSS/React, AI Studio, Antigravity and Figma.
- **What it does best for us:** **DESIGN.md as a portable, agent-readable design-system file** is cheap to adopt. We could import and export a DESIGN.md alongside our tokens. "All iterations live on the canvas side by side" is a good default for agent explorations: agents add variants next to each other instead of overwriting.
- **Doesn't fit:** generation-first rather than direct-manipulation editing, Google-hosted.

## 7. Subframe

- **URL:** https://www.subframe.com
- **Price:** free tier with 1 project and a handful of pages (3–5, depending on source). Pro is about $29/editor/mo (third-party sources).
- **Open source:** no. **Platform:** web.
- **What:** a drag-and-drop visual editor whose primitives map 1:1 to **React + Tailwind** components. It has an MCP server so Claude Code, Cursor and Codex can read components and pages ([Banani review](https://banani.co/blog/subframe-ai-review)).
- **What it does best for us:** **code output with no translation step**: what you place is a component with props, and export is clean code. A good reference for our React+Tailwind exporter and for keeping the properties panel limited to things that map to Tailwind.
- **Doesn't fit:** React/Tailwind-only by design, hosted, tight free limits.

## 8. Webflow

- **URL:** https://webflow.com. **Price:** free Starter workspace/site (webflow.io subdomain, limited pages). Whether AI is included on free plans is contested across sources ([Webflow blog](https://webflow.com/blog/ai-site-builder)). Closed source, web.
- **Best for us:** the **most honest CSS editor**: a full box-model panel, class-based styling with combo classes and an inheritance indicator showing where a value comes from, and the Navigator tree. If we expose real CSS properties, Webflow's "this value is inherited / overridden here" colour coding is worth copying.
- **Doesn't fit:** CMS/hosting, steep learning curve, slower canvas feel than Figma-class tools.

## 9. v0 (Vercel)

- **URL:** https://v0.app. **Price:** Free plan with about $5 monthly credits and a daily message cap. **Design Mode** (click an element and adjust its styles visually) reportedly does not spend credits (third-party sources).
- **Best for us:** Design Mode shows the minimal set of style controls people actually need when the source of truth is code: typography, spacing, colour, radius. It is a pattern for "click element in the rendered iframe → small inspector".
- **Doesn't fit:** chat-first, no free-form canvas, hosted.

## 10. Motion and 3D tools (Rive, Jitter, Spline)

| Tool | Free terms | Learn from | Doesn't fit |
|---|---|---|---|
| **Rive** (rive.app) | Free editor. Free exports show a Rive splash, and exporting to apps/products needs a paid plan (Cadet ~$9/mo) ([pricing](https://rive.app/pricing)) | State machines and data binding. A great timeline/keyframe UI, and very smooth vector editing in the browser (custom renderer) | Runtime-animation focus, proprietary runtime |
| **Jitter** (jitter.video) | Free plan with watermark and 720p cap (third-party) | The simplest **timeline UI** for UI motion: a reference if we ever add interaction/animation preview | Video export product |
| **Spline** (spline.design) | Free: limited personal files, publish with logo ([pricing](https://www.spline.design/pricing)) | Polished dark UI and an approachable properties panel for complex objects | 3D, hosted |

All three fall under our non-goals (no prototyping player, minimal motion). Only Rive's editor UI polish is worth a glance.

## 11. Others checked

- **Sketch:** **not free**. It has a 30-day trial, then $10–12/editor/mo or a $120 Mac-only licence ([sketch.com/pricing](https://sketch.com/pricing)). It is Mac-only and still the reference for *native* Mac editing feel. The user is on Windows, so skip it.
- **Canva:** free plan, template-first. Its value here is as owner of Affinity and as Claude Design's export target. It has no lessons for a Figma-class editor.
- **Kittl:** "free forever" plan (5 projects, low-res exports, attribution) ([help](https://help.kittl.com/subscription-billing/about-free-plan)). Strong typography/text-effects presets, otherwise a poor fit (merch/graphics).
- **Pixso / MasterGo:** Chinese Figma-class clones. Pixso has a free personal tier with project/file caps ([pixso.net](https://pixso.net/download)). MasterGo's international free terms could not be confirmed. They copy Figma's UX closely, so they add little beyond Figma, which is already researched.
- **Motiff:** **discontinued** ([motiff.com](https://www.motiff.com) banner: "Motiff has been discontinued"). Its AI features (auto layout from messy frames, design-system lint) are still a useful *idea* list and were covered conceptually in research 04.
- **Visily:** possibly shut down 2026-10-31 (only source is a competitor: [MockFlow](https://mockflow.com/visily-alternatives/)). **Uizard** (Miro-owned) has a very limited free tier. Both are wireframe generators and not relevant.
- **Relume:** free tier of 1 project / 1 page ([relume.io/pricing](https://relume.io/pricing)). Sitemap → wireframe → style guide flow. Its "sitemap first" idea suits agents planning multi-page work, but it is not a canvas reference.
- **Magic Patterns:** the official pricing page says **no free tier** ([pricing](https://www.magicpatterns.com/pricing)).
- **Linearity Curve:** free Starter on Mac/iPad with file and export caps. Mac only, so skip.
- **Akira:** GTK Linux design tool, unmaintained (last Debian upload 0.0.16, 2022). **Quant-UX:** open-source prototyping tool, not checked in depth, low relevance.
- **Not checked in depth** (time-boxed; marketing-level knowledge only): Builder.io visual editor, Lovable/Bolt visual-edit modes, Polymet, UX Pilot, Miro/FigJam. All are hosted and generation-first, and none adds a canvas-feel lesson beyond v0 Design Mode and Onlook (already researched).

---

## 12. What to borrow, by category

**(a) Editing feel**
- Snapping targets beyond edges and centres: **padding edges, auto-layout wrap rows, frame bounds** (Lunacy v14). Plus a configurable candidate list (Affinity).
- **Drag-to-reorder inside a stack with an insertion line** (Framer, Lunacy v12).
- Progressive loading of huge pages so navigation never blocks (Lunacy v12).
- Tool flyouts that follow the active tool, plus rich tooltips (Affinity).

**(b) Agent workflow**
- Small tool surface: `get_app_state` + `execute` + `read_skill` (pen.dev). This argues for a "skill/schema on demand" tool even if we keep granular tools.
- **Agent works while the editor is closed** (Framer MCP): we already have this.
- **Variants side by side, never overwrite** (Stitch, Framer agent).
- **Element-pinned comments → agent applies**, and **agent-generated sliders** (Claude Design).
- AI comments tagged `[AI]`, resolvable only by the human (pen.dev).

**(c) Code output**
- Tailwind-mappable property panel and clean React output (Subframe). Inheritance/override colour coding for CSS values (Webflow).
- DESIGN.md import/export for design-system portability (Stitch). Handoff bundle to Claude Code (Claude Design).

**(d) Data model**
- `descendants` override map by ID path. **Theme axes** for variables (`mode` × `density`). `fit_content(fallback)` sizing. Schema `version` with migrate-on-open (pen.dev).

---

## 13. Ten-minute "feel" calibration: what the user should try

1. **Lunacy (desktop, free, no account needed for local files)**: the best stand-in for "Figma, but local".
   *Watch:* zoom/pan smoothness on a big file, the snapping lines inside auto layout (padding, gaps), dragging to reorder children, how selection handles look at small sizes, and how fast the app opens a file offline.
2. **pen.dev (desktop or web, free plan; MCP already connected here)**: the closest product to what we are building.
   *Watch:* let Claude Code create a screen through MCP while the canvas is open. How do agent edits appear (all at once, streamed, highlighted)? Can you tell what the agent changed? Does undo treat an agent turn as one step? Compare the flex/fit/fill controls with Figma's.
3. **Affinity by Canva, Vector studio (desktop, free Canva account)**: the bar for precision and smoothness.
   *Watch:* zoom to extreme levels and pan, the snapping candidates while dragging, how the node/point tool feels on curves, the latency between mouse and handle, and how the studio switch changes the toolbar without moving your document.
4. **Framer (web, free account)**: real-DOM layout done with a designer-friendly UI.
   *Watch:* build a stack, toggle Fit/Fill/Fixed, drag items between stacks, and resize a breakpoint frame. Note which CSS concepts are hidden and which are exposed. Optionally connect the Framer MCP and have an agent edit while the editor is closed.
5. *(Optional, if on a Claude paid plan)* **Claude Design**: try the inline comment → apply loop and the knobs/sliders. Watch whether agent-made sliders are worth stealing as a Properties-panel feature.

**General things to note in every tool** (to feed into 01/02 research): the cursor-to-handle hit area, whether a drag starts after a few pixels (threshold), snap-line colour and contrast on a dark canvas, the nudge amounts (1 / 10 px with Shift), how double-click enters groups and text, Esc behaviour (select parent), and whether any motion (panel slides, selection fades) helps or gets in the way. Our principle is minimal motion.

---

## Sources

- pen.dev: https://www.pen.dev · https://pen.dev/pricing · https://docs.pen.dev/getting-started/ai-integration · https://docs.pen.dev/for-developers/the-pen-format
- Lunacy: https://lunacy.docs.icons8.com/raw/subscriptions.md · https://lunacy.docs.icons8.com/release-notes/
- Affinity: https://www.techradar.com/pro/affinity-by-canva-2026-review · https://www.macrumors.com/2025/10/31/canva-relaunches-affinity-free-app/ · https://www.engadget.com/apps/affinity-resurfaces-as-an-all-in-one-illustration-photo-editing-and-layout-app-204833289.html · https://www.cgchannel.com/2026/09/canva-releases-affinity-3-3/ · https://petapixel.com/2026/09/15/affinity-3-3-powers-up-the-free-apps-raw-photo-processing/
- Framer: https://www.framer.com/blog/ai-credits-simpler-plans-and-lower-prices/ · https://www.framer.com/help/articles/getting-started-with-framer-mcp/ · https://pricingsaas.com/companies/framer/diffs/2026W47
- Claude Design: https://www.anthropic.com/news/claude-design-anthropic-labs · https://techcrunch.com/2026/04/17/anthropic-launches-claude-design-a-new-product-for-creating-quick-visuals/
- Google Stitch: https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/ · https://siliconangle.com/2026/03/19/google-upgrades-stitch-ai-interface-development-tool/
- Subframe: https://www.subframe.com · https://banani.co/blog/subframe-ai-review
- Webflow: https://webflow.com/blog/ai-site-builder · https://www.webflow.com/pricing
- v0: https://vercel.com/blog/updated-v0-pricing · https://v0.dev/changelog
- Rive: https://rive.app/pricing · https://rive.app/blog/new-pricing
- Jitter: https://www.jitter.video/pricing · https://toolradar.com/tools/jitter/pricing
- Spline: https://www.spline.design/pricing
- Sketch: https://sketch.com/pricing
- Kittl: https://help.kittl.com/subscription-billing/about-free-plan
- Pixso: https://pixso.net/download
- Motiff: https://www.motiff.com · https://www.therundown.ai/tools/motiff
- Visily/Uizard: https://mockflow.com/visily-alternatives/ · https://www.banani.co/blog/uizard-alternatives
- Relume / Magic Patterns: https://relume.io/pricing · https://www.magicpatterns.com/pricing
- Linearity Curve: https://toolradar.com/tools/linearity-curve
- Akira: https://github.com/akiraux/Akira · https://tracker.debian.org/pkg/akira
