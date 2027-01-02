import { pictures, pieces, readDate, StepError, text, type Request } from '#connector-kit'
import type { Choice, Json, JsonObject, Picture } from '#shared'
import { call, wordsOf } from './api.ts'

/** Notion takes at most this many characters in one piece of text, and this many pieces. */
const MOST = { characters: 2000, pieces: 100, optionsShown: 5 }

export interface Column {
  /** A name that later steps can point at. */
  name: string
  /** Its name in Notion. */
  real: string
  type: string
  options: string[]
}

/** The kinds of columns that can be filled in, each with what goes into it. */
const TAKES: Record<string, string> = {
  title: '',
  rich_text: '',
  number: 'a number',
  select: '',
  multi_select: '',
  status: '',
  date: 'a date',
  checkbox: 'yes or no',
  url: 'a web address',
  email: 'an email address',
  phone_number: 'a phone number',
  files: 'pictures',
}

export async function readColumns(request: Request, database: string): Promise<Column[]> {
  if (database === '') throw new StepError('badData', 'Choose the database first.')
  const { properties } = await call(request, 'GET', `data_sources/${encodeURIComponent(database)}`)
  const all = (properties ?? {}) as Record<string, JsonObject>
  const columns = [...nameThem(Object.keys(all))].map(([real, name]): Column => {
    const type = text(all[real]!, 'type')
    const options = (all[real]![type] as JsonObject | undefined)?.['options']
    return { name, real, type, options: Array.isArray(options) ? options.map((option) => text(option as JsonObject, 'name')) : [] }
  })
  return columns.toSorted((a, b) => Number(b.type === 'title') - Number(a.type === 'title'))
}

/** From the names in Notion to names that later steps can point at. In the order of the alphabet, so that the same column always gets the same one. */
export function nameThem(given: string[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const real of given.toSorted()) {
    // A point or a bracket would confuse the way that later steps point at data.
    const plain = real.replace(/[.[\]{}\s]+/g, ' ').trim() || 'Without a name'
    let name = plain
    for (let n = 2; [...names.values()].includes(name); n++) name = `${plain} (${n})`
    names.set(real, name)
  }
  return names
}

/** The columns that can be filled in, with a word about what each one takes. */
export function toFillIn(columns: Column[]): Choice[] {
  return columns
    .filter(({ type }) => type in TAKES)
    .map(({ name, type, options }) => {
      const shown = options.slice(0, MOST.optionsShown).join(', ') + (options.length > MOST.optionsShown ? ' and more' : '')
      const takes = shown === '' ? TAKES[type] : type === 'multi_select' ? `one or several: ${shown}` : `one of: ${shown}`
      return { value: name, label: takes ? `${name} (${takes})` : name }
    })
}

/** From the boxes to what Notion wants to have. `keep` puts pictures into Notion and gives their new IDs. */
export async function toProperties(columns: Column[], cells: JsonObject, keep: (some: Picture[]) => Promise<string[]>): Promise<JsonObject> {
  const given: JsonObject = {}
  for (const [name, value] of Object.entries(cells)) {
    if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) continue
    const column = columns.find((one) => one.name === name)
    if (!column) throw new StepError('permanent', `The database has no column “${name}” any more. It now has: ${columns.map((one) => one.name).join(', ').slice(0, 300)}.`)
    given[column.real] = column.type === 'files' ? { files: (await keep(pictures(cells, name))).map((id, i) => ({ name: `Picture ${i + 1}`, type: 'file_upload', file_upload: { id } })) } : toProperty(column, value)
  }
  return given
}

const YES = ['yes', 'true', '1', 'on']
const NO = ['no', 'false', '0', 'off']

