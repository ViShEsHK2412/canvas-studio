# 05 — Components & variants, vectors, visual fidelity (Phases 5, 8, 9)

Research date: 2026-12-01. Scope: deepen and challenge the PLAN.md decisions for Phase 5 (components), Phase 8 (vectors) and Phase 9 (visual fidelity), plus how to test fidelity against Figma.

Context: the current Chrome stable is about 158–159. Chrome moved to a two-week release cycle starting with 153 on 2026-09-08, and caniuse already lists Chrome up to 161. Our renderer is always Chromium (editor iframes and Playwright), so "Chromium-only" is fine **for rendering**. It is a problem only for **export** to production sites, where Safari and Firefox users exist.

---

## TL;DR — what should change in PLAN.md

1. **Override keys must be paths, not single ids.** Key each override by the chain of source ids from the outer instance down through nested instances to the leaf (`instSrcId/…/leafSrcId`). Figma's own file format does this (`symbolOverrides[].guidPath`). A single source-layer id clashes as soon as one component is nested twice.
2. **Resolution is one shared pure function** (`packages/schema` or a new `packages/components`). The frame-runtime, server export, lint, screenshots and MCP `get_html` all call it. Memoize per instance, and use a component→dependents index for invalidation. Editing a main component fans out as targeted DOM patches, not full re-resolves.
3. **Variant switch needs a re-key step.** On a switch, the instance's overrides are re-keyed from the old variant's source ids to the new variant's (match by variant-twin key → name path + ordinal → park the rest). Add Figma's rule: an override survives only if the overridden attribute group had the **same source value** in both variants. Text content is always kept when the name matches.
4. **Add slots (Figma GA 2026-06-10) as a fifth property type.** Slot content is real nodes owned by the instance, stored under `instance.slots[propId]`. It maps to React `children` or a `ReactNode` prop.
5. **Booleans: keep `pathkit-wasm`, but behind a `PathOpsEngine` interface.** Add `path-bool@1.0.4` (pure JS, active in 2026, multi-input arrangement + Fracture) as a fallback and for the shape builder. pathkit's npm package has not changed since 2022-02 (v1.0.0, 324 KB wasm). Persist computed boolean output as a hashed derived cache, so headless render and export don't need wasm.
6. **Squircles: `corner-shape: superellipse()` does not equal Figma corner smoothing.** Ship a fitted lookup table (smoothing → k and a radius scale). Replace "figma-squircle clip-path + rebuilt stroke/shadow" with **`border-shape: shape(...)` (Chrome 147+)**. Backgrounds, borders and box-shadows follow it natively, and its two-shape "fill mode" gives exact inside and outside strokes on any shape.
7. **Noise ≠ feTurbulence.** Figma's Noise effect (MONOTONE/DUOTONE/MULTITONE, `noiseSize`, `density`) is blocky pixel noise. Generate seeded canvas tiles and repeat them as a background or mask. Use feTurbulence + feDisplacementMap only for **Texture** and **Glass**.
8. **Drop the CSS Paint API (Houdini) entirely.** It is Chromium-only, stagnant, can't be exported and is hard to golden-test.
9. **Blur mapping:** CSS `filter`/`backdrop-filter` blur = Figma value ÷ 2, confirmed by Figma staff. Shadows map 1:1. Keep both constants in the codec table and calibrate them with golden tests.
10. **Add a lint rule "non-portable effect".** It flags backdrop `url()` glass, `corner-shape`, `border-shape`, `text-box`, etc. when exporting for cross-browser targets, and the exporter emits a fallback.

---

## 1. Components & variants

### 1.1 Figma semantics we need to match (verified)

**Property types** (Figma help, plugin API 2026):
- **Boolean**: "boolean properties only support layer visibility". It can be bound to a boolean variable.
- **Text**: binds a nested text layer's characters. Plain text only; rich formatting isn't editable through the property.
- **Instance swap**: binds a nested instance. Its default is any component, and *preferred values* are a curated list that is guidance, not enforcement.
- **Variant**: exists only on component sets. The default variant is **the top-left variant in reading order**, not a stored field. open-pencil measured the rule as "rows that overlap read left to right, others top to bottom, ties by layer order".
- **Slot** (`'SLOT'`, GA 2026-06-10): a frame inside a main component turned into a freeform area. `SlotSettings = { stretchChildOnInsert, displayEmptyByDefault, minChildren, maxChildren, allowPreferredValuesOnly }`. `slotNode.limitViolations ∈ {BELOW_MIN, ABOVE_MAX, HAS_NON_PREFERRED}`, and `resetSlot()` exists. Rules:
  - You cannot bind a slot property to the component's top-level layer.
  - Two slots in one variant can't share a slot property, though slots across variants can.
  - Component properties cannot be applied to layers inside a slot.
  - In an instance you can change the slot frame's fill, stroke, opacity, effects, name and export settings, but **not** its position, auto-layout flow or constraints.
  - Limits are warnings, not hard blocks.
  - Removing a slot property from the main is destructive: instance slot content resets.
- **Default value changes** reach instances only where the instance has no override for that property.
- **Exposed nested instances**: a nested instance's properties surface on the parent instance panel. Exposure is allowed only for instances in the component's own layers (not inside another instance) whose component has properties or exposes its own nested instances. open-pencil encodes this as `not-in-component | not-primary | nothing-to-expose`. Hiding an exposed instance with a boolean hides its exposed properties too. A known Figma bug: exposure is lost when the nested instance is swapped, so store exposure on the **source layer of the main**, not on the instance.

**What can be overridden** (Figma help "Apply overrides to instances"): text properties, fill/stroke, effects, layout guides, nested instance swaps, export settings, and layer name. **What can't**: layer order (z-index), position of layers (including in auto-layout), constraints, and text layer bounds. Our attribute groups should therefore **exclude geometry/position overrides for non-root layers**. Penpot allows a `geometry-group` override; Figma does not. For our product, follow Figma. It also simplifies resolution: structure and layout always come from the main. The one exception is the instance root's own size, position and sizing mode.

**Override preservation on swap / variant switch** (Figma help):
- "The layer names of the current instance and the variant or instance you're selecting must match."
- For variant switches: "Figma also checks whether the changed properties originally matched between variants. Your change is kept only if the starting values were the same."
- Text is more lenient: kept if the name matches and the hierarchy is similar.

