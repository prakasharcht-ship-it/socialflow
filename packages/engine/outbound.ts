import { StepError, type OutboundInit, type OutboundResponse } from '#connector-kit'

const TIME_LIMIT_MS = 30_000
const SIZE_LIMIT = 256 * 1024
const MAX_REDIRECTS = 5
/** A key can be in a header with any name, so only these go along to another site. */
const KEPT_ON_NEW_SITE = ['accept', 'accept-language', 'content-type', 'user-agent']

export interface OutboundOptions {
  fetch: typeof fetch
  /** Lintel's own address. Calling it would let a workflow start itself forever. */
  ownHost: string | null
  /** Adds a sign-in. Asked again for every redirect, because it may only go to certain sites. */
  sign?: (url: URL, headers: Headers) => void
  /** For requests with a password or secret inside. They never follow to another site. */
  staysOnSite?: boolean
}

/** The only door to the internet. Every connector goes through here. */
export async function request(options: OutboundOptions, address: string, init: OutboundInit = {}): Promise<OutboundResponse> {
  const { response, url } = await open(options, address, init)
  try {
    const { text, cutShort } = await readUpTo(response, SIZE_LIMIT)
    return { status: response.status, headers: response.headers, text, cutShort }
  } catch (error) {
    throw noAnswer(url, error)
  }
}

const PICTURES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']

/** Passes a picture on to the screens, so the browser itself never has to visit another site. */
export async function getPicture(options: OutboundOptions, address: string): Promise<Response | null> {
  const { response } = await open(options, address, { headers: { accept: PICTURES.join(', ') } })
  const kind = response.headers.get('content-type')?.split(';')[0]!.trim().toLowerCase() ?? ''
  if (response.status !== 200 || !PICTURES.includes(kind)) {
    await response.body?.cancel()
    return null
  }
  return new Response(response.body, { headers: { 'content-type': kind } })
}

/** Follows redirects and returns the first real answer, not read yet. */
async function open({ fetch, ownHost, sign, staysOnSite }: OutboundOptions, address: string, init: OutboundInit): Promise<{ response: Response; url: URL }> {
  let url = checkAddress(address, ownHost)
  let method = (init.method ?? 'GET').toUpperCase()
  let body = init.body
  const headers = makeHeaders(init.headers)
  const signal = AbortSignal.timeout(TIME_LIMIT_MS)

  for (let hop = 0; ; hop++) {
    let response: Response
    // Copies, so that a sign-in added for this site never travels to the next.
    const signedUrl = new URL(url)
    const signedHeaders = new Headers(headers)
    sign?.(signedUrl, signedHeaders)
    try {
      // Redirects are followed by hand, so that each new address is checked too.
      response = await fetch(signedUrl, { method, headers: signedHeaders, redirect: 'manual', signal, ...(body === undefined ? {} : { body }) })
    } catch (error) {
      throw noAnswer(url, error)
    }

    const next = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || next === null) return { response, url }

    await response.body?.cancel()
    if (hop >= MAX_REDIRECTS) {
      throw new StepError('permanent', `${url.host} keeps sending Lintel on to another address.`)
    }
    const target = checkAddress(new URL(next, url).href, ownHost)
    if (staysOnSite && target.origin !== url.origin) {
      throw new StepError('badData', `${url.host} wants to send Lintel on to ${target.host}. Lintel does not take your sign-in there. Check the address.`)
    }
    if (target.origin !== url.origin) for (const name of [...headers.keys()]) if (!KEPT_ON_NEW_SITE.includes(name)) headers.delete(name)
    if (response.status === 303 || (method === 'POST' && response.status < 303)) {
      method = method === 'HEAD' ? 'HEAD' : 'GET'
      body = undefined
      headers.delete('content-type')
    }
    url = target
  }
}

function makeHeaders(values: Record<string, string> = {}): Headers {
  const headers = new Headers({ 'user-agent': 'Lintel/1.0' })
  for (const [name, value] of Object.entries(values)) {
    try {
      headers.set(name, value)
    } catch {
      throw new StepError('badData', `The header “${name.slice(0, 60)}” contains a character that is not allowed.`)
    }
  }
  return headers
}

function noAnswer(url: URL, error: unknown): StepError {
  const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
  return new StepError(
    'temporary',
    timedOut
      ? `${url.host} did not answer within ${TIME_LIMIT_MS / 1000} seconds.`
      : `The connection to ${url.host} failed before it answered.`,
    { received: 'unknown' },
  )
}

async function readUpTo(response: Response, limit: number): Promise<{ text: string; cutShort: boolean }> {
  if (response.body === null) return { text: '', cutShort: false }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return { text: text + decoder.decode(), cutShort: false }
    if (size + value.byteLength > limit) {
      text += decoder.decode(value.subarray(0, limit - size))
      await reader.cancel()
      return { text, cutShort: true }
    }
    size += value.byteLength
    text += decoder.decode(value, { stream: true })
  }
}

/** Refuses anything that is not a normal public web address. */
export function checkAddress(address: string, ownHost: string | null): URL {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new StepError('badData', `“${address.slice(0, 120)}” is not a complete web address. It must start with https://`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new StepError('badData', 'Only web addresses that start with https:// or http:// are allowed.')
  }
  if (url.username !== '' || url.password !== '') {
    throw new StepError('badData', 'The web address contains a user name or password. Remove it.')
  }
  if (isPrivate(url.hostname)) {
    throw new StepError('permanent', `${url.hostname} is a private address. Lintel only calls public web addresses.`)
  }
  if (ownHost !== null && url.host === ownHost) {
    throw new StepError('permanent', 'This is Lintel’s own address. A workflow that calls Lintel could start itself again and never stop.')
  }
  return url
}

const PRIVATE_NAMES = ['localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'corp', 'private', 'test', 'invalid', 'onion', 'home.arpa']

/** `hostname` comes from URL, which already turns 0x7f.1 or 2130706433 into 127.0.0.1. */
export function isPrivate(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) return isPrivateV6(host.slice(1, -1))
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateV4(host.split('.').map(Number))
  // A public site always has a dot in its name.
  return !host.includes('.') || PRIVATE_NAMES.some((name) => host === name || host.endsWith(`.${name}`))
}

function isPrivateV4([a = 0, b = 0, c = 0]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  )
}

function isPrivateV6(address: string): boolean {
  // Only normal public addresses (2000::/3) are allowed, minus the ranges
  // inside it that carry an IPv4 address (6to4, Teredo) or are for examples.
  const [first = '', second = ''] = address.split(':')
  const start = parseInt(first, 16)
  if (!(start >= 0x2000 && start <= 0x3fff)) return true
  if (start === 0x2002) return true
  return start === 0x2001 && (second === '' || second === '0' || second === 'db8')
}
