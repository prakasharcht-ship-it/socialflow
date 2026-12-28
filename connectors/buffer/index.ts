import { defineConnector, pictures, StepError, text, type Action, type ActionContext, type Request } from '#connector-kit'
import type { Choice, Field, Json, JsonObject } from '#shared'
import { API_SITE, ask, KEY_PAGE, list, look, nodes, UPLOAD_SITE } from './api.ts'
import { upload, type Stored } from './upload.ts'

/** Networks where a post is just text with pictures or a video. The others need more than that. */
const NETWORKS: Record<string, string> = { linkedin: 'LinkedIn', twitter: 'X', threads: 'Threads', bluesky: 'Bluesky', mastodon: 'Mastodon' }
const YOUTUBE = { youtube: 'YouTube' }
const MOST_ON_LINKEDIN = { characters: 3000, pictures: 20 }
/** What YouTube takes. A Short is upright or square, and has at most three minutes. */
const MOST_ON_YOUTUBE = { title: 100, description: 5000, shortMs: 180_000 }
/** Some networks take fewer pictures than Instagram, and how many changes now and then. So Buffer decides, and only if it says no, just the first ones go out. */
const SURELY_FINE: Record<string, number> = { twitter: 4, bluesky: 4, mastodon: 4, threads: 10 }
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

const when: Field = {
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
}

/** What both kinds of posts have in common. Buffer has no way to recognise a request that is sent twice. */
const sending = {
  connection: 'required',
  repeat: () => 'ask',
  really: (input) => {
    if (input['when'] === 'draft') return 'This really saves a draft in your Buffer account. It does not post.'
    return input['when'] === 'now' ? 'This really posts on your page, right away.' : 'This really puts the post into your Buffer schedule, so it goes out at the next free time.'
  },
  slow: true,
} satisfies Partial<Action>

