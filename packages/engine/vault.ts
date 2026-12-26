import type { JsonObject } from '#shared'

/** Locks and unlocks keys, passwords and tokens. */
export interface Vault {
  /** `owner` ties the result to one record, so it is worthless when copied to another. */
  seal: (owner: string, secrets: JsonObject) => Promise<string>
  /** Throws if it was locked with a different sign-in code, or changed. */
  open: (owner: string, sealed: string) => Promise<JsonObject>
}

/**
 * AES-256-GCM. The key is made from the sign-in code, which only Cloudflare's
 * secret storage holds, so a copy of the database alone reveals nothing.
 */
export function makeVault(code: string | undefined): Vault {
  let key: Promise<CryptoKey> | undefined
  const getKey = () => (key ??= deriveKey(code))
  return {
    async seal(owner, secrets) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode(owner) }, await getKey(), encode(JSON.stringify(secrets)))
      return `v1.${toBase64(iv)}.${toBase64(new Uint8Array(locked))}`
    },
    async open(owner, sealed) {
      const [version, iv = '', locked = ''] = sealed.split('.')
      if (version !== 'v1') throw new Error('Unknown kind of lock')
      const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv), additionalData: encode(owner) }, await getKey(), fromBase64(locked))
      return JSON.parse(new TextDecoder().decode(text)) as JsonObject
    },
  }
}

async function deriveKey(code: string | undefined): Promise<CryptoKey> {
  if (code === undefined || code.trim() === '') throw new Error('Lintel has no sign-in code yet')
  const material = await crypto.subtle.importKey('raw', encode(code.trim()), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encode('lintel connections v1') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function encode(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text)
}

function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))
}
