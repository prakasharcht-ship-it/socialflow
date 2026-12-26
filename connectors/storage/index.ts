import { defineConnector, hasData, number, StepError, text } from '#connector-kit'
import type { Field, JsonObject } from '#shared'

const LONGEST_NAME = 60
const LONGEST_VALUE = 20_000

const name: Field = { key: 'name', label: 'Name', type: 'text', required: true, typed: true, placeholder: 'posts', help: 'Use the same name again to get it back. Each workflow has its own names.' }

export default defineConnector({
  key: 'storage',
  name: 'Storage',
  icon: '▤',
  version: '1.0.0',
  description: 'Remembers a small value from one run to the next.',
  triggers: {},
  actions: {
    count: {
      name: 'Count',
      description: 'Adds to a number and remembers it. The first time it starts from 0. A run that is tried again after a problem never counts twice.',
      fields: [name, { key: 'by', label: 'Add', type: 'number', required: true, default: 1, help: 'With a minus in front, it counts down.' }],
      sample: { value: 1, before: 0 },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => [...checkName(input), ...(hasData(input['by']) || input['by'] === undefined || input['by'] === '' || number(input, 'by') !== null ? [] : ['“Add” has to be a number.'])],
      run: async (input) => {
        const by = number(input, 'by')
        if (by === null) throw new StepError('badData', '“Add” has to be a number.')
        return { do: 'remember', name: readName(input), change: { add: by } }
      },
    },
    remember: {
      name: 'Remember a value',
      description: 'Saves something under a name. What was there before is replaced.',
      fields: [name, { key: 'value', label: 'What to remember', type: 'longText', help: 'If this is empty, Lintel remembers that it is empty.' }],
      sample: { value: 'What it remembers now', before: 'What it remembered before' },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: checkName,
      run: async (input) => {
        const value = input['value'] ?? null
        const size = JSON.stringify(value).length
        if (size > LONGEST_VALUE) throw new StepError('badData', `This is too long to remember. It has ${size} characters, and the most is ${LONGEST_VALUE}.`)
        return { do: 'remember', name: readName(input), change: { set: value } }
      },
    },
    get: {
      name: 'Get a remembered value',
      description: 'Gives the next steps what an earlier run, or an earlier step, saved under this name.',
      fields: [name, { key: 'otherwise', label: 'If there is nothing yet', type: 'text', help: 'The next steps get this instead.' }],
      sample: { value: 'What it remembers', found: true },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: checkName,
      run: async (input, { remembered }) => {
        const value = await remembered(readName(input))
        return { do: 'next', output: value === undefined ? { value: input['otherwise'] ?? null, found: false } : { value, found: true } }
      },
    },
  },
})

function readName(input: JsonObject): string {
  return text(input, 'name').trim().slice(0, LONGEST_NAME)
}

function checkName(input: JsonObject): string[] {
  const given = text(input, 'name').trim()
  if (hasData(given)) return ['Type the name yourself. A name from inserted data would be another one in every run.']
  return given.length > LONGEST_NAME ? [`The name can have ${LONGEST_NAME} characters at most.`] : []
}
