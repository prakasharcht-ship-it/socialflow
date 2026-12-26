import { answerToError, readAnswer, StepError, text, type Request } from '#connector-kit'
import type { JsonObject } from '#shared'

// Buffer's official API. Documentation: https://developers.buffer.com
export const API_SITE = 'api.buffer.com'
export const UPLOAD_SITE = 'uploads.buffer.com'
export const KEY_PAGE = 'Buffer under Settings, API'

/** Asks Buffer something, or tells it to do something. */
export async function ask(request: Request, query: string, variables: JsonObject = {}): Promise<JsonObject> {
  const response = await request(`https://${API_SITE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  const answer = readAnswer(response.text, response.cutShort)
  const body = typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : null
  const problem = Array.isArray(body?.['errors']) ? (body['errors'][0] as JsonObject | undefined) : undefined
  if (problem) throw explain(problem)
  if (response.status < 200 || response.status >= 300) throw answerToError(response.status, answer, response.headers)
  const data = body?.['data']
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new StepError('temporary', 'Buffer answered in a form that Lintel does not understand.', { received: 'unknown' })
  }
  return data
}

/** The same for questions. Asking twice does no harm, so a lost answer is no reason to worry. */
export async function look(request: Request, query: string, variables: JsonObject = {}): Promise<JsonObject> {
  return harmless(() => ask(request, query, variables))
}

export async function harmless<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof StepError && error.received === 'unknown') {
      throw new StepError(error.kind, error.message, error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs })
    }
    throw error
  }
}

function explain(problem: JsonObject): StepError {
  const extra = (problem['extensions'] ?? {}) as JsonObject
  const said = text(problem, 'message').slice(0, 300)
  switch (extra['code']) {
    case 'UNAUTHORIZED':
      return new StepError('signIn', `Buffer no longer accepts the key. Make a new one in ${KEY_PAGE}, and enter it here. Buffer said: ${said}`)
    case 'FORBIDDEN':
      return new StepError('permanent', `The key is not allowed to do this. Make a new one in ${KEY_PAGE}, with every permission that the guide names. Buffer said: ${said}`)
    case 'NOT_FOUND':
      return new StepError('permanent', `Buffer could not find this. Choose the page again in the workflow. Buffer said: ${said}`)
    case 'RATE_LIMIT_EXCEEDED': {
      const seconds = Number(extra['retryAfterSeconds'])
      return new StepError('temporary', 'Buffer says Lintel asked too often. Lintel waits and goes on by itself.', seconds > 0 ? { retryAfterMs: seconds * 1000 } : {})
    }
    case 'UNEXPECTED':
      return new StepError('temporary', `Buffer has a problem of its own right now. It said: ${said}`, { received: 'unknown' })
    default:
      return new StepError('badData', `Buffer did not accept the request. It said: ${said}`)
  }
}

export function list(value: unknown): JsonObject[] {
  return Array.isArray(value) ? (value as JsonObject[]) : []
}

/** Reads the items of a list that Buffer sends in pages. */
export function nodes(value: unknown): JsonObject[] {
  return list((value as JsonObject | null)?.['edges']).map((edge) => edge['node'] as JsonObject)
}
