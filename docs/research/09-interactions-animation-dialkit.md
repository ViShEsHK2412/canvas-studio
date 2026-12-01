# 09 — Interactions, animation and auto-generated DialKit panels

> Researched 2026-12-01. Sources: npm registry (versions and licenses checked today), the `dialkit@2.2.1` tarball (README, `.d.ts` files, read as data and never run), the local `~/.claude/skills/interface-craft/` skill (SKILL.md, dialkit.md, dialkit-timeline.md, storyboard-animation.md, references/config-patterns.json), Motion's docs MCP, vendor docs and blogs. Nothing was installed into the project.

## TL;DR

- **This feature fits the architecture.** The canvas stays static and scriptless. Animation becomes **declarative data on the node tree**: states, interactions (trigger → actions), timelines (clips), and a `params` table that holds every tunable number. The data is played in a **separate sandboxed preview iframe** that runs a small runtime built on vanilla Motion. It is tuned through a **control panel generated from `params`**, and it is exported to CSS or `motion/react`.
- **DialKit is real, MIT, very active, and works for us, but don't let it own our data.** `dialkit` is at **2.2.1** (2026-11-14), with 21 releases since 2026-01-24 and a **major 2.0 in Sept 2026**. Your local skill targets **1.4.3**, so it is already out of date. DialKit now has a **plain-JS adapter**, an exported **`DialStore`** (`registerPanel` / `subscribe` / `updateValue`), individual `mount*` controls, an `inline` root mode, a spring/easing editor with Easing/Time/Physics modes, an XY pad, and a **timeline dock** whose clip format (`at`, `from`/`to`, `steps`, `props`, markers, `transition`) is almost exactly the clip model we need.
- **Recommendation:** run DialKit **in the editor, not in the preview sandbox**. The agent (or the server, deterministically) emits a **DialKit-compatible JSON control schema** derived from `params`. The editor registers it with `DialStore` in an inline right-side panel, streams values to the preview over a `MessagePort` (hot update, no reload), and writes them back to the spec as **one gesture transaction, so one undo step**. Keep our own schema as the source of truth and add a thin adapter, so DialKit's churn never touches the file format.
- **The agent can "see" motion** through a **deterministic sampler** (`sample(spec, t) → styles`). Our existing render service turns it into **filmstrips, contact sheets and value-vs-time tables**. Live recording (Playwright clock + screenshots, or `recordVideo`) is a secondary check.
- **Realistic ceiling:** states and micro-interactions → choreographed enter/exit timelines → interactive components with **id-matched "magic move"** (better than Figma's name-matched Smart Animate) → scroll and pointer effects → **prototype flows with variables**. That last level partly **reverses PLAN's non-goal "prototyping links/player"**, so it needs an explicit decision.
- **Prior art to study:** Figma shipped **Figma Motion** (Config 2026, open beta). It adds a timeline on the canvas, keyframes, motion variables, an agent that writes keyframes from prompts, MCP access, and Dev Mode code copy as CSS / JSON / React-motion.dev. That validates this direction.

---

## 1. DialKit (Josh Puckett)

### 1.1 What it is

"Live controls for tuning interfaces. Adjust values, compare versions, and edit animation timing in your running app." It is a floating (or inline) control panel plus a timeline dock, driven by a plain config object. Repo: `github.com/joshpuckett/dialkit`. npm: `dialkit`. License: **MIT**. Made by the author of Interface Craft (interfacecraft.dev). A SwiftUI port exists (`mikelikesdesign/dialkit-ios`).

| Fact | Value (verified 2026-12-01) |
|---|---|
| Latest | **2.2.1** (2026-11-14). 2.0.0 was 2026-09-05; 1.4.3 (what the skill targets) was 2026-07-21 |
| Adapters | React 18+ (`dialkit`), Solid (`dialkit/solid`), Svelte 5.8+ (`dialkit/svelte`), Vue 3.3+ (`dialkit/vue`), **plain JS (`dialkit/vanilla`, no runtime deps, also an offline `browser.global.js`)** |
| Peer deps | `react`, `react-dom`, `motion` ≥ 11 (React/Solid), `motion-v` (Vue) |
| Sub-entries | `dialkit/store` (`DialStore` + config types, spring helpers), `dialkit/timeline` (`TimelineStore`, `parseTimelineConfig`, `springProgress`, `transitionToCss`, `buildCopyInstruction`…) |
| Unpacked size | ~9.4 MB (mostly source maps and four adapters) |

### 1.2 API

Panels: `useDialKit(name, config, options)` (React/Vue) or `createDialKit(...)` (Solid/Svelte/vanilla). Values are returned with the same nesting as the config. Mount one `<DialRoot position theme mode="popover|inline" versions="thumbnails|menu" productionEnabled />`.

Control types (config is plain JSON-like data, which is what makes agent generation easy):

| Control | Definition | Value |
|---|---|---|
| Slider | `radius: [24, 0, 64]` or `[24, 0, 64, 2]` (step) | number |
| Inferred slider | `scale: 1.2` | number |
| Toggle | `visible: true` | boolean |
| Text | `title: "Hello"` / `{type:'text', placeholder}` | string |
| Color | `"#a78bfa"` / `{type:'color'}`. Accepts hex, RGB, HSL, **OKLCH, Display P3** | CSS color |
| Select | `{type:'select', options:[…] or [{value,label}]}` | string |
| Image | `{type:'image', options:[urls]}`, local upload ≤10 MB | URL / data URL |
| XY pad | `{type:'pad'}` | `{x,y}` |
| Spring | `{type:'spring', visualDuration, bounce}` or `{stiffness, damping, mass}` | Motion transition |
| Easing | `{type:'easing', duration, ease:[x1,y1,x2,y2]}` | Motion transition |
| Action | `{type:'action', label}` → `onAction(path)` | — |
| Folder | nested object, `_collapsed: true` | nested values |

The spring and easing controls share one visual curve editor with **Easing / Time / Physics** modes. That editor is the most valuable piece for us. Options: `id` (share values across mounts), `persist` (localStorage/sessionStorage, **off by default**), `defaultCollapsed`, `onAction`, `shortcuts` (hold a key and scroll to scrub a value).

**Programmatic control:** `useDialKitController` / `createDialKitController` expose `setValue(path, v)`, `setValues({...})`, `resetValues()`, `getValues()`, `setOpen()`. The underlying `DialStore` singleton exposes `registerPanel(id, name, config, shortcuts, options)`, `updatePanel`, `unregisterPanel`, `subscribe(panelId, fn)`, `subscribeGlobal`, `subscribeActions`, `updateValue(s)`, `getValues`, presets (`savePreset`, `loadPreset`, `hasEdits`, `keepEdits`). The vanilla build also exports each control as `mountSlider(host, props)`, `mountSpringControl`, `mountTransitionControl`, `mountColorControl`, `mountSpringVisualization`, and so on (each returns `update`/`destroy`) for custom layouts.

**Binding to motion values:** DialKit does not bind to Motion's `MotionValue`s itself. It returns plain values (and `TransitionConfig` objects shaped for Motion's `transition` prop), and the host applies them.

