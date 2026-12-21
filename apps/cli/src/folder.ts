// Which folder an agent is working in (planning 17 A4). Agents start MCP servers differently, so the
// bridge asks, in order: Claude Code's variable, the one `canvas connect` passes for agents that can
// only fill in their folder in the config (Cursor's ${workspaceFolder}), Cursor's own list, then the
// working directory. The agent's MCP roots come after, when none of these is inside a canvas.

/** Candidate folders, best first, without repeats or empty values. */
export function candidateFolders(env: NodeJS.ProcessEnv, cwd: string): string[] {
  const out: string[] = []
  const add = (v: string | undefined) => {
    const t = v?.trim()
    // An agent that doesn't fill in a variable leaves it as written: "${workspaceFolder}".
    if (t && !t.includes('${') && !out.includes(t)) out.push(t)
  }
  add(env.CLAUDE_PROJECT_DIR)
  add(env.CANVAS_PROJECT_DIR)
  // Cursor sets this for MCP servers (undocumented): folders split by the path list separator.
  for (const p of (env.WORKSPACE_FOLDER_PATHS ?? '').split(/[;,]/)) add(p)
  add(cwd)
  return out
}
