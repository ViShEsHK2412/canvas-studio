// The `canvas` command (planning 17). Agents are configured with `canvas mcp`; the rest is for people.
//   canvas mcp      MCP over stdio, connected to the canvas of the repo the agent works in
import { runBridge } from './bridge.ts'

const [command] = process.argv.slice(2)

switch (command) {
  case 'mcp':
    await runBridge()
    process.exit(0)
    break
  default:
    process.stderr.write('Usage: canvas mcp\n')
    process.exit(command ? 1 : 0)
}
