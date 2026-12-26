import { checkAddress, request, type EngineDeps } from '#engine'

/**
 * Messages to a phone or a computer, in the way that browsers have built in
 * (RFC 8030, 8291 and 8292). They need no account and cost nothing. The company
 * that brings them there, such as Apple or Google, can not read them.
 */

export interface Device {
  /** Where the browser takes messages, given by the browser itself. */
  endpoint: string
  /** The public key of the browser, and a secret that only it and Lintel know. */
  p256dh: string
  auth: string
}

interface PushKey {
  publicKey: string
  jwk: JsonWebKey
}

/** What a device can still show if it was off for a day. */
const KEPT_FOR_SECONDS = 24 * 60 * 60
const RECORD_SIZE = 4096
const P256 = { name: 'ECDH', namedCurve: 'P-256' }
const VAULT_OWNER = 'push'

/** The key that proves that a message comes from this Lintel. Made once, and saved encrypted. */
export async function pushKey(deps: EngineDeps): Promise<PushKey> {
  const { db, vault } = deps
  const read = () => db.prepare(`SELECT value FROM settings WHERE key = 'push_key'`).first<string>('value')
  const saved = await read()
  if (saved !== null) {
    try {
      return (await vault.open(VAULT_OWNER, saved)) as unknown as PushKey
    } catch {
      // The sign-in code was changed, so this key and all devices are lost.
      await db.batch([db.prepare(`DELETE FROM settings WHERE key = 'push_key' AND value = ?`).bind(saved), db.prepare('DELETE FROM devices')])
    }
  }
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const fresh: PushKey = {
    publicKey: toBase64Url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
    jwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey,
  }
  await db.prepare(`INSERT INTO settings (key, value) VALUES ('push_key', ?) ON CONFLICT (key) DO NOTHING`).bind(await vault.seal(VAULT_OWNER, { ...fresh, jwk: { ...fresh.jwk } } as never)).run()
  // Someone else may have been faster.
  return (await vault.open(VAULT_OWNER, (await read())!)) as unknown as PushKey
}

/** Throws a StepError if this can not be a device of yours. */
export function checkDevice({ endpoint, p256dh, auth }: Device, ownHost: string | null): boolean {
  return checkAddress(endpoint, ownHost).protocol === 'https:' && fromBase64Url(p256dh)?.length === 65 && fromBase64Url(auth)?.length === 16
}

/**
 * Gives "gone" if the device takes no more messages from Lintel. Throws a
 * StepError if there was no answer.
 */
export async function push(deps: EngineDeps, key: PushKey, ownHost: string | null, device: Device, message: object): Promise<'sent' | 'gone' | 'refused' | 'later'> {
  const body = await encrypt(new TextEncoder().encode(JSON.stringify(message)), device)
  const response = await request({ fetch: deps.fetch, ownHost, staysOnSite: true }, device.endpoint, {
    method: 'POST',
    headers: {
      authorization: await proof(key, new URL(device.endpoint).origin, ownHost, deps.now()),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(KEPT_FOR_SECONDS),
      urgency: 'high',
    },
    body,
  })
  if (response.status >= 200 && response.status < 300) return 'sent'
  if (response.status === 404 || response.status === 410) return 'gone'
  console.error(JSON.stringify({ message: 'A device could not be reached', site: new URL(device.endpoint).host, status: response.status, said: response.text.slice(0, 200) }))
  return response.status === 429 || response.status >= 500 ? 'later' : 'refused'
}

/** A signed note that says who sends this, and to whom. Valid for half a day. */
async function proof({ publicKey, jwk }: PushKey, audience: string, ownHost: string | null, now: number): Promise<string> {
  const part = (value: object) => toBase64Url(new TextEncoder().encode(JSON.stringify(value)))
  const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: `https://${ownHost ?? 'example.com'}` })}`
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(claim))
  return `vapid t=${claim}.${toBase64Url(signature)}, k=${publicKey}`
}

/** `fixed` is only for a test with the example in the standard. */
export async function encrypt(text: Uint8Array<ArrayBuffer>, device: Pick<Device, 'p256dh' | 'auth'>, fixed?: { pair: CryptoKeyPair; salt: Uint8Array<ArrayBuffer> }): Promise<Uint8Array<ArrayBuffer>> {
  const theirs = fromBase64Url(device.p256dh)!
  const pair = fixed?.pair ?? ((await crypto.subtle.generateKey(P256, true, ['deriveBits'])) as CryptoKeyPair)
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const mine = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, P256, false, []) } as never, pair.privateKey, 256)

  const secret = await derive(shared, fromBase64Url(device.auth)!, join(words('WebPush: info\0'), theirs, mine), 32)
  const key = await crypto.subtle.importKey('raw', await derive(secret, salt, words('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await derive(secret, salt, words('Content-Encoding: nonce\0'), 12)
  // The 2 says that this is the last part.
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text, new Uint8Array([2])))

  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, RECORD_SIZE)
  return join(salt, size, new Uint8Array([mine.length]), mine, new Uint8Array(locked))
}

async function derive(secret: ArrayBuffer, salt: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number): Promise<ArrayBuffer> {
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, material, bytes * 8)
}

function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

const words = (text: string) => new TextEncoder().encode(text)

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (letter) => letter.charCodeAt(0))
  } catch {
    return null
  }
}
