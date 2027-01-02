import { answerToError, defineConnector, StepError, text, type Item, type Request } from '#connector-kit'
import { findFeed, readFeed } from './feed.ts'

export default defineConnector({
  key: 'rss',
  name: 'News and blogs',
  icon: '❧',
  version: '1.0.0',
  description: 'Watches a website, blog or podcast that has a feed (RSS or Atom).',
  facts: {
    kind: 'web',
    cost: 'Free.',
    approval: 'Nothing. A feed is made for programs to read.',
    limits: 'Not every website has a feed. Some refuse to be read by programs, or shorten their articles.',
  },
  triggers: {
    newItem: {
      name: 'When a website publishes something',
      description: 'Looks every few minutes and starts one run for each new article.',
      kind: 'check',
      fields: [
        {
          key: 'url',
          label: 'Web address',
          type: 'url',
          required: true,
          placeholder: 'https://',
          help: 'The address of the website or of its feed. Lintel looks for the feed by itself. Press “Look now” to see if it works.',
        },
      ],
      sample: {
        title: 'A library made of clay',
        link: 'https://example.com/a-library-made-of-clay',
        text: 'The first lines of the article.',
        author: 'Example Magazine',
        published: '2026-12-26T10:00:00.000Z',
        from: 'Example Magazine',
      },
      tells: ['title', 'link', 'text'],
      look: async (input, request) => {
        const address = text(input, 'url').trim()
        const first = await get(request, address)
        let feed = readFeed(first)
        if (!feed) {
          const found = findFeed(first, address)
          if (found === null) throw new StepError('badData', 'This page does not say where its feed is. Look on the website for a link named RSS or Feed. Many blogs have it at the same address with /feed or /rss at the end.')
          feed = readFeed(await get(request, found))
          if (!feed) throw new StepError('badData', `The page says that its feed is at ${found.slice(0, 200)}, but that is not one.`)
        }
        const { title: from, entries } = feed
        return entries
          .filter((entry) => entry.key !== '')
          .map(({ key, ...entry }): Item => ({ key, data: { ...entry, from } }))
          .reverse()
      },
    },
  },
  actions: {},
})

async function get(request: Request, address: string): Promise<string> {
  const response = await request(address, { headers: { accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5' } })
  if (response.status >= 200 && response.status < 300) return response.text
  if ([401, 403].includes(response.status)) throw new StepError('permanent', `This website does not let programs read it (${response.status}). Try the address of its feed, or another website.`)
  throw answerToError(response.status, '', response.headers)
}
