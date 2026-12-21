// Planning 17 A1: a canvas that belongs to a repo tells the agent which repo it reached.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vitest'
import { startServer } from './server.ts'

let stop: (() => Promise<void>) | null = null
let dir = ''
afterEach(async () => {
  await stop?.()
  stop = null
  rmSync(dir, { recursive: true, force: true })
})

async function workspaceOf(project?: { id: string; name: string; root: string }) {
  dir = mkdtempSync(join(tmpdir(), 'canvas-project-'))
  const port = 4800 + Math.floor(Math.random() * 100)
  const srv = await startServer({
    workspaceDir: join(dir, '.canvas'),
    port,
    thumbnails: false,
    ...(project ? { project: { ...project, root: dir } } : {}),
  })
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
  stop = async () => {
    await client.close()
    await srv.stop()
  }
  const r = await client.callTool({ name: 'get_workspace', arguments: {} })
  const first = r.content[0]
  return first && first.type === 'text' ? JSON.parse(first.text) : null
}

describe('get_workspace project', () => {
  it('names the repo the canvas belongs to', async () => {
    const ws = await workspaceOf({ id: 'abc', name: 'my-shop', root: '' })
    expect(ws.project).toEqual({ name: 'my-shop', root: dir })
  })

  it('is absent for a plain workspace folder', async () => {
    const ws = await workspaceOf()
    expect(ws).not.toHaveProperty('project')
  })
})