export default defineConnector({
  key: 'buffer',
  name: 'Buffer',
  icon: '≡',
  version: '1.1.0',
  description: 'Posts to LinkedIn, X, Threads, YouTube and other networks through your Buffer account.',
  reaches: [...Object.values(NETWORKS), 'Twitter', ...Object.values(YOUTUBE)],
  facts: {
    cost: 'Free with the free plan of Buffer.',
    approval: 'One API key, which you make in Buffer. You connect LinkedIn, X, Threads or YouTube there. For a LinkedIn page you have to be its admin.',
    limits: 'The free plan allows 3 channels, 10 waiting posts for each channel and 600 requests a day. A post with 10 pictures takes about 12 requests.',
  },
  signIns: {
    key: {
      name: 'Your API key',
      description: 'A key from your own Buffer account. The free plan of Buffer includes one.',
      how: [
        'In Buffer, connect your LinkedIn page, X, Threads or YouTube under “Channels”. The free plan has room for three.',
        'Open https://publish.buffer.com/settings/api and make a new key.',
        'Allow it to read your account, to read and write posts, and to read and write assets. Assets are your pictures and videos.',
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
      ...sending,
      name: 'Create a post',
      description: 'Posts text with pictures or a video on LinkedIn, X, Threads, Bluesky or Mastodon. Buffer keeps the files and posts at the time you choose.',
      fields: [
        { key: 'channel', label: 'Where to post', type: 'dropdown', live: true, required: true, help: 'Your pages and profiles in Buffer.' },
        { key: 'text', label: 'Text', type: 'longText', help: 'LinkedIn takes up to 3,000 characters, Threads 500, and X 280 without a paid plan.' },
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: 'LinkedIn takes up to 20. If another network does not take all of them, the first ones go out.' },
        { key: 'video', label: 'Video', type: 'text', placeholder: 'https://', help: 'The web address of one video, such as a reel from Instagram. A post has either pictures or a video.' },
        when,
      ],
      sample: { id: '68a1f2c3d4e5f60718293a4b', status: 'scheduled', time: '2026-12-26T12:00:00.000Z', pictures: 2, videos: 0, picturesLeftOut: 0 },
      shows: (input) => (input['when'] === 'draft' ? null : { text: 'text', pictures: 'pictures', video: 'video', most: MOST_ON_LINKEDIN.characters }),
      choices: { channel: (_input, request) => readChannels(request, NETWORKS, 'LinkedIn page, X or Threads') },
      find: (input, context) => findPost(input, readPost(input), context),
      run: async (input, { request }) => {
        const post = readPost(input)
        const { words, all, video } = post
        if (words.trim() === '' && all.length === 0 && video === '') throw new StepError('badData', 'There is nothing to post: no text, no picture and no video.')
        if (all.length > 0 && video !== '') throw new StepError('badData', 'There are pictures and a video. A post can only have one of them.')
        const channel = await openChannel(request, input)
        if (channel['service'] === 'linkedin') {
          if (all.length > MOST_ON_LINKEDIN.pictures) throw new StepError('badData', `There are ${all.length} pictures. LinkedIn takes at most ${MOST_ON_LINKEDIN.pictures}.`)
          if (words.length > MOST_ON_LINKEDIN.characters) throw new StepError('badData', `The text has ${words.length} characters. LinkedIn takes at most ${MOST_ON_LINKEDIN.characters}.`)
        }
        const files = await upload(request, text(channel, 'organizationId'), video === '' ? all.map(({ url }) => ({ url, kind: 'picture' })) : [{ url: video, kind: 'video' }])
        const sendFirst = (count: number) =>
          create(request, input, {
            text: words,
            assets: files.slice(0, count).map(({ id }, i): JsonObject => (video === '' ? { image: { id, ...(all[i]!.alt ? { metadata: { altText: all[i]!.alt } } : {}) } } : { video: { id } })),
          })
        const fine = SURELY_FINE[text(channel, 'service')] ?? files.length
        let sent = files.length
        const { output } = await sendFirst(sent).catch((error: unknown) => {
          // Nothing was created, so it can be sent again.
          if (!(error instanceof StepError && error.kind === 'badData') || files.length <= fine) throw error
          sent = fine
          return sendFirst(sent)
        })
        return { do: 'next', output: { ...(output as JsonObject), picturesLeftOut: files.length - sent } }
      },
    },
    postVideo: {
      ...sending,
      name: 'Put a video on YouTube',
      description: 'Uploads one video, such as a reel from Instagram. An upright one of up to three minutes becomes a Short.',
      fields: [
        { key: 'channel', label: 'YouTube channel', type: 'dropdown', live: true, required: true, help: 'You connect it in Buffer.' },
        { key: 'video', label: 'Video', type: 'text', mayTurnOutEmpty: true, needsData: true, help: 'The video of an earlier step, or its web address.' },
        { key: 'title', label: 'Title', type: 'text', help: 'YouTube takes up to 100 characters. If this is empty, the first line of the description becomes the title.' },
        { key: 'text', label: 'Description', type: 'longText', help: 'YouTube takes up to 5,000 characters.' },
        {
          key: 'category',
          label: 'Category',
          type: 'dropdown',
          default: '22',
          options: [
            { value: '22', label: 'People and blogs' },
            { value: '26', label: 'How-to and style' },
            { value: '27', label: 'Education' },
            { value: '28', label: 'Science and technology' },
            { value: '19', label: 'Travel and events' },
            { value: '24', label: 'Entertainment' },
            { value: '1', label: 'Film and animation' },
            { value: '10', label: 'Music' },
            { value: '17', label: 'Sports' },
            { value: '15', label: 'Pets and animals' },
            { value: '20', label: 'Gaming' },
            { value: '2', label: 'Cars and vehicles' },
            { value: '23', label: 'Comedy' },
            { value: '25', label: 'News and politics' },
            { value: '29', label: 'Nonprofits' },
          ],
        },
        when,
      ],
      sample: { id: '68a1f2c3d4e5f60718293a4c', status: 'scheduled', time: '2026-12-26T12:00:00.000Z', title: 'The new library', pictures: 0, videos: 1 },
      shows: (input) => (input['when'] === 'draft' ? null : { text: 'text', video: 'video', most: MOST_ON_YOUTUBE.description }),
      choices: { channel: (_input, request) => readChannels(request, YOUTUBE, 'YouTube channel') },
      find: async (input, context) => {
        const { title, description } = readTexts(input)
        const found = await findPost(input, { words: description, all: [], video: text(input, 'video') }, context)
        return found && { ...(found as JsonObject), title }
      },
      run: async (input, { request }) => {
        const video = text(input, 'video').trim()
        if (video === '') throw new StepError('badData', 'There is no video. YouTube takes only videos, no pictures.')
        const { title, description } = readTexts(input)
        if (title === '') throw new StepError('badData', 'A video on YouTube needs a title, and there is no text to make one from.')
        const channel = await openChannel(request, input)
        const [file] = await upload(request, text(channel, 'organizationId'), [{ url: video, kind: 'video' }])
        const { output } = await create(request, input, {
          text: description,
          assets: [{ video: { id: file!.id } }],
          metadata: { youtube: { title, categoryId: text(input, 'category') || '22', type: isShort(file!) ? 'short' : 'regularVideo', madeForKids: false } },
        })
        return { do: 'next', output: { ...(output as JsonObject), title } }
      },
    },
  },
})

