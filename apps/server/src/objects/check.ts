// Cheap syntax check for an object's scripts (planning/04, Phase 3 "keep last good on JS parse error").
// The files are still written (they are the truth), but the agent hears about a parse error in the
// same tool result, so it can fix it before the user notices.
import { Script } from 'node:vm'

const INLINE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi

function parse(source: string, label: string): string | null {
  try {
    new Script(source, { filename: label })
    return null
  } catch (e) {
    const message = (e as Error).message
    // Module syntax is fine in a module script; a classic Script cannot tell, so skip those.
    if (/import statement|export|import\.meta|await is only valid/i.test(message)) return null
    return `${label}: ${message}`
  }
}

/** Returns one line per script that fails to parse. */
export function checkScripts(files: Record<string, string | null | undefined>): string[] {
  const out: string[] = []
  for (const [path, text] of Object.entries(files)) {
    if (typeof text !== 'string') continue
    if (path.endsWith('.js')) {
      const e = parse(text, path)
      if (e) out.push(e)
    } else if (path.endsWith('.html')) {
      let n = 0
      for (const m of text.matchAll(INLINE)) {
        n++
        const attrs = m[1] ?? ''
        if (/\bsrc\s*=/i.test(attrs)) continue
        const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase()
        if (type && type !== 'text/javascript' && type !== 'module') continue
        const e = parse(m[2] ?? '', `${path} <script> #${n}`)
        if (e) out.push(e)
      }
    }
  }
  return out
}
