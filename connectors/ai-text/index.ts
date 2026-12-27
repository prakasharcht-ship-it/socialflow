import { checkNames, defineConnector, rows, text } from '#connector-kit'
import type { JsonObject } from '#shared'

export default defineConnector({
  key: 'ai-text',
  name: 'AI text',
  icon: '✎',
  version: '1.0.0',
  description: 'Writes or changes text with the free AI of Cloudflare. It needs no account of its own.',
  facts: {
    cost: 'Free. It is part of your free Cloudflare account.',
    approval: 'Nothing.',
    limits: 'The free amount is enough for about 100 captions a day.',
  },
  triggers: {},
  actions: {
    write: {
      name: 'Write or change text',
      description: 'Gives your text to the AI and keeps what comes back. An AI can be wrong, so put an Approval step after it before anything is posted.',
      fields: [
        { key: 'task', label: 'What to do', type: 'longText', required: true, placeholder: 'Rewrite this caption for LinkedIn. Keep it short and friendly.' },
        { key: 'text', label: 'Text to work with', type: 'longText', help: 'Leave it empty if the AI needs no text for this. If you insert data here and it turns out to be empty, the AI is not asked, so it never makes something up in its place.' },
        {
          key: 'answers',
          label: 'What you want back',
          type: 'list',
          required: true,
          default: [{ name: 'text', what: 'The finished text' }],
          help: 'Each one becomes a piece of data for the next steps.',
          fields: [
            { key: 'name', label: 'Name', type: 'text', required: true, typed: true, placeholder: 'headline' },
            { key: 'what', label: 'What belongs in it', type: 'text', required: true, placeholder: 'A headline of at most 8 words' },
          ],
        },
      ],
      sample: { text: 'The finished text' },
      gives: { list: 'answers', name: 'name', example: 'what' },
      reads: 'text',
      // Asking twice costs a little of the free allowance and does no harm.
      repeat: () => 'safe',
      really: () => null,
      problems: (input) => checkNames(rows(input, 'answers').map((row) => text(row, 'name')), 'answers'),
      run: async (input, { ai, leftEmpty }) => {
        const answers = readAnswers(input)
        const material = leftEmpty('text') ? null : text(input, 'text').trim()
        if (material === '') return { do: 'next', output: Object.fromEntries(Object.keys(answers).map((name) => [name, ''])) }
        return { do: 'next', output: await ai({ task: text(input, 'task'), material, answers }) }
      },
    },
  },
})

function readAnswers(input: JsonObject): Record<string, string> {
  return Object.fromEntries(rows(input, 'answers').map((row) => [text(row, 'name').trim(), text(row, 'what').trim()]))
}
