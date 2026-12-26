import { isShown, lookUp, type Field, type Json, type JsonObject } from '#shared'

const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g
const ONLY_A_TOKEN = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/

export interface Filled {
  input: JsonObject
  /** Required boxes that ended up empty. */
  missing: string[]
  /** Places where the data that was asked for did not exist. */
  notes: string[]
}

/**
 * Puts data from earlier steps into the boxes of a step.
 * `data` holds the trigger under "trigger" and each step under its own key.
 */
export function fill(fields: Field[], saved: JsonObject, data: JsonObject): Filled {
  const missing: string[] = []
  const notes = new Set<string>()
  const input = fillFields(fields, saved, '')
  return { input, missing, notes: [...notes] }

  function fillFields(list: Field[], from: JsonObject, where: string): JsonObject {
    const result: JsonObject = {}
    for (const field of list) {
      if (!isShown(field, list, from)) continue
      const value = fillField(field, from[field.key] ?? field.default ?? null, where)
      if (field.required && isEmpty(value)) missing.push(where + field.label)
      result[field.key] = value
    }
    return result
  }

  function fillField(field: Field, value: Json, where: string): Json {
    if (field.type === 'list') {
      return asRows(value).map((row, i) => fillFields(field.fields ?? [], row, `${where}${field.label} ${i + 1}: `))
    }
    if (field.type === 'json') return fillDeep(parseJson(value))
    if (field.type === 'yesNo') return value === true || value === 'true'
    if (field.type === 'id' || field.type === 'workflow') return value
    // Its boxes are not known here, and all of them hold text.
    if (field.type === 'handOver') return isGroup(value) ? Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, typeof inner === 'string' ? fillText(inner) : inner])) : {}
    if (typeof value !== 'string') return value
    if (field.type === 'url') return fillAddress(value)
    if (field.type === 'number') {
      const filled = fillText(value)
      const number = typeof filled === 'string' && filled.trim() !== '' ? Number(filled) : filled
      return typeof number === 'number' && Number.isFinite(number) ? number : filled
    }
    return fillText(value)
  }

  /** A box holding only one piece of data keeps its kind: a list stays a list. */
  function fillText(value: string): Json {
    const only = ONLY_A_TOKEN.exec(value)
    if (only) return find(only[1]!)
    return value.replace(TOKEN, (_, path: string) => asText(find(path)))
  }

  function fillAddress(value: string): string {
    return value.replace(TOKEN, (_, path: string, at: number) => {
      const found = asText(find(path))
      // At the very start it is the address itself. Anywhere else it is a part
      // of one, so that a "&" or "/" in the data cannot change the address.
      return value.slice(0, at).trim() === '' ? found : encodeURIComponent(found)
    })
  }

  function fillDeep(value: Json): Json {
    if (typeof value === 'string') return fillText(value)
    if (Array.isArray(value)) return value.map(fillDeep)
    return isGroup(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, fillDeep(inner)])) : value
  }

  function find(path: string): Json {
    // A step in a branch that this run did not take. That is as it should be.
    if (!Object.hasOwn(data, path.split(/[.[]/)[0]!.trim())) return null
    const found = lookUp(data, path)
    if (found === undefined) {
      notes.add(`Nothing was found for {{${path}}}, so it was left empty.`)
      return null
    }
    return found
  }
}

/** Every {{path}} used anywhere in a step. */
export function usedPaths(value: Json): string[] {
  if (typeof value === 'string') return [...value.matchAll(TOKEN)].map((match) => match[1]!)
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(usedPaths)
}

/** Checks a workflow while it is being saved, before any data exists. */
export function checkSaved(fields: Field[], saved: JsonObject, where = ''): string[] {
  const problems: string[] = []
  for (const field of fields) {
    if (!isShown(field, fields, saved)) continue
    const value = saved[field.key] ?? field.default ?? null
    if (field.required ? isEmpty(value) : field.mayTurnOutEmpty && (value === null || value === '')) problems.push(`${where}“${field.label}” is empty.`)
    if (field.type === 'dropdown' && !field.live && !isEmpty(value) && !field.options?.some((o) => o.value === value)) {
      problems.push(`${where}“${field.label}” has a choice that does not exist.`)
    }
    if (field.type === 'json' && !isEmpty(value)) {
      try {
        parseJson(value)
      } catch {
        problems.push(`${where}“${field.label}” is not valid JSON. Check the quotes and commas, and keep inserted data inside quotes.`)
      }
    }
    if (field.type === 'list') {
      asRows(value).forEach((row, i) => problems.push(...checkSaved(field.fields ?? [], row, `${where}${field.label} ${i + 1}: `)))
    }
  }
  return problems
}

function parseJson(value: Json): Json {
  if (typeof value !== 'string') return value
  return value.trim() === '' ? {} : (JSON.parse(value) as Json)
}

function asRows(value: Json): JsonObject[] {
  if (!Array.isArray(value)) return []
  return value.filter(isGroup)
}

function isGroup(value: Json): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asText(value: Json): string {
  if (value === null) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

export function isEmpty(value: Json): boolean {
  return value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)
}
