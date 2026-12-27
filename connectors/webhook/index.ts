import { defineConnector } from '#connector-kit'

export default defineConnector({
  key: 'webhook',
  name: 'Webhook',
  icon: '⚡',
  version: '1.0.0',
  description: 'Starts when another app sends data to a secret web address.',
  triggers: {
    received: {
      name: 'When data arrives at my web address',
      description: 'This workflow gets its own secret address. Anything sent there starts a run.',
      kind: 'webhook',
      fields: [],
      sample: { method: 'POST', query: {}, body: { name: 'Asha', amount: 1200 } },
      tells: ['body'],
    },
  },
  actions: {},
})
