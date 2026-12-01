import { ZodError } from 'zod'

/** One readable line for people (and agents): validation issues become "path: problem" pairs. */
export function describeError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues
      .slice(0, 3)
      .map((issue) => {
        const path = issue.path.length ? `${issue.path.join('.')}: ` : ''
        return `${path}${issue.message}`
      })
      .concat(error.issues.length > 3 ? [`and ${error.issues.length - 3} more`] : [])
      .join('; ')
  }
  if (error instanceof SyntaxError) return `not valid JSON (${error.message})`
  if (error instanceof Error) return error.message
  return String(error)
}