**Reset**: per property (group) or "Reset all changes". The menu lists only properties that actually have overrides.

**Detach**: materialize the resolved tree as plain nodes with fresh ids. Nested instances stay instances unless the user detaches them too. Slot content becomes ordinary children.

**Variant fallback when a combination doesn't exist**: Figma doesn't document this. Use a deterministic rule:
1. Exact match.
2. Otherwise, among variants with the *just-changed* property value, pick the one matching the most other current values. Ties go to property definition order, then the reading-order default.

Document this in `get_guide` so agents aren't surprised.

### 1.2 How Figma and Penpot store instances (and what we copy)

- **Figma `.fig`** (confirmed in open-pencil `packages/fig`): an INSTANCE stores `symbolData { symbolID, symbolOverrides[] }`. Each override carries `guidPath.guids[]`, the path through nested instances. `overriddenSymbolID` holds a nested swap, and `componentPropAssignments` holds property values. `derivedSymbolData` is a **cached derived** layer (computed sizes, etc.) keyed the same way. This is exactly "resolved from main + sparse overrides", with paths as keys. It validates our render-time decision and corrects the key shape.
- **Penpot v2** (`types/component.cljc`, `logic/variants.cljc`): copies are **materialized** shapes. Each has `shape-ref` → the corresponding shape in the near main, and a `touched` set of sync groups (`:fill-group :stroke-group :text-font-group :text-display-group :content-group :geometry-group :radius-group :shadow-group :blur-group :layer-effects-group :visibility-group :name-group …`). Swapped nested copies keep a **`swap-slot`**: the id of the main-side shape they replaced, so outer overrides still find them. On a variant switch, `generate-keep-touched` matches children by a **shape-path** (ancestor types + names) and copies touched attributes across.
- **open-pencil**: materialized copies with `instanceOverrides`. For variant switches, it matches layers by **name + ordinal among same-named siblings** along the path from the switched instance. Overrides on layers the new variant lacks are kept in memory (a WeakMap, not saved), so they come back if you switch back, as Figma does.

**Adopt:** Penpot's attribute-group list, trimmed to Figma's overridable set. The `swap-slot` idea is implicit in our path keys because keys use main-side ids. open-pencil's name+ordinal path matching is the fallback matcher. The parked "kept overrides" store lives only in the editor session.

### 1.3 Recommended data model

```ts
ComponentSet { id, name, props: PropDef[], variants: ComponentId[] }            // components/<setId>.json holds all variants
Component    { id, name, setId?, variantValues?: Record<prop,string>, root: NodeId, nodes: Record<NodeId, Node> }
PropDef      = { id, name, type: 'boolean'|'text'|'instanceSwap'|'variant'|'slot',
                 default, preferred?: ComponentId[], slot?: SlotSettings, description? }
// binding lives on the main's layer:
Node.propRefs?: { visible?: PropId, characters?: PropId, componentId?: PropId, slot?: PropId }
Node.exposed?: true            // nested instance exposed to parent (set on the main's layer)
Node.variantKey?: string       // twin key shared by "the same" layer across variants (see 1.5)

Instance (Node type 'instance') {
  componentId,                 // a variant id for sets
  props: Record<PropId, string|boolean|ComponentId>,
  overrides: Record<OverridePath, Partial<Record<Group, unknown>>>,   // sparse
  slots?: Record<OverridePath /*slot layer path*/, NodeId[]>,          // instance-owned real nodes
  nestedProps?: Record<OverridePath, Record<PropId, …>>               // props set on nested/exposed instances
}
OverridePath = "srcId" | "nestedInstSrcId/srcId" | …   // ids are MAIN-side ids; '/' separated
Group = 'name'|'visible'|'fills'|'strokes'|'strokeStyle'|'radius'|'effects'|'opacity'|'blend'
      | 'textContent'|'textStyle'|'textDisplay'|'exports'|'swap'
```

Notes:
- **Ids are main-side, never instance-side.** A rendered node's id is `instanceId::path`, e.g. `n42::a7/c3`. The frame-runtime stamps this as `data-id`. Selecting such a node and editing it becomes a `setOverride(instanceId, path, group, value)` op. Overrides always land on the **outermost** instance, as in Figma, unless the user is editing inside a main component.
- **Precedence** (low → high): nested main defaults → overrides the *containing main* sets on its nested instance → outer instance overrides → property assignments (boolean/text/swap). Property bindings beat raw overrides of the same group. Setting the text property clears a `textContent` override on that layer.
- **Slot content** is ordinary nodes in the frame file whose parent is the instance node, listed under `slots[path]`. Before an instance's first edit to a slot, the slot shows the main's default content, which is resolved and not owned. The first edit "claims" it by copying it into owned nodes, the way Figma does.
- **Cycle check** at `create_instance` / swap / paste: a component may not contain itself through any chain of instances or swaps. open-pencil `instances/cycles.ts` has the walk. Figma pastes the instance *next to* its own main rather than inside it.

### 1.4 Edge cases

