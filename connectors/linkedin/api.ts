import { answerToError, harmless, readAnswer, StepError, text, wordsIn, type Fresh, type OutboundInit, type OutboundResponse, type Request } from '#connector-kit'
import type { JsonObject } from '#shared'

// LinkedIn's official API. Documentation:
// https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
export const SITE = 'api.linkedin.com'
/** Pictures and videos go here, to an address that LinkedIn makes for each of them. */
export const FILE_SITE = 'www.linkedin.com'
const HOUR_MS = 60 * 60_000
/** There is a new version every month, and each one works for at least a year. One of some months ago is surely there. */
const MONTHS_BACK = [3, 4, 2]

/** Who signed in. The only thing that this permission lets Lintel read. */
export async function readMe(request: Request): Promise<string> {
  const response = await harmless(async () => goodOnly(await request(`https://${SITE}/v2/userinfo`)))
  const id = text(readAnswer(response.text) as JsonObject, 'sub')
  if (id === '') throw new StepError('temporary', 'LinkedIn did not say who you are.')
  return `urn:li:person:${id}`
}

/** One request to the part of the API that has versions. Throws unless LinkedIn says yes. */
export async function ask(request: Request, now: number, path: string, body?: JsonObject): Promise<OutboundResponse> {
  for (const back of MONTHS_BACK) {
    const response = await request(`https://${SITE}/rest/${path}`, {
      headers: { 'linkedin-version': versionOf(now, back), 'x-restli-protocol-version': '2.0.0', ...(body && { 'content-type': 'application/json' }) },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    })
    // LinkedIn does not have this version, so it did nothing.
    if (response.status === 426) continue
    return goodOnly(response)
  }
  throw new StepError('permanent', 'LinkedIn no longer has the versions of its API that Lintel uses.')
}

/** Asks for a place for a file, or says that all of it is there. Nobody sees anything of that yet. */
export async function prepare(request: Request, now: number, what: 'images' | 'videos', action: 'initializeUpload' | 'finalizeUpload', body: JsonObject): Promise<JsonObject> {
  const response = await harmless(() => ask(request, now, `${what}?action=${action}`, { [`${action}Request`]: body }))
  const answer = readAnswer(response.text) as JsonObject | null
  return ((typeof answer === 'object' && answer?.['value']) || {}) as JsonObject
}

export async function sendFile(request: Request, address: string, file: NonNullable<OutboundInit['file']>): Promise<OutboundResponse> {
  return harmless(async () => goodOnly(await request(address, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, file })))
}

function goodOnly(response: OutboundResponse): OutboundResponse {
  if (response.status < 200 || response.status >= 300) throw explain(response)
  return response
}

function versionOf(now: number, monthsBack: number): string {
  const at = new Date(now)
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - monthsBack, 1)).toISOString().slice(0, 7).replace('-', '')
}

function explain(response: OutboundResponse): StepError {
  const answer = readAnswer(response.text, response.cutShort)
  const said = wordsIn(answer).slice(0, 300)
  if (response.status === 401) return new StepError('signIn', `LinkedIn no longer accepts the sign-in. Approve it again. LinkedIn said: ${said}`)
  if (response.status === 403) return new StepError('permanent', `LinkedIn did not allow this. Look in your LinkedIn app, under “Products”, whether “Share on LinkedIn” was added, and approve again. LinkedIn said: ${said}`)
  if (response.status === 429) return new StepError('temporary', 'LinkedIn says that was too much for now. Lintel waits an hour.', { retryAfterMs: HOUR_MS })
  if (/duplicate/i.test(said)) return new StepError('badData', `LinkedIn says that the same post is already there. It said: ${said}`)
  if (response.status >= 500) return answerToError(response.status, answer, response.headers)
  return new StepError('badData', `LinkedIn did not accept the post (${response.status}). It said: ${said}`)
}

/**
 * LinkedIn writes texts in a way of its own: signs that mean something there need
 * a backslash, and a hashtag has a form of its own.
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
 */
export function inLittle(words: string): string {
  const plain = (piece: string) => piece.replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&')
  return words
    .split(/((?<![\p{L}\p{M}\p{N}_&/])#(?=[\p{N}_]*\p{L})[\p{L}\p{M}\p{N}_]+)/u)
    .map((piece, at) => (at % 2 === 1 ? `{hashtag|\\#|${plain(piece.slice(1))}}` : plain(piece)))
    .join('')
}

// ---- The sign-in

export const SCOPES = 'openid profile w_member_social'

export async function finish(app: { id: string; secret: string }, redirect: string, code: string, request: Request): Promise<Fresh> {
  const response = await request(`https://${FILE_SITE}/oauth/v2/accessToken`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: app.id, client_secret: app.secret, redirect_uri: redirect }).toString(),
  })
  const answer = readAnswer(response.text, response.cutShort)
  const token = typeof answer === 'object' && answer !== null ? text(answer as JsonObject, 'access_token') : ''
  if (response.status !== 200 || token === '') {
    if (response.status >= 500 || response.status === 429) throw answerToError(response.status, answer, response.headers)
    throw new StepError('signIn', `LinkedIn did not give access. It said: ${wordsIn(answer).slice(0, 300)}`)
  }
  const seconds = Number((answer as JsonObject)['expires_in'])
  // Only partners of LinkedIn can renew it. Everybody else approves again.
  return { secrets: { accessToken: token }, lastsSeconds: seconds > 0 ? seconds : null, cannotRenew: true }
}
