import { hasData, number } from '#connector-kit'
import type { Choice, JsonObject } from '#shared'

/** The choices of a dropdown, from a table of what can be done. */
export function choose(ways: Record<string, { label: string }>): Choice[] {
  return Object.entries(ways).map(([value, { label }]) => ({ value, label }))
}

/** A whole number that is more than 0, or the reason why it is not one. */
export function readLimit(input: JsonObject, key: string, label: string, usual: number): { value: number; problems: string[] } {
  const value = input[key] === undefined ? usual : number(input, key)
  if (value !== null && Number.isInteger(value) && value > 0) return { value, problems: [] }
  // An empty box is already reported, and inserted data is only known later.
  const silent = hasData(input[key]) || input[key] === '' || input[key] === null
  return { value: usual, problems: silent ? [] : [`“${label}” has to be a whole number that is more than 0.`] }
}
