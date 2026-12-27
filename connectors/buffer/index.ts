import { defineConnector, pictures, StepError, text, type Request } from '#connector-kit'
import type { Choice, Field, Json, JsonObject } from '#shared'
import { API_SITE, ask, KEY_PAGE, list, look, nodes, UPLOAD_SITE } from './api.ts'
import { upload } from './upload.ts'

/** Networks where a post is just text and pictures. The others need more than that. */
const NETWORKS: Record<string, string> = { linkedin: 'LinkedIn', twitter: 'X', threads: 'Threads', bluesky: 'Bluesky', mastodon: 'Mastodon' }
const MOST_ON_LINKEDIN = { characters: 3000, pictures: 20 }
/** The clocks of Buffer and Lintel may differ a little. */
const CLOCK_DIFFERENCE_MS = 60_000
const NEWEST = 50

const key: Field = {
  key: 'key',
  label: 'API key',
  type: 'secret',
  required: true,
  help: `You make it in ${KEY_PAGE}. Give it every permission that the guide names.`,
}

const ACCOUNT = 'query { account { organizations { id name } } }'
const MAY_READ = `query ($channels: ChannelsInput!, $posts: PostsInput!, $assets: AssetsInput!) {
  channels(input: $channels) { id }
  posts(first: 1, input: $posts) { edges { node { id } } }
  assets(input: $assets) { edges { node { id } } }
}`
const CHANNELS = 'query ($input: ChannelsInput!) { channels(input: $input) { id name displayName service descriptor isDisconnected isLocked } }'
const CHANNEL = 'query ($input: ChannelInput!) { channel(input: $input) { id name displayName service organizationId isDisconnected isLocked } }'
const POST = 'id text status dueAt createdAt assets { id }'
const POSTS = `query ($input: PostsInput!) { posts(first: ${NEWEST}, input: $input) { edges { node { ${POST} } } pageInfo { hasNextPage } } }`
const CREATE = `mutation ($input: CreatePostInput!) {
  createPost(input: $input) { __typename ... on PostActionSuccess { post { ${POST} } } ... on MutationError { message } }
}`

export default defineConnector({
  key: 'buffer',
  name: 'Buffer',
  icon: '≡',
  version: '1.0.0',
  description: 'Posts to your LinkedIn page and other networks through your Buffer account.',
  reaches: [...Object.values(NETWORKS), 'Twitter'],
  facts: {
    cost: 'Free with the free plan of Buffer.',
    approval: 'One API key, which you make in Buffer. You have to be an admin of the LinkedIn page.',
    limits: 'The free plan allows 3 channels, 10 waiting posts for each channel and 600 requests a day. A post with 10 pictures takes about 12 requests.',
  },
  signIns: {
    key: {
      name: 'Your API key',
      description: 'A key from your own Buffer account. The free plan of Buffer includes one.',
      how: [
        'In Buffer, connect your LinkedIn page under “Channels”.',
        'Open https://publish.buffer.com/settings/api and make a new key.',
        'Allow it to read your account, to read and write posts, and to read and write assets. Assets are your pictures.',
        'Copy the key, and paste it below. Buffer shows it only once.',
      ],
      fields: [key],
      sites: () => [API_SITE, UPLOAD_SITE],
      attach: (values, { headers }) => headers.set('authorization', `Bearer ${text(values, 'key').trim()}`),
      test: async (_values, request) => {
        const [first] = await readOrganizations(request)
        if (!first) throw new StepError('permanent', 'This Buffer account has no organization yet. Sign in to Buffer once and finish the setup there.')
        const organizationId = text(first, 'id')
        await look(request, MAY_READ, { channels: { organizationId }, posts: { organizationId }, assets: { organizationId, ids: ['000000000000000000000000'] } })
        return true
      },
    },
  },
  triggers: {},
  actions: {
    createPost: {
      name: 'Create a post',
      description: 'Buffer keeps the pictures and posts at the time you choose.',
      connection: 'required',
      fields: [
        { key: 'channel', label: 'Where to post', type: 'dropdown', live: true, required: true, help: 'Your pages and profiles in Buffer.' },
        { key: 'text', label: 'Text', type: 'longText', help: 'LinkedIn takes up to 3,000 characters.' },
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: 'LinkedIn takes up to 20.' },
        {
          key: 'when',
          label: 'When',
          type: 'dropdown',
          required: true,
          default: 'next',
          options: [
            { value: 'next', label: 'At the next free time of my Buffer schedule' },
            { value: 'now', label: 'Right away' },
            { value: 'draft', label: 'Only save it as a draft in Buffer' },
          ],
        },
      ],
      sample: { id: '68a1f2c3d4e5f60718293a4b', status: 'scheduled', time: '2026-12-26T12:00:00.000Z', pictures: 2 },
      // Buffer has no way to recognise a request that is sent twice.
      repeat: () => 'ask',
      really: (input) => {
        if (input['when'] === 'draft') return 'This really saves a draft in your Buffer account. It does not post.'
        return input['when'] === 'now' ? 'This really posts on your page, right away.' : 'This really puts the post into your Buffer schedule, so it goes out at the next free time.'
      },
      shows: (input) => (input['when'] === 'draft' ? null : { text: 'text', pictures: 'pictures', most: MOST_ON_LINKEDIN.characters }),
      slow: true,
      choices: { channel: (_input, request) => readChannels(request) },
      find: async (input, { request, since, others }) => {
        const channel = await readChannel(request, text(input, 'channel'))
        const start = new Date(since - CLOCK_DIFFERENCE_MS).toISOString()
        const data = await look(request, POSTS, {
          input: { organizationId: channel['organizationId']!, filter: { channelIds: [text(input, 'channel')], createdAt: { start } }, sort: [{ field: 'createdAt', direction: 'desc' }] },
        })
        const known = others.map((other) => (other as JsonObject | null)?.['id'])
        const found = nodes(data['posts']).find((post) => !known.includes(text(post, 'id')) && sameText(text(post, 'text'), text(input, 'text')) && list(post['assets']).length === pictures(input, 'pictures').length)
        if (found) return outputOf(found)
        if (((data['posts'] as JsonObject)['pageInfo'] as JsonObject | undefined)?.['hasNextPage'] === true) {
          throw new StepError('permanent', 'There are too many new posts in Buffer to find out if this one is among them.')
        }
        return null
      },
      run: async (input, { request }) => {
        const all = pictures(input, 'pictures')
        const words = text(input, 'text')
        if (words.trim() === '' && all.length === 0) throw new StepError('badData', 'There is no text and no picture to post.')
        const channel = await readChannel(request, text(input, 'channel'))
        const name = text(channel, 'displayName') || text(channel, 'name')
        if (channel['isDisconnected'] === true) throw new StepError('permanent', `Buffer lost its access to “${name}”. Open Buffer, connect it again there, and then continue this run.`)
        if (channel['isLocked'] === true) throw new StepError('permanent', `Buffer has locked “${name}”, because your plan has fewer channels. Unlock it in Buffer, and then continue this run.`)
        if (channel['service'] === 'linkedin') {
          if (all.length > MOST_ON_LINKEDIN.pictures) throw new StepError('badData', `There are ${all.length} pictures. LinkedIn takes at most ${MOST_ON_LINKEDIN.pictures}.`)
          if (words.length > MOST_ON_LINKEDIN.characters) throw new StepError('badData', `The text has ${words.length} characters. LinkedIn takes at most ${MOST_ON_LINKEDIN.characters}.`)
        }

        const ids = await upload(request, text(channel, 'organizationId'), all)
        const data = await ask(request, CREATE, {
          input: {
            channelId: text(input, 'channel'),
            text: words,
            schedulingType: 'automatic',
            mode: input['when'] === 'now' ? 'shareNow' : 'addToQueue',
            ...(input['when'] === 'draft' ? { saveToDraft: true } : {}),
            assets: ids.map((id, i) => ({ image: { id, ...(all[i]!.alt ? { metadata: { altText: all[i]!.alt } } : {}) } })),
          },
        })
        const result = (data['createPost'] ?? {}) as JsonObject
        if (result['__typename'] !== 'PostActionSuccess') throw explain(result)
        return { do: 'next', output: outputOf(result['post'] as JsonObject) }
      },
    },
  },
})

