import { NONE, type Offer } from './parts.ts'

interface Row {
  what: string
  do: string
  inside?: number
  branch?: string
}

/** Shows the AI what a good answer looks like. Those with a part that Lintel does not offer right now are left out. */
export const EXAMPLES: { wish: string; name: string; starts_when: string; start: string; steps: Row[]; cannot: string[] }[] = [
  {
    wish: 'Every Friday at 5 pm, write a friendly goodbye for the weekend, post it on Threads and tell my team on Microsoft Teams.',
    name: 'Friday goodbye',
    starts_when: 'it is Friday at 5 pm',
    start: 'schedule.time',
    steps: [
      { what: 'write a friendly goodbye for the weekend', do: 'ai-text.write' },
      { what: 'post it on Threads', do: 'buffer.createPost' },
    ],
    cannot: ['Telling the team on Microsoft Teams'],
  },
  {
    wish: 'When an order over 500 comes in from my shop, note it in my sheet. Otherwise wait a day. In both cases, email the customer a thank you after that.',
    name: 'Thank you for orders',
    starts_when: 'the shop sends an order',
    start: 'webhook.received',
    steps: [
      { what: 'see if the order is over 500', do: 'paths.choose' },
      { what: 'note the large order', do: 'google-sheets.addRow', inside: 1, branch: 'Over 500' },
      { what: 'wait a day', do: 'delay.for', inside: 1, branch: 'Otherwise' },
      { what: 'email the customer a thank you', do: 'gmail.send' },
    ],
    cannot: [],
  },
  {
    wish: 'Remind me on the 25th of each month to send my invoices.',
    name: 'Invoices',
    starts_when: 'it is the 25th',
    start: 'schedule.time',
    steps: [{ what: 'remind the person to send the invoices', do: 'gmail.send' }],
    cannot: [],
  },
  {
    wish: 'Water my plants when their soil is dry.',
    name: 'Water the plants',
    starts_when: 'the soil is dry',
    start: NONE,
    steps: [],
    cannot: ['Measuring the soil', 'Watering plants'],
  },
]

/** The examples in the form of the answer. */
export function examplesFor({ starts, steps }: Offer): string[] {
  const has = (list: { id: string }[], id: string) => list.some((part) => part.id === id)
  return EXAMPLES.filter((example) => (example.start === NONE || has(starts, example.start)) && example.steps.every((step) => has(steps, step.do))).map(({ wish, steps: rows, cannot, ...example }) => {
    const answer = { ...example, steps: rows.map(({ what, do: action, inside = 0, branch = '' }, i) => ({ number: i + 1, what, do: action, inside, branch })), cannot }
    return `<wish>\n${wish}\n</wish>\n${JSON.stringify(answer)}`
  })
}