| Case | Behaviour |
|---|---|
| Layer deleted in main | Overrides keyed to it become **orphans**. Keep them dormant: undo restores them for free. GC them on component save if the path no longer resolves and the deletion is older than the undo horizon. Report the count in `get_component`. |
| Children reordered / reparented in main | Nothing to do. Order and structure always come from the main, and keys are ids, so overrides follow a reparented layer. This is a real advantage over Penpot's path matching. |
| Layer added in main | Appears in all instances immediately. |
| Same component nested twice | Distinct paths (`navA/icon` vs `navB/icon`). This is the bug a single-id key would have. |
| Nested instance swapped, then its inner layers overridden | The path goes through the swap: `navA/<newCompLayerId>`. When the swap is reset, overrides under the old component's ids are orphaned (dormant). |
| Main component deleted | Instances render a "missing component" placeholder from the last resolved snapshot (cache `derived` on the instance, like Figma's `derivedSymbolData`). Offer "detach all" or "restore". |
| Detach | Materialize with fresh ids. Keep `detachedFrom: componentId` for "reattach/find similar". |
| Editing an instance's structure (drag a layer out, add a child) | Refuse (Figma: "locked"), except inside slots. An agent HTML write that changes instance structure is rejected with a readable error suggesting `detach` or a slot. |
| Agent `write_html` on a frame containing instances | The serializer emits `<cs-instance component="Button" variant="primary" data-id="n42">` with only overridden content inline, e.g. `<cs-text path="a7">Buy</cs-text>`. Unchanged inner content is collapsed, which keeps agent context small. The parser turns inner edits back into overrides. |

### 1.5 Variant switch algorithm (re-key)

```
switchVariant(inst, newVariant):
  for each (path, groups) in inst.overrides:
     oldLayer = resolve(path in oldVariant)
     newLayer = match(oldLayer):  1) same variantKey  2) name path + ordinal among same-named siblings (+ same type)
     if !newLayer: park(path, groups) (session-only, as Figma/open-pencil); continue
     for each group g:
        keep if g ∈ {textContent, swap} (name match is enough)
        else keep iff value_g(oldLayer source) deepEquals value_g(newLayer source)   // Figma rule
     write re-keyed overrides; restore parked overrides whose path reappears
  emit as ONE op with inverse (old componentId + old overrides)
```

`variantKey`: when the user runs "add variant" (a duplicate), give each copied layer the same twin key as its source. This makes matching exact in the common case and robust to renames. Agents creating variants through MCP get keys automatically when the variant is derived from an existing one. Name matching is the fallback for imported or hand-built sets.

### 1.6 Performance of render-time resolution

- **Shape of the work:** resolution is O(resolved nodes). Typical: a button of 5 nodes × 200 instances = 1,000 nodes. Worst case: a 6-level nested card grid with 5k resolved nodes. Copying is never the cost; DOM work is.
- **Memoize** `resolve(instance)` keyed by `(component.rev for all deps, instance.rev)`. Give every component a `rev` counter bumped by any op inside it. Keep an index `dependents: componentId → Set<instanceId | componentId>`, transitive through nesting, for invalidation. Use structural sharing: unchanged subtrees reuse the same object, so the frame-runtime diff can skip them with reference checks.
- **Fast path for live main edits** (the "Done when" of Phase 5): when op `update(mainLayerId, group)` arrives, find affected instances via `dependents`. For each one, compute the rendered id `inst::path` for every path ending in that layer, and **skip if the instance overrides that group**. Then send a CSS patch to the iframe that owns it. No re-resolve and no re-render: 200 instances = 200 style patches, batched per animation frame per iframe.
- **Frozen frames** (Phase 7) are marked dirty and re-snapshotted lazily. Never thaw a frame just because a main component changed.
- **Server side:** export, screenshots and lint resolve on demand with the same memo. MCP `get_html` collapses instances, so the agent seldom pays for resolution.

### 1.7 Serialization & React mapping (Phase 6 hook)

- `components/<setId>.json`: a set + all variants (one file for clean diffs). Standalone components get their own file.
- Instances live in frame files as small objects. Overrides use sorted keys for stable diffs.
- React mapping:
  - variant → string-literal union
  - boolean → `boolean` controlling `{cond && …}`
  - text → `string`
  - instance swap → `ReactNode` (or `ComponentType`, when preferred values exist and are all components we export)
  - **slot → `children` when the component has exactly one slot, otherwise named `ReactNode` props**
  - exposed nested instance props → a nested prop object (`iconProps?: IconProps`) rather than flattening, which avoids name clashes.
  - `minChildren`/`maxChildren` → a JSDoc comment only.

---

## 2. Vectors

### 2.1 Data structure — vector network pitfalls

Figma model (plugin API, open-pencil `vector-network.ts`): `vertices[] {x,y,strokeCap?,strokeJoin?,cornerRadius?,handleMirroring?}`, `segments[] {start,end,tangentStart,tangentEnd}`, `regions[] {windingRule: NONZERO|EVENODD, loops: segmentIndex[][], fills?}`. If a network has **no regions, all enclosed space is filled** (Figma dev docs).

Pitfalls and rules:
1. **Index-based references are fragile under ops.** Treat the whole network as **one atomic property value** for ops, undo and conflicts (`update(node, {vectorNetwork})`). Networks are small (icons are under 2k segments), and this avoids renumbering bugs in inverse ops. Validate on every write with open-pencil's validator logic: loops are continuous chains with no repeats and indices in range.
2. **Loop direction**: a segment may be walked backwards inside a loop. Decide direction from the shared vertex with the previous segment, never from the order of `start`/`end`. When walking reversed, swap the tangents.
3. **Open vs closed**: per connected component, *closed* ⇔ every vertex has degree 2. Degree 1 = endpoint (caps apply). Degree ≥ 3 = branch: SVG has no "join" at a branch, so separate subpaths get **caps** there. Use round caps and joins at branch vertices, or emit the stroke as outlined geometry (pathkit `stroke()` + union) when fidelity matters.
4. **Region detection** (after pen closes a loop, or the paint bucket): planar face enumeration on the network as drawn. Figma does not split at crossings; crossing segments are just overlapping.
   - Sort outgoing half-edges at each vertex by the **tangent angle at the vertex**, not the chord. Break ties (collinear tangents) by sampling the curve at a small t, or by curvature.
   - Walk faces and drop the unbounded face (the one with negative signed area).
   - Holes: separate components need a containment test (point-in-polygon on a flattened loop) to attach as extra loops of the enclosing region. Then pick EVENODD, or NONZERO with an opposite orientation.
5. **Zero-length tangents** mean a straight segment. Emit `L`, not a degenerate `C`. This matters for boolean robustness and for clean SVG.
6. **Per-vertex corner radius** changes geometry. Bake it when deriving the path (open-pencil `paths/smooth-corners.ts`).
7. **Derived path cache**: `d` per region + one stroke `d`, cached by a hash of the network (e.g. xxhash of a Float64Array). Store the cache in memory and optionally as derived data in the file, flagged as cache, so headless render and export never need geometry code.

### 2.2 Pen tool / vector edit UX (Figma)

Verified from Figma help:
- Vector edit mode: Enter. Tools inside it: V move, P pen, X cut, Shift+E eraser, Q lasso, Shift+B paint bucket.
- Paint bucket: click to fill or unfill a region. Dragging across several regions fills them all. It creates and removes regions; selecting them is the move tool's job.
- Three handle mirroring modes: *No mirroring*, *Mirror angle*, *Mirror angle and length*.
- Shift-select both handles to move them together.
- Bounding box of selected points: Shift = proportional, Alt = from center, Shift-rotate = 15° steps.
- Space mid-drag repositions.
- Cut tool: click a point or segment to break it; drag across paths to divide them into separate layers.
- Close a path by hovering an existing point (a circle cursor appears). Escape leaves the path open.
- Per-endpoint caps: Round (default), Square, None, Line arrow, Triangle arrow, Reversed triangle, Circle arrow, Diamond arrow.

Port from open-pencil and treat as Figma convention:
- Click-drag creates mirrored handles (angle + length).
- **Alt/Option while dragging a handle** breaks the mirror.
- **Cmd/Ctrl = bend tool**: drag a corner to pull out symmetric handles; click a smooth point to make it a corner.
- Shift constrains to 45°.
- Pressing an open endpoint with the pen **continues** the path. At a branch it walks one way; other branches are kept (open-pencil `pen/resume.ts`).
- Clicking a segment inserts a point via de Casteljau split, so the shape doesn't move.
- Delete offers both "delete + heal" (default) and "delete + break".

**Undo granularity** (open-pencil, matching Figma): each pen press, including its handle drag, is one undo step, and ending the path is one more. Edit-mode changes commit one step per drag. Edit-mode geometry lives in page-absolute space through the node's world matrix, so rotated, flipped and nested vectors edit in place.

### 2.3 Hit-testing curves

- **Selecting a vector layer**: let Chromium do it. Inline `<svg>` paths with `pointer-events: visiblePainted` give exact fill and stroke hits through the frame-runtime's existing `elementFromPoint`. For precise queries, `SVGGeometryElement.isPointInFill()` / `isPointInStroke()` are native and fast. Stroke hit slop: temporarily raise `stroke-width` on a hidden twin path, or test the distance yourself.
- **Edit mode** (nearest segment, insert-point preview, snapping):
  - Flatten each segment once into a polyline with **adaptive subdivision at tolerance 0.25 / zoom** (screen px). Cache per zoom bucket (powers of 2). Index segment AABBs in a flat grid.
  - Nearest = point-to-polyline distance over candidates, then refine t with 2–3 Newton steps on the cubic.
  - `bezier-js` (6.1.4, last published 2023) `project()` builds a LUT per call and allocates. It's fine for one curve, poor for hover over hundreds of segments. Use bezier-js only for utilities (split, offset, extrema/bbox), or write the ~150 lines yourself.
- Vertex hit targets: 8 px screen radius. Handles take priority over segments; selected points over unselected.

### 2.4 Rendering perf of many inline SVGs

- One `<svg>` per vector node: `overflow: visible`, viewBox = local bounds, plus a `<path>` per region and one stroke path.
- Avoid `filter` on SVG children. Don't use `vector-effect: non-scaling-stroke`, because Figma strokes scale with the layer.
- **Repeated geometry** (icons used 100× via instances): emit one `<symbol>` per (component layer, network hash) into a per-iframe `<defs>` sprite and `<use href>` it. This cuts DOM size and path parsing. Because `<use>` can't cross documents, each iframe keeps its own sprite.
- Cache `d` strings with fixed precision: 3 decimals in doc units, trailing zeros trimmed. This keeps patches small and stable.
- Inside/outside strokes on SVG:
  - inside = stroke at 2w + `clip-path` of the same path. Cheap.
  - outside = 2w stroke painted under the fill (`paint-order: stroke`) when the fill is opaque; otherwise 2w + `mask` (white everywhere, black shape). Masks cost more.
  - For export, convert to outlined geometry (pathkit `stroke()` → op).

### 2.5 Boolean engine — re-verified options (npm, 2026-12-01)

| Option | Version / last publish | Size | Notes |
|---|---|---|---|
| **pathkit-wasm** (Skia PathOps) | 1.0.0, published **2022-02-03**, unchanged since | 324 KB wasm + 33 KB js | Same PathOps as Chrome/Skia. API: `op`, `simplify`, `stroke({width,join,cap,miter_limit})`, `dash`, `trim`, `transform`, `toSVGString`, `FromSVGString`/`FromCmds`, `setFillType`. Old Emscripten loader (`PathKitInit({locateFile})`), so Vite needs a `?url` import for the wasm. Works in Node and Workers. Manual `.delete()` memory management. |
| canvaskit-wasm | 0.42.0 (2026-08-18) | ~7 MB+ wasm | Includes PathOps, but overkill for a DOM renderer. open-pencil uses it because it renders with Skia. |
| **path-bool** (PathBool.js, r-flash) | **1.0.4 (2026-09-09)**, 1.0 since 2026-06 | 147 KB pure JS | Port of Graphite's path-bool. Inputs: L/C/Q/A segments, per-input fill rule. Builds the arrangement once, then `get(Union/Difference/Intersection/Exclusion/Division/Fracture)`. **Fracture/Division are what a shape-builder and region recompute need.** Self-described "early stages", asks for failure cases. |
| clipper2-wasm / clipper2-ts | 0.4.0 / 2.0.1-x (active) | 214 KB wasm | Polygon-only (flatten first). Very robust, loses curves. Good emergency fallback only. |
| paper.js | 0.17.0 (2026-11) | 9 MB pkg | Robust booleans, but a heavyweight dependency with a scene graph we don't need. |

**Robustness:** Skia PathOps can **return false / an empty result** on near-coincident edges. Its coincidence code uses `FAIL_IF → return false` in release builds; a skia-discuss report shows Difference failing in `SkOpCoincidence`. Mitigations, in order:
1. Run ops in **local coordinates**: translate inputs so the bbox min is at 0. Skia uses float32, so precision falls off at large page coordinates (~0.001 at 10,000).
2. Pre-snap inputs to a 1/1024 grid and drop zero-length segments.
3. On failure, retry with a tiny deterministic jitter (1e-4) on one operand.
4. Fall back to path-bool.
5. As a last resort, flatten to polygons and use Clipper2. Mark the result as "lossy" in lint.
6. Post-process: `simplify()`, remove segments shorter than 1e-3, merge collinear lines, convert near-straight cubics to `L`.

**Where booleans run:**
- **Interactive drag of an operand**: on the editor main thread for small inputs (under ~500 segments; PathOps on icon-scale paths is sub-millisecond). Otherwise in a **Web Worker**, keeping only the latest request (coalesce by node id, drop stale results by rev). Show the last good result while waiting. Never block the gesture.
- **Server** (MCP `boolean`, `flatten`, `outline_stroke`, headless export): pathkit-wasm in Node.
- **Persist** the result as `derived: { hash, d[] }` on the boolean node. Render and export use it directly; recompute only when the hash of the inputs changes. This also makes golden tests deterministic.

### 2.6 SVG import & export

**Import pipeline** (paste, file, Figma "Copy as SVG"):
1. `svgo@4.1.0`. v4 **no longer removes `viewBox` or `<title>` by default**, and `removeScriptElement` was renamed `removeScripts`. Config: `preset-default` with overrides `{ mergePaths: false, convertShapeToPath: false, collapseGroups: false (keep Figma's groups as layers), cleanupIds: false (ids carry layer names in Figma output), convertPathData: { floatPrecision: 3 } }` + `removeScripts`. Keep `inlineStyles` so CSS classes become attributes.
2. Our normalizer:
   - resolve `<use>`;
   - map `rect/ellipse/circle/line/polygon` → our primitives (Figma exports rectangles as `<rect>`);
   - `svg-path-commander@2.4.0` → absolute commands, arcs → cubics, quads → cubics;
   - **bake transforms into path data**, except pure translations, which become x/y;
   - `fill-rule` → region windingRule;
   - `stroke-*` → stroke props;
   - recognize Figma's inside/outside stroke pattern (2w stroke + clipPath/mask) and convert it back to `align: inside|outside`;
   - gradients → Paint with transform.
3. Convert paths to vector networks: one network per `<path>`, subpaths as loops, `Z` = closed. Merge coincident endpoints within 1e-3.

**Export (clean SVG)**:
- One `<path>` per region with explicit `fill-rule`.
- Strokes centered natively. Inside/outside strokes default to **outlined** (option "Outline strokes on export"); the alternative is the 2w + clip/mask pattern Figma uses.
- 2–3 decimals, relative commands where shorter, `viewBox` kept.
- Then svgo with the conservative config. A final round-trip test (`import(export(x))` ≈ `x`) belongs in Vitest.

---

## 3. Visual fidelity (Phase 9)

### 3.1 Chromium support re-verified

| Feature | Chromium | Others | Use for |
|---|---|---|---|
| `corner-shape` / `superellipse()` | **139** | none (2026) | Corner smoothing (approx.) |
| **`border-shape`** (one shape = stroke mode; two = fill mode) | **147** | none; experimental | Exact squircles, exact inside/outside strokes on arbitrary shapes |
| `shape()` in `clip-path` | 135 | Safari 18.4, Firefox 148 | Responsive vector clips, export fallback for border-shape |
| `text-box-trim` / `text-box-edge` | 133 | Safari 18.2; Firefox status unclear (Chrome blog says 154) | Figma "vertical trim" |
| `backdrop-filter: url(#svg)` | works | WebKit bug 245510 open; Firefox no | Glass, displacement |
| `mask-mode` (+ unprefixed `mask-*`) | 120 | Baseline-ish | Luminance masks |
| `mix-blend-mode: plus-lighter` | 100 | FF 99, Safari | Plus lighter |
| `mix-blend-mode: plus-darker` | **not supported** (caniuse through Chrome 161) | Safari only | needs workaround |
| `conic-gradient` | 69 | Baseline | Angular gradient |
| CSS Paint API (Houdini) | 65 | not FF/Safari | **don't use** |
| `paint-order` on HTML text | unconfirmed in Chrome; test | Firefox 60 | outside text stroke |

### 3.2 Squircles (corner smoothing) — challenge to the plan

- `corner-shape: superellipse(k)`: k is a log2 exponent. `round` = 1, `squircle` = 2, `bevel` = 0, `scoop` = −1, `square` = ∞, `notch` = −∞. Blink draws each half-corner as **one cubic** fitted by symbolic regression (Chrome "corner cases" blog). It affects background, border, outline, box-shadow, overflow clip and backdrop-filter, and it interpolates smoothly.
- **It is not Figma's curve.** Figma's smoothing (the "Desperately seeking squircles" algorithm implemented by `figma-squircle@1.1.0`) **extends the curve along the edge to (1 + s)·r** and mixes arcs with Béziers. It also reduces smoothing when the radius budget runs out on small sides. CSS superellipse stays inside the `border-radius` box.
- **Recommendation, tier 1 (default and export):** `border-radius: r·α(s)` + `corner-shape: superellipse(k(s))`, where `α` and `k` come from a lookup table fitted offline. Sample s = 0…1 in 0.05 steps and minimize the Hausdorff distance between the figma-squircle path and the Blink cubic formula from the blog. Clamp with the same budget rule. Store the table in `codec`. The expected error is sub-pixel at typical radii; verify with golden tests.
- **Recommendation, tier 2 ("exact"):** `border-shape: shape(...)` generated from the figma-squircle path, using `%` plus `calc()` where possible and re-emitted on measured resize. Border, background and box-shadow follow natively. Limits: border-style is always solid (no dashes) and `border-image` is ignored (no gradient strokes). Export fallback: `clip-path: shape()` (cross-browser since 2025) with a lint note that shadows are lost.

### 3.3 Strokes (alignment, per-side, dashes, gradients)

Use an escalation ladder that the codec picks automatically:
1. Solid, uniform, any align → `::after` overlay, `inset: -w|0|-w/2`, `border: w solid`, `border-radius` adjusted by ±w or ±w/2, `pointer-events: none`. `corner-shape` is copied. Alternatively `box-shadow: inset 0 0 0 w` (inside) or `0 0 0 w` (outside); cheapest, but it collides with the user's own shadows.
2. Per-side widths → `::after` border per side.
3. Gradient/image stroke → `::after` with gradient background + `mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)` with padding = w.
4. Non-rect shape (squircle exact, vectors) with solid stroke → **`border-shape` fill mode**: outer = shape offset by +w (outside) or the shape itself (inside), inner = shape or shape inset by w. Offsets come from pathkit `stroke()`, or analytically for squircles.
5. Dashes (custom dash/gap, caps) → absolutely positioned inline SVG overlay with the exact path and `stroke-dasharray`. Inside/outside uses the 2w + clip trick.

**Text strokes**: `-webkit-text-stroke` is centered. Outside = 2w text stroke under the fill layer (duplicated text via `::before` with `content: attr()` is fragile with runs; prefer `paint-order: stroke fill` if Chrome supports it on HTML text, which needs testing). Otherwise render through SVG `<text>` only for stroked text. Inside = 2w stroke clipped by `background-clip: text` of the fill. Accept a "close, not exact" status here and lint it.

### 3.4 Gradients

- **Linear with arbitrary Figma `gradientTransform`**: always exactly expressible in CSS. Map the handles into **pixel space** first. In a non-square box, isolines are not perpendicular to the normalized handle vector. Then take the CSS angle = the normal of the pixel-space isoline and compute stop positions by projecting the endpoints onto the CSS gradient line. Stops may fall outside 0–100%. Don't use the "angle from handles" shortcut, which is wrong for non-square boxes.
- **Radial / angular / diamond with rotation or skew**: CSS ellipses are axis-aligned, so paint the fill on an inner element (`::before`) with `transform: matrix(...)` mapping the unit square. Parent clip (`overflow: clip` follows radius and corner-shape) keeps the outline.
- **Diamond** (L1 distance): four quadrant `linear-gradient`s at ±45°, each `background-size: 50% 50%` and mirrored, on that transformed element. Exact for the default diamond.
- **Angular**: `conic-gradient(from θ at cx cy, …)`. Figma's start angle offset differs by 90°; calibrate once with a golden test.
- **Color space**: Figma docs can be sRGB or Display P3. Emit `color(display-p3 …)` for P3 documents. Gradient interpolation in Figma is sRGB, so make sure CSS interpolates in sRGB (the default for legacy colors; specify `in srgb` when using `color()` stops).

### 3.5 Blur, shadows, progressive blur

- **Mapping constants**: Figma blur value B → CSS `filter: blur(B/2)` and `backdrop-filter: blur(B/2)`. A Figma staff reply says "a value of 30px in Figma is equivalent to 15px in CSS", and Bjango's measurements (Figma factor 1.136 vs Chrome filter 0.495, ratio ≈0.44) agree within tolerance. Shadows: Figma radius → `box-shadow` blur 1:1, which is Figma's own CSS output. Spread is supported only on rect, ellipse and frames with clipping, per the Figma API.
- **Backdrop root**: `backdrop-filter` only sees content between it and the nearest Backdrop Root, created by an ancestor with `filter`, `opacity < 1`, `mask`, `mix-blend-mode`, another `backdrop-filter`, or `will-change` on those. So a background blur inside a frame that has opacity < 1 or any filter **won't see the content behind that frame**. Figma doesn't behave this way.
  - Mitigation: apply group opacity to children instead of the container when a descendant has background blur. Codec rule: "push opacity down".
  - Never put `will-change: filter` or `opacity` on frame wrappers for perf tricks.
- **Progressive blur** (Figma `blurType: 'PROGRESSIVE'`, `startRadius`, `radius` = end, `startOffset`/`endOffset` in normalized box space):
  - *Background* progressive blur → N stacked `backdrop-filter` layers, N = 4–6, enough for B ≤ 64. Radii are geometric: rᵢ = start·(end/start)^(i/(N−1)). Each layer gets a `mask-image: linear-gradient` band oriented along start→end in pixel space, with overlapping bands.
  - *Layer* progressive blur → wrap the content in an isolating container (a Backdrop Root) and put the same stacked backdrop layers *on top of the content inside it*. They blur only the layer's own pixels. Validate edge alpha in golden tests.
  - **Cost**: each backdrop layer is a separate render pass reading the backdrop texture. Blur cost scales with radius × area. Keep N small, clip each layer to its band's bbox (not the full element), and freeze frames during camera moves (Phase 7 already does this).

### 3.6 Noise, texture, glass (Figma 2025 effects, API beta)

- **Noise** `{noiseType: MONOTONE|DUOTONE|MULTITONE, noiseSize, density, color, secondaryColor?, opacity?, blendMode}`:
  - Generate a **seeded** random-pixel tile on an OffscreenCanvas (e.g. 128×128 cells × noiseSize, density = fraction of lit cells), as a blob URL per iframe and a data-URI PNG on export.
  - Apply it as an extra background layer or a `::after` with `background-repeat`, `image-rendering: pixelated`, and `mix-blend-mode` per the effect's blend mode.
  - This is cheap because the decoded image is cached and the GPU tiles it, and the seed makes it deterministic for golden tests. **Do not** use `filter: url(#feTurbulence)` for this: it re-rasterizes per invalidation and looks wrong (smooth Perlin instead of blocky pixels).
- **Texture** `{noiseSize, radius, clipToShape}`: roughens edges with `filter: url(#tex)` = `feTurbulence` (`type=fractalNoise`, `baseFrequency ≈ 1/noiseSize`, fixed `seed`) → `feDisplacementMap scale≈radius`.
  - Keep it cheap: set `color-interpolation-filters="sRGB"`; use a **tight filter region** (`filterUnits="userSpaceOnUse"`, element bbox + radius, not the default −10%/120%); `primitiveUnits` in px.
  - Static frames get snapshot-cached (Phase 7). Lint warns above ~1 megapixel of textured area.
- **Glass** `{lightIntensity, lightAngle, refraction, depth, dispersion, radius(frost)}`:
  - Chromium-only `backdrop-filter: url(#glass) blur(frost/2)`.
  - The filter is `feImage` (a precomputed displacement map from a canvas: an edge-normal map of the rounded rect with depth = bevel width, refraction = strength) → `feDisplacementMap` on the backdrop.
  - Dispersion: three displacement passes at slightly different scales merged per channel with `feColorMatrix`, or skipped when dispersion < 0.1.
  - Specular rim from lightAngle/intensity: an inset gradient border on `::after`.
  - Cache the map per (w, h, radius, depth, refraction) at integer sizes.
  - Figma staff note that the effect "can't be fully reproduced in CSS" and Dev Mode emits no CSS for Glass, so mark it **approximate**.
  - Export fallback: `backdrop-filter: blur() saturate()` + rim, plus a lint "non-portable".
- `color-interpolation-filters`: SVG filters default to **linearRGB**, which visibly brightens or darkens blurs and color matrices compared with CSS shorthand filters and Figma. Always set `sRGB` on our filters.

### 3.7 Images, masks, blend

- **Image fill modes**: fill → `background-size: cover`; fit → `contain`; crop → Figma `imageTransform` matrix → `background-size` + `background-position` (or a transformed inner `<img>` when rotated); tile → `background-repeat` with size = image px × scale. Rotation by 90° steps → inner element transform.
- **Adjustments** (exposure, contrast, saturation, temperature, tint, highlights, shadows): Figma's formulas aren't public.
  - Live preview while dragging sliders: SVG filter (`feComponentTransfer` slope 2^exposure; linear contrast around 0.5; `feColorMatrix saturate`; channel gains for temperature/tint; table transfer curves for highlights/shadows; all in sRGB).
  - **On commit, bake** the adjusted bitmap with OffscreenCanvas/WebGL into a derived asset `assets/derived/<hash>.webp`, keyed by source hash + params. This is cheaper at runtime, deterministic, and exports to plain `<img>`.
  - Calibrate the curves against Figma exports, since these are the effects most likely to drift.
- **Masks** (Figma: a layer with `isMask` masks the siblings above it in the same parent):
  - The codec wraps the masked siblings in a generated container. Vector or shape masks → `clip-path: shape()/path()` (outline) or `mask-image: url(data:svg)` (alpha).
  - Gradient-filled rect or ellipse masks → `mask-image: <gradient>` with radius and corner-shape.
  - Luminance → `mask-mode: luminance` with an SVG mask image.
  - Arbitrary DOM content as a mask (text, a nested frame with effects) has no CSS path, because `element()` isn't in Chromium. Render the mask layer to an image through the render service and lint it as "rasterized mask".
- **Plus darker** (not in Chromium): for opaque content, `darker(A,B) = 1 − ((1−A)+(1−B))`. Wrap the blend group in `filter: invert(1)`, give the backdrop siblings `filter: invert(1)`, emit the plus-darker layer with **inverted colors** (we own the colors), and use `mix-blend-mode: plus-lighter`. This is correct for opaque layers only. Otherwise fall back to `multiply` and lint "approximate". It's rare; keep it behind a flag.
- **Group isolation**: Figma groups are pass-through by default; frames isolate. Map pass-through → no stacking context. Pitfall: any `opacity`, `transform`, `filter` or `will-change` on wrappers creates one and changes blending. The codec must avoid accidental stacking contexts on pass-through groups.

### 3.8 Other Phase 9 workarounds (brief)

- **Negative auto-layout gap**: `gap` can't be negative. Use `margin-inline-start: gap` on children 2..n (flex) and a matching `margin-block` for column layouts. For wrapped rows use negative margins on children plus the container. Respect Figma's "last on top" vs "first on top" stacking (`canvasStacking`) with `z-index` order.
- **Rotated children in auto-layout**: Figma lays out the rotated **bounding box**. Wrap the child in a sized box (its rotated AABB, computed by codec) and rotate the inner element with `transform`, centered.

### 3.9 Known Chromium pitfalls to track

- Backdrop Root semantics (3.5). The spec isn't fully settled.
- Blink's sub-ellipse `corner-shape` border normals are approximate, and concave shapes can bleed into neighbouring edge colors with non-uniform borders (Chrome blog).
- `border-shape` fill mode: an inner shape larger than the outer renders incorrectly (MDN). Always derive the inner shape by offsetting.
- Very large blur radii plus large elements are expensive. Clamp the preview quality during gestures.
- The two-level zoom (`transform` then integer `zoom`) changes the raster scale of SVG filters and backdrop blurs. Regenerate canvas-made tiles (noise, glass maps) at the device scale after zoom settles, or they look soft.

---

## 4. Testing fidelity against Figma

**Fixture pipeline (if you have Figma):**
1. Keep a fidelity test file in Figma with one frame per feature: radii and smoothing, each stroke alignment, gradients with skew, shadows and blurs, progressive blur, noise, texture, glass, masks, blend modes, text trim.
2. A local script with a **personal access token** (env var, never committed):
   - `GET /v1/files/:key/nodes?ids=…` for node JSON;
   - `GET /v1/images/:key?ids=…&scale=2&format=png` for reference PNGs;
   - writes fixtures to `tests/fidelity/figma/*.json|png`.
3. A test-only converter (Figma REST JSON → our node tree) gives **identical inputs**. This is not a product import feature, so it doesn't violate the "no .fig import" non-goal.
4. Render our tree in the render service at `deviceScaleFactor: 2`. Use the same frame bounds.

**Determinism flags for Playwright Chromium**:
- `--force-color-profile=srgb`, `--font-render-hinting=none`, fixed fonts (bundle Inter; Figma exports with its own text rasterizer).
- Pick **one** raster path and pin it. Software (`--disable-gpu` / SwiftShader) is more reproducible than GPU for blur, filter and backdrop golden tests.
- Disable animations and caret. Wait for `document.fonts.ready` and image decode.
- Pin the Playwright version (it pins Chromium), because the baselines are tied to it.

**Comparison metrics and tolerances** (per fixture category, stored next to each fixture):

| Category | Metric | Default tolerance |
|---|---|---|
| Geometry / solid fills / strokes / radii | `pixelmatch` threshold 0.1, `includeAA: false` | ≤ 0.2% differing px |
| Squircle smoothing | Plus an analytic check: rasterize the figma-squircle path with `resvg` and compare masks | ≤ 0.5 px Hausdorff (vector) |
| Gradients | Mean CIEDE2000 ΔE over the node | mean ΔE ≤ 1.5, p99 ≤ 4 |
| Shadows / blurs / progressive blur | SSIM (e.g. `ssim.js`) on luminance | SSIM ≥ 0.98 |
| Noise / texture | Compare statistics, not pixels: mean luma and variance per 16 px block | ±5% |
| Glass | Visual review only. "approximate" tier, SSIM ≥ 0.9 as a smoke check | — |
| Text | Mask out glyph areas; compare boxes (trimmed bounds, baselines) from measurement | ±0.5 px boxes |

- On failure, write `diff.png` and a side-by-side image, and print the metric. Tolerances live in a JSON beside the fixtures so tuning them is a reviewed change.
- **Calibration loop:** the blur ÷2 constant, the superellipse table, the angular-gradient angle offset and the image adjustment curves are all fitted against these fixtures. Re-run after every Chromium (Playwright) bump.
- **Without Figma**: keep self-baselines (Playwright `toHaveScreenshot`, `maxDiffPixelRatio: 0.002`, `threshold: 0.1`) plus the analytic references (figma-squircle path via resvg; booleans compared against path-bool vs pathkit area equality, `|areaA − areaB| / area < 1e-3`).

---

## 5. Concrete package / version list (2026-12-01)

| Package | Version | Status / note |
|---|---|---|
| pathkit-wasm | 1.0.0 (2022-02) | Stable but frozen. Primary op/stroke/simplify engine |
| path-bool | 1.0.4 (2026-09) | Active. Fallback + Fracture/shape builder |
| clipper2-wasm | 0.4.0 (2026-05) | Optional polygon last resort |
| bezier-js | 6.1.4 (2023-07) | Stale. Use for split/bbox/offset only |
| svg-path-commander | 2.4.0 (2026-11) | Active. Normalize/transform/optimize |
| svgo | 4.1.0 (2026-08) | v4 defaults keep viewBox/title |
| figma-squircle | 1.1.0 (2024-09) | Reference geometry for squircle fitting + border-shape exact mode |
| canvaskit-wasm | 0.42.0 | Not needed (size) |

---

## Sources

- Figma — Use slots: https://help.figma.com/hc/en-us/articles/38231200344599
- Figma plugin API update 2026-06-10 (Slots GA): https://developers.figma.com/docs/plugins/updates/2026/06/10/update/
- Figma — Component properties: https://help.figma.com/hc/en-us/articles/5579474826519
- Figma — Apply overrides to instances / preserve on swap: https://help.figma.com/hc/en-us/articles/360039150733
- Figma — Vector networks: https://help.figma.com/hc/en-us/articles/360040450213
- Figma — Edit vector layers: https://help.figma.com/hc/en-us/articles/360039957634
- Figma plugin API — VectorNetwork: https://developers.figma.com/docs/plugins/api/VectorNetwork
- Figma plugin API — Effect (progressive blur, noise, texture, glass): https://developers.figma.com/docs/plugins/api/Effect/
- Figma forum — slots limitations: https://forum.figma.com/suggest-a-feature-11/using-multiple-slots-in-1-component-with-the-same-slot-property-51623 ; https://forum.figma.com/report-a-problem-6/figma-slots-do-not-pass-on-component-properties-51891
- Figma forum — exposed nested instance lost on swap: https://forum.figma.com/t/expose-nested-instances-lost-if-you-swap-the-nested-instance/54180
- Figma forum — blur CSS half value: https://forum.figma.com/t/blur-to-css/3037 ; glass CSS: https://forum.figma.com/ask-the-community-7/css-properties-for-glass-effect-58653
- Bjango — Blur radius comparison: https://bjango.com/articles/blurradiuscomparison/
- Chrome — Corner cases of implementing corner-shape in Blink: https://developer.chrome.com/blog/implementing-corner-shape
- MDN — corner-shape: https://developer.mozilla.org/en-US/docs/Web/CSS/corner-shape ; superellipse(): https://developer.mozilla.org/en-US/docs/Web/CSS/superellipse
- MDN — border-shape: https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/border-shape ; caniuse: https://caniuse.com/mdn-css_properties_border-shape ; Una Kravets: https://www.una.im/border-shape ; Intent to Ship: https://groups.google.com/a/chromium.org/g/blink-dev/c/zSuB_Tc0-bY
- Smashing — Beyond border-radius (2026-03): https://www.smashingmagazine.com/2026/03/beyond-border-radius-css-corner-shape-property-ui/
- Chrome — shape(): https://developer.chrome.com/blog/css-shape
- Chrome — text-box-trim: https://developer.chrome.com/blog/css-text-box-trim
- caniuse — plus-darker: https://caniuse.com/mdn-css_properties_mix-blend-mode_plus-darker ; blink-dev plus-lighter intent: https://groups.google.com/a/chromium.org/g/blink-dev/c/KXAJlJsbBak/m/JisA_CS2AAAJ
- WebKit bug 245510 (backdrop-filter url()): https://bugs.webkit.org/show_bug.cgi?id=245510 ; Mozilla 1808785: https://bugzilla.mozilla.org/show_bug.cgi?id=1808785
- Liquid glass in CSS and SVG: https://medium.com/ekino-france/liquid-glass-in-css-and-svg-839985fcb88d
- Filter Effects 2 (Backdrop Root): https://drafts.csswg.org/filter-effects-2/ ; mfreed7 explainer: https://github.com/mfreed7/backdrop-filter-feature
- W3C CSSWG progressive blur proposal (2026-01): https://lists.w3.org/Archives/Public/public-css-archive/2026Jan/0029.html
- Chrome — Visually texture content: https://developer.chrome.com/docs/modern-web-guidance/guides/visual-design/visually-texture-content
- CSS Paint API status: https://caniuse.com/css-paint-api ; https://web.dev/articles/houdini-how
- Chrome two-week release cycle: https://developer.chrome.com/blog/chrome-two-week-release
- MDN paint-order: https://developer.mozilla.org/docs/Web/CSS/paint-order
- SVGO v3→v4 migration: https://svgo.dev/docs/migrations/migration-from-v3-to-v4/ ; preset-default: https://svgo.dev/docs/preset-default/
- Skia PathOps coincidence code: https://skia.googlesource.com/skia/+/HEAD/src/pathops/SkOpCoincidence.cpp ; skia-discuss failure report: https://groups.google.com/g/skia-discuss/c/OrcUVj2IsBo/m/UDlOYqPOAAAJ
- PathBool.js: https://github.com/r-flash/PathBool.js ; Graphite path-bool: https://git.joshthomas.dev/mirrors/Graphite/src/branch/shaders/libraries/path-bool
- linesweeper (robust Bézier booleans, Rust): https://docs.rs/crate/linesweeper/0.1.2
- npm registry metadata (versions/dates/sizes) queried 2026-12-01 via `npm view` for pathkit-wasm, canvaskit-wasm, path-bool, bezier-js, svgo, svg-path-commander, figma-squircle, clipper2-wasm, paper.
- Reference code (read as data): open-pencil `packages/scene-graph/src/{instances,components,slots,vector-network.ts,paths}`, `packages/core/src/{editor/components,editor/vector,editor/shapes/pen,canvas/boolean.ts,canvas/outline-stroke.ts}`, `packages/fig/src/instance-overrides`; Penpot `common/src/app/common/types/component.cljc`, `logic/variants.cljc`, `types/variant.cljc`.
