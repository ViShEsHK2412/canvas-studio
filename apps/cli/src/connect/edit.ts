// Editing agents' own config files (planning 17 A6). Only canvas's own entries change; every other byte
// stays as it was. A file that doesn't parse is never touched.
import { applyEdits, type FormattingOptions, modify, type ParseError, parse } from 'jsonc-parser'
import { parse as parseToml } from 'smol-toml'

export class Unreadable extends Error {}

/** The file's value, allowing comments and trailing commas (Cursor and VS Code files have them). */
export function readJson(text: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const v = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length) {
    const at = text.slice(0, errors[0]?.offset ?? 0).split('\n').length
    throw new Unreadable(`doesn't parse as JSON (line ${at})`)
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Unreadable('is not a JSON object')
  return v as Record<string, unknown>
}

export function readToml(text: string): Record<string, unknown> {
  try {
    return parseToml(text) as Record<string, unknown>
  } catch (e) {
    throw new Unreadable(`doesn't parse as TOML (${String((e as Error).message).split('\n')[0]})`)
  }
}

/** The file's own indent and line ending, so an added entry looks like the rest. */
function style(text: string): FormattingOptions {
  const indent = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  '
  return {
    insertSpaces: !indent.startsWith('\t'),
    tabSize: indent.startsWith('\t') ? 1 : indent.length,
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  }
}

export type JsonPath = (string | number)[]

/** Sets (or with undefined, removes) one value; -1 as the last step appends to an array. */
export function setJson(text: string, path: JsonPath, value: unknown): string {
  const base = text.trim() ? text : '{}\n'
  const append = path.at(-1) === -1
  return applyEdits(
    base,
    modify(base, path, value, { formattingOptions: style(base), isArrayInsertion: append }),
  )
}
