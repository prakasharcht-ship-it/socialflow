/**
 * Who may ask to work in Lintel, and where an answer may go. The answer is what
 * counts: whoever gets it can come in. So it goes only to the companies in this
 * list, or to a program on the device where you said yes.
 */

/** Each company with its web sites. An app proves with a file on one of them that it is theirs. */
const KNOWN_SITES = [['claude.ai', 'claude.com'], ['chatgpt.com']]
/** Code editors that are opened with an address of their own instead of a web address. */
const EDITORS = ['cursor:', 'vscode:', 'vscode-insiders:', 'windsurf:']
const THIS_DEVICE = ['localhost', '127.0.0.1', '[::1]']

const LONGEST_NAME = 60
const MOST_ADDRESSES = 5
const LONGEST_ADDRESS = 200
/** Cloudflare saves it next to each sign-in, and there is room for about a thousand signs. */
const LONGEST_ID = 700
const PROGRAM = 'program.'

/** A program that introduced itself. Nobody checked its name. */
export interface Program {
  name: string
  /** Where its answers go. */
  back: string[]
}

function read(address: unknown): URL | null {
  if (typeof address !== 'string' || !URL.canParse(address)) return null
  const url = new URL(address)
  return url.username === '' && url.password === '' && !address.includes('#') ? url : null
}

const companyAt = (address: unknown): string[] | undefined => {
  const url = read(address)
  return url?.protocol === 'https:' ? KNOWN_SITES.find((sites) => sites.includes(url.host)) : undefined
}

export const isKnown = (address: unknown): boolean => companyAt(address) !== undefined

/** A program that waits for the answer on the device in front of you. */
export function isOnThisDevice(address: unknown): boolean {
  const url = read(address)
  return url !== null && ((url.protocol === 'http:' && THIS_DEVICE.includes(url.hostname)) || EDITORS.includes(url.protocol))
}

/** An app names itself with the address of its proof, or with what it got when it introduced itself. */
export function mayAsk(client: unknown, back: unknown): boolean {
  if (programOf(client)) return isOnThisDevice(back) || isKnown(back)
  // Any maker may have a proof, as long as the answer stays on this device.
  if (isOnThisDevice(back)) return read(client)?.protocol === 'https:' && String(client).length <= LONGEST_ID
  return isKnown(client) && companyAt(client) === companyAt(back)
}

/**
 * Many programs have no proof on a web site. They introduce themselves first, and get
 * a name that says everything about them. So Lintel stores nothing for them, and nobody
 * can fill it up with programs that do not exist.
 */
export function introduce(said: unknown): { id: string; program: Program } | null {
  const { client_name: name, redirect_uris: addresses } = (typeof said === 'object' && said !== null ? said : {}) as Record<string, unknown>
  const program = tidy(name, addresses)
  return program && { id: idOf(program), program }
}

const idOf = ({ name, back }: Program): string => PROGRAM + toText(JSON.stringify([name, ...back]))

/** Reads the name again, and checks it as if it came for the first time. */
export function programOf(client: unknown): Program | null {
  if (typeof client !== 'string' || !client.startsWith(PROGRAM)) return null
  try {
    const [name, ...addresses] = JSON.parse(fromText(client.slice(PROGRAM.length))) as unknown[]
    const program = tidy(name, addresses)
    return program !== null && program.name === name && program.back.length === addresses.length ? program : null
  } catch {
    return null
  }
}

/** Keeps only the addresses where an answer may go. Null if there is none. */
function tidy(name: unknown, addresses: unknown): Program | null {
  const back = (Array.isArray(addresses) ? (addresses as unknown[]) : []).filter((address): address is string => typeof address === 'string' && address.length <= LONGEST_ADDRESS && (isOnThisDevice(address) || isKnown(address)))
  if (back.length === 0) return null
  const program = { name: tidyName(name) || 'A program', back: back.slice(0, MOST_ADDRESSES) }
  while (idOf(program).length > LONGEST_ID) program.back.pop()
  return program
}

/** Signs that nobody sees could make one name look like another. */
export const tidyName = (name: unknown): string =>
  typeof name === 'string'
    ? name.replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim().slice(0, LONGEST_NAME).trim()
    : ''

const toText = (words: string): string =>
  btoa(String.fromCharCode(...new TextEncoder().encode(words)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

const fromText = (text: string): string => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (sign) => sign.charCodeAt(0)))
