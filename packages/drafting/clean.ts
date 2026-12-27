import type { Action, Trigger } from '#connector-kit'
import { isShown, startValues, type Field, type Json, type JsonObject } from '#shared'
import { isGroup } from './boxes.ts'
import { namedIn, plainWords } from './parts.ts'

export interface Around {
  wish: string
  timeZone: string
  /** An example of all data that can be used here, by step, the closest step last. */
  known: JsonObject
  /** The steps for which the AI made up the names of the data itself. It mixes those up most often. */
  named?: Set<string>
  /** What people call the app of this step. */
  callThisApp?: string[]
}

export interface Cleaned {
  input: JsonObject
  /** Boxes from which something was taken out, because there is no such data. */
  unsure: string[]
}

/**
 * Turns what the AI said into boxes that the editor could also have made. What
 * does not fit is left out: choices that do not exist, data that nothing gives,
 * and addresses that the person never wrote.
 */
export function cleanBoxes(part: Trigger | Action, said: JsonObject, around: Around): Cleaned {
  const unsure = new Set<string>()
  const examples = examplesIn(around)
  /** The list that is being read, because the name of a box in it says little on its own. */
  let list: string | null = null
  const input = cleanAll(part.fields, said)
  // The connector knows best whether a value makes sense. One that does not is taken out again.
  const usual = startValues(part.fields, around.timeZone)
  for (const { key } of part.fields) {
    if (input[key] === usual[key] || !part.problems) continue
    const { [key]: _, ...others } = input
    const without = key in usual ? { ...others, [key]: usual[key]! } : others
    if (part.problems(without).length < part.problems(input).length) Object.assign(input, { [key]: usual[key] ?? '' })
  }
  return { input, unsure: [...unsure] }

  function cleanAll(fields: Field[], from: JsonObject): JsonObject {
    const values = startValues(fields, around.timeZone)
    const sure = new Set<string>()
    for (const { key, showIf, options } of fields) {
      if (showIf?.is.length !== 1 || !Object.hasOwn(from, key) || isEmpty(from[key])) continue
      // A weekday was given, but not that it is once a week.
      if (!Object.hasOwn(from, showIf.field)) values[showIf.field] = showIf.is[0]!
      // It says "every day" and also a weekday. If the wish names exactly one, then that is what counts.
      const named = options?.filter(({ label }) => namedIn(around.wish, [label, `${label}s`]).length > 0) ?? []
      if (named.length !== 1) continue
      Object.assign(values, { [showIf.field]: showIf.is[0]!, [key]: named[0]!.value })
      sure.add(showIf.field).add(key)
    }
    for (const field of fields) {
      if (sure.has(field.key) || !Object.hasOwn(from, field.key) || !isShown(field, fields, values)) continue
      const value = clean(field, from[field.key]!)
      if (value !== undefined) values[field.key] = value
    }
    return values
  }

  /** In a rule, the AI often mixes up what is compared and what it is compared with. Only the first one has to be data. */
  function rightWayRound(fields: Field[], row: JsonObject): JsonObject {
    const data = fields.find(({ needsData }) => needsData)
    const other = data && fields.find((field) => field !== data && field.type === data.type)
    if (!other || isEmpty(row[data.key]) || isData(row[data.key]!) || !(isEmpty(row[other.key]) || isData(row[other.key]!))) return row
    if (isEmpty(row[other.key])) unsure.add(list!)
    return { ...row, [data.key]: row[other.key] ?? '', [other.key]: row[data.key]! }
  }

  function isData(value: Json): boolean {
    const paths = String(value).match(/\{\{[^{}]*\}\}/g)
    return paths ? paths.some((path) => findPath(path.slice(2, -2)) !== null) : (findPath(String(value)) ?? nearest(String(value))) !== null
  }

  /** Undefined means: better keep the usual value. */
  function clean(field: Field, value: Json): Json | undefined {
    if (value === null) return undefined
    switch (field.type) {
      case 'id':
      case 'secret':
      case 'timeZone':
      case 'workflow':
        return undefined
      case 'yesNo':
        return value === true || value === 'true' || (value === false || value === 'false' ? false : undefined)
      case 'dropdown': {
        const wanted = String(value).trim().toLowerCase()
        return field.options?.find((option) => option.value.toLowerCase() === wanted || option.label.toLowerCase() === wanted)?.value
      }
      case 'list': {
        const rows = (Array.isArray(value) ? value : []).filter(isGroup)
        const outer = list
        list = field.label
        const cleaned = rows.map((row) => cleanAll(field.fields ?? [], rightWayRound(field.fields ?? [], row))).filter((row) => (field.fields ?? []).some(({ key, type }) => type !== 'id' && type !== 'dropdown' && !isEmpty(row[key])))
        list = outer
        return cleaned.length === 0 ? undefined : cleaned
      }
      case 'handOver': {
        if (!field.live) return undefined
        const rows = Array.isArray(value) ? value.filter(isGroup).map((row): [string, Json] => [String(row['name'] ?? '').trim(), row['value'] ?? '']) : isGroup(value) ? Object.entries(value) : []
        return Object.fromEntries(rows.map(([name, inner]): [string, Json] => [name, cleanText(field, inner)]).filter(([name, inner]) => name !== '' && inner !== ''))
      }
      case 'time':
        return readTime(String(value))
      case 'number': {
        const words = cleanText(field, value)
        if (words === '' || words.includes('{{')) return words || undefined
        // A limit that nobody asked for would only be in the way.
        const isMadeUp = !field.required && !new RegExp(`(?<!\\d)${Number(words)}(?!\\d)`).test(around.wish.replace(/(?<=\d)[.,](?=\d{3})/g, ''))
        return Number.isFinite(Number(words)) && !isMadeUp ? Number(words) : undefined
      }
      case 'json': {
        const words = cleanText(field, value)
        try {
          return (JSON.parse(words), words)
        } catch {
          return undefined
        }
      }
      case 'url': {
        const words = cleanText(field, value)
        return /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(words) ? `https://${words}` : words
      }
      case 'pictures': {
        const words = cleanText(field, value)
        return /^\s*(\{\{[^{}]+\}\}|https?:\/\/\S+)(\s+(\{\{[^{}]+\}\}|https?:\/\/\S+))*\s*$/.test(words) ? words : undefined
      }
      default:
        return cleanText(field, value)
    }
  }

  function cleanText(field: Field, value: Json): string {
    if (value === '...' || value === '…') return ''
    // It just repeated what the person asked for. That is no text for anybody, but an AI step can still understand it.
    if (typeof value === 'string' && !('reads' in part) && isOrder(value, around)) return ''
    let words = Array.isArray(value) ? value.filter((one) => typeof one !== 'object').join(field.type === 'longText' ? '\n' : ', ') : typeof value === 'object' ? '' : String(value)
    // Sometimes braces are missing.
    words = words.replace(/(?<!\{)\{\s*((?:trigger|step\d+)\.[^{}]+?)\s*\}(?!\})/g, '{{$1}}').trim()
    if (/^(?:trigger|step\d+)(\.[\w-]+|\[\d+\])+$/.test(words)) words = `{{${words}}}`
    // It copied an example of the data, and not the name of the data.
    if (!field.typed) for (const [example, path] of examples) words = words.replaceAll(example, () => `{{${path}}}`)
    if (field.mayTurnOutEmpty && words !== '' && !words.includes('{{')) {
      // Only the name of the data.
      const there = nearest(words)
      if (there || field.needsData) words = `{{${there?.join('.') ?? words}}}`
    }
    words = words.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, path: string) => {
      const found = field.typed ? null : (findPath(path) ?? allOf(path, field))
      if (found === null) unsure.add(list ?? field.label)
      return found === null ? '' : [found].flat().map((one) => `{{${one}}}`).join('\n\n')
    })
    let invented = false
    for (const address of addressesIn(words, field.type === 'url')) {
      const said = asSaid(address, around.wish)
      invented ||= said === null
      words = words.replaceAll(address, () => said ?? '')
    }
    return invented && field.type !== 'longText' && field.type !== 'json' ? '' : words.trim()
  }

  /** The right step, but a name that it does not have: then everything is meant that was written there. */
  function allOf(path: string, field: Field): string[] | null {
    const source = path.split(/[.[]/)[0]!.trim()
    const data = around.named?.has(source) ? around.known[source] : undefined
    const names = isGroup(data) ? Object.keys(data) : []
    return names.length === 1 || (names.length > 1 && field.type === 'longText') ? names.map((name) => `${source}.${name}`) : null
  }

  /** The AI sometimes names the wrong step, or writes a name a little differently. */
  function findPath(path: string): string | null {
    const [source = '', ...rest] = path.replace(/\[(\d+)\]/g, '.$1').split('.').map((name) => name.trim())
    if (Object.hasOwn(around.known, source)) {
      const own = follow(around.known[source]!, rest)
      if (own) return [source, ...own].join('.')
    }
    return rest.length === 0 ? null : (nearest(rest.join('.'))?.join('.') ?? null)
  }

  /** The closest step above that has data with this name. */
  function nearest(name: string): string[] | null {
    for (const source of Object.keys(around.known).reverse()) {
      const there = follow(around.known[source]!, name.split('.'), { exactly: true })
      if (there) return [source, ...there]
    }
    return null
  }
}

