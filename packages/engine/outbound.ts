import { StepError, type OutboundInit, type OutboundResponse } from '#connector-kit'

const TIME_LIMIT_MS = 30_000
/** A large file takes a while. It has to be shorter than the engine waits for a slow step. */
const FILE_TIME_LIMIT_MS = 8 * 60_000
const SIZE_LIMIT = 256 * 1024
/** All pictures of one form are in memory at the same time. */
const FORM_LIMIT = 24 * 1024 * 1024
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
  const { file, form, ...rest } = init
  const body = file ? await passOn(options, file) : form ? await fillForm(options, form) : undefined
  const { response, url } = body === undefined ? await open(options, address, rest) : await open(options, address, { ...rest, body }, FILE_TIME_LIMIT_MS)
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

const FILES = {
  // The kinds that every network takes. Some sites would rather send newer ones.
  picture: { asks: 'image/jpeg, image/png, image/gif', is: 'image/' },
  video: { asks: 'video/*', is: 'video/' },
}

type File = NonNullable<OutboundInit['file']>

/** Asks for the first byte only. The answer says how many there are. */
export async function sizeOf(options: OutboundOptions, file: Omit<File, 'part'>): Promise<number> {
  const response = await openFile(options, { ...file, part: { first: 0, last: 0 } })
  await response.body.cancel()
  const size = Number(/\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1])
  if (!(size > 0)) throw new StepError('badData', `${new URL(file.address).host} does not say how large the ${file.kind} is.`)
  return size
}

/** Opens a file on another site. Without the sign-in, because that belongs to the site it goes to. */
async function openFile({ fetch, ownHost }: OutboundOptions, { address, kind, part }: File): Promise<{ headers: Headers; body: ReadableStream }> {
  const { response, url } = await open({ fetch, ownHost }, address, { headers: { accept: FILES[kind].asks, ...(part && { range: `bytes=${part.first}-${part.last}` }) } }, FILE_TIME_LIMIT_MS).catch((error: unknown) => {
    // The site that should get the file has heard nothing yet.
    throw error instanceof StepError ? new StepError(error.kind, error.message) : error
  })
  const problem = checkFile(response, url, kind, part)
  if (problem || response.body === null) {
    await response.body?.cancel()
    throw problem ?? new StepError('badData', `The ${kind} at ${url.host} is empty.`)
  }
  return { headers: response.headers, body: response.body }
}

/** To pass it on piece by piece. */
async function passOn(options: OutboundOptions, file: File): Promise<ReadableStream> {
  const { headers, body } = await openFile(options, file)
  const size = headers.has('content-encoding') ? 0 : Number(headers.get('content-length'))
  if (!(size > 0)) return body
  // With the size known, the other site notices if a part of it gets lost.
  const { readable, writable } = new FixedLengthStream(size)
  body.pipeTo(writable).catch(() => {})
  return readable
}

const ENDINGS: Record<string, string> = { 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }

/** One picture after the other, so that they never wait for each other. */
async function fillForm(options: OutboundOptions, { fields, pictures }: NonNullable<OutboundInit['form']>): Promise<FormData> {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  let room = FORM_LIMIT
  for (const [i, { name, address }] of pictures.entries()) {
    const { headers, body } = await openFile(options, { address, kind: 'picture' })
    const type = headers.get('content-type')?.split(';')[0]!.trim().toLowerCase() ?? ''
    const bytes = await readBytes(body, room, new URL(address).host)
    room -= bytes.byteLength
    form.append(name, new Blob([bytes], { type: ENDINGS[type] ? type : 'image/jpeg' }), `picture-${i + 1}.${ENDINGS[type] ?? 'jpg'}`)
  }
  return form
}

async function readBytes(body: ReadableStream<Uint8Array>, room: number, host: string): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for await (const part of body) {
      size += part.byteLength
      if (size > room) break
      parts.push(part)
    }
  } catch {
    // The site that should get the picture has heard nothing yet.
    throw new StepError('temporary', `The connection to ${host} broke in the middle of a picture.`)
  }
  if (size > room) throw new StepError('badData', `The pictures are larger than ${FORM_LIMIT / 1024 / 1024} MB together.`)
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.byteLength
  }
  return all
}

function checkFile({ status, headers }: Response, { host }: URL, kind: File['kind'], part: File['part']): StepError | undefined {
  if (status === 429 || status >= 500) return new StepError('temporary', `${host} could not give the ${kind} right now (${status}).`)
  if (part && status === 200) return new StepError('badData', `${host} gives the ${kind} only as a whole, and not in parts.`)
  if (part && status === 206 && !headers.get('content-range')?.startsWith(`bytes ${part.first}-${part.last}/`)) return new StepError('temporary', `${host} gave another part of the ${kind} than Lintel asked for.`)
  if (status !== (part ? 206 : 200)) return new StepError('badData', `The ${kind} is not at ${host} any more (${status}). Links to files often work for only a few days.`)
  const is = headers.get('content-type')?.split(';')[0]!.trim().toLowerCase() ?? ''
  if (!is.startsWith(FILES[kind].is) && is !== 'application/octet-stream') return new StepError('badData', `There is no ${kind} at this address of ${host}, but something else (${is.slice(0, 60) || 'it does not say what'}).`)
  return undefined
}

type AnyInit = Omit<OutboundInit, 'body' | 'file' | 'form'> & { body?: OutboundInit['body'] | ReadableStream | FormData }

/** Follows redirects and returns the first real answer, not read yet. */
async function open({ fetch, ownHost, sign, staysOnSite }: OutboundOptions, address: string, init: AnyInit, limit = TIME_LIMIT_MS): Promise<{ response: Response; url: URL }> {
  let url = checkAddress(address, ownHost)
  let method = (init.method ?? 'GET').toUpperCase()
  let body = init.body
  const headers = makeHeaders(init.headers)
  const signal = AbortSignal.timeout(limit)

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
      throw noAnswer(url, error, limit)
    }

    const next = response.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(response.status) || next === null) return { response, url }

    await response.body?.cancel()
    // A file that is on its way can not be sent a second time.
    if (body instanceof ReadableStream) throw new StepError('permanent', `${url.host} wants the file at another address.`)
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

function noAnswer(url: URL, error: unknown, limit = TIME_LIMIT_MS): StepError {
  const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
  return new StepError(
    'temporary',
    timedOut
      ? `${url.host} did not answer within ${limit / 1000} seconds.`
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
