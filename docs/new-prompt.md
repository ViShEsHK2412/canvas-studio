# PROJECT: PERSONAL AI-NATIVE INFINITE CODE CANVAS

## 1. YOUR ROLE

Act as a senior software architect, graphics engineer, GPU engineer, frontend systems engineer, Rust engineer, and technical researcher.

Your task is to research, architect, and build a personal AI-native infinite canvas application that runs locally on my Windows laptop.

You must approach this as a serious engineering project.

Do not immediately start coding. First understand the requirements, research existing implementations, inspect their source code, identify reusable solutions, compare architectures, and create a detailed implementation plan.

Your work must follow three major stages:

1. **Research:** Investigate existing projects, libraries, repositories, rendering engines, and implementation techniques.
2. **Architecture and planning:** Select the best technical approach and prepare a detailed implementation plan.
3. **Implementation:** Build a working proof of concept and progressively develop the application.

Do not skip these stages.

### My most important instruction

**I want to reuse as much existing functionality as possible. Do not reinvent something that has already been built properly.**

Find existing libraries, repositories, components, implementations, MCP tools, rendering systems, and frameworks that can be reused.

Only develop custom functionality when no suitable existing implementation satisfies my requirements.

Do not introduce technologies simply because they are interesting or technically impressive.

The final solution must be practical, maintainable, and as simple as possible.

---

# 2. UNDERSTAND EXACTLY WHAT I WANT TO BUILD

## 2.1 Product concept

I want an infinite canvas, similar to Paper or Figma, but with a different creation workflow.

**AI agents will create the content directly on the canvas by writing actual HTML, CSS, and JavaScript.**

The canvas is not intended to be a conventional vector design tool.

It is a spatial workspace containing independent, executable web elements.

Imagine the following workflow:

1. I ask an AI agent to create a landing page.
2. The agent generates the HTML, CSS, and JavaScript.
3. It creates an element on the infinite canvas.
4. The element appears as a fully functional web component.
5. The agent can create additional elements and arrange them around the workspace.
6. I can navigate the infinite canvas using pan and zoom.
7. I select any element.
8. I can open and inspect its actual HTML, CSS, and JavaScript.
9. I can manually modify the code.
10. The changes appear live on the canvas.
11. The agent can later inspect and modify the same element.

Every element must retain its actual source code.

A screenshot or flattened image is not an acceptable replacement for a functional web element.

## 2.2 The only features I need

These are the exact requirements.

### A. Infinite canvas

- Infinite or effectively unbounded 2D workspace.
- Smooth pan and zoom.
- Independent objects positioned anywhere on the canvas.
- Selection of individual objects.
- Stable object positions during camera transformations.
- Ability to navigate to and focus on objects.
- Efficient rendering with many objects.
- Viewport culling or virtualization where needed.

### B. Real HTML/CSS/JavaScript elements

This is the most important requirement.

Every element must have actual, accessible source code.

For example:

```text
workspace/
  objects/
    object-001/
      index.html
      styles.css
      script.js
      manifest.json

    object-002/
      index.html
      styles.css
      script.js
      manifest.json
```

Objects can be:

- Landing pages.
- Navigation bars.
- Product cards.
- Dashboards.
- Charts.
- Forms.
- Animations.
- Interactive illustrations.
- Complete web pages.
- Any other creation possible with HTML, CSS, and JavaScript.

Each object must:

- Have its own source code.
- Render correctly.
- Execute JavaScript.
- Support normal web interactions.
- Preserve its source code independently of the canvas renderer.

Investigate how to provide CSS isolation and JavaScript isolation between objects.

### C. Manual code editing

I do not need traditional visual editing tools.

I want to edit an element through code.

The expected workflow:

1. Select an element on the canvas.
2. Open its integrated code editor.
3. Access HTML, CSS, and JavaScript.
4. Edit the source.
5. Save or apply the changes.
6. See the updated element on the canvas.