/** Long enough that nobody writes it by chance. */
const LONG = 10

/** The examples that the AI was shown for the start, and where each one is from. Those of a step are often ordinary sentences, which can also be meant. */
function examplesIn({ known, wish }: Around): [string, string][] {
  const found = new Map<string, string>()
  const look = (value: Json, path: string) => {
    if (typeof value === 'string') {
      // Of a time, it often takes only the day.
      const day = /^(\d{4}-\d\d-\d\d)T/.exec(value)?.[1]
      for (const example of day === undefined ? [value] : [value, day]) if (example.length >= LONG && !wish.includes(example)) found.set(example, path)
    } else if (isGroup(value)) for (const [name, inner] of Object.entries(value)) look(inner, `${path}.${name}`)
  }
  if (known['trigger'] !== undefined) look(known['trigger'], 'trigger')
  return [...found].sort(([a], [b]) => b.length - a.length)
}

/** Follows the names into an example. Null if that leads nowhere. */
function follow(value: Json, names: string[], { exactly = false } = {}): string[] | null {
  const path: string[] = []
  let at = value
  for (const [i, name] of names.entries()) {
    if (Array.isArray(at)) {
      // "pictures.url" can only mean the first one.
      if (!/^\d+$/.test(name)) path.push('0')
      const inner: Json | undefined = /^\d+$/.test(name) ? (at[Number(name)] ?? at[0]) : at[0]
      if (inner === undefined) return null
      if (/^\d+$/.test(name)) {
        path.push(name)
        at = inner
        continue
      }
      at = inner
    }
    if (!isGroup(at)) return null
    const found = Object.hasOwn(at, name) ? name : Object.keys(at).find((key) => key.toLowerCase() === name.toLowerCase())
    if (found === undefined) {
      // The columns of a sheet, or what another app sends, can have any name. The first level is always the same.
      return i > 0 && !exactly ? [...path, ...names.slice(i)] : null
    }
    path.push(found)
    at = at[found]!
  }
  return path
}

