import type { Engine } from '@canvas/ops'
import type { Author } from '@canvas/schema'
import { z } from 'zod'

export interface CommandContext {
  engine: Engine
  author: Author
  /** Revision the caller's view is based on, for conflict checks. */
  baseRev?: number
  newId: () => string
}

export interface CommandDef<I extends z.ZodType = z.ZodType, O = unknown> {
  /** Dotted id, e.g. `frame.create`. Stable: agents and shortcuts refer to it. */
  id: string
  title: string
  description: string
  input: I
  /** Does not change the document. */
  readOnly?: boolean
  /** Removes user content; UI should make it undoable and visually distinct. */
  destructive?: boolean
  run: (ctx: CommandContext, input: z.output<I>) => O
}

export class CommandError extends Error {
  override name = 'CommandError'
  readonly code: 'unknown_command' | 'invalid_input'
  readonly issues: z.core.$ZodIssue[] | undefined
  constructor(
    code: 'unknown_command' | 'invalid_input',
    message: string,
    issues?: z.core.$ZodIssue[],
  ) {
    super(message)
    this.code = code
    this.issues = issues
  }
}

export function defineCommand<I extends z.ZodType, O>(def: CommandDef<I, O>): CommandDef<I, O> {
  return def
}

export class CommandRegistry {
  private readonly commands = new Map<string, CommandDef>()

  register(...defs: CommandDef[]): this {
    for (const def of defs) {
      if (!/^[a-z][a-z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/.test(def.id)) {
        throw new Error(`invalid command id ${def.id}`)
      }
      if (this.commands.has(def.id)) throw new Error(`duplicate command ${def.id}`)
      this.commands.set(def.id, def)
    }
    return this
  }

  get(id: string): CommandDef | undefined {
    return this.commands.get(id)
  }

  list(filter?: string): CommandDef[] {
    const all = [...this.commands.values()]
    if (!filter) return all
    const needle = filter.toLowerCase()
    return all.filter(
      (c) =>
        c.id.includes(needle) ||
        c.title.toLowerCase().includes(needle) ||
        c.description.toLowerCase().includes(needle),
    )
  }

  /** Validate raw (untrusted) input, then run. */
  execute(id: string, rawInput: unknown, ctx: CommandContext): unknown {
    const def = this.commands.get(id)
    if (!def) throw new CommandError('unknown_command', `unknown command "${id}"`)
    const parsed = def.input.safeParse(rawInput ?? {})
    if (!parsed.success) {
      throw new CommandError(
        'invalid_input',
        `invalid input for ${id}: ${z.prettifyError(parsed.error)}`,
        parsed.error.issues,
      )
    }
    return def.run(ctx, parsed.data)
  }
}