function toProperty({ name, type, options }: Column, value: Json): JsonObject {
  const said = (Array.isArray(value) ? value.map(String).join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value)).trim()
  const wrong = (takes: string) => new StepError('badData', `The column “${name}” takes ${takes}, and this is “${said.slice(0, 100)}”.`)
  const known = (option: string) => options.find((one) => one.toLowerCase() === option.toLowerCase()) ?? option
  switch (type) {
    case 'title':
    case 'rich_text':
      return { [type]: richText(said) }
    case 'number': {
      if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(said)) throw wrong('a number, such as 12.5')
      return { number: Number(said) }
    }
    case 'select':
      return { select: { name: known(said) } }
    case 'status': {
      // Notion makes no new ones by itself.
      if (!options.includes(known(said))) throw wrong(`one of these: ${options.join(', ')}`)
      return { status: { name: known(said) } }
    }
    case 'multi_select': {
      const names = (Array.isArray(value) ? value.map(String) : said.split(/[,\n]/)).map((option) => known(option.trim())).filter(Boolean)
      return { multi_select: [...new Set(names)].map((option) => ({ name: option })) }
    }
    case 'date': {
      const date = readDate(said, 'UTC')
      if (!date) throw wrong('a date, such as 2027-01-31')
      if (!date.hasTime) return { date: { start: new Date(date.at).toISOString().slice(0, 10) } }
      // Without a time zone in it, nobody knows which moment is meant.
      if (readDate(said, 'Asia/Tokyo')!.at !== date.at) throw wrong('a date alone, or one with a time and its time zone, such as 2027-01-31T09:00+05:30')
      return { date: { start: new Date(date.at).toISOString() } }
    }
    case 'checkbox': {
      const answer = said.toLowerCase()
      if (!YES.includes(answer) && !NO.includes(answer)) throw wrong('yes or no')
      return { checkbox: YES.includes(answer) }
    }
    case 'url':
    case 'email':
    case 'phone_number':
      return { [type]: said }
    default:
      throw new StepError('permanent', `Notion fills in the column “${name}” by itself, so Lintel can not write into it.`)
  }
}

export function richText(words: string): Json[] {
  const parts = pieces(words, MOST.characters)
  if (parts.length > MOST.pieces) throw new StepError('badData', `The text has ${words.length} characters. Notion takes at most ${MOST.characters * MOST.pieces} in one place.`)
  return parts.map((content) => ({ type: 'text', text: { content } }))
}

/** What is in each column of a page, as text, a number, yes or no, or pictures. */
export function readCells(properties: JsonObject): JsonObject {
  const all = properties as Record<string, JsonObject>
  const names = nameThem(Object.keys(all))
  return Object.fromEntries(Object.entries(all).flatMap(([real, property]) => {
    const cell = readCell(property)
    return cell === undefined ? [] : [[names.get(real)!, cell]]
  }))
}

const named = (value: Json | undefined): string => (typeof value === 'object' && value !== null && !Array.isArray(value) ? text(value, 'name') : '')
const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as JsonObject[]) : [])

/** Undefined for what can not be said in a few words, such as a relation to another database. */
function readCell(property: JsonObject): Json | undefined {
  const type = text(property, 'type')
  const value = property[type]
  switch (type) {
    case 'title':
    case 'rich_text':
      return wordsOf(value)
    case 'select':
    case 'status':
    case 'created_by':
    case 'last_edited_by':
      return named(value)
    case 'multi_select':
    case 'people':
      return list(value).map(named).filter(Boolean).join(', ')
    case 'date':
      return value ? text(value as JsonObject, 'start') : ''
    case 'files':
      return list(value).map((file) => ({ url: addressOf(file), alt: '' })).filter(({ url }) => url !== '')
    case 'unique_id': {
      const { prefix, number } = (value ?? {}) as JsonObject
      return [prefix, number].filter((part) => part !== null && part !== undefined).join('-')
    }
    case 'formula':
    case 'rollup': {
      const kind = value ? text(value as JsonObject, 'type') : ''
      return ['string', 'number', 'boolean', 'date'].includes(kind) ? readCell({ type: kind, [kind]: (value as JsonObject)[kind]! }) : undefined
    }
    case 'number':
    case 'string':
    case 'boolean':
    case 'checkbox':
    case 'url':
    case 'email':
    case 'phone_number':
    case 'created_time':
    case 'last_edited_time':
      return value ?? ''
    default:
      return undefined
  }
}

/** Where a file is. Those that Notion keeps get a new address every hour. */
export function addressOf(file: JsonObject): string {
  const where = file[text(file, 'type')]
  return typeof where === 'object' && where !== null && !Array.isArray(where) ? text(where, 'url') : ''
}
