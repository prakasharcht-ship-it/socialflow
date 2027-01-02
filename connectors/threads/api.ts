import { answerToError, readAnswer, StepError, text, type Fresh, type OutboundResponse, type Request } from '#connector-kit'
import type { JsonObject } from '#shared'

// Meta's official Threads API. Documentation: https://developers.facebook.com/docs/threads
export const SITE = 'graph.threads.com'
const API = `https://${SITE}/v1.0`
const HOUR_MS = 60 * 60_000

export function read(request: Request, path: string, fields: Record<string, string>): Promise<JsonObject> {
  return ask(request, `${API}/${path}?${new URLSearchParams(fields)}`)
}

export function send(request: Request, path: string, fields: Record<string, string>): Promise<JsonObject> {
  return ask(request, `${API}/${path}`, fields)
}

async function ask(request: Request, address: string, form?: Record<string, string>): Promise<JsonObject> {
  return answerOf(await request(address, form && { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }))
}

function answerOf(response: OutboundResponse): JsonObject {
  const answer = readAnswer(response.text, response.cutShort)
  const data = typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : null
  if (data?.['error']) throw explain(data['error'] as JsonObject)
  if (response.status < 200 || response.status >= 300) throw answerToError(response.status, answer, response.headers)
  if (!data) throw new StepError('temporary', 'Threads answered in a form that Lintel does not understand.', { received: 'unknown' })
  return data
}

/** Threads does not know a file yet that it has just taken. A little later it does. */
export class NotThereYet extends StepError {}

/** Meta sends its own numbers for each kind of problem. */
function explain(error: JsonObject): StepError {
  const code = Number(error['code'])
  const said = (text(error, 'error_user_msg') || text(error, 'message')).slice(0, 300)
  if (code === 190 || code === 102) return new StepError('signIn', `Threads no longer accepts the sign-in. Approve it again. Threads said: ${said}`)
  if ([4, 17, 32, 613].includes(code)) return new StepError('temporary', 'Threads says Lintel asked too often. Lintel waits an hour.', { retryAfterMs: HOUR_MS })
  if (code === 1 || code === 2 || error['is_transient'] === true) return new StepError('temporary', `Threads has a problem of its own right now. It said: ${said}`, { received: 'unknown' })
  if (code === 10 || (code >= 200 && code < 300)) return new StepError('permanent', `This sign-in is not allowed to do that. Approve it again, and allow everything that Threads asks. Threads said: ${said}`)
  const refused = `Threads did not accept the post. It said: ${said}`
  return code === 24 || /cannot be found|non-existent/i.test(said) ? new NotThereYet('badData', refused) : new StepError('badData', refused)
}

// ---- The sign-in

/** The code from the page of Threads works for one hour, so it is changed for a token that lasts 60 days. */
export async function finish(app: { id: string; secret: string }, redirect: string, code: string, request: Request): Promise<Fresh> {
  const response = await request(`https://${SITE}/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: app.id, client_secret: app.secret, grant_type: 'authorization_code', redirect_uri: redirect, code }).toString(),
  })
  const short = text(answerOfSignIn(response), 'access_token')
  return tokenFrom(await request(`https://${SITE}/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: app.secret, access_token: short })}`))
}

/** Lintel does this every week, so the 60 days never run out. */
export async function renew(token: string, request: Request): Promise<Fresh> {
  return tokenFrom(await request(`https://${SITE}/refresh_access_token?${new URLSearchParams({ grant_type: 'th_refresh_token', access_token: token })}`))
}

function tokenFrom(response: OutboundResponse): Fresh {
  const answer = answerOfSignIn(response)
  const seconds = Number(answer['expires_in'])
  return { secrets: { accessToken: text(answer, 'access_token') }, lastsSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null }
}

/** Any refusal here means that the sign-in itself does not work. */
function answerOfSignIn(response: OutboundResponse): JsonObject {
  const answer = readAnswer(response.text, response.cutShort)
  const data = (typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : {}) as JsonObject
  if (response.status >= 200 && response.status < 300 && text(data, 'access_token') !== '') return data
  if (response.status >= 500 || response.status === 429) throw answerToError(response.status, answer, response.headers)
  const said = text(data, 'error_message') || text((data['error'] ?? {}) as JsonObject, 'message') || 'nothing'
  throw new StepError('signIn', `Threads did not give access. It said: ${said.slice(0, 300)}`)
}
