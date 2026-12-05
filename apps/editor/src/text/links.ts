import { LinkUrl } from '@canvas/schema'

/*
 * What the link field accepts (research 21 §2.1), after open-pencil
 * `packages/core/src/text/links.ts` `linkFromInput` / `BARE_HOST` / `BARE_EMAIL` (MIT): a full
 * http(s) or mailto link as typed, a bare host gets https://, a bare email gets mailto:, and an
 * empty field removes the link. tel: links are left out (schema LinkUrl).
 */

const BARE_EMAIL = /^[^\s@/:?#]+@[^\s@/:?#]+\.[^\s@/:?#]+$/
const BARE_HOST = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i

/** Shown under the field when the text is not a link. */
export const LINK_HINT = 'Use a web address (https://…) or an email address'

/** The link for what was typed: a URL, null to remove the link, or undefined when invalid. */
export function linkFromInput(input: string): string | null | undefined {
  const text = input.trim()
  if (!text) return null
  const candidates = [text]
  if (BARE_EMAIL.test(text)) candidates.push(`mailto:${text}`)
  else if (BARE_HOST.test(text)) candidates.push(`https://${text}`)
  for (const url of candidates) if (LinkUrl.safeParse(url).success) return url
  return undefined
}