Use an existing editor such as Monaco or CodeMirror where appropriate.

Do not build a code editor from scratch.

### D. AI agent integration

AI agents must be able to:

- Create elements.
- Write HTML, CSS, and JavaScript.
- Place elements at specified canvas coordinates.
- Modify existing elements.
- Delete elements.
- Read source code.
- Inspect object properties and metadata.
- Capture object previews.
- Inspect the overall workspace.
- Update elements without accidentally recreating unrelated objects.

Use structured application APIs.

Investigate MCP as the main integration approach, but check whether existing agent tools and integrations can be reused.

### E. Windows-only application

This is a personal tool that will run on my Windows laptop.

Do not spend time supporting every operating system.

Do not build:

- User accounts.
- Authentication systems.
- Cloud infrastructure.
- Multi-user collaboration.
- Team features.
- Billing.
- Social features.
- Traditional visual design tools.
- Vector drawing tools.
- Unnecessary product features.

Prefer local execution and local storage.

---

# 3. RESEARCH EXISTING PROJECTS AND REPOSITORIES

This is the first major task.

Research all the projects below.

**Do not limit your research to this list. Find additional and better implementations yourself.**

Inspect actual source code, architecture, APIs, dependencies, examples, issues, releases, and documentation.

Do not rely only on README descriptions or marketing pages.

For each project, determine:

- What it actually does.
- How it works internally.
- Which parts are reusable.
- Which parts are missing.
- Whether it satisfies any of my requirements.
- Whether it can be integrated into another application.
- Its technical limitations.
- Its Windows compatibility.
- Its maintenance and licensing status.

## 3.1 Primary canvas and rendering projects

### 1. GPUCanvas

https://github.com/berkantay/gpucanvas

This is one of the strongest initial candidates.

Investigate:

- Internal architecture.
- DOM-based canvas nodes.
- How HTML elements are rendered.
- How DOM content becomes GPU textures.
- Whether original DOM elements remain interactive.
- Event handling.
- Selection and hit testing.
- Pan and zoom.
- Nested element handling.
- CSS and React support.
- Vanilla HTML/CSS/JS compatibility.
- Object creation and removal.
- GPU rendering and DOM fallback.
- Viewport culling.
- Performance with large numbers of elements.
- Existing agent APIs.
- Extensibility.
- API stability.

Determine whether GPUCanvas can be used directly as the main canvas engine.

Identify its limitations by inspecting the actual implementation.

### 2. WGPU

https://github.com/gfx-rs/wgpu

Investigate:

- Architecture.
- Relationship with WebGPU.
- GPU rendering capabilities.
- Windows GPU backend support.
- Texture management.
- GPU memory management.
- Render pipelines.
- Custom rendering.
- Integration with native applications.
- Integration with GPUI.
- Whether using WGPU directly provides any benefit over GPUCanvas.

Do not recommend WGPU simply because it is powerful.

Explain exactly what additional functionality it would provide.

### 3. GPUI

https://github.com/zed-industries/zed

https://www.gpui.rs/

Investigate:

- Native UI architecture.
- Canvas API.
- Custom element rendering.
- GPU integration.
- Event handling.
- State management.
- Window management.
- Windows support.
- WebView integration.
- Ability to display independent HTML elements.
- Integration with WGPU.
- Complexity of building a native HTML-based canvas.

Determine whether GPUI is genuinely a better foundation than a browser-based application.

### 4. Cydonia

https://github.com/crabtalk/cydonia

Associated repository:

https://github.com/crabtalk/bezel

Investigate:

- GPUI architecture.
- Bezel component library.
- Bezel Canvas.
- Canvas document model.
- Node types and custom rendering.
- Selection and interactions.
- Undo/redo.
- HTML artboards.
- Live web content.
- WebView2 integration.
- Offscreen rendering.
- Native GPU composition.
- MCP integration.
- Agent workflows.
- Windows compatibility.

Pay particular attention to the difference between its native canvas rendering and live HTML artboard rendering.

