// The app's "Connect your agents" screen (planning 17 A9): each agent as one row, and connecting
// the ones the user picks. Same plan and apply as `canvas connect`.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTS, type Agent, type Cli } from './agents.ts'
import { apply, plan } from './connect.ts'
import { PLUGIN, pluginOn } from './plugin.ts'

export interface AgentRow {
  id: Agent['id']
  name: string
  /** connected: nothing to add; ready: Connect adds it; replace: someone else's canvas entry is
   * there and Replace writes over it; blocked: a file can't be read; missing: not installed. */
  state: 'connected' | 'ready' | 'replace' | 'blocked' | 'missing'
  /** One line under the name: what gets added and where, or what is in the way. */
  detail: string
}

/** ~/... for files in the home folder, however either path writes its slashes. */
const short = (file: string, home: string) => {
  const norm = (p: string) => p.replaceAll('\\', '/').replace(/\/$/, '')
  const [f, h] = [norm(file), norm(home)]
  return f.toLowerCase().startsWith(`${h.toLowerCase()}/`) ? `~${f.slice(h.length)}` : file
}

/** "the canvas MCP server" and "15 canvas hooks" → "MCP server and 15 hooks". */
const summary = (whats: string[]) =>
  whats.map((w) => w.replace(/^the /, '').replace(/canvas /, '')).join(' and ')

export function agentRows(home: string, cli: Cli): AgentRow[] {
  return AGENTS.map((agent): AgentRow => {
    const base = { id: agent.id, name: agent.name }
    if (!agent.found(home)) return { ...base, state: 'missing', detail: 'Not found' }
    if (agent.id === 'claude' && pluginOn(home))
      return { ...base, state: 'connected', detail: `Plugin ${PLUGIN}` }
    const planned = plan([agent], home, cli)
    const where = planned.map((p) => short(p.change.file, home)).join(', ')
    const blocked = planned.find((p) => p.state === 'refused' && !p.replaceable)
    if (blocked)
      return {
        ...base,
        state: 'blocked',
        detail: `${short(blocked.change.file, home)} ${blocked.reason}. Fix it, then run canvas connect ${agent.id}.`,
      }
    const clash = planned.find((p) => p.replaceable)
    if (clash)
      return {
        ...base,
        state: 'replace',
        detail: `${short(clash.change.file, home)} ${clash.reason}`,
      }
    const detail = `${summary(planned.map((p) => p.change.what))} · ${where}`
    return {
      ...base,
      state: planned.every((p) => p.state === 'same') ? 'connected' : 'ready',
      detail,
    }
  })
}

/** Connects these agents, writing over another canvas entry only where the row said Replace. */
export function connectAgents(ids: string[], home: string, canvasHome: string, cli: Cli) {
  for (const row of agentRows(home, cli)) {
    if (!ids.includes(row.id) || (row.state !== 'ready' && row.state !== 'replace')) continue
    const agent = AGENTS.find((a) => a.id === row.id) as Agent
    apply(plan([agent], home, cli, row.state === 'replace'), canvasHome)
  }
  return agentRows(home, cli)
}

/** The screen shows once, on the installed app's first start; Connect or Skip both end it. */
const seenFile = (canvasHome: string) => join(canvasHome, 'agents-seen')
export const agentsSeen = (canvasHome: string) => existsSync(seenFile(canvasHome))
export function markAgentsSeen(canvasHome: string) {
  mkdirSync(canvasHome, { recursive: true })
  writeFileSync(seenFile(canvasHome), `${new Date().toISOString()}\n`)
}