**Versions/export:** "Save version" captures the page as a thumbnail and stores named presets. "Copy" puts the current values plus an instruction for applying them to your config on the clipboard. That is a hand-off for coding agents.

**Timeline** (`useDialTimeline` / `createDialTimeline`, dock `<DialTimeline/>`):
- Clips: `{ at, duration?, from, to, transition }`, or **`steps`** (sequential legs), or **`props`** (per-property `from/to/duration/delay`). One level of grouping. `loop: true` per clip, or `{loop:{from}}` for intro-then-loop.
- **Markers:** zero-duration clips that expose `started` / `active` / `progress`. These are reversible discrete events such as a z-index swap, and scrubbing backwards undoes them.
- `clip.current` holds values **sampled deterministically** at the playhead (spring/easing equations), so scrubbing is exact. The docs warn that this "closely previews Motion but does not guarantee frame-for-frame identity".
- Transport: `play/pause/replay/seek(seconds)`. Physics springs derive their bar length from settle time.
- `transitionToCss()` converts a transition to `transitionDuration` + `transitionTimingFunction`.

### 1.3 Maturity

Very active (major + 5 minors in 3 months), single maintainer, MIT, four framework adapters. It is a **dev-time authoring tool**: roots are **hidden in production builds unless `productionEnabled: true`**. Our editor ships as a Vite production build, so we must set that flag. The version-thumbnail feature captures "your page", which inside our editor would be the editor itself, so use `versions="menu"` or our own variants. Its persistence uses browser storage, so set `persist: false`; our file is the source of truth.

### 1.4 Storyboard Animation (same skill)

