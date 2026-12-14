# Research 13 · Skill flows: skills that run every time an agent builds

Researched 2026-12-14. The ask: a section in the app where the user picks skills from their local skills folder and arranges them as a flow diagram; every time an agent builds on the canvas, those skills run.

## TL;DR

- **The skills are readable.** `~/.claude/skills/<name>/SKILL.md` (423 on this machine), plus project `.claude/skills` and plugin skills. Frontmatter gives `name` and `description`; the server can list them.
- **Nothing can force Claude Code to run a skill.** Hooks and MCP can only hand Claude text ("run /stageshow, then /break-ui"); Claude decides whether to follow it. The one deterministic path is the host running each step itself through the Agent SDK (`query({ prompt: "/stageshow …" })`).
- **The channels we already have are enough for v1:** a PostToolUse hook on `mcp__canvas__.*` (or the Stop hook we already use for comments) returning the flow as `additionalContext` / `decision: "block"` with a reason. Guard with `stop_hook_active` and a per-build marker; Claude Code caps stop-hook continuations at 8.
- **An MCP prompt becomes a slash command** (`/mcp__canvas__run_flow`): a manual "run my flow now" for free.
- **Flow editors in practice are lists.** Zapier, GitHub Actions steps and most real pipelines are linear with a little fan-out. A pan/zoom node graph inside an app that is already an infinite canvas would be two competing canvases. Recommendation: an ordered list of steps, with optional parallel groups, in a format that could grow into a DAG later.

## A. Where skills live and what they say

Source: [Claude Code skills](https://code.claude.com/docs/en/skills.md).

| Where | Path | Invoked as |
|---|---|---|
| Personal | `~/.claude/skills/<name>/SKILL.md` | `/name` |
| Project | `.claude/skills/<name>/SKILL.md` (and parent folders up to the repo root) | `/name` |
| Plugin | `<plugin>/skills/<name>/SKILL.md` | `/plugin:name` |

- Precedence on a name clash: enterprise > personal > project.
- Frontmatter: `name` (defaults to the folder), `description`, `when_to_use`, `argument-hint`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `model`, `effort`, `context: fork` + `agent`, `hooks`, `paths`. Malformed YAML still loads the body with empty metadata.
- `disable-model-invocation: true` means only the user can run it: such a skill **cannot be part of an automatic flow** and the picker must say so.
- Skill descriptions share a listing budget (1% of context); with 423 skills many are listed by name only, so the flow must name skills explicitly rather than rely on Claude matching descriptions.

## B. Making Claude run them

Sources: [hooks](https://code.claude.com/docs/en/hooks.md), [MCP prompts](https://code.claude.com/docs/en/mcp.md#use-mcp-prompts-as-commands), [Agent SDK skills](https://code.claude.com/docs/en/agent-sdk/skills.md), [subagents](https://code.claude.com/docs/en/sub-agents.md).

| Mechanism | When it fires | Guaranteed? | Notes |
|---|---|---|---|
| PostToolUse hook, matcher `mcp__canvas__(create_objects\|update_object)` | right after a build tool | No: Claude reads the text and decides | `hookSpecificOutput.additionalContext` (≤ 10,000 chars) or `{"decision":"block","reason":…}`; the tool has already run |
| Stop hook (already used for comments) | when Claude is about to stop | No, but strong: blocking keeps the turn going | `{"decision":"block","reason":"Run the flow: …"}`; check `stop_hook_active`; cap of 8 continuations, reset by any tool call |
| MCP server instructions | once at connect | No | Good place for the standing rule; can't change mid-session |
| MCP prompt `run_flow` | when the user types it | User-started | Lists as `/canvas:run_flow (MCP)`; the prompt text tells Claude to invoke each skill |
| Agent SDK host loop | when our server decides | **Yes** | Our server runs `/skill` prompts itself; a second agent, separate billing/session, more to build |
| `context: fork` skills / subagents | per skill | — | Steps can run in subagents; parallel steps are possible (≥ 20 concurrent) |

## C. Flow editors

Sources: [React Flow accessibility](https://reactflow.dev/learn/advanced-use/accessibility), [React Flow layouting](https://reactflow.dev/learn/layouting/layouting), [Zapier Paths](https://help.zapier.com/hc/en-us/articles/9528974130957), [GitHub Actions graph](https://docs.github.com/en/actions/how-tos/monitor-workflows/use-the-visualization-graph), [n8n nodes](https://docs.n8n.io/workflows/components/nodes/), [n8n dirty nodes](https://docs.n8n.io/workflows/executions/dirty-nodes), [Atlassian drag-and-drop a11y](https://atlassian.design/components/pragmatic-drag-and-drop/accessibility-guidelines/), [GitHub sortable list](https://blog.github.com/engineering/user-experience/exploring-the-challenges-in-creating-an-accessible-sortable-list-drag-and-drop/).

| Tool | Shape | Add a step | Status per step |
|---|---|---|---|
| Zapier | vertical list, Paths nest branches | `+` between steps | — |
| GitHub Actions | steps: list; jobs: DAG graph | YAML | icon left of the name, live |
| n8n | node graph | `+` or N → search panel, Enter inserts | tick, stale triangle, red |
| ComfyUI / Langflow / Flowise | node graph (litegraph / React Flow) | double-click search / sidebar | inline |
| Linear | moved automations to prompts | — | — |

- **React Flow** (MIT, ~57 KB gz, layout via dagre ~40 KB): right for data wiring between ports; overkill for an ordered checklist of skills, and its keyboard support moves nodes by coordinates, not order.
- **A list** (`ol`) gives order to screen readers for free; reorder needs drag plus Move up / Move down in a menu (Atlassian, GitHub).
- **Picker:** search-first popover from `+`: name, one-line description, folder in muted text, recently used first, invalid or user-only skills disabled with the reason.

## Gaps for the product decision

- Which builds count: every `create_objects` / `update_object`, only new rounds, only when the user asks?
- Should a skill's findings be **reported** or **fixed**? Many of the user's skills are review skills (report, then "fix all").
- One flow for everything, or per round / per kind of object?
- Guaranteed (Agent SDK host loop) vs asked-for (hook text)?
