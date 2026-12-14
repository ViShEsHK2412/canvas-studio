# Research 17 · Prompt blocks in the skill flow

Date: 2026-12-15. You asked for one more kind of block in the skill flow: a prompt that the agent always sees.

## What exists today

- `.canvas/flow.json` holds `steps`. Every step is a skill, with `when`, `phase` (`build` / `after`), `note`, `next` and `beside` (`apps/server/src/flow.ts`).
- The agent sees the flow in two places:
  - The `flow` field of `get_workspace` (`Flow.forAgent()`), which it reads first on a build.
  - Hook reasons (`Flow.hold()`). These reach it only when a hook denies a build or blocks a stop.
- `scripts/flow-hook.mjs prompt` already runs on **every** UserPromptSubmit, but it only resets the per-turn record and prints nothing.

## How Claude Code can deliver text (docs: [hooks](https://code.claude.com/docs/en/hooks), [MCP](https://code.claude.com/docs/en/mcp))

| Channel | When the agent sees it | Limit | Fit |
|---|---|---|---|
| UserPromptSubmit, `additionalContext` | Every turn you send, as a system reminder (not shown as a chat message) | 10,000 chars per string; anything longer goes to a file with a 2,000-char preview | **Best for "always"** |
| SessionStart, matcher `compact` (and `clear`) | Again after compaction or /clear | 10,000 chars | Keeps it after a long session gets compacted |
| PreToolUse, `additionalContext` (without denying) | Next to the result of a matched tool, e.g. `mcp__canvas__create_objects` | 10,000 chars (likely) | For a prompt meant for building only |
| PreToolUse `permissionDecisionReason` with allow | Never: it goes to the debug log only | – | No |
| MCP server `instructions` | Once, at session start | 4,096 chars, cut after that | No: too small, and fixed for the session |
| `get_workspace` result | Only when the agent calls it | 25k tokens | Good as a second copy, not as the guarantee |

## How others do "always"

- Cursor rules with `alwaysApply: true` are added to every conversation. Forum reports show they are sometimes silently skipped, so an injected, checked channel beats a hint ([docs](https://cursor.com/docs/context/rules), [bug thread](https://forum.cursor.com/t/alwaysapply-true-rules-and-cursorrules-both-silently-treated-as-requestable-instead-of-auto-injected-cursor-3-0-16-macos/157431)).
- Claude Code's own `CLAUDE.md` is always loaded.
- n8n's AI Agent node has a "System Message" option: one text field for standing instructions ([community answer](https://community.n8n.io/t/ai-system-user-assistant-message-question/85130)).

## Recommendation

1. **File.** A step `kind: "prompt"` with `text`, and no skill. Optionally it carries `phase`:
   - none = always
   - `build` = only while building
   - `after` = only after building

   It sits in `steps`, so ordering, templates and copy/paste keep working:

   ```json
   { "id": "p1", "kind": "prompt", "text": "Use our tokens only. Never add a co-author line." }
   ```

2. **Delivery.**
   - An "always" prompt is printed by `flow-hook.mjs prompt` as UserPromptSubmit `additionalContext` on every turn. This needs one new server route, `GET /api/flow/prompts`.
   - The same hook mode is added to SessionStart (`compact|clear`), so it comes back after compaction.
   - A `build` prompt is added through the existing PreToolUse hook as `additionalContext` when the build is allowed. An `after` prompt goes with the Stop hook's reason when it blocks.
   - `get_workspace` also lists the prompts, as a second copy.
3. **Limits.** Prompts together must stay under 10,000 characters, or Claude only sees a 2,000-character preview. The editor shows a count and refuses more.
4. **Nothing to report.** A prompt is not a skill, so `report_skill`, the hold logic and run status skip it. The box shows "always seen" instead of ran/skipped.
5. **Diagram.** A box like a skill step, but its body is the text, with a quiet "Prompt" label. You add it from the same `+` menu ("Add a prompt"), and it is edited in place (a textarea). Reference: n8n's System Message field and the existing step card. No new control type beyond the textarea we already use for notes.

### Open questions for you

- One global prompt block at the top of the flow, or prompts anywhere in the flow, each with its own phase?
- Should the prompt also apply to turns that don't touch the canvas (every turn in this project)? Or only to canvas builds, which would use PreToolUse instead of UserPromptSubmit?
