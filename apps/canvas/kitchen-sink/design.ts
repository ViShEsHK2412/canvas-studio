// Reads DESIGN.md itself, so the page lists exactly the tokens the system defines (never typed here).
import { parse } from 'yaml'
import source from '../../../DESIGN.md?raw'

interface TypeStyle {
  fontFamily: string
  fontSize: string
  fontWeight: number
  lineHeight: string
}
export interface Design {
  colors: Record<string, string>
  typography: Record<string, TypeStyle>
  rounded: Record<string, string>
  spacing: Record<string, string>
  sizes: Record<string, string>
  shadows: Record<string, string>
  motion: Record<string, string>
  layers: Record<string, number>
}

const text = source.replace(/\r\n/g, '\n')
export const design = parse(text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '') as Design

/** Role jobs from the prose: "- **content-primary**: Text you read…" (also "a / b / c" groups). */
export const jobs: Record<string, string> = {}
for (const m of text.matchAll(/^- \*\*([^*]+)\*\*: (.+)$/gm)) {
  for (const name of (m[1] ?? '').split('/')) jobs[name.trim()] = m[2] ?? ''
}

const isRef = (v: string) => /^\{colors\.[\w-]+\}$/.test(v)
/** Primitives are the colours that hold a literal value and are referenced by a role. */
export const primitives = Object.keys(design.colors).filter(
  (k) => !isRef(design.colors[k] ?? '') && /-\d+$|^white$/.test(k),
)
export const roles = Object.keys(design.colors).filter((k) => !primitives.includes(k))
export const usedPrimitives = new Set(
  Object.values(design.colors).flatMap((v) =>
    [...v.matchAll(/\{colors\.([\w-]+)\}/g)].map((m) => m[1]),
  ),
)