/** Web and email addresses that stand in a text. */
function addressesIn(words: string, bare: boolean): string[] {
  const plain = words.replace(/\{\{[^{}]*\}\}/g, ' ')
  const found = plain.match(/https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|[\w.%+-]+@[\w-]+(\.[\w-]+)+/gi) ?? []
  return bare && found.length === 0 && plain.trim() !== '' ? [plain.trim()] : found
}

/** An address that the person wrote. If only the end of it is made up, it becomes the one that they wrote. Null if there is none. */
function asSaid(address: string, wish: string): string | null {
  const plain = (words: string) => words.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/.,;:!?)]+$/, '')
  if (plain(address) !== '' && wish.toLowerCase().includes(plain(address))) return address
  if (address.includes('@')) return null
  const [host] = plain(address).split(/[/?#]/)
  return wish.match(/(https?:\/\/)?[\w-]+(\.[\w-]+)+[^\s<>"',;)]*/gi)?.find((said) => plain(said).split(/[/?#]/)[0] === host) ?? null
}

/** All of the wish, or a part of it that also names the app, such as "post the text on LinkedIn". What stands in quotes, or after a colon, is really meant as a text. */
function isOrder(value: string, { wish, callThisApp = [] }: Around): boolean {
  const words = plainWords(value)
  if (words === plainWords(wish)) return true
  const at = wish.toLowerCase().indexOf(value.trim().toLowerCase())
  return at > 0 && !/["'“”„«»:]\s*$/.test(wish.slice(0, at)) && callThisApp.some((name) => ` ${words} `.includes(` ${plainWords(name)} `))
}

/** Reads times such as "9:00", "17.30" and "5 pm". */
function readTime(words: string): string | undefined {
  const [, hour, minute = '00', half] = /^\s*(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?m?\.?\s*$/i.exec(words) ?? []
  if (hour === undefined) return undefined
  const real = half ? (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0) : Number(hour)
  return real < 24 && Number(minute) < 60 ? `${String(real).padStart(2, '0')}:${minute}` : undefined
}

function isEmpty(value: Json | undefined): boolean {
  return value === undefined || value === null || value === ''
}
