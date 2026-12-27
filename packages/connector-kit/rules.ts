import type { Field, Json, JsonObject } from '#shared'
import { number, rows, text } from './index.ts'

const NEEDS_NO_VALUE = ['exists', 'empty']

const tests: Record<string, { label: string; passes: (value: Json, compare: string) => boolean }> = {
  is: { label: 'is exactly', passes: (value, compare) => isSame(value, compare) },
  isNot: { label: 'is not', passes: (value, compare) => !isSame(value, compare) },
  contains: { label: 'contains', passes: (value, compare) => plain(value).includes(plain(compare)) },
  lacks: { label: 'does not contain', passes: (value, compare) => !plain(value).includes(plain(compare)) },
  starts: { label: 'starts with', passes: (value, compare) => plain(value).startsWith(plain(compare)) },
  more: { label: 'is more than', passes: (value, compare) => numbers(value, compare, (a, b) => a > b) },
  less: { label: 'is less than', passes: (value, compare) => numbers(value, compare, (a, b) => a < b) },
  exists: { label: 'has any value', passes: (value) => plain(value) !== '' },
  empty: { label: 'is empty', passes: (value) => plain(value) === '' },
}

/** The boxes for a set of rules. Read them back with `checkRules`. */
export function ruleFields(when: string): Field[] {
  return [
    {
      key: 'match',
      label: when,
      type: 'dropdown',
      required: true,
      default: 'all',
      options: [
        { value: 'all', label: 'all rules match' },
        { value: 'any', label: 'at least one rule matches' },
      ],
    },
    {
      key: 'rules',
      label: 'Rules',
      type: 'list',
      one: 'rule',
      required: true,
      help: 'Capital and small letters count as the same. Of a list, such as pictures, you can compare how many there are.',
      fields: [
        { key: 'value', label: 'This', type: 'text', mayTurnOutEmpty: true, needsData: true, placeholder: 'Pick data from an earlier step' },
        {
          key: 'test',
          label: 'Test',
          type: 'dropdown',
          required: true,
          default: 'contains',
          options: Object.entries(tests).map(([value, { label }]) => ({ value, label })),
        },
        {
          key: 'compare',
          label: 'Compare with',
          type: 'text',
          showIf: { field: 'test', is: Object.keys(tests).filter((key) => !NEEDS_NO_VALUE.includes(key)) },
        },
      ],
    },
  ]
}

export function checkRules(input: JsonObject): boolean {
  const results = rows(input, 'rules').map(passes)
  return text(input, 'match') === 'any' ? results.some(Boolean) : results.every(Boolean)
}

/** For telling why a set of rules did not match. */
export function firstThatFails(input: JsonObject): JsonObject | undefined {
  return rows(input, 'rules').find((rule) => !passes(rule))
}

export function describeRule(rule: JsonObject): string {
  const key = text(rule, 'test')
  const given = rule['value'] ?? null
  const value = Array.isArray(given) ? `a list with ${given.length === 1 ? '1 item' : `${given.length} items`}` : text(rule, 'value').trim().slice(0, 80)
  const compare = NEEDS_NO_VALUE.includes(key) ? '' : ` “${text(rule, 'compare').slice(0, 80)}”`
  return `${value === '' ? '(empty)' : Array.isArray(given) ? value : `“${value}”`} ${tests[key]?.label ?? ''}${compare}`
}

function passes(rule: JsonObject): boolean {
  const test = tests[text(rule, 'test')]
  return test ? test.passes(rule['value'] ?? null, text(rule, 'compare')) : false
}

function plain(value: Json): string {
  if (value === null || (Array.isArray(value) && value.length === 0)) return ''
  return (typeof value === 'string' ? value : JSON.stringify(value)).trim().toLowerCase()
}

function numbers(value: Json, compare: string, test: (a: number, b: number) => boolean): boolean {
  const left = Array.isArray(value) ? value.length : number({ value }, 'value')
  const right = number({ compare }, 'compare')
  return left !== null && right !== null && test(left, right)
}

/** For a list, a number means how many there are. */
function isSame(value: Json, compare: string): boolean {
  return plain(value) === plain(compare) || (Array.isArray(value) && value.length === number({ compare }, 'compare'))
}
