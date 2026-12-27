// The brief's checks and the scoreboard (planning 19 steps 0 and 2).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startServer } from '../server.ts'
import { Store } from '../store/store.ts'
import { briefMissing, parseBrief, type Seen } from './brief.ts'
import { scoreRounds, summarize } from './scoreboard.ts'

describe('reading a brief', () => {
  const one = (must: string) => parseBrief([must])
  it('checks exact words, and a control when one is named beside them', () => {
    expect(one('button "Upgrade"').checks).toEqual([{ i: 0, label: 'Upgrade', role: 'button' }])
    expect(one('A “Docs” link in the header').checks[0]).toEqual({
      i: 0,
      label: 'Docs',
      role: 'link',
    })
    expect(one('an input labelled "Work email"').checks[0]?.role).toBe('field')
    expect(one('shows the price "$29"').checks).toEqual([{ i: 0, label: '$29' }])
    // Two labels: the toggle is not called either of them.
    expect(one('a toggle between "Monthly" and "Yearly"').checks).toEqual([
      { i: 0, label: 'Monthly' },
      { i: 0, label: 'Yearly' },
    ])
  })
  it('leaves opinions, absences and later states to the reviewer', () => {
    const must = [
      'feels calm',
      'no "Cancel" button',
      'shows "Saved" after saving',
      'a tooltip "Copy" on hover',
    ]
    expect(parseBrief(must)).toEqual({ checks: [], review: must })
    // Those words inside the label itself are just text.
    expect(one('button "Remind me when ready"').checks).toHaveLength(1)
  })
  it('names the item and the reason for each one not met', () => {
    const must = ['button "Buy"', 'the text "Free"']
    const { checks } = parseBrief(must)
    expect(briefMissing(must, checks, ['not_control', 'ok'])).toEqual([
      { must: 'button "Buy"', why: '"Buy" is there as text, not as a button' },
    ])
  })
})

describe('the scoreboard', () => {
  let dir: string
  let store: Store
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'canvas-score-'))
    store = new Store(dir)
  })
  afterAll(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  it('counts what was kept, who deleted the rest, edits, and lint when new', () => {
    const files = {
      'index.html': '<!doctype html><link rel="stylesheet" href="styles.css"><p>x</p>',
      'styles.css': 'p { transition: all 1s }',
    }
    const { ids } = store.createObjects(
      { round: { name: 'Cards' }, objects: ['A', 'B', 'C', 'D'].map((name) => ({ name, files })) },
      'agent',
    )
    const [a, b, c] = ids as [string, string, string]
    // Fixed later: the score is about the first version.
    const fix = { 'styles.css': 'p { color: inherit }' }
    store.updateObject(a, { baseRevision: 1, files: fix }, 'agent')
    store.updateObject(a, { baseRevision: 2, files: { 'styles.css': 'p {}' } }, 'user')
    store.deleteObjects([b], 'user')
    store.deleteObjects([c], 'agent')
    store.createObjects({ round: { name: 'Mine' }, objects: [{ name: 'E', files }] }, 'user')
    // A round with nothing left is still counted.
    const gone = store.createObjects(
      { round: { name: 'Gone' }, objects: [{ name: 'F', files }] },
      'agent',
    )
    store.deleteObjects(gone.ids, 'user')

    const rounds = scoreRounds(dir)
    expect(rounds.map((r) => r.name)).toEqual(['Cards', 'Gone'])
    expect(rounds[0]).toMatchObject({
      variants: 4,
      kept: 2,
      deletedByUser: 1,
      deletedByAgent: 1,
      edits: 1,
      linted: 4,
    })
    expect(rounds[0]?.lint).toBeGreaterThanOrEqual(4)
    expect(summarize(rounds)).toMatchObject({ rounds: 2, variants: 5, keptShare: 0.4, choices: 1 })
    expect(scoreRounds(join(dir, 'nowhere'))).toEqual([])
  })
})

// In a real headless Chrome: SLOW_TESTS=1 npx vitest run quality
describe.skipIf(!process.env.SLOW_TESTS)('the brief in a page', () => {
  it('finds what is there, what is hidden and what only looks like a control', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'canvas-brief-'))
    const port = 6900 + Math.floor(Math.random() * 90)
    const srv = await startServer({ workspaceDir: dir, port, log: () => {} })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      const html = `<!doctype html><style>.up{text-transform:uppercase}.sr{position:absolute;opacity:0;width:0;height:0}</style>
        <h1 class="up">Simple pricing</h1><button><svg aria-label="Close"></svg></button>
        <a href="#">Docs</a><div class="btn">Upgrade</div><a class="btn" href="/signup">Start free trial</a>
        <label>Work email <input placeholder="you@studio.com"></label>
        <label><input class="sr" type="checkbox"> Yearly billing</label>
        <dialog><button>Delete project</button></dialog><p>Don’t worry,
        it is <b>free</b></p><script>const x = 'Only in code'</script>`
      const must: [string, Seen][] = [
        ['heading "Simple pricing"', 'ok'],
        ['button "Close"', 'ok'],
        ['link "Docs"', 'ok'],
        ['button "Upgrade"', 'not_control'],
        ['button "Start free trial"', 'ok'],
        ['field "Work email"', 'ok'],
        ['the hint "you@studio.com"', 'ok'],
        ['toggle "Yearly billing"', 'ok'],
        ['button "Delete project"', 'hidden'],
        ['says "Don\'t worry, it is free"', 'ok'],
        ['the text "Only in code"', 'missing'],
        ['button "Contact sales"', 'missing'],
      ]
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
      )
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args })
        return JSON.parse((r.content as { text: string }[])[0]?.text ?? 'null')
      }
      const items = must.map(([m]) => m)
      const { checks } = parseBrief(items)
      expect(checks).toHaveLength(items.length)
      const expected = briefMissing(
        items,
        checks,
        must.map(([, seen]) => seen),
      )
      const made = await call('create_objects', {
        round: { name: 'R', brief: { must: items } },
        objects: [{ name: 'A', files: { 'index.html': html } }],
      })
      const id = made.objects[0].id
      expect(made.brief).toEqual({ missing: expected.map((m) => ({ id, ...m })) })
      // inspect checks it again, so a fix can be confirmed.
      expect((await call('inspect', { id })).brief_missing).toEqual(expected)
      await call('update_objects', {
        updates: [
          {
            id,
            base_revision: 1,
            edits: [
              {
                file: 'index.html',
                old_text: '<div class="btn">Upgrade</div>',
                new_text: '<button>Upgrade</button>',
              },
            ],
          },
        ],
      })
      const after = (await call('inspect', { id })).brief_missing
      expect(after).toEqual(expected.filter((m) => m.must !== 'button "Upgrade"'))
    } finally {
      await client.close()
      await srv.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
