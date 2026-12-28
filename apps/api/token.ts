/** 256 random bits. Nobody can guess a webhook address. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/** Digits and letters without those that look alike, such as l and 1. There are 32, so each is equally likely. */
const SIGNS = '0123456789abcdefghjkmnpqrstvwxyz'
const LENGTH = 32

/** A sign-in code: 160 random bits, in groups that can also be copied by hand. */
export function newCode(): string {
  const signs = [...crypto.getRandomValues(new Uint8Array(LENGTH))].map((byte) => SIGNS[byte % SIGNS.length])
  return signs.join('').match(/.{4}/g)!.join('-')
}

/**
 * What is stored in place of a code or a link. A long random secret needs no
 * slow password check, because nobody can try them all.
 */
export async function fingerprint(secret: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`lintel secret v1:${secret}`))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The same for a code as somebody typed it, with or without the lines. Null if it can not be one. */
export async function codeFingerprint(given: string): Promise<string | null> {
  if (given.length > 200) return null
  const plain = given
    .toLowerCase()
    .replace(/[\s-]/g, '')
    .replaceAll('o', '0')
    .replace(/[il]/g, '1')
  return plain.length === LENGTH && [...plain].every((sign) => SIGNS.includes(sign)) ? fingerprint(plain) : null
}