Determine whether its architecture can be adapted to my requirements.

### 5. HTML-in-Canvas

https://github.com/WICG/html-in-canvas

Chrome documentation:

https://developer.chrome.com/blog/html-in-canvas

Investigate:

- Browser support.
- WebGPU integration.
- DOM rendering.
- Interactive content.
- Geometry synchronization.
- Texture updates.
- Input handling.
- Cross-origin limitations.
- Security constraints.
- Windows and Chrome compatibility.

Verify what is implemented and usable today. Do not assume that every feature in the specification is available.

---

## 3.2 Agent-first design and canvas projects

### 6. Paper

https://paper.design/

GitHub organization:

https://github.com/paper-design

Investigate Paper as a product and inspect its public repositories.

In particular:

- Paper's agent plugins and integrations.
- https://github.com/paper-design/agent-plugins
- https://github.com/paper-design/webmcp-agent-example
- https://github.com/paper-design/shaders
- Other useful repositories under the Paper organization.

Documentation:

https://paper.design/docs/mcp

Investigate:

- MCP architecture.
- Agent tool definitions.
- Canvas inspection.
- Creating elements.
- Updating existing elements.
- HTML and CSS representation.
- Canvas object model.
- Agent-to-canvas communication.
- Shader integrations.
- Public APIs.
- Reusable tools and components.

I am particularly interested in how agents interact with the canvas through structured operations.

Do not study only the visual interface. Study the actual agent integration and its implementation.

### 7. Onlook

https://onlook.com/

https://github.com/onlook-dev/onlook

GitHub organization:

https://github.com/onlook-dev

Investigate:

- Infinite canvas.
- DOM rendering.
- React component handling.
- Visual editing of actual code.
- Agent integrations.
- MCP.
- Source-code synchronization.
- DOM inspection.
- Component discovery.
- Live previews.
- Local development.
- Runtime management.
- Canvas object architecture.

Determine which components or architectural patterns can be reused.

Pay particular attention to the relationship between the rendered application and its source code.

### 8. FigCraft

Investigate FigCraft and its product, architecture, workflows, and publicly available implementations.

Look for:

- Agent-driven canvas operations.
- Node creation.
- Node positioning.
- Canvas data structures.
- Agent orchestration.
- Local project management.
- Content generation.
- Preview systems.
- Relationships between canvas elements.
- Available APIs or integrations.
- Any accessible repositories or source code.

Find out which features are actually implemented and which can only be inferred from product demonstrations.

Do not assume source code is public.

### 9. Twombly

https://twombly.app/

Investigate:

- Agent workflow.
- Infinite canvas.
- HTML artifact generation.
- Object representation.
- Multiple design versions.
- Preview rendering.
- Comments and revision workflows.
- CLI.
- Agent skills.
- Public integrations.

Determine which workflows are useful for my application.

### 10. Canvi

https://github.com/sybil-solutions/canvi

Investigate:

- Agent publishing.
- Artifact storage.
- Versioning.
- Blob architecture.
- Workspace organization.
- Comments and feedback.
- Security.
- Local execution.
- Reusable artifact models.

Determine whether its document and artifact architecture can be reused.

### 11. Design Studio

https://github.com/itspatmorgan/design-studio

Investigate:

- Agent context.
- Project organization.
- Code structure.
- Design system handling.
- Reusable components.
- Local workflows.

### 12. Stackedlol Canvas

https://github.com/stackedlol/canvas

Investigate:

- Project previews.
- Thumbnail generation.
- Browser rendering.
- Caching.
- File indexing.
- Object representation.
- Performance techniques.

### 13. Paper Mirror

https://github.com/maybepratikk/paper-mirror

Investigate:

- Canvas implementation.
- HTML and CSS handling.
- Document structure.
- Object interactions.
- Infinite workspace.
- Reusable components.
- Agent integration.
- Current completeness.
- Whether it is a functional implementation or a partial experiment.

