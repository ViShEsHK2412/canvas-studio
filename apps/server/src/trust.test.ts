// Planning 17 B2: an untrusted repo lends objects its stylesheets, fonts and images, read-only, and
// nothing that runs. The trust answer is kept in the registry.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '@canvas/projects'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { projectPath } from './project-files.ts'
import { startServer } from './server.ts'

describe('projectPath', () => {
  it('lets stylesheets, fonts and images through', () => {
    for (const p of ['src/index.css', 'fonts/Inter.woff2', 'img/logo.svg', 'a%20b/c.PNG'])
      expect(projectPath(`/_project/${p}`), p).not.toBeNull()
  })
  it('refuses code, configs, hidden folders and ways out of the repo', () => {
    for (const p of [
      'tailwind.config.js',
      'src/main.ts',
      'index.html',
      'package.json',
      '.env',
      '.git/config.css',
      '.canvas/x.css',
      '../outside.css',
      '%2e%2e/outside.css',
      'C:/x.css',
      '',
    ])
      expect(projectPath(`/_project/${p}`), p).toBeNull()
  })
})

describe('project server', () => {
  let srv: Awaited<ReturnType<typeof startServer>>
  let dir: string
  let home: string
  let root: string
  let id: string
  const oldHome = process.env.CANVAS_HOME
  const port = 7100 + Math.floor(Math.random() * 200)
  const base = `http://127.0.0.1:${port}`

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'canvas-trust-srv-'))
    home = join(dir, 'home')
    root = join(dir, 'shop')
    process.env.CANVAS_HOME = home
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'app.css'), 'body{color:red}')
    writeFileSync(join(root, 'src', 'main.js'), 'alert(1)')
    writeFileSync(join(root, 'tailwind.config.js'), 'module.exports = {}')
    writeFileSync(join(dir, 'secret.css'), 'outside')
    id = new Registry(home).ensure(root).id
    srv = await startServer({
      workspaceDir: join(root, 'designs'),
      port,
      thumbnails: false,
      project: { id, name: 'shop', root },
    })
  })
  afterAll(async () => {
    await srv?.stop()
    if (oldHome === undefined) delete process.env.CANVAS_HOME
    else process.env.CANVAS_HOME = oldHome
    rmSync(dir, { recursive: true, force: true })
  })

  const get = (path: string, host: string, method = 'GET') =>
    new Promise<{ status: number; type: string; body: string }>((ok, fail) => {
      const r = request({ host: '127.0.0.1', port, path, method, headers: { host } }, (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () =>
          ok({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), body }),
        )
      })
      r.on('error', fail)
      r.end()
    })
  const objectHost = () => `object-001.obj.localhost:${port}`

  it('serves the repo stylesheet to objects, read-only', async () => {
    const r = await get('/_project/src/app.css', objectHost())
    expect(r).toMatchObject({ status: 200, body: 'body{color:red}' })
    expect(r.type).toMatch(/^text\/css/)
    expect((await get('/_project/src/app.css', objectHost(), 'POST')).status).toBe(405)
  })

  it('never serves code, configs or files outside the repo', async () => {
    for (const p of ['src/main.js', 'tailwind.config.js', '..%2fsecret.css', '%2e%2e/secret.css'])
      expect((await get(`/_project/${p}`, objectHost())).status, p).toBe(404)
  })

  it('gives objects the repo look at /__canvas/project.css (safe mode: sheets as written)', async () => {
    const r = await get('/__canvas/project.css', objectHost())
    expect(r.status).toBe(200)
    expect(r.type).toMatch(/^text\/css/)
    expect(r.body).toContain('/* src/app.css */\nbody{color:red}')
    expect((await get('/__canvas/project.css', `127.0.0.1:${port}`)).body).not.toContain(
      'color:red',
    )
  })

  it('is not served on the app origin', async () => {
    expect((await get('/_project/src/app.css', `127.0.0.1:${port}`)).body).not.toBe(
      'body{color:red}',
    )
  })

  it('asks until answered, and keeps the answer in the registry', async () => {
    const info = (await (await fetch(`${base}/api/project`)).json()) as {
      facts: { runs: string[]; styles: string[] }
    }
    expect(info).toMatchObject({ name: 'shop', root, trusted: false, asked: false })
    expect(info.facts.runs).toEqual(['tailwind.config.js'])
    expect(info.facts.styles).toEqual(['src/app.css'])

    const launch = await fetch(srv.launchUrl(), { redirect: 'manual' })
    const cookie = launch.headers.get('set-cookie')?.split(';')[0] ?? ''
    const post = (body: unknown, headers: Record<string, string> = { cookie }) =>
      fetch(`${base}/api/project/trust`, { method: 'POST', headers, body: JSON.stringify(body) })

    expect((await post({ trusted: true }, {})).status).toBe(403)
    expect((await post({ trusted: 'yes' })).status).toBe(400)
    expect(await (await post({ trusted: false })).json()).toEqual({ trusted: false, asked: true })
    expect(new Registry(home).get(id)).toMatchObject({ trusted: false, asked: true })
    expect(await (await post({ trusted: true })).json()).toEqual({ trusted: true, asked: true })
    expect(await (await fetch(`${base}/api/project`)).json()).toMatchObject({
      trusted: true,
      asked: true,
    })
  })
})