This is a code convention, not a library. An ASCII "shot list" comment, a `TIMING` object (ms after trigger, absolute not deltas), UPPERCASE per-element config objects (scales, offsets, springs), a single integer `stage` advanced by `setTimeout`s, `stage >= n` checks in `animate`, and a `replayTrigger` prop. Its value to us is the **mental model**: named absolute timings, per-element configs, spring-first. The stage+setTimeout implementation is weaker than DialKit's markers (it can't be scrubbed). Our spec should encode the *storyboard* (clips with names and absolute `at`), and our exporter can emit storyboard-style code (a header comment plus `TIMING`/config constants) for readability.

---

## 2. How far do other tools go?

| Tool | Model | What to borrow |
|---|---|---|
| **Figma prototyping** | Frame-to-frame links (trigger → action → transition), **Smart Animate** matches layers **by name** between frames, **interactive components** (variant → variant on hover/press/click), variables + modes + **conditionals** in actions. Smart Animate does not fire on indirect variable changes (still a forum request in 2026). | Trigger/action/transition vocabulary; interactive components; variables. Our stable node ids give **better matching than names**. |
| **Figma Motion** (Config 2026, beta) | Motion mode on a frame shows a timeline, per-property keyframes (position/scale/rotation/opacity, shader props), auto-keyframing, preset styles (fade/move/scale) to layer or sequence, **motion variables** (easing with modes), animations attached to components, export MP4/GIF/SVG/WEBM, Dev Mode copy as **CSS / JSON / React (motion.dev)**, **agent builds keyframes from prompts**, MCP-compatible. No z-axis or springs mentioned. | Nearly our whole plan, closed and paid. Confirms: motion tokens, presets, agent-authored keyframes, motion.dev export. |
| **Framer** | Effects on any layer: Appear, Hover/Press, Scroll (transforms tied to scroll progress, scroll sections), Loop, Drag, Cursor. Variants with spring/tween transitions; Magic Motion between variants. | The "effects preset" UX and spring-by-default transitions. |
| **Webflow Interactions (GSAP)** | Default engine now, free. Triggers (click, hover, load, scroll, custom events, mouse move, and since July 2026 cursor distance/velocity intervals) → targets → actions, a horizontal timeline, SplitText, staggers, ScrollTrigger, an easing editor, animatable variables (March 2026). | Trigger → target → action → animation split; one interaction with play/reverse on enter/leave. |
| **Rive** | Vector runtime with **state machines**, now driven by **data binding** (view models and instances; it replaces inputs/events). Not HTML. | State-machine semantics for Level 5; embed `.riv` as an asset only if ever needed. |
| **Jitter** | Web motion-graphics editor (timeline, presets) for video/GIF/Lottie output. | Preset-first timeline UX; not interactive. |
| **Theatre.js** | Timeline + curve-editor studio over any JS values. `@theatre/core` Apache-2.0, **`@theatre/studio` AGPL-3.0**, **last npm publish 0.7.2 on 2024-05-19** (dormant). | Sequencing/curve-editor UX ideas only; don't depend on it. |
| **Motion** (`motion` **14.14.0**, MIT) | `animate()` (springs: `visualDuration`+`bounce` or physics), sequences with `at`, `stagger`, `hover`/`press`/`inView`/`scroll` gestures in vanilla, **`animateLayout` in vanilla with `data-layout-id` shared elements**, `animateView` (View Transitions), `spring()` usable directly for visualizers and CSS spring generation; React: variants, `whileHover/Tap/InView`, `AnimatePresence`, `layout`/`layoutId`, `useScroll`, drag, `Reorder`. | **Runtime for the preview and primary export target.** Uses WAAPI for hardware-accelerated props. |
| **GSAP** (`gsap` 3.15.1, "standard no-charge" license, all plugins free) | Timelines with labels/position params, ScrollTrigger, SplitText, Flip, MorphSVG. | Optional export target (Webflow-style sites). Your `gsap-*` skills cover authoring. Not the runtime: the license is not OSI. |
| **CSS** | `transition` + `@keyframes` (all browsers); **`linear()`** easing (Baseline 2023) gives exact springs as sampled curves; **`@starting-style`** (Baseline 2024) for entry from `display:none`/top layer; **scroll-driven animations** (`animation-timeline: scroll()/view()`). Chrome 115 and Safari 26 had them, and Firefox 159 enabled them by default, making them Baseline newly available (web.dev, Oct 2026). **View Transitions**: same-document is Baseline (Firefox 144, Oct 2025). Cross-document works in Chrome/Safari, with Firefox partial per caniuse. | Zero-JS export for Levels 1–2 and scroll reveals. Springs become `linear()`. Page transitions via VT. |
| **WAAPI** | `element.animate(keyframes, {duration, easing, delay, fill})`, `getAnimations()`, `currentTime`/`playbackRate` for seek and slow-mo. | Cheap deterministic seek/slow-mo inside the preview; Motion uses it underneath. |