async function readOrganizations(request: Request): Promise<JsonObject[]> {
  return list(((await look(request, ACCOUNT))['account'] as JsonObject | null)?.['organizations'])
}

async function readChannels(request: Request): Promise<Choice[]> {
  const organizations = await readOrganizations(request)
  const found = await Promise.all(organizations.map((o) => look(request, CHANNELS, { input: { organizationId: o['id']! } })))
  const choices = found.flatMap((data, i) =>
    list(data['channels'])
      .filter((channel) => text(channel, 'service') in NETWORKS)
      .map((channel) => {
        const network = NETWORKS[text(channel, 'service')]!
        const kind = text(channel, 'descriptor')
        // Buffer still says "Twitter" for X.
        const about = [kind, !kind.includes(network) && network, organizations.length > 1 && text(organizations[i]!, 'name')].filter(Boolean)
        const trouble = channel['isDisconnected'] === true ? ', has to be connected again in Buffer' : channel['isLocked'] === true ? ', locked in Buffer' : ''
        return { value: text(channel, 'id'), label: `${text(channel, 'displayName') || text(channel, 'name')} (${about.join(', ')})${trouble}`, first: channel['service'] === 'linkedin' }
      }),
  )
  if (choices.length === 0) throw new StepError('permanent', 'Your Buffer account has no LinkedIn page yet. Open Buffer, connect your page there under Channels, and then load this list again.')
  return choices.sort((a, b) => Number(b.first) - Number(a.first)).map(({ value, label }) => ({ value, label }))
}

async function readChannel(request: Request, id: string): Promise<JsonObject> {
  const channel = (await look(request, CHANNEL, { input: { id } }))['channel']
  if (typeof channel !== 'object' || channel === null) throw new StepError('permanent', 'This page is no longer in your Buffer account. Choose another one in the workflow.')
  return channel as JsonObject
}

/** Buffer says no in different ways. Only some of them mean that nothing was created. */
function explain(result: JsonObject): StepError {
  const said = text(result, 'message').slice(0, 300)
  switch (result['__typename']) {
    case 'InvalidInputError':
      return new StepError('badData', `Buffer did not accept the post. It said: ${said}`)
    case 'LimitReachedError':
      return new StepError('permanent', `Your Buffer queue is full. Post or delete something in Buffer, and then continue this run. Buffer said: ${said}`)
    case 'NotFoundError':
    case 'UnauthorizedError':
      return new StepError('permanent', `The key may not post to this page. Buffer said: ${said}`)
    default:
      return new StepError('temporary', `Buffer has a problem of its own right now. It said: ${said || 'nothing'}`, { received: 'unknown' })
  }
}

function outputOf(post: JsonObject): Json {
  return { id: text(post, 'id'), status: text(post, 'status'), time: post['dueAt'] ?? null, pictures: list(post['assets']).length }
}

/** Buffer may shorten links and tidy up spaces, so neither of them counts. */
function sameText(a: string, b: string): boolean {
  const plain = (value: string) => value.replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').trim()
  return plain(a) === plain(b)
}
