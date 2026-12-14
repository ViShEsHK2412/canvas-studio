# Planning 14 · Skill flows

Research: [13 · skill flows](../research/13-skill-flows.md). Decided with the user in a product-thinking interview, 2026-12-14.

## Goal

Every time an agent builds on the canvas, the skills the user chose run on their own: the right ones while building, the right ones after, picked by situation. The user never types a skill name again.

## Today

The user types skill lists by hand on every request ("for typography use these, for color this, then these to fix issues"). With 423 skills in `~/.claude/skills`, remembering which ones exist is part of the pain.

## Decisions

| Question | Decision |
|---|---|
| What the user edits | A flow diagram in a small section of the app. Each box is a skill plus a note; `+` adds the next box; a branch carries a plain-language condition ("if it touches typography"). No pan or zoom. |
| What Claude reads | A file the app writes. Claude owns its format: the most reliable shape for an agent, not a picture of the diagram. |
| Which skills run | The exact skills, invoked by name, from the user's skills folder. Nothing is copied or rewritten. |
| Conditions | Every condition is checked on every build, and each step is reported as ran or skipped, with one line saying why. |
| User-only skills (`disable-model-invocation`) | Shown disabled in the picker, with the reason. If one is in the flow, Claude reminds the user instead of skipping it silently. |
| Where results show | The skills' own issue-and-fix tables in the terminal, as today. Later, each box in the diagram lights up with its last run. |
| Order of work | File first: prove that Claude follows it, then build the diagram as an editor for a proven format. |
| What makes it worth having | The canvas tie-in: visual editing, and later, which skills ran on which object. |

## Design

### The file: `.canvas/flow.json` (the source of truth)

The UI writes it, and a person can still read it. The server turns it into the text Claude reads. JSON so both the UI and the server parse it exactly; the prose is generated.

```json
{
  "version": 1,
  "steps": [
    { "id": "s1", "skill": "emil-typography", "when": "the build touches text styles", "phase": "build", "note": "before writing CSS" },
    { "id": "s2", "skill": "emil-color", "when": "the build sets or changes colors", "phase": "build" },
    { "id": "s3", "skill": "break-ui", "phase": "after", "note": "then fix what it reports", "next": ["s4"] },
    { "id": "s4", "skill": "verify", "phase": "after" }
  ]
}
```

- `phase: "build"` steps load before the first build tool call. `phase: "after"` steps run once the build is done.
- A step without `when` always runs. A step with `when` is checked every time.
- `next` makes a branch: a child runs only if its parent ran. This gives the tree from the diagram. Merges are left out of v1.
- A prompt block (added 2026-12-15, [research 17](../research/17-flow-prompt-blocks.md)) is `{ "id": "p1", "kind": "prompt", "phase": "build", "text": "…" }`: no skill, only top level. The UserPromptSubmit hook hands every prompt to Claude with each message, the SessionStart hook (`compact|clear`) again after compaction, and `get_workspace` lists them. Nothing is reported for them. All prompts together stay under 9,000 characters, or Claude Code shows only a 2,000-character preview.
- The ids stay stable so run records can point at them.

### What Claude sees

- `get_workspace` (called first) returns `flow`: one line per step, in order, with its phase, condition and note. Claude always gets the exact skill names, never descriptions.
- The MCP instructions get a standing rule: before the first build tool in a turn, check every `build` step and invoke the ones that apply. After building, do the same for the `after` steps. Report every step.
- New tool `report_skill({ step, status: "ran" | "skipped" | "user_only", reason })`. Its record follows icm-architect's `pass` / `fail: why` line.

### What holds Claude to it (hooks we already run)

- **PreToolUse** on `mcp__canvas__(create_objects|update_object)`: if a `build` step for this turn isn't reported yet, deny with `reason: "Check flow step s1 (emil-typography) first"`. This makes the while-building skills come before the build.
- **Stop**: if Claude built something this turn and an `after` step isn't reported yet, return `{"decision":"block","reason":"<steps left>"}`. Guard it with `stop_hook_active` and remember Claude Code's cap of 8 continuations.
- **UserPromptSubmit** resets the per-turn record. Both hooks go in a new `scripts/flow-hook.mjs`, separate from the comments hook. They exit quietly when the server is off or there is no flow.

### Server

- `skills.ts` lists skills from `~/.claude/skills`, the project's `.claude/skills` and plugin skills. For each: name, description, path, and whether it is user-only. `GET /api/skills` returns the list.
- `flow.ts` loads, validates and watches `.canvas/flow.json`. It flags unknown skills, user-only skills, broken `next` ids and cycles. It keeps a per-turn run record from `report_skill` and the build tool calls. `GET /api/flow/pending` serves the hooks.

### The diagram (step B, after the file passes)

- First, variants on the canvas through MCP, following reference repos (n8n's `+` with search, Zapier's vertical steps, GitHub Actions' status icons).
- Where it lives: a small section opened from the app chrome. The exact entry is decided with the variants.
- A box shows the skill, its note and its condition. `+` under a box adds the next step or a branch. The picker searches all skills by name and description, puts recently used first, and shows user-only skills disabled with the reason.
- Plain DOM boxes with SVG connectors and a simple top-down tree layout. No React Flow, no pan or zoom.
- Run status on each box from the last build: ran, skipped (with its reason in a tooltip), or user-only.

## Steps

1. **The file test (A).** `skills.ts`, `flow.ts`, `report_skill`, the `flow` field in `get_workspace`, `flow-hook.mjs`, and tests for parsing, validation, the pending logic and the hook outputs. Hand-write the user's real flow into `.canvas/flow.json`.
2. **Run the test.** The user makes 5 ordinary build requests without typing a skill name. Pass: in every build, every step is reported, the ones that apply are invoked in order, and their tables show in the terminal. If it fails, tighten the hooks before any UI.
3. **Diagram variants** on the canvas, and the user picks one.
4. **Build the diagram section** on top of `/api/skills` and `.canvas/flow.json`, with run status per box. Verify it in the app on a spare port.
5. **Docs and the skill loop.**

## Done when

- The test in step 2 passes 5 out of 5.
- The user builds the flow in the diagram without touching the file, and Claude follows it.
- Each box shows what happened in the last build.

## Not in v1

- Merges (two paths joining into one step), loops, pan or zoom.
- Flows per round or per object. There is one flow per workspace.
- Showing skill results on objects on the canvas: that is the later canvas tie-in.
- A guaranteed runner through the Agent SDK. Revisit only if the hooks can't hold Claude to the flow.