**What is realistic for us** (HTML-rendered, local, Chromium-first): all of CSS + Motion. We get component states, micro-interactions, enter/exit choreography, layout/shared-element "magic move", scroll-linked and scroll-triggered effects, page transitions via View Transitions, drag/gesture (preview via Motion, export to `motion/react`), and local variables/conditionals. **Not realistic or not worth it:** a Rive-style vector state-machine editor, Lottie authoring, a Theatre.js-grade curve editor for arbitrary values, 3D, physics simulations beyond springs, and video editing (use the Remotion skills for product videos instead).

---

## 3. Data model

### 3.1 Declarative spec vs storing code

| | Declarative spec (recommended) | Stored code (`motion/react` TSX) |
|---|---|---|
| Preview in sandbox | Interpreted by a fixed runtime; nothing to eval except our bundle | Must transpile and eval agent code; larger attack surface, slower hot reload |
| Export | One spec → CSS, `motion/react`, GSAP; storyboard-style readable output | Only what was written; CSS fallback impossible |
| Agent authoring via MCP | Zod-validated, lintable, diffable, ops/undo per field, `baseRev` conflicts work | Free-form; good at the long tail, but unvalidated and hard to merge with human edits |
| Tunable by generated controls | Every number already addressable by path | Needs AST rewriting or a DialKit-in-code convention |
| Scrub / filmstrip | Pure sampler at any t | Needs a live runtime + clock control |
| Expressiveness | Bounded by the vocabulary | Unbounded |

**Decision: declarative spec, plus a late, sandboxed `custom` escape hatch** (Level 6) whose code runs only in the preview and is exported verbatim. This mirrors the frame decision in PLAN (structured tree first, `css` escape hatch).

### 3.2 Proposed schema (sketch)

```ts
// On any node (lives in frames/<id>.json; components carry it into instances)
Node.states?: Record<StateName, StyleDelta>        // 'hover' | 'pressed' | 'focus' | 'disabled' | 'open' | custom
                                                    // StyleDelta = partial node props + motion-only props (x/y offset, scale, rotate, blur)
Node.motion?: {
  transition?: TransitionRef                        // default for state changes on this node
  enter?: { from: StyleDelta, transition?: TransitionRef }   // appear / mount (→ @starting-style or AnimatePresence)
  exit?:  { to: StyleDelta,   transition?: TransitionRef }
  layoutId?: true | string                          // id-matched magic move (default: node id path)
  reducedMotion?: 'opacity' | 'instant' | 'keep'
}

// On a frame or main component: frame.motion
MotionDoc {
  params: Record<ParamId, { value: number|string|bool|Transition|Bezier, min?, max?, step?, unit?, label?, group?, token?: string }>
  variables?: Record<VarId, { type: 'boolean'|'number'|'string'|'enum', initial }>    // Level 5
  interactions: Interaction[]
  timelines: Timeline[]
  controls?: ControlSchema                          // generated DialKit-compatible panel (§5)
}
Interaction { id, name, trigger: Trigger, actions: Action[], reverseOn?: TriggerType }
Trigger  = { type: 'hover'|'press'|'click'|'focus'|'keydown'|'appear'|'inView'|'scroll'|'drag'|'timer'|'varChange', target: NodeId, opts? }
Action   = { setState: {node, state} } | { toggleState } | { play: TimelineId, mode?: 'restart'|'reverse'|'toggle' }
         | { setVar: {var, value | expr} } | { if: Cond, then: Action[], else?: Action[] }
         | { navigate: {frame, transition: 'instant'|'dissolve'|'slide'|'push'|'magicMove', ...TransitionRef} }
         | { overlay: {frame, position} } | { back: true }
Timeline { id, name, duration?, loop?: bool | {from}, clips: Clip[] }   // DialKit-shaped on purpose
Clip     { id, name, target: NodeId | { nodes: NodeId[], stagger: Num, from?: 'first'|'last'|'center' },
           at: Num, duration?: Num, from?, to?, steps?: Step[], props?: Record<prop, PropTrack>, transition?: TransitionRef, loop? }
Transition = { type:'spring', visualDuration, bounce } | { type:'spring', stiffness, damping, mass }
           | { type:'tween', duration, ease: [x1,y1,x2,y2] | 'easeOut'|… } | { type:'instant' }
Num = number | { $param: ParamId } | { $token: 'motion.duration.fast' }   // same for TransitionRef
```

