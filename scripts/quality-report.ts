// The design scoreboard (planning 19 step 0): is the agent's design work getting better? Reads only
// what the canvas recorded, so it costs no model usage.
//   npm run quality -- [--workspace dir] [--since 2026-12-19] [--rounds 15] [--json]
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { designMdReader } from '../apps/server/src/objects/design-system.ts'
import { type RoundScore, scoreRounds, summarize } from '../apps/server/src/quality/scoreboard.ts'

const { values } = parseArgs({
  options: {
    workspace: { type: 'string' },
    since: { type: 'string', default: '' },
    rounds: { type: 'string', default: '15' },
    json: { type: 'boolean', default: false },
  },
})
const ws = resolve(
  values.workspace ??
    process.env.CANVAS_WORKSPACE ??
    join(resolve(import.meta.dirname, '..'), 'workspace'),
)
const design = designMdReader(join(ws, 'DESIGN.md'))()
const rounds = scoreRounds(ws, design ? { design } : {}).filter((r) => r.at >= values.since)

if (values.json) {
  console.log(JSON.stringify({ workspace: ws, total: summarize(rounds), rounds }, null, 2))
} else if (!rounds.length) {
  console.log(`No rounds made by the agent${values.since ? ` since ${values.since}` : ''} in ${ws}`)
} else {
  const row = (name: string, list: RoundScore[]) => {
    const s = summarize(list)
    return `| ${name} | ${s.rounds} | ${s.variants} | ${Math.round(s.keptShare * 100)}% | ${s.choices} | ${s.lintPerObject?.toFixed(1) ?? 'n/a'} | ${s.editsPerObject.toFixed(1)} | ${s.commentsPerRound.toFixed(1)} |`
  }
  const days = Map.groupBy(rounds, (r) => r.at.slice(0, 10))
  console.log(
    '| Day | Rounds | Variants | Still there | Choices | Lint per new object | Agent edits per object | Comments per round |',
  )
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const [day, list] of days) console.log(row(day, list))
  console.log(row('**All**', rounds))
  const last = rounds.slice(-Number(values.rounds))
  console.log(`\nLast ${last.length} rounds\n`)
  console.log(
    '| Round | Variants | Kept | Deleted by you | Deleted by agent | Lint when new | Agent edits | Comments |',
  )
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const r of last)
    console.log(
      `| ${r.name.replaceAll('|', '/').slice(0, 48)} | ${r.variants} | ${r.kept} | ${r.deletedByUser} | ${r.deletedByAgent} | ${r.linted ? r.lint : 'n/a'} | ${r.edits} | ${r.comments} |`,
    )
  console.log(
    `\nChoices are rounds where you deleted some variants and kept others. Lint rules: ${design ? 'DESIGN.md' : "each object's own tokens (no DESIGN.md in the workspace)"}.`,
  )
}