interface Post {
  words: string
  all: ReturnType<typeof pictures>
  video: string
}

const readPost = (input: JsonObject): Post => ({ words: text(input, 'text'), all: pictures(input, 'pictures'), video: text(input, 'video').trim() })

/** YouTube refuses the signs < and >. A title that is too long ends after a word. */
function readTexts(input: JsonObject): { title: string; description: string } {
  const plain = (key: string) => text(input, key).replace(/[<>]/g, '').trim()
  const given = plain('title').replace(/\s+/g, ' ')
  const all = plain('text')
  const [first = '', ...rest] = all.split('\n')
  const whole = given === '' ? first.trim() : given
  const title = whole.length <= MOST_ON_YOUTUBE.title ? whole : `${whole.slice(0, MOST_ON_YOUTUBE.title).replace(/\s*\S*$/, '') || whole.slice(0, MOST_ON_YOUTUBE.title - 1)}…`
  // Nobody wants to read the same line twice.
  const description = given === '' && title === whole ? rest.join('\n').trim() : all
  if (description.length > MOST_ON_YOUTUBE.description) throw new StepError('badData', `The description has ${description.length} characters. YouTube takes at most ${MOST_ON_YOUTUBE.description}.`)
  return { title, description }
}

/** Where Buffer could not measure it, a video is most likely a reel. */
const isShort = ({ width, height, durationMs }: Stored): boolean => height >= width && durationMs <= MOST_ON_YOUTUBE.shortMs

/** The page or profile, if Buffer can post there right now. */
async function openChannel(request: Request, input: JsonObject): Promise<JsonObject> {
  const channel = await readChannel(request, text(input, 'channel'))
  const name = text(channel, 'displayName') || text(channel, 'name')
  if (channel['isDisconnected'] === true) throw new StepError('permanent', `Buffer lost its access to “${name}”. Open Buffer, connect it again there, and then continue this run.`)
  if (channel['isLocked'] === true) throw new StepError('permanent', `Buffer has locked “${name}”, because your plan has fewer channels. Unlock it in Buffer, and then continue this run.`)
  return channel
}

