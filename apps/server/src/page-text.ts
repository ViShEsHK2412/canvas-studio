// The words a person sees on an object's page, for search (Ctrl+K in the app). Read from index.html
// only: text a script writes at run time is not found.

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
}

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })

/** Visible text plus the labels people read (placeholder, alt, aria-label, title, value), max 4000 characters. */
export function pageText(html: string): string {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  const labels: string[] = []
  for (const m of body.matchAll(
    /\s(?:placeholder|alt|aria-label|title|value)\s*=\s*("([^"]*)"|'([^']*)')/gi,
  ))
    labels.push(m[2] ?? m[3] ?? '')
  const text = body.replace(/<[^>]*>/g, ' ')
  return decode([text, ...labels].join(' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000)
}