Determine whether it offers anything better than GPUCanvas.

### 14. Pencil

https://pencil.dev/

Investigate:

- Agent-driven design workflows.
- Canvas model.
- Code integration.
- MCP.
- Document structure.
- Public repositories.
- SDKs.
- Extension mechanisms.
- Reusable components.

### 15. Lunagraph

https://www.lunagraph.com/

Investigate:

- Canvas architecture.
- Rendering approach.
- Workspace model.
- Agent integration.
- Code integration.
- Public APIs.
- Related repositories.

### 16. Pond

Investigate Pond and its associated agent skills.

Relevant reference:

https://www.raphaelsalaja.com/skills

Investigate:

- Existing canvas workflows.
- Agent skills.
- Context management.
- Reference collection.
- Workspace operations.
- Existing functionality.
- Reusable tools and integrations.

Do not duplicate capabilities that already exist in suitable skills or libraries.

---

## 3.3 Other repositories and technologies to investigate

Find additional projects yourself.

I have already explored and discussed several other technologies. Investigate the relevant ones in this project context.

Potential candidates include:

- tldraw.
- Excalidraw.
- PixiJS.
- Konva.
- Fabric.js.
- Vello.
- GPUIX.
- GPUIV.
- WGPUI.
- gpui_interop.
- Monaco Editor.
- CodeMirror.
- Other infinite DOM canvas implementations.
- Other WebGPU canvas implementations.
- Other agent-native design tools.
- Other MCP canvas integrations.
- Other local-first creative tools.

These are candidates, not mandatory dependencies.

Search GitHub, npm, crates.io, official documentation, engineering blogs, and related discussions.

**Do not stop at these names. Find newer, less obvious, or better projects that may solve the same problems.**

For every additional project, explain its relevance and whether it is worth studying or reusing.

---

# 4. INVESTIGATE THE IMPORTANT TECHNICAL PROBLEMS

## 4.1 Infinite canvas rendering

Research the best existing implementations for:

- Infinite pan and zoom.
- Spatial indexing.
- Viewport culling.
- Object selection.
- Hit testing.
- Object positioning.
- Camera transforms.
- DOM nodes.
- GPU rendering.
- Large object collections.

Determine whether existing libraries can directly support HTML elements.

Do not recommend a vector canvas simply because it supports many shapes.

My primary content is executable web elements.

## 4.2 Independent HTML runtime

Compare:

1. Regular DOM roots.
2. Shadow DOM.
3. Iframes.
4. Sandboxed iframes.
5. WebViews.
6. Offscreen browser rendering.
7. Other suitable approaches.

Investigate:

- Actual JavaScript isolation.
- CSS isolation.
- Event propagation.
- Input focus.
- Keyboard interaction.
- Runtime memory.
- Lifecycle management.
- GPU rendering compatibility.
- Security.
- Windows support.

Do not confuse CSS isolation with JavaScript isolation.

Determine the simplest safe solution.

## 4.3 DOM and GPU integration

Investigate:

- GPUCanvas.
- HTML-in-Canvas.
- Browser-native composition.
- WebGPU.
- WebGL.
- DOM overlays.
- GPU texture capture.
- Offscreen rendering.
- Texture caching.
- Geometry synchronization.

Determine which architecture provides the best combination of real HTML execution and efficient infinite canvas rendering.

## 4.4 Code editor

Investigate:

- Monaco Editor.
- CodeMirror.
- Existing React integrations.
- HTML/CSS/JS editing.
- Hot updates.
- File synchronization.
- Error display.
- Source maps where relevant.

Reuse an existing editor.

## 4.5 Agent integration

Investigate existing MCP implementations and agent tools.

Find the best method for agents to create, inspect, modify, move, and delete individual objects.

Prefer existing implementations over a new custom protocol.

---

# 5. CRITICAL PERFORMANCE QUESTION

Investigate:

