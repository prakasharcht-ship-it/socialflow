import { answerToError, harmless, readAnswer, StepError, text, wordsIn, type OutboundInit, type OutboundResponse, type Request } from '#connector-kit'
import type { Choice, Json, JsonObject } from '#shared'

// Notion's official API. Documentation: https://developers.notion.com/reference/intro
export const SITE = 'api.notion.com'
const API = `https://${SITE}/v1`
const VERSION = '2025-09-03'
/** Notion gives at most this many of anything in one answer. */
const AT_ONCE = 100
const MOST_ANSWERS = 12

/** One request, and its answer as it is. */
async function send(request: Request, method: string, path: string, body?: JsonObject, init: OutboundInit = {}): Promise<OutboundResponse> {
  const response = await request(`${API}/${path}`, {
    ...init,
    method,
    headers: { 'notion-version': VERSION, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status !== 200) throw explain(response)
  return response
}

export async function call(request: Request, method: string, path: string, body?: JsonObject, init?: OutboundInit): Promise<JsonObject> {
  const response = await send(request, method, path, body, init)
  if (response.cutShort) throw new StepError('badData', 'There is too much on this page of Notion to read it at once.', { received: method === 'GET' ? 'no' : 'unknown' })
  return readAnswer(response.text) as JsonObject
}

/** Reads a long list in parts, and in smaller ones if there is a lot in each. */
export async function readList(request: Request, where: { path: string; body?: JsonObject }, most: number): Promise<JsonObject[]> {
  const found: JsonObject[] = []
  let size = Math.min(most, AT_ONCE)
  let from: Json | undefined
  for (let answers = 0; answers < MOST_ANSWERS && found.length < most; answers++) {
    const part = { page_size: size, ...(typeof from === 'string' ? { start_cursor: from } : {}) }
    const response = await harmless(() =>
      where.body
        ? send(request, 'POST', where.path, { ...where.body, ...part })
        : send(request, 'GET', `${where.path}?${new URLSearchParams(Object.entries(part).map(([key, value]) => [key, String(value)]))}`),
    )
    if (response.cutShort) {
      if (size === 1) throw new StepError('badData', 'There is too much text in one piece of this in Notion to read it.')
      size = Math.ceil(size / 5)
      continue
    }
    const answer = readAnswer(response.text) as JsonObject
    if (Array.isArray(answer['results'])) found.push(...(answer['results'] as JsonObject[]))
    if (answer['has_more'] !== true) break
    from = answer['next_cursor']
  }
  return found.slice(0, most)
}

/** Notion says what is wrong with a short code, and with a sentence. */
function explain(response: OutboundResponse): StepError {
  const answer = readAnswer(response.text, response.cutShort)
  const code = typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? text(answer, 'code') : ''
  const said = wordsIn(answer).slice(0, 300)
  if (response.status === 401) return new StepError('signIn', 'Notion does not accept this token any more. Open your connection in the Developer portal of Notion, copy the token again and enter it here.')
  if (code === 'restricted_resource' || response.status === 403) {
    return new StepError('permanent', 'Your connection may not do this in Notion. Open it in the Developer portal of Notion, and allow it to read, update and insert content.')
  }
  if (code === 'object_not_found' || response.status === 404) {
    return new StepError('permanent', 'Notion does not find this, or your connection may not see it. Open the database in Notion, choose “•••” and then “Connections”, and add your connection there.')
  }
  // Somebody changed the same thing at the same moment, and Notion did nothing.
  if (response.status === 409) return new StepError('temporary', `Notion could not save this right now. It said: ${said}`)
  if (response.status === 400) return new StepError('badData', `Notion did not accept this. It said: ${said}`)
  return answerToError(response.status, answer, response.headers)
}

export async function readDatabases(request: Request): Promise<Choice[]> {
  const found = await readList(request, { path: 'search', body: { filter: { property: 'object', value: 'data_source' } } }, AT_ONCE)
  const choices = found.filter((one) => one['in_trash'] !== true).map((one) => ({ value: text(one, 'id'), label: wordsOf(one['title']) || 'Without a name' }))
  if (choices.length === 0) {
    throw new StepError('permanent', 'Your connection does not see any database yet. Open one in Notion, choose “•••” and then “Connections”, and add your connection there. After a minute, load this list again.')
  }
  return choices.toSorted((a, b) => a.label.localeCompare(b.label))
}

/** The words of a text in Notion, without its colors and links. */
export const wordsOf = (rich: Json | undefined): string => (Array.isArray(rich) ? rich.map((part) => text(part as JsonObject, 'plain_text')).join('') : '')

/** The ID in the link of a page, or an ID as it is. */
export function readId(given: string): string | null {
  const ID = /([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/i
  const address = URL.canParse(given.trim()) ? new URL(given.trim()) : null
  // A page that is open next to its database has its own ID behind the “?”.
  const found = ID.exec(address ? (address.searchParams.get('p') ?? address.pathname) : given.trim())
  return found ? found.slice(1).join('-').toLowerCase() : null
}
