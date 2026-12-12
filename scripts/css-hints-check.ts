// Every value the CSS hints offer, checked in real Chrome with CSS.supports. Exits 1 on any value
// Chrome rejects, or any property Chrome supports that has no hints. Run after editing cssHints.ts or
// regenerating cssData.generated.ts:
//
//   node_modules/node/bin/node.exe scripts/css-hints-check.ts

import { chromium } from 'playwright'
import { CSS_VALUES } from '../packages/ui/src/cssHints.ts'

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
const { rejected, unknown, missing, total } = await page.evaluate(
  (values: Record<string, readonly string[]>) => {
    const rejected: string[] = []
    const unknown: string[] = []
    let total = 0
    for (const [p, vals] of Object.entries(values)) {
      if (!CSS.supports(p, 'inherit')) {
        unknown.push(p)
        continue
      }
      for (const v of vals) {
        total++
        if (!CSS.supports(p, v)) rejected.push(`${p}: ${v}`)
      }
    }
    const have = new Set(Object.keys(values))
    const missing: string[] = []
    for (const k in document.body.style) {
      const p = k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
      if (/^-?webkit|^epub|css-text|css-float/.test(p)) continue
      if (typeof (document.body.style as unknown as Record<string, unknown>)[k] !== 'string')
        continue
      if (CSS.supports(p, 'inherit') && !have.has(p)) missing.push(p)
    }
    return { rejected, unknown, missing: [...new Set(missing)], total }
  },
  CSS_VALUES as Record<string, readonly string[]>,
)
const version = browser.version()
await browser.close()

// Chrome-internal properties no spec or data set describes, and @page-only descriptors.
const INTERNAL = new Set([
  'app-region',
  'buffered-rendering',
  'color-rendering',
  'page-margin-safety',
  'page-orientation',
])
const realMissing = missing.filter((p) => !INTERNAL.has(p))
console.log(
  `Chrome ${version}: ${Object.keys(CSS_VALUES).length} properties, ${total} values checked; ` +
    `${rejected.length} rejected, ${unknown.length} unknown properties, ${realMissing.length} supported properties without hints`,
)
for (const r of rejected) console.log(`  rejected  ${r}`)
for (const u of unknown) console.log(`  unknown   ${u}`)
for (const m of realMissing) console.log(`  missing   ${m}`)
process.exit(rejected.length || unknown.length || realMissing.length ? 1 : 0)
