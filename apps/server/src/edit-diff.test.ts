// Edits report what changed, in a real headless Chrome: SLOW_TESTS=1 npx vitest run edit-diff
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { expect, it } from 'vitest'
import { startServer } from './server.ts'

it.skipIf(!process.env.SLOW_TESTS)(
  'edits answer with what changed, the rule that did it, and why a property had no effect',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-diff-'))
    const port = 4900 + Math.floor(Math.random() * 100)
    const srv = await startServer({ workspaceDir: dir, port, log: () => {} })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args })
        const first = (r.content as { type: string; text: string }[])[0]
        return JSON.parse(first?.text ?? 'null')
      }
      const made = await call('create_objects', {
        round: { name: 'Diff' },
        objects: [
          {
            name: 'Card',
            viewport: { width: 400, height: 300 },
            files: {
              'index.html':
                '<!doctype html><link rel="stylesheet" href="styles.css"><div class="card"><h2 class="title">Plan</h2><p class="desc">Ten seats</p></div><p class="after">Below</p>',
              'styles.css':
                'body { margin: 0; font: 16px system-ui }\n.card { padding: 16px; color: rgb(0, 0, 0) }\n.wrap .title, .card .title { color: rgb(0, 0, 255) }\n',
            },
          },
        ],
      })
      const id = made.objects[0].id

      // Padding: the card grows, its rule is named, the paragraph below moves.
      const pad = await call('set_style', { id, selector: '.card', set: { padding: '24px' } })
      expect(pad.diff.changed[0]).toMatchObject({
        s: 'div.card',
        at: 'styles.css:2',
        padding: '16px → 24px',
      })
      // Its children shift inward with the padding; the paragraph after it moves down.
      expect(pad.diff.moved).toContain('p.after ↓16')
      expect(pad.diff.moved).toContainEqual(expect.stringMatching(/^h2\.title →8 ↓8/))
      expect(pad.effect).toEqual({ matches: 1 })

      // The title's color is set by a more specific rule: the edit has no effect, and says why.
      const lost = await call('set_style', {
        id,
        selector: '.title',
        set: { color: 'rgb(255, 0, 0)' },
      })
      expect(lost.diff).toEqual({ no_change: true })
      expect(lost.effect.no_effect[0]).toMatchObject({
        prop: 'color',
        why: 'a stronger rule wins',
        by: 'styles.css:3 (.wrap .title, .card .title)',
      })

      // A unitless length is dropped by the browser.
      const bad = await call('set_style', { id, selector: '.desc', set: { 'margin-top': '12' } })
      expect(bad.effect.no_effect[0]).toMatchObject({
        prop: 'margin-top',
        why: expect.stringContaining('dropped'),
      })

      // A text edit through update_objects, and a color that children inherit.
      const o = await call('get_object', { id, files: ['styles.css'] })
      const up = await call('update_objects', {
        updates: [
          {
            id,
            base_revision: o.revision,
            edits: [
              { file: 'index.html', old_text: 'Ten seats', new_text: 'Twelve seats' },
              {
                file: 'styles.css',
                old_text: 'color: rgb(0, 0, 0)',
                new_text: 'color: rgb(40, 40, 40)',
              },
            ],
          },
        ],
      })
      const d = up.results[0].diff
      expect(d.changed).toContainEqual(
        expect.objectContaining({
          s: 'div.card',
          at: 'styles.css:2',
          color: 'rgb(0, 0, 0) → rgb(40, 40, 40)',
        }),
      )
      expect(d.changed).toContainEqual(
        expect.objectContaining({ s: 'p.desc', text: '"Ten seats" → "Twelve seats"' }),
      )
      // p.desc inherits the new color: listed for its text, not for the color it inherited.
      expect(d.changed.find((c: { s: string }) => c.s === 'p.desc').color).toBeUndefined()

      // The measurements say when an edit made the page worse, how to undo it, and when it is better.
      const faint = await call('set_style', {
        id,
        selector: '.desc',
        set: { color: 'rgb(200, 200, 200)' },
      })
      expect(faint.quality.worse).toMatchObject([{ metric: 'contrast', selector: 'p.desc' }])
      const undo = Number(/restore_version (\d+)/.exec(faint.quality.fix)?.[1])
      const undone = await call('update_objects', {
        updates: [{ id, base_revision: faint.revision, restore_version: undo }],
      })
      expect(undone.results[0].quality).toEqual({ better: 1 })
      const css = (await call('get_object', { id, files: ['styles.css'] })).files['styles.css']
      expect(css).not.toContain('rgb(200')
      const still = await call('set_style', { id, selector: '.desc', set: { margin: '20px 0' } })
      expect(still.quality).toBeUndefined()

      // diff: false skips it.
      const o2 = await call('get_object', { id, files: ['styles.css'] })
      const quiet = await call('update_objects', {
        diff: false,
        updates: [
          {
            id,
            base_revision: o2.revision,
            edits: [{ file: 'styles.css', old_text: 'padding: 24px', new_text: 'padding: 20px' }],
          },
        ],
      })
      expect(quiet.results[0].diff).toBeUndefined()
    } finally {
      await client.close()
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
  90_000,
)
