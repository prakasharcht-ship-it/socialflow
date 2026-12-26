import { defineConnector, hasData, number, StepError } from '#connector-kit'
import type { Json, JsonObject } from '#shared'

const MOST = 100

export default defineConnector({
  key: 'loop',
  name: 'Loop',
  icon: '↻',
  version: '1.0.0',
  description: 'Repeats steps for each item of a list.',
  triggers: {},
  actions: {
    each: {
      name: 'For each item',
      description: 'Does the steps in it once for every item, one after the other and in the order of the list. If the list is empty, nothing happens and the workflow goes on below.',
      fields: [
        { key: 'list', label: 'Go through this list', type: 'longText', mayTurnOutEmpty: true, placeholder: 'Pick a list from an earlier step', help: 'Or type a list yourself, with one item in each line.' },
        { key: 'most', label: 'Most rounds', type: 'number', required: true, default: 20, help: `At most ${MOST}. If the list is longer, the rest is left out, and the history says how many.` },
      ],
      sample: { count: 2, leftOut: 0, results: ['What the last step gave in the first round', 'What it gave in the second round'] },
      holds: { each: 'For each item' },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => (hasData(input['most']) || most(input) !== null ? [] : [`“Most rounds” has to be a whole number from 1 to ${MOST}.`]),
      run: async (input) => {
        const limit = most(input)
        if (limit === null) throw new StepError('badData', `“Most rounds” has to be a whole number from 1 to ${MOST}.`)
        const items = readList(input['list'] ?? null)
        return { do: 'repeat', items: items.slice(0, limit), leftOut: Math.max(0, items.length - limit) }
      },
    },
  },
})

function most(input: JsonObject): number | null {
  const value = input['most'] === undefined ? 20 : number(input, 'most')
  return value !== null && Number.isInteger(value) && value >= 1 && value <= MOST ? value : null
}

function readList(value: Json): Json[] {
  if (Array.isArray(value)) return value
  if (value === null) return []
  if (typeof value !== 'string') return [value]
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}
