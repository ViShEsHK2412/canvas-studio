# 01 · Product requirements

What we are building, for whom, and what "done" means. Sources: the spec in [`docs/new-prompt.md`](../new-prompt.md) and a 12-question product interview held on 2026-12-11/12 (emil-product-thinking format). Where the interview narrowed or re-ordered the spec, this document says so; the spec's own wording is not repeated.

---

## 1. The problem (from the interview)

The user explores UI by asking Claude Code for **rounds of variants** with the `/prototype` and `/variant` skills. Each variant is a **self-contained HTML page** (inline or sibling CSS/JS, sometimes CDN libraries). When one is finished and polished, Claude ports it into the real app as React.

What goes wrong today:

| Pain | What it looks like | Where it comes from |
|---|---|---|
| **Tab switching** | Each variant opened in its own Chrome tab; going back and forth to compare is irritating. | The skills show one variant at a time behind a picker, by design. |
| **Losing track** | 20+ rounds × 5+ variants. "Extremely confusing." Earlier rounds are not kept anywhere visible. | `riff` starts a new round around a chosen variant; nothing holds the history. |
| **Editing needs the agent** | Small CSS changes require asking the agent, or opening the file elsewhere. | No code beside the visual. |
| **CLI back-and-forth** | Typing in the terminal, then switching to the browser to see the result, then describing which variant is meant. | The agent cannot see what the user is looking at. |

Why not existing tools: Twombly has no code editing beside frames (and whether its frames run JS is unverified). Figma-style property panels are explicitly **not wanted**: "I still wanna keep my CSS and coding skills intact."

## 2. The one good idea

> **Every round of variants runs live, side by side on one canvas, and clicking one opens its code right beside it. Compare and hand-edit in the same place, while the agent keeps working from the terminal.**

Everything else serves that loop or waits.

## 3. The 10% demo (the first thing that must work)

1. In Claude Code the user says "5 variants of a pricing card". The agent writes 5 object folders through MCP.
2. They appear on the canvas **as a labelled round row, all running live** (JS, hover, motion).
3. The user clicks one. **Its CSS opens beside it**; editing updates the variant as they type and saves to the real file.
4. The user says "make this one tighter" in the CLI and the agent knows which one is meant (it reads the selection).

If those four work, the tool beats tabs. This is also the spec's §12 proof-of-concept target.

## 4. Requirements

### 4.1 Must have (v1)

| # | Requirement | Spec ref | Interview ref |
|---|---|---|---|
| R1 | Infinite canvas, smooth pan/zoom, select, focus/zoom-to-object | §2.2 A | — |
| R2 | Each object = a real folder: `index.html`, `styles.css`, `script.js`, `manifest.json` | §2.2 B | Q5: variants are self-contained HTML |
| R3 | Objects run real JS, take real input (buttons, inputs, hover, motion) | §2.2 B | Q2: "Twombly can't really run JS" |
| R4 | JS and CSS of one object never affect another | §2.2 B, §10 | — |
| R5 | Code editor beside the selected object; HTML/CSS/JS tabs; live update; saves to the files | §2.2 C | Q2, Q3 (B) |
| R6 | Agent tools over MCP: create (single and whole round, all-or-nothing), read, update with a base version, delete, move/resize, capture, list workspace incl. the user's selection and view | §2.2 D, §8.3 | Q6: agent stays in the CLI; B: "make this one" |
| R7 | **Rounds**: objects created together form a named row (name from the prompt), auto-placed; rows collapsible | — | Q3 (basic C), Q4, Q12 A |
| R8 | Free drag of any object anywhere, including next to objects from other rounds; position stored outside the source | §8.2 | Q4 |
| R9 | Hand edits never silently lost: concurrent agent/user writes are detected and refused, not merged | §2.2 D ("without recreating unrelated objects") | Q11 B |
| R10 | Far zoom shows light, recognisable **snapshots** instead of live pages; near zoom shows live pages | §5 | Q11 A, Q12 B |
| R11 | Local persistence; restart restores everything | §2.2 E, §8.4 | — |
| R12 | One command to start; Claude Code connects without manual steps | — | Q11 D |
| R13 | Windows 11, one machine, no accounts, no cloud | §2.2 E | — |

### 4.2 Next milestone (after the loop works)

| # | Requirement | Interview ref |
|---|---|---|
| N1 | **Pins**: click a point on an object, write a note; the pin stays on the canvas; it reaches the running Claude Code session (Stop-hook rewake, Twombly pattern); resolved pins are marked | Q6 C: "I want it in front of me", not a separate toolbar like Agentation |
| N2 | Stars / notes / "hand-edited" marks | Q12 C: to be discussed later |
| N3 | The user's own polish ideas | Q7: "comes later" |

### 4.3 Not building

From the spec: accounts, auth, cloud, collaboration, billing, social, vector tools, Figma-style property panels. From the interview: an in-canvas chat (Claude Code stays the agent), rendering React components from a live app dev server (porting to React stays a separate Claude task in the main codebase), version-history UI in v1.

## 5. What must be true (in order)

1. **Many live variants stay smooth.** 100 realistic variants on the canvas, pan at display rate, live near / snapshot far. *If this fails nothing else matters.*
2. **Hand edits are never lost.**
3. **The agent knows what the user means** (selection and view are part of the workspace it reads).
4. **History stays findable** (named rounds, snapshot overview).

## 6. What would make the user quit (Q11)

A (sluggish), B (edits feel risky) and C (lost after 20 rounds) are all deal-breakers. D (setup friction) must simply not happen. Each maps to an acceptance test in [planning/10](../planning/10-testing-strategy.md).

## 7. Scale targets

Real usage is about **20 rounds × 5 = 100 objects** in one workspace. The spec's 500 and 1,000 object tests are run and reported, but optimisation targets 100–200. Stored records ≠ live documents: we never claim more live runtimes than measured (spec §10).

## 8. Constraints carried over

- npm workspaces, never pnpm.
- Design system unchanged: [DESIGN.md](../../DESIGN.md) and `packages/ui` (dark, monochrome, selection `#0D99FF`), minimal UI and motion, minimal toolbar.
- Reference repos first: take functionality from inspected projects rather than inventing it.
- Commits authored by the user only.
- The old Figma-style editor and its docs live in `legacy/` and `docs/legacy/`, excluded from build, lint, tests and types.
