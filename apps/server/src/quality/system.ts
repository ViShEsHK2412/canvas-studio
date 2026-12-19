// The project's system first (planning 19 step 8): what DESIGN.md decides, short enough to read
// before every new design, and how much of a new object was written with it.
import postcss from 'postcss'
import type { DesignSystem } from '../objects/design-system.ts'

const MAX_TOKENS = 60

/** DESIGN.md's decisions in a few lines, for guide design. */
export function systemDigest(d: DesignSystem): string {
  const byName = new Map(d.colors.size ? [...d.tokens] : [])
  const names = new Set(d.colors.values())
  const colours = [...names].slice(0, MAX_TOKENS).map((n) => `${n} ${byName.get(n)}`)
  const scale = (list: { px: number; name: string }[]) =>
    list
      .slice(0, 16)
      .map((s) => `${s.name} ${s.px}px`)
      .join(', ')
  const fonts = [...d.tokens].filter(([n]) => n.startsWith('--font-')).map((t) => t.join(' '))
  return [
    `This project's system (${d.source}). Decided: use these, copied into :root with the same names and values.`,
    ...(colours.length
      ? [
          `- Colours: ${colours.join(', ')}${names.size > MAX_TOKENS ? `, and ${names.size - MAX_TOKENS} more` : ''}`,
        ]
      : []),
    ...(fonts.length ? [`- Fonts: ${fonts.join(', ')}`] : []),
    ...(d.fontSize.length ? [`- Type sizes: ${scale(d.fontSize)}`] : []),
    ...(d.spacing.length ? [`- Spacing: ${scale(d.spacing)}`] : []),
    ...(d.radius.length ? [`- Radius: ${scale(d.radius)}`] : []),
  ].join('\n')
}

const PROPS =
  /^(?:color|background(?:-color)?|fill|stroke|(?:border|outline)(?:-(?:top|right|bottom|left))?(?:-color)?|font(?:-size|-family)?|(?:margin|padding)(?:-.+)?|(?:row-|column-)?gap|border-.*radius|border-radius|box-shadow)$/
/** Values no system has a token for. */
const FREE =
  /^(?:0(?:px)?|none|auto|inherit|initial|unset|currentcolor|transparent|normal|[\d.]+%|1px)$/i

/** Of the values a system decides, the share written with its tokens. */
export function systemUse(files: Record<string, string>, d: DesignSystem) {
  let tokens = 0
  let raw = 0
  for (const [file, css] of Object.entries(files)) {
    if (!file.endsWith('.css')) continue
    let root: postcss.Root
    try {
      root = postcss.parse(css)
    } catch {
      continue
    }
    root.walkDecls((decl) => {
      if (!PROPS.test(decl.prop) || FREE.test(decl.value.trim())) return
      const used = [...decl.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1] as string)
      if (used.length) {
        if (used.some((n) => d.tokens.has(n))) tokens++
        else raw++
      } else if (/\d|#|\b(?:rgb|hsl|oklch)/.test(decl.value) || decl.prop === 'font-family') raw++
    })
  }
  const all = tokens + raw
  return all ? { tokens, raw, share: tokens / all } : undefined
}
