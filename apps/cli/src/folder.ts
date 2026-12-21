// Which folder an agent is working in (planning 17 A4). Agents start MCP servers differently, so the
// bridge asks, in order: Claude Code's variable, the one `canvas connect` passes for agents that can
// only fill in their folder in the config (Cursor's ${workspaceFolder}), Cursor's own list, then the
// working directory. The agent's MCP roots come after, when none of these is inside a canvas.
import { posix, win32 } from 'node:path'

/**
 * A folder as a full path for this system, or null. A relative path is never guessed at: it would
 * resolve against some other folder. On Windows, an agent inside WSL hands over Linux paths; they
 * map onto the distro the bridge was started in (its cwd is then \\wsl.localhost\<distro>\...).
 */
function fullPath(p: string, cwd: string, platform: NodeJS.Platform): string | null {
  if (platform !== 'win32') return posix.isAbsolute(p) ? p : null
  if (win32.isAbsolute(p) && !/^[\\/](?![\\/])/.test(p)) return p
  const distro = /^\\\\wsl(?:\$|\.localhost)\\([^\\]+)/i.exec(cwd)?.[1]
  if (distro && p.startsWith('/')) return `\\\\wsl.localhost\\${distro}${p.replaceAll('/', '\\')}`
  return null
}

/** Candidate folders, best first, without repeats or empty values. */
export function candidateFolders(
  env: NodeJS.ProcessEnv,
  cwd: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const out: string[] = []
  const add = (v: string | undefined) => {
    const t = v?.trim()
    // An agent that doesn't fill in a variable leaves it as written: "${workspaceFolder}".
    if (!t || t.includes('${')) return
    const full = fullPath(t, cwd, platform)
    if (full && !out.includes(full)) out.push(full)
  }
  add(env.CLAUDE_PROJECT_DIR)
  add(env.CANVAS_PROJECT_DIR)
  // Cursor sets this for MCP servers (undocumented): folders split by the path list separator.
  // Never by commas: "OneDrive - Contoso, Inc" is one folder.
  for (const p of (env.WORKSPACE_FOLDER_PATHS ?? '').split(platform === 'win32' ? ';' : ':')) add(p)
  add(cwd)
  return out
}