**How can the canvas hold thousands of independent web objects without running thousands of complete browser runtimes simultaneously?**

Evaluate a hybrid rendering system.

### Far zoom

- Cached thumbnails or GPU textures.
- No unnecessary JavaScript execution.
- No requirement to keep every DOM tree mounted.

### Normal zoom

- Display cached representations.
- Refresh when source changes.
- Activate objects when interaction is required.

### Focused object

- Real HTML.
- Real CSS.
- Executable JavaScript.
- Normal interaction.
- Keyboard and input support.

Find out whether an existing engine already handles this.

Also investigate:

- Viewport culling.
- Lazy activation.
- Object lifecycle.
- Texture invalidation.
- Browser resource management.
- Camera synchronization.
- Input handling.
- Preserving object state during updates.

Do not assume the application can support thousands of simultaneously active objects without measuring it.

Clearly distinguish:

- Total stored objects.
- Visible objects.
- Mounted DOM objects.
- Actively executing JavaScript objects.

---

# 6. COMPARE THE ARCHITECTURES

At minimum compare the following.

### Architecture A — React + GPUCanvas + WebGPU

React and TypeScript manage the application.

GPUCanvas manages the canvas and DOM-related rendering.

HTML/CSS/JS elements run in the browser.

### Architecture B — React + custom WebGPU renderer

React manages the application.

A custom WebGPU renderer manages the canvas.

DOM elements or browser-rendered content are integrated with the renderer.

Determine whether writing a custom renderer is justified.

### Architecture C — GPUI + WGPU + browser runtime

GPUI manages the native application.

WGPU manages custom GPU rendering.

A browser engine executes HTML/CSS/JS.

Investigate the complexity of displaying browser content within the native canvas.

### Architecture D — Other existing solutions

If research uncovers a better architecture, include it.

## Comparison criteria

| Requirement | Importance |
|---|---|
| Actual HTML/CSS/JS elements | Critical |
| Interactive elements | Critical |
| Direct code editing | Critical |
| Infinite canvas | Critical |
| Pan and zoom | Critical |
| Agent integration | Critical |
| Windows support | Critical |
| Easy integration | High |
| Performance | High |
| Object isolation | High |
| Local persistence | High |
| Maintenance | Medium |
| Unnecessary complexity | Negative factor |

Provide evidence for important technical claims.

Separate measured benchmarks from assumptions.

Do not invent performance figures.

At the end, recommend ONE architecture.

GPUCanvas is an initial candidate, not a predetermined winner.

If Paper, Onlook, Cydonia, or another existing implementation is a better foundation, explain why.

---

# 7. RESEARCH DELIVERABLES

Before implementing anything, create:

```text
docs/
  research/
    01-product-requirements.md
    02-existing-project-analysis.md
    03-canvas-engine-comparison.md
    04-gpu-rendering-research.md
    05-html-runtime-research.md
    06-agent-integration-research.md
    07-windows-compatibility.md
    08-architecture-comparison.md
    09-final-technology-recommendation.md
```

For every important project include:

- URL.
- License.
- Language.
- Framework.
- Architecture.
- Important source files.
- Relevant APIs.
- Reusable components.
- Dependencies.
- Release activity.
- Maintenance status.
- Windows support.
- Limitations.
- Integration complexity.
- Reuse, study, or reject recommendation.

Inspect the source whenever possible.

Use actual code references, file paths, and commit references where available.

Clearly label anything that could not be independently verified.

## Final research conclusion

Answer these questions clearly:

1. What is the best overall architecture?
2. What is the best existing infinite canvas engine?
3. What is the best HTML rendering strategy?
4. Is WebGPU sufficient, or is direct WGPU necessary?
5. Is GPUI worth using for this application?
6. What is the best independent object runtime?
7. What is the best code editor?
8. What is the best agent integration?
9. Which existing repositories can be reused?
10. What genuinely needs custom implementation?
11. Which technologies should be avoided?
12. What are the main technical risks?

