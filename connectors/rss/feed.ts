export interface Entry {
  key: string
  title: string
  link: string
  text: string
  author: string
  published: string | null
}

const LONGEST_TEXT = 5000
/** Of one part of an article, before the codes and tags are taken out. */
const LONGEST_SOURCE = 20_000

// Any website can be read here, also a broken or hostile one. So everything
// goes through the text once from start to end, however strange it is.

/** Reads RSS 2.0, RSS 1.0 and Atom. Null if it is none of them. In the order of the feed, normally the newest first. */
export function readFeed(source: string): { title: string; entries: Entry[] } | null {
  const start = /<(rss|rdf:RDF|feed)[\s>]/i.exec(source.slice(0, 4000))
  if (!start || /<html[\s>]/i.test(source.slice(0, start.index))) return null
  const tag = start[1]!.toLowerCase() === 'feed' ? 'entry' : 'item'
  const entries: Entry[] = []
  let head = source.length
  // If the feed is too long, its last article has no end, and is left out.
  for (let found = inside(source, tag); found; found = inside(source, tag, found.end)) {
    if (entries.length === 0) head = found.start
    entries.push(readEntry(found.text))
  }
  return { title: textOf(source.slice(0, head), 'title'), entries }
}

function readEntry(part: string): Entry {
  const title = textOf(part, 'title')
  const link = linkOf(part)
  const when = Date.parse(textOf(part, 'pubDate') || textOf(part, 'published') || textOf(part, 'dc:date') || textOf(part, 'updated'))
  return {
    key: textOf(part, 'guid') || textOf(part, 'id') || link || title,
    title,
    link,
    text: textOf(part, 'description') || textOf(part, 'summary') || textOf(part, 'content:encoded') || textOf(part, 'content') || textOf(part, 'media:description'),
    author: textOf(part, 'dc:creator') || textOf(inside(part, 'author')?.text ?? '', 'name') || textOf(part, 'author'),
    published: Number.isNaN(when) ? null : new Date(when).toISOString(),
  }
}

/** RSS writes the address between the tags, and Atom as a part of the tag. */
function linkOf(part: string): string {
  const between = textOf(part, 'link')
  if (between !== '') return between
  const links = linkTags(part)
  return attribute(links.find((link) => attribute(link, 'rel') === 'alternate') ?? links.find((link) => attribute(link, 'rel') === '') ?? links[0] ?? '', 'href')
}

const linkTags = (source: string) => source.match(/<link\s[^<>]*>/gi) ?? []

/** What is between the next opening and closing tag of this name. */
function inside(source: string, tag: string, from = 0): { text: string; start: number; end: number } | null {
  for (let start = source.indexOf(`<${tag}`, from); start !== -1; start = source.indexOf(`<${tag}`, start + 1)) {
    if (!/[\s>]/.test(source[start + tag.length + 1] ?? '')) continue
    const open = source.indexOf('>', start)
    if (open === -1) return null
    if (source[open - 1] === '/') continue
    const close = source.indexOf(`</${tag}>`, open)
    return close === -1 ? null : { text: source.slice(open + 1, close), start, end: close + tag.length + 3 }
  }
  return null
}

/** Plain words, without the tags and codes of a web page. */
function textOf(source: string, tag: string): string {
  const found = inside(source, tag)
  if (found === null) return ''
  const page = without(without(decode(unframe(found.text.slice(0, LONGEST_SOURCE))), 'script'), 'style')
  return decode(
    page
      .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/gi, '\n')
      .replace(/<\/?[a-z!][^<>]*(?:>|$)/gi, ''),
  )
    .replace(/[ \t\r\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, LONGEST_TEXT)
}

/** Text in a CDATA frame is meant exactly as it is written. */
function unframe(source: string): string {
  const [first, ...framed] = source.split('<![CDATA[')
  return [
    first,
    ...framed.map((part) => {
      const [words, ...rest] = part.split(']]>')
      return words!.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + rest.join('')
    }),
  ].join('')
}

function without(page: string, tag: string): string {
  let kept = ''
  let from = 0
  for (let found = inside(page, tag); found; found = inside(page, tag, found.end)) {
    kept += page.slice(from, found.start)
    from = found.end
  }
  return kept + page.slice(from)
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' }

function decode(source: string): string {
  return source.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, plain?: string, hex?: string, name?: string) => {
    if (name !== undefined) return Object.hasOwn(NAMED, name) ? NAMED[name]! : all
    const code = plain !== undefined ? Number(plain) : parseInt(hex!, 16)
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  })
}

function attribute(tag: string, name: string): string {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i').exec(tag)
  return decode(found?.[1] ?? found?.[2] ?? found?.[3] ?? '').trim()
}

/** A web page can say where its feed is. */
export function findFeed(page: string, address: string): string | null {
  for (const tag of linkTags(page)) {
    if (!/^application\/(rss|atom)\+xml$/i.test(attribute(tag, 'type')) || !/\balternate\b/i.test(attribute(tag, 'rel'))) continue
    const href = attribute(tag, 'href')
    if (URL.canParse(href, address)) return new URL(href, address).href
  }
  return null
}