Design notes:
- **`params` is the hinge.** Agents and humans write literals or `$param` refs. A "promote to param" command lifts any literal. Tuning only touches `params`, so the structure (clips, triggers) never churns while dialing.
- **States ≈ Phase 5 variants.** A state is a cheap, unnamed variant on one node. Interactive components are variant → variant actions. Magic move matches by **stable node id (path through instances)**, with name as fallback, which beats Figma's name-only Smart Animate.
- **Clip shape copies DialKit's timeline** (`at`, `from/to`, `steps`, `props`, markers as zero-duration clips with `started/active/progress` semantics). The adapter to DialKit is then nearly the identity, and the Interface Craft skill's guidance transfers directly to agents.
- **Motion tokens:** DTCG already has `duration`, `cubicBezier` and the `transition` composite. Springs go in as an extension (`$extensions`). `$token` refs let a whole project "feel faster" from one value, like Figma Motion variables.
- Everything is ops on the tree: one agent call = one undo step; lint and `baseRev` conflicts as in PLAN §1.

---

## 4. Preview architecture

### 4.1 Where and how it runs

- **Opening it:** double-click is already taken (enter group / deep select, PLAN §2a). Use a ▶ chip on the frame label, a `P` shortcut (or Shift+Space) on the selection, and an agent command `motion.preview`. The preview is a resizable floating panel or pop-out window. The canvas stays static, but it can show a **static pose at time t** or a state picker (hover/pressed/open), because a pose is just styles from the sampler, so no scripts are needed in canvas frames.
- **Isolation:** an iframe with `sandbox="allow-scripts"` and **no `allow-same-origin`**, giving an opaque origin. Agent HTML in it can't reach the editor DOM, the WS token or the server. Load the runtime as an inlined classic script in `srcdoc` (module scripts from an opaque origin need CORS), or serve the preview from a second origin (`http://localhost:<port>/preview` vs editor `127.0.0.1`) with CSP `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob: 'self'; connect-src 'none'`. Keep the PLAN sanitizer on the content anyway. Use a **`MessageChannel`** for all traffic.
- **Runtime (`packages/motion-runtime`, ~vanilla Motion + interpreter):** build the DOM from the same `codec` output as canvas frames (pixel parity), attach triggers (`hover`, `press`, `inView`, `scroll`, pointer), run a per-instance state machine, play timelines with `animate()` sequences, run magic move with `animateLayout` + `data-layout-id`, and run navigate transitions with `animateView` / View Transitions.
- **Two playback modes:**
  1. **Live:** real event-driven Motion. Used for the feel of hover, press, drag and interruptions.
  2. **Scrub:** a pure **sampler** `sample(motionDoc, state, t) → Map<nodeId, styles>` that computes springs with **Motion's own `spring()` generator** (so the curves match live playback, avoiding DialKit's "close but not identical" caveat) and easings with cubic-bezier. It drives a timeline ruler with markers, slow-mo (scale t), frame stepping and onion-skin.
- **Hot update:** param changes go as `{type:'params', patch}`. The runtime re-resolves refs and, if a timeline is playing, restarts it at the same normalized time, or **re-seeks** in scrub mode. Structural changes rebuild only the affected subtree. Undo/redo flows through the same path.
- **Toolbar:** replay, play/pause, scrub, 0.1×/0.25×/0.5×/1× speed, loop, a **reduced-motion toggle** (runtime applies each node's `reducedMotion` policy, and Motion's `reducedMotion` in export), a state/variable inspector, and a trigger log ("hover → setState(card, hover)").

### 4.2 Can an agent see an animation?

Yes, as images and numbers, not video (Claude takes images, not video streams).