Give a single final recommendation.

---

# 8. IMPLEMENTATION PLANNING

Only after completing the research, create the implementation plan.

Create:

```text
docs/
  planning/
    01-system-architecture.md
    02-component-breakdown.md
    03-data-model.md
    04-agent-api.md
    05-object-runtime.md
    06-rendering-pipeline.md
    07-performance-strategy.md
    08-security-model.md
    09-implementation-roadmap.md
    10-testing-strategy.md
```

## 8.1 System architecture

Provide:

- Overall architecture diagram.
- Component architecture.
- Rendering pipeline.
- Object creation pipeline.
- Object update pipeline.
- Code-editing pipeline.
- Agent-to-canvas communication.
- Persistence model.

## 8.2 Object model

Design a simple, maintainable object model.

Each object should contain:

- Stable ID.
- Name.
- Position.
- Dimensions.
- Source file location.
- Object type.
- Runtime information.
- Version information.
- Visibility and activation state.
- Rendering cache information.

**Canvas position and dimensions must remain separate from HTML/CSS/JS source code.**

Moving an element must never rewrite its source files.

## 8.3 Agent API

Investigate and define the smallest useful API.

Potential operations:

```text
create_object
update_object
delete_object
move_object
resize_object
inspect_object
get_source
save_object
capture_object
capture_canvas
list_objects
```

These are proposed operations, not mandatory operations to implement blindly.

Use stable IDs and structured data.

Reuse existing MCP infrastructure wherever possible.

## 8.4 Persistence

Investigate a practical local storage strategy.

The source files must remain accessible as actual files.

The workspace must preserve:

- Object identities.
- Source code.
- Canvas positions.
- Dimensions.
- Relevant metadata.
- Versions or backups.

Do not introduce a complicated database if local files and a simple metadata store are sufficient.

## 8.5 Performance strategy

Design:

- Viewport culling.
- Object virtualization.
- Lazy activation.
- Texture caching.
- Thumbnail generation.
- Source-change detection.
- Spatial indexing.
- Efficient camera transformations.
- Object lifecycle management.

Benchmark before making complex optimizations.

---

# 9. IMPLEMENTATION PHASE

After completing research and planning, start implementation automatically.

Do not stop after writing documentation.

You have permission to make reasonable technical decisions without asking me to approve every detail.

However, do not hide unresolved risks.

If an important assumption is uncertain, create a small proof of concept before committing to the full architecture.

## Milestone 1 — Canvas foundation

- Set up the local application.
- Integrate the selected existing canvas engine.
- Run on Windows.
- Implement infinite pan and zoom.
- Display actual HTML content.

## Milestone 2 — Independent code objects

- Create the object data model.
- Create separate HTML/CSS/JS source files.
- Display objects on the canvas.
- Verify JavaScript execution.
- Verify normal interactions.
- Verify source persistence.

## Milestone 3 — Manual code editing

- Integrate Monaco or CodeMirror.
- Select an object.
- Display its source code.
- Edit HTML, CSS, and JavaScript.
- Update the live object.
- Preserve object identity and position.
- Handle runtime errors.

## Milestone 4 — Agent integration

- Implement the agent-facing API.
- Integrate MCP.
- Allow agents to create objects.
- Allow agents to modify objects.
- Allow agents to arrange objects.
- Allow agents to inspect objects and source code.

## Milestone 5 — Local persistence

- Save workspaces.
- Save object source files.
- Restore object positions.
- Restore the workspace after restarting.
- Preserve object identities.

## Milestone 6 — Performance

- Add viewport culling where needed.
- Implement caching where useful.
- Implement lazy activation where necessary.
- Test multiple interactive objects.
- Measure performance.
- Fix actual bottlenecks.

Do not introduce a custom GPU renderer if the selected engine already provides sufficient rendering functionality.

---

# 10. ACCEPTANCE TESTS

The application is not complete simply because it displays rectangles or screenshots.

It must demonstrate the entire workflow.