async function create(request: Request, input: JsonObject, post: JsonObject): Promise<{ do: 'next'; output: Json }> {
  const data = await ask(request, CREATE, {
    input: {
      channelId: text(input, 'channel'),
      schedulingType: 'automatic',
      mode: input['when'] === 'now' ? 'shareNow' : 'addToQueue',
      ...(input['when'] === 'draft' ? { saveToDraft: true } : {}),
      ...post,
    },
  })
  const result = (data['createPost'] ?? {}) as JsonObject
  if (result['__typename'] !== 'PostActionSuccess') throw explain(result)
  return { do: 'next', output: outputOf(result['post'] as JsonObject, post['assets'] as JsonObject[]) }
}

/** Looks if a post arrived after all. */
async function findPost(input: JsonObject, { words, all, video }: Post, { request, since, others }: ActionContext & { since: number; others: Json[] }): Promise<Json | null> {
  const channel = await readChannel(request, text(input, 'channel'))
  const start = new Date(since - CLOCK_DIFFERENCE_MS).toISOString()
  const data = await look(request, POSTS, {
    input: { organizationId: channel['organizationId']!, filter: { channelIds: [text(input, 'channel')], createdAt: { start } }, sort: [{ field: 'createdAt', direction: 'desc' }] },
  })
  const files = video === '' ? all.length : 1
  const fits = (count: number) => count === files || (video === '' && files > count && count === SURELY_FINE[text(channel, 'service')])
  const known = others.map((other) => (other as JsonObject | null)?.['id'])
  const found = nodes(data['posts']).find((post) => !known.includes(text(post, 'id')) && sameText(text(post, 'text'), words) && fits(list(post['assets']).length))
  if (found) {
    const arrived = list(found['assets']).length
    return video === '' ? { ...(outputOf(found, all.slice(0, arrived).map(() => ({ image: {} }))) as JsonObject), picturesLeftOut: files - arrived } : outputOf(found, [{ video: {} }])
  }
  if (((data['posts'] as JsonObject)['pageInfo'] as JsonObject | undefined)?.['hasNextPage'] === true) {
    throw new StepError('permanent', 'There are too many new posts in Buffer to find out if this one is among them.')
  }
  return null
}

async function readOrganizations(request: Request): Promise<JsonObject[]> {
  return list(((await look(request, ACCOUNT))['account'] as JsonObject | null)?.['organizations'])
}

async function readChannels(request: Request, networks: Record<string, string>, wanted: string): Promise<Choice[]> {
  const organizations = await readOrganizations(request)
  const found = await Promise.all(organizations.map((o) => look(request, CHANNELS, { input: { organizationId: o['id']! } })))
  const choices = found.flatMap((data, i) =>
    list(data['channels'])
      .filter((channel) => text(channel, 'service') in networks)
      .map((channel) => {
        const network = networks[text(channel, 'service')]!
        const kind = text(channel, 'descriptor')
        // Buffer still says "Twitter" for X.
        const about = [kind, !kind.includes(network) && network, organizations.length > 1 && text(organizations[i]!, 'name')].filter(Boolean)
        const trouble = channel['isDisconnected'] === true ? ', has to be connected again in Buffer' : channel['isLocked'] === true ? ', locked in Buffer' : ''
        return { value: text(channel, 'id'), label: `${text(channel, 'displayName') || text(channel, 'name')} (${about.join(', ')})${trouble}`, group: network }
      }),
  )
  if (choices.length === 0) throw new StepError('permanent', `Your Buffer account has no ${wanted} yet. Open Buffer, connect it there under Channels, and then load this list again.`)
  return choices.sort((a, b) => Number(b.group === 'LinkedIn') - Number(a.group === 'LinkedIn'))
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

function outputOf(post: JsonObject, files: JsonObject[]): Json {
  const videos = files.filter((file) => 'video' in file).length
  return { id: text(post, 'id'), status: text(post, 'status'), time: post['dueAt'] ?? null, pictures: files.length - videos, videos }
}

/** Buffer may shorten links and tidy up spaces, so neither of them counts. */
function sameText(a: string, b: string): boolean {
  const plain = (value: string) => value.replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').trim()
  return plain(a) === plain(b)
}