- **Filmstrip/contact sheet (primary):** the render service already runs warm Chromium pages with frame-runtime (PLAN §7). Add `sample()` there, patch poses for N times (evenly spaced, plus every marker and every clip start/settle), and compose one sheet with timestamps. 8 frames × 256 px ≈ 8 × ~100 tokens (PLAN's ⌈w/28⌉×⌈h/28⌉ rule), which is cheap enough to do after every edit.
- **Curves as text:** a table of value vs time per property (opacity, y, scale) with settle time, overshoot % and peak velocity. LLMs judge "too bouncy / too slow" better from numbers than from frames.
- **Live verification (secondary):** a Playwright page with the real runtime. **`page.clock`** fakes `requestAnimationFrame`/`performance.now`/timers, so `clock.runFor(16)` steps Motion's JS frames deterministically. WAAPI/CSS animations follow the document timeline, so pause them and set `currentTime` via `document.getAnimations()`, or use CDP `Animation.setPlaybackRate`/`seekAnimations`. Use `recordVideo` (webm) only for the human; the existing `chrome-devtools` screencast also works ad hoc.
- **Motion lint** (from the `animation-performance`, `animation-accessibility` and `animate` skills): animating layout props (width/top/margin) instead of transform/opacity; UI transitions > ~500 ms; exit slower than enter; bounce on functional/repeated UI; stagger total > ~600 ms; no reduced-motion policy on large movement; infinite loops without a pause; >N simultaneous animated nodes; scroll effects hiding content when JS/scroll-timeline is unavailable.

---

## 5. The "agent generates a DialKit" idea

### 5.1 Verdict

Good idea, with one change: **the panel is data, not code.** Because DialKit's config is JSON-shaped (tuples, `{type:'spring'…}`, folders), the agent never writes React. It emits a `ControlSchema` that the editor feeds to `DialStore.registerPanel()`.

### 5.2 Pipeline

1. **Derive (server, deterministic):** walk the MotionDoc and collect every `$param` plus every literal in transitions, `from/to/steps/props`, stagger, delays and state deltas. Map each one by role to a control:
   - duration/delay/`at` → slider in seconds
   - stagger → slider in ms
   - transitions → DialKit spring/easing control (mode follows the value)
   - distances → px slider using the skill's Smart Defaults table (offset ±100, blur 0–100, scale 0.5–2, radius 0–50, opacity 0–1)
   - colors → color (OKLCH)
   - enums (stagger origin, ease preset, reduced-motion policy) → select
   - `{type:'pad'}` for paired x/y
2. **Curate (agent, optional):** the agent returns the schema with human labels, groups per clip/interaction ("Enter", "Hover", "Rows stagger"), tighter ranges, and `_collapsed` on secondary folders. **"All possible granular controls" becomes noise fast**, so tier them:
   - **Feel (top):** a few *macro dials* with formulas over many params: `speed` (multiplies every duration/delay), `bounciness` (offsets every spring `bounce`), `distance` (scales every translate), `stagger`.
   - **Per-clip folders** (collapsed): every granular value.
   - **Actions:** Replay, Slow-mo, Reverse, Reset, Save as variant.
3. **Bind (editor):** `DialRoot mode="inline" theme="dark" productionEnabled versions="menu"` inside a "Motion" tab of the right panel (CSS overrides to our monochrome tokens), or individual `mountSpringControl`/`mountSlider` calls to reuse just the curve editors inside our Base UI panel. `DialStore.subscribe(panel)` → post `params` patch to the preview port (60 fps) and send a **gesture preview** to the server. DialKit has no change-end event, so open the gesture on the first change and **commit on `pointerup`/`keyup` inside the panel, or after ~400 ms idle**. Result: **one undo step per drag**, and agent writes and user dials share history.
4. **Round-trip:** when the agent edits params, the editor calls `controller.setValues()` (or `updatePanel` if the structure changed). Panel values are never persisted by DialKit (`persist:false`); `.canvas/frames/*.json` holds them. DialKit "versions" map to named **param sets** (A/B variants) stored in the MotionDoc, comparable side-by-side in two preview panes.
5. **Export** reads the resolved params, so tuned values ship. A "Copy for agent" button emits the resolved spec + storyboard summary, the equivalent of DialKit's Copy instruction.
6. **Timeline:** for timelines, register a DialKit timeline built from our clips (`parseTimelineConfig` accepts our shape almost unchanged) and use the dock as the scrubbing UI, *or* build our own ruler on our sampler. Recommendation: start with DialKit's dock in the editor driven by `TimelineStore`, mirror its playhead to the preview's scrub mode, and replace it only if its sampler disagrees visibly with Motion.

### 5.3 DialKit inside the preview window?

No. It would require the panel inside the sandbox (an untrusted context) and a second write-back hop, and its version-capture and localStorage features assume it owns the page. The editor is already React 19, so the React adapter or the vanilla `DialStore` + `mount*` pieces run fine there. Wrap it behind a `ControlsPanel` interface (`register(schema)`, `onChange`, `setValues`) so a swap is cheap: **pin the exact version** (2.x moves fast; your skill is two majors behind) and add a contract test for the config shapes we emit.

### 5.4 Alternatives

| Lib | Version / license / activity | Fit |
|---|---|---|
| **DialKit** | 2.2.1, MIT, very active | **Best**: spring/easing editor with modes, timeline + markers, vanilla store, inline mode, OKLCH colors |
| Leva | 0.10.1, MIT, slow | React-only, nice, no spring editor; bezier via plugin |
| Tweakpane | 4.0.5, MIT, last release Nov 2024 | Vanilla, solid, essentials plugin has cubic-bezier; no springs/timeline |
| lil-gui | 0.21.0, MIT | Minimal; too plain |
| Theatre.js studio | 0.7.2, **AGPL**, dormant since May 2024 | Strong curve editor/sequencer, but license and inactivity rule it out |
| Own Base UI controls | — | Long-term fallback; reuse our NumberField scrub. Rebuilding the spring visualizer is the only hard part |

---

## 6. Export

- **Per interaction `target: 'auto' | 'css' | 'motion'`.** `auto` picks CSS when everything is expressible, otherwise Motion.
- **CSS:**
  - states → `:hover` / `:active` / `:focus-visible` / `[data-state=open]` with `transition`
  - springs → `linear()` sampled from Motion's `spring()` (your `motion:css-spring` skill does this), duration = settle time
  - enter → `@starting-style`; timelines without springs → `@keyframes` + `animation-delay`; staggers → `--i` custom property × delay
  - inView/scroll → `animation-timeline: view()/scroll()` inside `@supports`, with a static fallback
  - navigate → View Transitions with `view-transition-name` from node ids
  - Tailwind 4 arbitrary/`@theme` motion tokens
- **`motion/react`:**
  - states → `variants` + `whileHover/whileTap/whileFocus`
  - enter/exit → `initial/animate/exit` in `AnimatePresence`
  - magic move → `layout`/`layoutId`
  - timelines → `useAnimate` sequences with `at` (storyboard header comment + `TIMING`/config constants per the Interface Craft convention)
  - scroll-linked → `useScroll` + `useTransform`; drag → `drag` + constraints
  - variables → `useState`/reducer; reduced motion → `MotionConfig reducedMotion="user"` + per-node policy
- **Optional GSAP target** (timeline + ScrollTrigger) for Webflow-style sites.
- **Export verification** (PLAN Phase 6): render the exported code, seek both to the same t's, and pixel-diff the filmstrips.

---

## 7. Phased proposal

Each level adds schema, preview runtime, panel generation, export, MCP surface and lint. One new MCP tool, **`motion`** (actions: `get`, `set_states`, `upsert_interaction`, `upsert_timeline`, `set_params`, `apply_preset`, `generate_controls`, `preview` → filmstrip + curves, `lint`), keeps the tool count ≤ 16 (PLAN §5).

**Level 0: motion tokens and the sampler (S, can ride Phase 4).** DTCG duration/cubicBezier/transition + spring extension; `sample()`; filmstrip in the render service; motion lint skeleton. *Agent:* sets project motion tokens ("snappy" vs "calm" system), reads curves.

**Level 1: states and micro-interactions (M, with Phase 5).** `states` + per-node `transition`; hover/press/focus/disabled/open; canvas state picker (static); preview panel (live + reduced-motion); generated panel with macro + per-state dials; CSS export. *Agent:* "give every button press/hover feedback", applying presets distilled from `transitions-dev` (icon swap, number pop, toggle, tabs thumb) and rules from `animate`/`web-animation-design`/`make-interfaces-feel-better`.

**Level 2: choreographed enter/exit timelines (M).** Timelines, clips, steps/props, stagger, markers; scrub/slow-mo/onion-skin; DialKit timeline dock; `@keyframes` + `useAnimate` export with storyboard header. *Agent:* hero entrances, modal/toast/dropdown open-close, list reveals; uses `interface-craft` storyboard for structure, `choreograph` for order/overlap, `motion-brief` to interview you first when intent is vague, `debug-animation` reading filmstrips when something "feels off".

**Level 3: interactive components and magic move (M–L, after Phase 5).** Interactions: trigger → setState/toggle/play across **variants**; id-matched layout animation (`animateLayout`/`layoutId`); accordions, tabs, carousels, toggles, segmented controls, expanding cards. *Agent:* builds the variant set *and* its transitions in one turn, then auto-generates the panel; uses `motion-react`/`motion` skills for layout idioms and `apple-design`/`gesture-ui` for interruptible feel.

**Level 4: scroll and pointer (M).** `inView`, scroll-progress → property maps (parallax, sticky, progress bars), cursor-follow, drag with constraints/snap. The preview gets a scrollable viewport at device sizes. Export via scroll-driven CSS or `useScroll`. *Agent:* landing-page reveals with the restraint rules of the `scroll-animations` skill ("should this exist at all?"); `gsap-scrolltrigger` only when targeting GSAP export.

**Level 5: prototype flows and variables (L; reverses a PLAN non-goal).** `navigate`/`overlay`/`back` between frames with dissolve/slide/push/**magic move** (View Transitions); local variables, expressions and conditionals; a "Play from here" mode that walks a flow, plus a flow map on the canvas. *Agent:* wires a sign-up flow end-to-end, then reviews a multi-step filmstrip per path. Export: React Router routes + VT, or a single-page state machine.

**Level 6: stretch.** Sandboxed `custom` code clips (preview-only eval in the same opaque-origin iframe; exported verbatim); shader-fill uniforms on timelines (ties to doc 08's `@paper-design/shaders`); recorded MP4/GIF export of a preview (Playwright video, or hand a spec to the `remotion-*`/`make-motion` skills for launch videos); Rive asset embeds.

### Suggested placement in PLAN

- Add Level 0 to Phase 4.
- Add Levels 1–3 as a new **Phase 6.5 "Motion"** (after export, since it extends the exporter).
- Treat Levels 4–5 as optional later phases.
- Update §0 Non-goals: "prototyping links/player" → "deferred to Motion Level 5".
- Add `packages/motion-runtime` and `packages/motion` (schema helpers, sampler, control-schema derivation, exporters).
- Add `dialkit` (pinned) to the editor's dependencies.
- Extend the `canvas-design` skill with a short "motion workflow": brief → states/timeline → `motion.preview` filmstrip → `generate_controls` → hand to the user to tune → re-read params before export.

### Main risks

- DialKit churn: pin it, use the adapter, add a contract test.
- Sampler vs live drift: use Motion's own `spring()` and test against a Playwright-clock capture.
- Scope creep at Level 5: decide explicitly.
- Same-origin canvas frames must never receive runtime scripts: the preview is the only place code runs.

---

## Sources

- DialKit: npm `dialkit` (registry metadata, 2.2.1 tarball README and `.d.ts`), https://github.com/joshpuckett/dialkit, https://github.com/joshpuckett (profile), https://swiftpackageindex.com/mikelikesdesign/dialkit-ios/information-for-package-maintainers
- Local skill (data): `~/.claude/skills/interface-craft/{SKILL.md,dialkit.md,dialkit-timeline.md,storyboard-animation.md,references/config-patterns.json}`
- Figma Motion: https://www.figma.com/blog/introducing-figma-motion/ · https://www.figma.com/blog/config-2026-recap/ · https://techcrunch.com/2026/06/24/figma-adds-code-layers-support-for-animations-more-ai-features-in-new-update
- Figma prototyping: https://help.figma.com/hc/en-us/sections/360006534454-Prototypes-and-animations · https://forum.figma.com/suggest-a-feature-11/smart-animate-on-conditional-click-interactions-34446
- Webflow: https://www.webflow.com/blog/webflow-interactions-with-gsap · https://help.webflow.com/hc/en-us/articles/42832297904019-Triggers-targets-actions-and-animations-overview · https://help.webflow.com/hc/en-us/articles/46300264646803-Interactions-with-GSAP-vs-Classic-Interactions · https://webflow.com/updates/animate-variables-gsap · https://webflow.com/updates/mouse-move-animations-using-interactions-with-gsap
- Rive: https://rive.app/docs/runtimes/web/data-binding · https://rive.app/docs/editor/data-binding/overview
- Motion: https://motion.dev/changelog · Motion docs MCP (`animateLayout`, `data-layout-id`, `spring()`, `animateView` examples: https://examples.motion.dev/js/shared-layout-animation, https://examples.motion.dev/js/spring)
- CSS platform: https://web.dev/blog/web-platform-10-2026 (scroll-driven animations Baseline, Firefox 159) · https://web.dev/blog/same-document-view-transitions-are-now-baseline-newly-available · https://caniuse.com/cross-document-view-transitions · https://developer.chrome.com/blog/view-transitions-in-2025
- npm metadata (2026-12-01): motion 14.14.0, gsap 3.15.1, @theatre/core & studio 0.7.2, leva 0.10.1, tweakpane 4.0.5, lil-gui 0.21.0, @rive-app/canvas 2.55.1, playwright 1.65.1
