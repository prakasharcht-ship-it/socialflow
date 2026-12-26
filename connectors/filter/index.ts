import { defineConnector, rows, text } from '#connector-kit'
import type { Json, JsonObject } from '#shared'

const NEEDS_NO_VALUE = ['exists', 'empty']

const tests: Record<string, { label: string; passes: (value: Json, compare: string) => boolean }> = {
  is: { label: 'is exactly', passes: (value, compare) => plain(value) === plain(compare) },
  isNot: { label: 'is not', passes: (value, compare) => plain(value) !== plain(compare) },
  contains: { label: 'contains', passes: (value, compare) => plain(value).includes(plain(compare)) },
  lacks: { label: 'does not contain', passes: (value, compare) => !plain(value).includes(plain(compare)) },
  starts: { label: 'starts with', passes: (value, compare) => plain(value).startsWith(plain(compare)) },
  more: { label: 'is more than', passes: (value, compare) => numbers(value, compare, (a, b) => a > b) },
  less: { label: 'is less than', passes: (value, compare) => numbers(value, compare, (a, b) => a < b) },
  exists: { label: 'has any value', passes: (value) => plain(value) !== '' },
  empty: { label: 'is empty', passes: (value) => plain(value) === '' },
}

export default defineConnector({
  key: 'filter',
  name: 'Filter',
  icon: '▽',
  version: '1.0.0',
  description: 'Continues only if your rules match.',
  triggers: {},
  actions: {
    onlyIf: {
      name: 'Continue only if',
      description: 'If the rules do not match, the run stops here. That is not an error.',
      fields: [
        {
          key: 'match',
          label: 'Continue when',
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
          required: true,
          help: 'Capital and small letters count as the same.',
          fields: [
            { key: 'value', label: 'This', type: 'text', placeholder: 'Pick data from an earlier step' },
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
      ],
      sample: { passed: true },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => (rows(input, 'rules').length === 0 ? ['Add at least one rule.'] : []),
      run: async (input) => {
        const results = rows(input, 'rules').map((rule) => ({ rule, passed: passes(rule) }))
        const passed =
          text(input, 'match') === 'any' ? results.some((r) => r.passed) : results.every((r) => r.passed)
        if (passed) return { do: 'next', output: { passed: true } }
        const failed = results.find((r) => !r.passed)
        return {
          do: 'stop',
          output: { passed: false },
          because: failed ? describe(failed.rule) : 'No rule matched.',
        }
      },
    },
  },
})

function passes(rule: JsonObject): boolean {
  const test = tests[text(rule, 'test')]
  return test ? test.passes(rule['value'] ?? null, text(rule, 'compare')) : false
}

function describe(rule: JsonObject): string {
  const key = text(rule, 'test')
  const value = text(rule, 'value').trim().slice(0, 80)
  const compare = NEEDS_NO_VALUE.includes(key) ? '' : ` “${text(rule, 'compare').slice(0, 80)}”`
  return `This rule did not match: ${value === '' ? '(empty)' : `“${value}”`} ${tests[key]?.label ?? ''}${compare}.`
}

function plain(value: Json): string {
  if (value === null) return ''
  return (typeof value === 'string' ? value : JSON.stringify(value)).trim().toLowerCase()
}

function numbers(value: Json, compare: string, test: (a: number, b: number) => boolean): boolean {
  const a = plain(value)
  const b = plain(compare)
  if (a === '' || b === '') return false
  const left = Number(a)
  const right = Number(b)
  return Number.isFinite(left) && Number.isFinite(right) && test(left, right)
}
