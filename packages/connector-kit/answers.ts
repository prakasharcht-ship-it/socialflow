import type { Json } from '#shared'
import { StepError } from './index.ts'

/** The app answered that it did not handle the request, so it can be sent again. */
const NOT_HANDLED = [408, 425, 429, 503, 521, 522, 523, 525, 526, 530]

/** Reads an answer as JSON if it is JSON, and as plain text if not. */
export function readAnswer(text: string, cutShort = false): Json {
  if (cutShort) return text
  try {
    return JSON.parse(text) as Json
  } catch {
    return text
  }
}

/** Turns an answer that is not a success into an error in plain words. */
export function answerToError(status: number, answer: Json, headers: Headers): StepError {
  const said = wordsIn(answer)
  const detail = said === '' ? '' : ` It said: ${said.slice(0, 300)}`

  if (NOT_HANDLED.includes(status)) {
    const why = status === 429 ? 'The app says you are sending too much' : 'The app is not available right now'
    const wait = retryAfter(headers)
    return new StepError('temporary', `${why} (${status}).${detail}`, wait === undefined ? {} : { retryAfterMs: wait })
  }
  if (status >= 500) {
    return new StepError('temporary', `The app had a problem of its own (${status}).${detail}`, { received: 'unknown' })
  }
  if (status === 401) {
    return new StepError('signIn', `The app did not accept the sign-in (401).${detail}`)
  }
  if (status === 403) {
    return new StepError('permanent', `The app refused access (403). The account may not be allowed to do this.${detail}`)
  }
  if (status === 404 || status === 410) {
    return new StepError('permanent', `Nothing was found at this web address (${status}). Check the address.${detail}`)
  }
  return new StepError('badData', `The app did not accept the request (${status}). Check what you are sending.${detail}`)
}

/** Where apps put the sentence that says what is wrong, the most telling first. */
const SENTENCES = ['error_description', 'message', 'error_message', 'detail', 'description', 'title', 'reason', 'error', 'errors']

/** The sentence in an answer that was made for programs. Without one, all of the answer. */
export function wordsIn(answer: Json): string {
  if (typeof answer === 'string') {
    if (!answer.trimStart().startsWith('<')) return answer.trim()
    // A whole web page. Its title says it best.
    return (/<title[^>]*>([^<]*)/i.exec(answer)?.[1] ?? '').replace(/\s+/g, ' ').trim()
  }
  return sentence(answer, 0) ?? JSON.stringify(answer)
}

function sentence(value: Json | undefined, depth: number): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value.trim()
  if (typeof value !== 'object' || value === null || depth > 3) return undefined
  if (Array.isArray(value)) return sentence(value[0], depth + 1)
  for (const key of SENTENCES) {
    const found = sentence(value[key], depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

function retryAfter(headers: Headers): number | undefined {
  const value = headers.get('retry-after')
  if (value === null) return undefined
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}
