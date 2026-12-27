import { isTimeZone, StepError } from '#connector-kit'
import { draftFrom, LONGEST_WISH } from '#drafting'
import type { EngineDeps } from '#engine'
import { createWorkflow, readDefinition } from './workflows.ts'

const HOUR = 60 * 60_000

/** Makes a draft from a description in your own words. Nothing can start it before you publish it. */
export async function describeDraft(deps: EngineDeps, ownerId: string, body: Record<string, unknown> | null): Promise<{ id: string } | { problems: string[] }> {
  const wish = typeof body?.['wish'] === 'string' ? body['wish'].trim() : ''
  if (wish === '') return { problems: ['Write what should happen first.'] }
  if (wish.length > LONGEST_WISH) return { problems: [`This has ${wish.length} characters. The most is ${LONGEST_WISH}. Say only what starts it, and what should happen then.`] }
  if (looksSecret(wish)) return { problems: ['There seems to be a password or a key in it. Take it out. Passwords and keys belong only under Connections, where they are encrypted.'] }
  const timeZone = typeof body?.['timeZone'] === 'string' && isTimeZone(body['timeZone']) ? body['timeZone'] : 'UTC'
  try {
    const drafted = await draftFrom(deps, ownerId, { wish, timeZone })
    if (!('definition' in drafted)) return { problems: ['Lintel can not do this yet, so there is no draft.', ...drafted.leftOut] }
    const definition = readDefinition(drafted.definition)!
    return { id: await createWorkflow(deps, ownerId, drafted.name, definition, { publish: false, described: drafted.described }) }
  } catch (error) {
    if (!(error instanceof StepError)) throw error
    if (error.retryAfterMs === undefined) return { problems: [`${error.message} Try again in a moment, or start with an empty workflow.`] }
    const hours = Math.round(error.retryAfterMs / HOUR)
    return { problems: [`The free AI amount of today is used up. The next one starts in ${hours <= 1 ? 'an hour' : `${hours} hours`}. Until then, you can start with an empty workflow or a ready-made one.`] }
  }
}

/** What you write here goes to the AI and stays with the draft, so nothing secret may be in it. */
function looksSecret(words: string): boolean {
  if (/\b(password|passwort|passcode|api[ -]?key|secret|token)\s*(is|ist|[:=])\s*\S{4,}/i.test(words)) return true
  const withoutAddresses = words.replace(/(https?:\/\/|www\.)\S+/gi, ' ')
  return (withoutAddresses.match(/[\w-]{24,}/g) ?? []).some((word) => /\d/.test(word) && /[A-Za-z]/.test(word))
}