1. Launch the application locally on Windows.
2. Navigate an infinite canvas.
3. Ask an agent to create an HTML/CSS/JS object.
4. See the object appear on the canvas.
5. Confirm that its source is stored as actual files.
6. Interact with its buttons and inputs.
7. Verify JavaScript execution.
8. Select the object.
9. Open its code editor.
10. Modify HTML.
11. Modify CSS.
12. Modify JavaScript.
13. Confirm changes appear live.
14. Confirm the object's identity and position remain unchanged.
15. Ask the agent to modify that object.
16. Confirm unrelated objects remain intact.
17. Restart the application.
18. Confirm that the workspace and all source files are preserved.

Also test multiple objects to verify that CSS and JavaScript do not interfere with unrelated objects.

## Performance testing

Test:

- 10 objects.
- 50 objects.
- 100 objects.
- 500 objects.
- 1,000 objects.

Investigate higher counts where practical.

Measure:

- Total objects stored.
- Visible objects.
- Active JavaScript runtimes.
- Pan frame rate.
- Zoom frame rate.
- Memory consumption.
- Object creation time.
- Object update time.
- Interaction latency.

Do not claim that thousands of live browser documents are supported simply because thousands of object records can be stored.

---

# 11. DEVELOPMENT RULES

### Rule 1 — Research before implementation

Never build a renderer, code editor, MCP server, or object-management system before checking for suitable existing implementations.

### Rule 2 — Reuse existing functionality

If GPUCanvas or another project provides a suitable feature, use it.

Do not recreate it unnecessarily.

### Rule 3 — Code is the source of truth

Every element must retain its actual HTML, CSS, and JavaScript.

Screenshots and GPU textures may be used as temporary rendering caches, never as substitutes for the source.

### Rule 4 — Avoid unnecessary Rust

Rust and GPUI are valid options, but they must offer a measurable advantage for this specific project.

Do not introduce them simply because they are technically interesting.

### Rule 5 — Do not overengineer

This is a personal Windows application.

Keep the application focused on the five core requirements:

- Infinite canvas.
- Agent-created HTML/CSS/JS.
- Fully functional interactive elements.
- Direct manual source editing.
- Local persistence.

### Rule 6 — No fake functionality

If a project only supports screenshots, do not describe it as supporting live HTML elements.

If an API is experimental, identify it as experimental.

If Windows support is uncertain, test it.

### Rule 7 — Keep documentation current

Record technical decisions and reasons.

Update research and planning documents whenever the architecture changes.

### Rule 8 — Challenge initial assumptions

Do not blindly select GPUCanvas.

Do not blindly select GPUI.

Do not blindly select WGPU.

Choose the best solution based on the actual requirements and the implementations you have inspected.

### Rule 9 — Discover rather than assume

The project list is a starting point, not a limit.

Find other existing solutions that I may not know about.

### Rule 10 — Prioritize the complete workflow

A fast GPU renderer alone is not enough.

The entire workflow must work:

Agent code generation → Object creation → Canvas rendering → Interaction → Manual code editing → Live update → Persistence.

---

# 12. FINAL EXECUTION INSTRUCTION

Start by inspecting the current working directory and determining whether an application or repository already exists.

Then complete the research.

Do not immediately write the main application.

Complete the research reports, make a final technical recommendation, and create the implementation plan.

After that, move into implementation automatically.

Your first implementation target must be a small but fully functional proof of concept demonstrating:

**AI agent creates a real HTML/CSS/JS object → Object appears on an infinite GPU-rendered canvas → Object is interactive → I select it → Edit its actual source code → Changes appear live.**

If this workflow works reliably, continue expanding the application.

Do not build an elaborate application around an unproven rendering architecture.

The goal is not to create another Figma, Paper, or Onlook.

**The goal is to create a personal, local, agent-first infinite code canvas where every design element is a real executable web creation, and its actual source code remains directly accessible and editable at all times.**
:::