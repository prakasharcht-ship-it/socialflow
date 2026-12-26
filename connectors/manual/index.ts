import { defineConnector } from '#connector-kit'

export default defineConnector({
  key: 'manual',
  name: 'Run now',
  icon: '▶',
  version: '1.0.0',
  description: 'Starts when you press the Run now button.',
  triggers: {
    button: {
      name: 'When I press Run now',
      description: 'Nothing happens until you press the button.',
      kind: 'manual',
      fields: [],
      sample: { body: { name: 'Asha' } },
    },
  },
  actions: {},
})
