// `canvas mcp` (planning 17 A4): the one MCP entry every agent is given. It speaks MCP over stdio to the
// agent and passes every message, unchanged, to the canvas of the repo the agent works in, through the
// hub (/p/<id>/mcp). Unchanged means the tool list the agent sees is exactly the canvas server's.
//
// When no folder it knows of has a canvas it answers by itself: one tool that says to run
// `canvas open`. If the agent offers its roots (MCP roots/list) and one of them has a canvas, it
// connects there and tells the agent the tools changed.
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { candidateFolders } from './folder.ts'
import {
  ensureHub,
  type HubPlace,
  type HubProject,
  hubPlace,
  hubToken,
  projectMcpUrl,
  resolveProject,
} from './hub.ts'
import { watchInbox } from './inbox.ts'

type Id = string | number
interface Message {
  jsonrpc: '2.0'
  id?: Id
  method?: string
  params?: Record<string, unknown> & { capabilities?: { roots?: unknown } }
  result?: Record<string, unknown> & { roots?: { uri: string }[] }
  error?: { code: number; message: string }
}

const VERSION = '0.1.0'
const ROOTS_ID = 'canvas-bridge-roots'
const INIT_ID = 'canvas-bridge-init'

export interface BridgeOptions {
  env?: NodeJS.ProcessEnv
  cwd?: string
  stdin?: Readable
  stdout?: Writable
  log?: (m: string) => void
}

/** The first folder with a canvas, or the hint for the best folder when none has one. */
async function findProject(
  hub: HubPlace,
  dirs: string[],
): Promise<{ project: HubProject } | { project: null; hint: string }> {
  let hint = ''
  for (const d of dirs) {
    const r = await resolveProject(hub, d, true)
    if (r.project) return r
    hint ||= r.hint
  }
  return { project: null, hint: hint || 'No canvas here. Run "canvas open" in your project.' }
}

export async function runBridge(opts: BridgeOptions = {}): Promise<void> {
  const env = opts.env ?? process.env
  const log = opts.log ?? ((m: string) => process.stderr.write(`[canvas] ${m}\n`))
  const hub = hubPlace(env)
  const local = new StdioServerTransport(opts.stdin, opts.stdout)

  let upstream: StreamableHTTPClientTransport | null = null
  /** Stops handing comment batches to this session's inbox. */
  let unwatch = () => {}
  /** Why there is no canvas, said by the stand-in tool. */
  let hint = ''
  let initParams: Message['params'] | null = null
  /** Messages from the agent that arrived while connecting. */
  let queue: Message[] | null = []

  const reply = (id: Id, result: Record<string, unknown>) =>
    local.send({ jsonrpc: '2.0', id, result } as never)
  const fail = (id: Id, code: number, message: string) =>
    local.send({ jsonrpc: '2.0', id, error: { code, message } } as never)

  const connectUpstream = async (project: HubProject) => {
    const t = new StreamableHTTPClientTransport(projectMcpUrl(hub, project.id), {
      requestInit: {
        headers: {
          authorization: `Bearer ${hubToken(hub)}`,
          // The folder this session works in (planning 17 C8): a round it starts records the branch
          // and, from a Claude Code worktree, which one. Encoded: a header can't carry every path.
          'x-canvas-folder': encodeURIComponent(opts.cwd ?? process.cwd()),
        },
      },
    })
    t.onmessage = (m) => void local.send(m)
    t.onerror = (e) => log(`canvas connection: ${e.message}`)
    t.onclose = () => {
      if (upstream === t) void local.close()
    }
    await t.start()
    log(`connected to the canvas of ${project.name} (${project.root})`)
    // Claude Code gives its children the session's inbox: comments sent on this canvas go in here.
    const path = env.CLAUDE_CODE_MESSAGING_SOCKET
    const token = env.CLAUDE_CODE_MESSAGING_TOKEN
    if (path && token) {
      unwatch()
      unwatch = watchInbox({
        url: new URL('api/hook/inbox', projectMcpUrl(hub, project.id)),
        headers: { authorization: `Bearer ${hubToken(hub)}` },
        path,
        token,
        log,
      })
    }
    return t
  }

  /** Sends to the canvas; a request that can't be sent gets an error answer instead of silence. */
  const forward = async (m: Message) => {
    try {
      await upstream?.send(m as never)
    } catch (e) {
      if (m.id !== undefined && m.method)
        await fail(m.id, -32603, `Canvas Studio is not answering: ${(e as Error).message}`)
    }
  }

  /** The stand-in server, while no canvas is connected. */
  const standIn = async (m: Message) => {
    if (m.id === undefined || !m.method) {
      if (m.method === 'notifications/initialized' && initParams?.capabilities?.roots)
        await local.send({ jsonrpc: '2.0', id: ROOTS_ID, method: 'roots/list' } as never)
      if (m.id === ROOTS_ID && m.result?.roots) await tryRoots(m.result.roots)
      return
    }
    switch (m.method) {
      case 'initialize':
        initParams = m.params ?? {}
        return reply(m.id, {
          protocolVersion: initParams.protocolVersion ?? '2025-06-18',
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'canvas', version: VERSION },
          instructions: hint,
        })
      case 'ping':
        return reply(m.id, {})
      case 'tools/list':
        return reply(m.id, {
          tools: [
            {
              name: 'get_workspace',
              description:
                'Canvas Studio has no canvas for this folder yet. Call it to see how to make one.',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        })
      case 'tools/call':
        return reply(m.id, { content: [{ type: 'text', text: hint }], isError: true })
      default:
        return fail(m.id, -32601, `${m.method} is not available: ${hint}`)
    }
  }

  /** The agent's roots: the first with a canvas takes over this session. */
  const tryRoots = async (roots: { uri: string }[]) => {
    const dirs = roots
      .filter((r) => r.uri.startsWith('file:'))
      .map((r) => {
        try {
          return fileURLToPath(r.uri)
        } catch {
          return ''
        }
      })
      .filter(Boolean)
    if (!dirs.length) return
    const found = await findProject(hub, dirs).catch(() => null)
    if (!found?.project) return
    const t = await connectUpstream(found.project)
    // Open the canvas's session with the agent's own initialize, then hand the session over.
    const answered = new Promise<void>((ok) => {
      const pass = (msg: Parameters<NonNullable<typeof t.onmessage>>[0]) => void local.send(msg)
      t.onmessage = (msg) => {
        if ((msg as Message).id === INIT_ID) {
          t.onmessage = pass
          ok()
        } else pass(msg)
      }
    })
    await t.send({ jsonrpc: '2.0', id: INIT_ID, method: 'initialize', params: initParams } as never)
    await answered
    await t.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as never)
    upstream = t
    await local.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' } as never)
  }

  local.onmessage = (raw) => {
    const m = raw as Message
    if (queue) return void queue.push(m)
    if (upstream && m.id !== ROOTS_ID) return void forward(m)
    void standIn(m).catch((e) => log(String(e)))
  }
  const closed = new Promise<void>((done) => {
    local.onclose = () => {
      unwatch()
      void upstream?.close()
      done()
    }
  })
  await local.start()

  try {
    await ensureHub(hub, env)
    const found = await findProject(hub, candidateFolders(env, opts.cwd ?? process.cwd()))
    if (found.project) upstream = await connectUpstream(found.project)
    else hint = found.hint
  } catch (e) {
    hint = (e as Error).message
    log(hint)
  }
  const waiting = queue
  queue = null
  for (const m of waiting) local.onmessage?.(m as never)
  await closed
}
