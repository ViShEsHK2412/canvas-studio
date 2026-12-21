// The `canvas` command (planning 17). Agents are configured with `canvas mcp`; the rest is for people.
//   canvas mcp                  MCP over stdio, connected to the canvas of the repo the agent works in
//   canvas hook <agent> <mode>  the agent's hooks (skill flow, comments) for that repo's canvas
// Loaded per command: a hook runs on every tool call and must not pay for the MCP SDK.

const [command, ...rest] = process.argv.slice(2)

switch (command) {
  case 'mcp':
    await (await import('./bridge.ts')).runBridge()
    process.exit(0)
    break
  case 'hook':
    process.exit(await (await import('./hook/run.ts')).hookCommand(rest))
    break
  default:
    process.stderr.write('Usage: canvas mcp | canvas hook <agent> <mode>\n')
    process.exit(command ? 1 : 0)
}
