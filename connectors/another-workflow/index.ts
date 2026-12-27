import { checkNames, defineConnector, rows, text } from '#connector-kit'
import type { JsonObject } from '#shared'

export default defineConnector({
  key: 'another-workflow',
  name: 'Another workflow',
  icon: '⧉',
  version: '1.0.0',
  description: 'Uses one of your workflows as a step in another one.',
  onlyIfSaid: /\bworkflows?\b/i,
  triggers: {
    called: {
      name: 'When another workflow uses this one',
      description: 'Then this workflow is a step that you can use in all your others. Nothing starts it by itself.',
      kind: 'call',
      fields: [
        {
          key: 'given',
          label: 'What it is given',
          type: 'list',
          help: 'The other workflow fills these in each time.',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true, typed: true, placeholder: 'caption' },
            { key: 'example', label: 'Example', type: 'text', placeholder: 'Our new library opens on Monday' },
          ],
        },
      ],
      sample: {},
      gives: { list: 'given', name: 'name', example: 'example' },
      problems: (input) => checkNames(rows(input, 'given').map((row) => text(row, 'name')), 'things that it is given'),
    },
  },
  actions: {
    use: {
      name: 'Use another workflow',
      description: 'Starts it, waits until it is done, and goes on with its result. If it does not work, this run stops as well.',
      fields: [
        { key: 'workflow', label: 'Workflow', type: 'workflow', required: true },
        { key: 'give', label: 'What to give it', type: 'handOver' },
      ],
      sample: { result: 'The result of the other workflow' },
      local: true,
      // The engine looks for the run that this step already started.
      repeat: () => 'safe',
      really: () => 'This really starts the other workflow, with everything that it sends or posts.',
      run: async (input) => ({ do: 'call', workflow: text(input, 'workflow'), data: (input['give'] ?? {}) as JsonObject }),
    },
    give: {
      name: 'Give a result back',
      description: 'Put this at the end of a workflow that is used as a step. The other workflow can then use these results.',
      fields: [
        {
          key: 'results',
          label: 'Results',
          type: 'list',
          one: 'result',
          required: true,
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true, typed: true, placeholder: 'text' },
            { key: 'value', label: 'Value', type: 'longText', placeholder: 'Pick data from an earlier step' },
          ],
        },
      ],
      sample: { text: 'The result' },
      gives: { list: 'results', name: 'name' },
      local: true,
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => checkNames(rows(input, 'results').map((row) => text(row, 'name')), 'results'),
      run: async (input) => ({ do: 'next', output: Object.fromEntries(rows(input, 'results').map((row) => [text(row, 'name').trim(), row['value'] ?? null])) }),
    },
  },
})
