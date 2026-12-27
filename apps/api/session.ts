const NAME = 'lintel_session'
const DAYS = 30
const LASTS = DAYS * 86_400_000
const MIN_CODE_LENGTH = 32

export type CodeState = 'ready' | 'missing' | 'too short'

/**
 * The sign-in code must be long and random. That makes guessing it hopeless, so
 * it needs no slow password check, which the free plan has no time for.
 */
export function codeState(code: string | undefined): CodeState {
  if (code === undefined || code.trim() === '') return 'missing'
  return code.trim().length < MIN_CODE_LENGTH ? 'too short' : 'ready'
}

export async function isRightCode(given: string, code: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given.trim()), digest(code.trim())])
  return crypto.subtle.timingSafeEqual(a, b)
}

/** The cookie proves who you are and when you signed in. Changing the sign-in code ends every session. */
export async function sessionCookie(userId: string, code: string, now: number): Promise<string> {
  const ends = now + LASTS
  const claim = `${userId}.${ends}`
  const proof = toHex(await crypto.subtle.sign('HMAC', await signingKey(code), encode(claim)))
  return `${NAME}=${claim}.${proof}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DAYS * 86_400}`
}

export const clearedCookie = `${NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`

export interface Session {
  userId: string
  /** When this person signed in. */
  began: number
}

export async function readSession(cookies: string | null | undefined, code: string, now: number): Promise<Session | null> {
  const value = (cookies ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${NAME}=`))
    ?.slice(NAME.length + 1)
  const [userId, ends, proof, ...rest] = (value ?? '').split('.')
  if (!userId || !ends || !proof || rest.length > 0 || !/^[0-9a-f]{64}$/.test(proof)) return null
  const good = await crypto.subtle.verify('HMAC', await signingKey(code), fromHex(proof), encode(`${userId}.${ends}`))
  return good && Number(ends) > now ? { userId, began: Number(ends) - LASTS } : null
}

/** False for a session that was ended from another device, for example because a phone was lost. */
export async function stillCounts(db: D1Database, { userId, began }: Session): Promise<boolean> {
  const from = await db.prepare('SELECT sessions_from FROM users WHERE id = ?').bind(userId).first<number>('sessions_from')
  return from !== null && began >= from
}

async function signingKey(code: string): Promise<CryptoKey> {
  const material = await digest(`lintel session v1:${code.trim()}`)
  return crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

function digest(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest('SHA-256', encode(text))
}

function encode(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text)
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(hex.match(/../g)!.map((pair) => parseInt(pair, 16)))
}
