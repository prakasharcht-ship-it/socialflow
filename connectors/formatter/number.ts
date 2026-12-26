import { hasData, number, StepError, text, type Action } from '#connector-kit'
import type { JsonObject } from '#shared'
import { choose } from './choose.ts'

const NEEDS_SECOND = ['add', 'minus', 'times', 'divide', 'rest', 'percent']
const MOST_DECIMALS = 10

const ways: Record<string, { label: string; count: (a: number, b: number) => number }> = {
  add: { label: 'Add', count: (a, b) => a + b },
  minus: { label: 'Take away', count: (a, b) => a - b },
  times: { label: 'Multiply', count: (a, b) => a * b },
  divide: { label: 'Divide', count: (a, b) => a / b },
  rest: { label: 'What is left after dividing', count: (a, b) => a % b },
  percent: { label: 'Take so many percent of it', count: (a, b) => (a * b) / 100 },
  same: { label: 'Only write it in another way', count: (a) => a },
}

const looks: Record<string, { label: string; language: string; useGrouping: boolean }> = {
  plain: { label: '1234567.5', language: 'en-US', useGrouping: false },
  commas: { label: '1,234,567.5', language: 'en-US', useGrouping: true },
  indian: { label: '12,34,567.5', language: 'en-IN', useGrouping: true },
  dots: { label: '1.234.567,5', language: 'de-DE', useGrouping: true },
}

export const changeNumber: Action = {
  name: 'Work with a number',
  description: 'Counts with it, rounds it, or writes it in another way.',
  fields: [
    { key: 'number', label: 'Number', type: 'text', required: true },
    { key: 'how', label: 'What to do', type: 'dropdown', required: true, default: 'add', options: choose(ways) },
    { key: 'second', label: 'With this number', type: 'text', required: true, showIf: { field: 'how', is: NEEDS_SECOND } },
    { key: 'decimals', label: 'Digits after the point, at most', type: 'number', required: true, default: 2, help: 'It is rounded to this. 0 gives a whole number.' },
    { key: 'look', label: 'Write it like', type: 'dropdown', required: true, default: 'plain', options: choose(looks) },
  ],
  sample: { number: 1234.5, text: '1,234.5' },
  local: true,
  repeat: () => 'safe',
  really: () => null,
  problems: (input) => {
    const problems = ['number', 'second'].flatMap((key) => {
      const value = input[key]
      if (value === undefined || value === null || value === '' || hasData(value) || number(input, key) !== null) return []
      return key === 'second' && !NEEDS_SECOND.includes(String(input['how'] ?? 'add')) ? [] : [`“${String(value).slice(0, 40)}” is not a number.`]
    })
    const digits = input['decimals']
    if (digits !== undefined && digits !== '' && !hasData(digits) && readDecimals(input) === null) problems.push(`“Digits after the point” has to be a whole number from 0 to ${MOST_DECIMALS}.`)
    return problems
  },
  run: async (input) => {
    const how = text(input, 'how')
    const a = read(input, 'number')
    const b = NEEDS_SECOND.includes(how) ? read(input, 'second') : 0
    if ((how === 'divide' || how === 'rest') && b === 0) throw new StepError('badData', 'Nothing can be divided by 0.')
    const decimals = readDecimals(input)
    if (decimals === null) throw new StepError('badData', `“Digits after the point” has to be a whole number from 0 to ${MOST_DECIMALS}.`)
    const exact = ways[how]!.count(a, b)
    if (!Number.isFinite(exact)) throw new StepError('badData', 'The result is too large.')
    // The small error of computers, such as 0.30000000000000004, is gone after this. So is -0.
    const result = Number(exact.toFixed(decimals)) + 0
    const { language, useGrouping } = looks[text(input, 'look')]!
    return { do: 'next', output: { number: result, text: new Intl.NumberFormat(language, { useGrouping, maximumFractionDigits: decimals }).format(result) } }
  },
}

function read(input: JsonObject, key: string): number {
  const value = number(input, key)
  if (value === null) throw new StepError('badData', `“${text(input, key).slice(0, 60)}” is not a number.`)
  return value
}

function readDecimals(input: JsonObject): number | null {
  const value = input['decimals'] === undefined ? 2 : number(input, 'decimals')
  return value !== null && Number.isInteger(value) && value >= 0 && value <= MOST_DECIMALS ? value : null
}
