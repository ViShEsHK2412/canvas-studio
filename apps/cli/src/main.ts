// The `canvas` command (planning 17). Agents are configured with `canvas mcp`; the rest is for people.
//   canvas mcp                  MCP over stdio, connected to the canvas of the repo the agent works in
//   canvas hook <agent> <mode>  the agent's hooks (skill flow, comments) for that repo's canvas
//   canvas connect [agent...]   add canvas to the agents on this machine (--yes, --dry-run, --replace;
//                               canvas connect claude --plugin installs it as a Claude Code plugin)
//   canvas disconnect [agent...] take it out again
//   canvas open [dir]           open a repo's canvas, setting the repo up the first time
//   canvas init [dir]           set a repo up without opening it (--share, --undo, --yes)
//   canvas trust [dir] [--off] let the repo's code run in its canvas, or go back to safe mode
//   canvas status [dir]         the app, this folder's canvas and the agents, in short
//   canvas doctor [dir]         every check, with what to do about each problem
//   canvas path add|remove      the installed canvas on the user PATH (installer, uninstaller)
//   canvas update [on|off]      app updates: off until turned on (--feed <url> for another feed)
// Loaded per command: a hook runs on every tool call and must not pay for the MCP SDK.

const [command, ...rest] = process.argv.slice(2)

// `npm --prefix <canvas-studio> run canvas -- open` starts in canvas-studio; npm keeps the folder it was
// typed in as INIT_CWD, and the commands people type act on that folder. Agents run mcp and hook
// directly, from their own repo, so those keep the real working folder.
const PEOPLE = ['open', 'init', 'trust', 'status', 'doctor']
if (process.env.INIT_CWD && PEOPLE.includes(command ?? '')) process.chdir(process.env.INIT_CWD)

switch (command) {
  case 'mcp':
    await (await import('./bridge.ts')).runBridge()
    process.exit(0)
    break
  case 'hook':
    process.exit(await (await import('./hook/run.ts')).hookCommand(rest))
    break
  case 'open':
  case 'init':
    process.exit(await (await import('./open/command.ts')).setupCommand(command, rest))
    break
  case 'trust':
    process.exit((await import('./trust.ts')).trustCommand(rest))
    break
  case 'path':
    process.exit((await import('./path.ts')).pathCommand(rest))
    break
  case 'update':
    process.exit((await import('./update.ts')).updateCommand(rest))
    break
  case 'status':
  case 'doctor':
    process.exit(await (await import('./doctor/command.ts')).doctorCommand(command, rest))
    break
  case 'connect':
  case 'disconnect':
    process.exit(await (await import('./connect/connect.ts')).connectCommand(command, rest))
    break
  default:
    process.stderr.write(
      'Usage: canvas open [dir] | init [dir] [--from <old canvas>] | trust [dir] [--off] | status | doctor | connect [agent...] | disconnect [agent...] | path add|remove | update [on|off] | mcp | hook <agent> <mode>\n',
    )
    process.exit(command ? 1 : 0)
}
