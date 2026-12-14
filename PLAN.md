# PLAN

**canvas-studio** is a personal, local, agent-first infinite code canvas for Windows. Every object is a real HTML/CSS/JS folder that runs live on the canvas. Claude Code creates rounds of variants through MCP. The user compares them side by side, clicks one, and edits its code beside it.

The spec is [docs/new-prompt.md](docs/new-prompt.md). The old Figma-style project lives in `legacy/` and [docs/legacy/](docs/legacy/).

## The loop we build first
1. In Claude Code, ask "5 variants of a pricing card". They appear as a **named round row, all live**.
2. Click one. **Its code opens beside it.** Edits show live and save to the real files.
3. Say "make this one tighter" in the CLI. The agent knows which one you mean.

## Where things are

| | |
|---|---|
| What and why | [research/01 product requirements](docs/research/01-product-requirements.md) |
| Research | [docs/research/](docs/research/) 02–10: existing projects, canvas engines, GPU, HTML runtime, agent integration, Windows, architectures, **[final recommendation](docs/research/09-final-technology-recommendation.md)**, benchmarks |
| Plan | [docs/planning/](docs/planning/) 01 architecture · 02 components · 03 data model · 04 agent API · 05 object runtime · 06 rendering pipeline · 07 performance · 08 security · **[09 roadmap](docs/planning/09-implementation-roadmap.md)** · 10 testing |
| Design system | [DESIGN.md](DESIGN.md) (unchanged) |

## Phases (detail in [planning/09](docs/planning/09-implementation-roadmap.md))

| Phase | What | Status |
|---|---|---|
| 0 | Restructure + research + plan | done |
| 1 | Runtime spike: 100 stand-ins, live budget, frame freeze/capture method | done ([results](docs/research/10-benchmarks.md)) |
| 2 | Canvas + objects: rounds, live/paused/unloaded, select, drag, persistence | done ([review](docs/reviews/phase-2.md)) |
| 3 | Agent over MCP: create rounds, read, edit with revisions, arrange, capture | done ([review](docs/reviews/phase-3.md)) |
| 4 | Code panel beside the object: CSS-first editing, element picking, conflict-safe saves | done |
| 5 | Comments on the canvas with live pictures; the wake-up hook | done |
| 6 | Electron app (`npm start` / `npm run dev`); Chrome launcher kept as `dev:chrome` | done |
| 7 | Crash-safe store, outside edits, version history | done |
| 8 | Performance at scale (10 … 1,000) + snapshot overview | done ([results](docs/planning/15-performance-at-scale.md)) |
| – | Skill flows (flow file, hooks, diagram panel, templates); rulers and guides | done |
| 9 | Polish + full acceptance: hang guard, worst-case data, A1–A19 end to end (`npm run e2e`) | done, one open item: find-by-round ([review](docs/reviews/phase-9.md)) |
| Later | Parked list in [09](docs/planning/09-implementation-roadmap.md#later-parked-in-this-order-unless-the-user-re-orders) | |

## Standing rules
- npm only. Reference repos first. Design system unchanged; minimal UI and motion.
- Skill loop at the end of every phase.
- Commits by the user only, no co-author.
