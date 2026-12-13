// Fault-injection writer for crash.test.ts: opens a workspace and changes it as fast as it can, forever,
// until the test kills it mid-write. Every kind of write the app does is in the mix.
//   node fault-writer.ts <workspaceDir> <seed>
import { Store } from './store.ts'

const [dir, seedArg] = process.argv.slice(2)
if (!dir) throw new Error('usage: fault-writer.ts <workspaceDir> <seed>')

let seed = Number(seedArg) || 1
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)] as T
const text = (n: number) => 'x'.repeat(Math.floor(rand() * n))

const store = new Store(dir)
process.send?.('ready')

for (let i = 0; ; i++) {
  const ids = store.view().objects.map((o) => o.id)
  const op = ids.length < 3 ? 0 : Math.floor(rand() * 7)
  try {
    if (op === 0) {
      store.createObjects(
        {
          round: { name: `Round ${i}` },
          objects: Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, k) => ({
            name: `Object ${i}.${k}`,
            files: {
              'index.html': `<h1>${i}</h1>`,
              'styles.css': `h1{color:red}/*${text(4000)}*/`,
              'assets/data.txt': text(20000),
            },
          })),
        },
        'agent',
      )
    } else if (op === 1 || op === 2) {
      const id = pick(ids)
      const m = store.manifest(id)
      store.updateObject(
        id,
        {
          baseRevision: m.revision,
          files: {
            'styles.css': `h1{color:blue}/*${i}${text(8000)}*/`,
            'script.js': rand() < 0.3 ? null : `console.log(${i})`,
          },
        },
        rand() < 0.5 ? 'user' : 'agent',
      )
    } else if (op === 3) {
      store.setLayout(
        [{ id: pick(ids), x: Math.floor(rand() * 5000), y: Math.floor(rand() * 5000) }],
        'user',
      )
    } else if (op === 4) {
      store.setCamera({ x: rand() * 1000, y: rand() * 1000, zoom: 0.1 + rand() })
    } else if (op === 5) {
      const id = pick(ids)
      store.deleteObjects([id], 'user')
      if (rand() < 0.7) store.restoreObjects([id], 'user')
    } else {
      store.updateRound(store.view().rounds[0]?.id ?? '', { name: `Renamed ${i}` })
    }
  } catch {
    // A rejected write (bad round, conflict) is fine; the test is about what a kill leaves behind.
  }
}
