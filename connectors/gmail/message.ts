import type { Json } from '#shared'

const LINE = 76
/** As many as fit into one line together with "Subject: " and the frame of an encoded word. */
const BYTES_PER_WORD = 39

/** Reads a list, or text such as "a@example.com, Studio <b@example.com>". */
export function readAddresses(value: Json): string[] {
  const parts = Array.isArray(value) ? value.flatMap(readAddresses) : typeof value === 'string' ? value.split(/[,;\n]/) : []
  return [...new Set(parts.map((part) => (/<([^<>]*)>\s*$/.exec(part)?.[1] ?? part).trim()).filter((part) => part !== ''))]
}

/** An email as the internet standard wants it (RFC 2822), in the form that Gmail takes. */
export function makeMessage(from: string, to: string[], subject: string, words: string): string {
  const lines = [
    `From: ${from}`,
    `To: ${to.join(',\r\n ')}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...(toBase64(new TextEncoder().encode(words.replace(/\r?\n/g, '\r\n'))).match(new RegExp(`.{1,${LINE}}`, 'g')) ?? []),
  ]
  // Only plain letters are left by now.
  return btoa(lines.join('\r\n')).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

/** A line break in a subject could add headers of its own, so there are none. */
function encodeHeader(value: string): string {
  const plain = value.replace(/[\r\n\t\0]+/g, ' ').trim()
  const words: string[] = []
  let part: number[] = []
  // Letters such as ä or emoji take several bytes, which have to stay together.
  for (const letter of plain) {
    const bytes = new TextEncoder().encode(letter)
    if (part.length + bytes.length > BYTES_PER_WORD) (words.push(toBase64(new Uint8Array(part))), (part = []))
    part.push(...bytes)
  }
  words.push(toBase64(new Uint8Array(part)))
  return words.map((word) => `=?UTF-8?B?${word}?=`).join('\r\n ')
}

function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}
