import { defineConnector, pictures, StepError, text, type Request } from '#connector-kit'
import type { Json, JsonObject, Picture } from '#shared'
import { finish, NotThereYet, read, renew, send, SITE } from './api.ts'

const MOST = { characters: 500, pictures: 20, alt: 1000 }
/** Threads fetches the files itself. Lintel asks after these waits if it is done. A video needs longer. */
const ASK_AGAIN_AFTER_SECONDS = { picture: [2, 3, 5, 10, 20, 30], video: [10, 20, 30, 60, 60, 60] }
/** Meta asks for about 30 seconds between the last file and the post. Words alone need no wait. */
const REST_SECONDS = 30
const LOOK_AGAIN_AFTER_SECONDS = [5, 10, 20, 30, 60]
/** The engine waits ten minutes for a slow step. Publishing may need four of them. */
const READY_WITHIN_MS = 5 * 60_000
/** The clocks of Threads and Lintel may differ a little. */
const CLOCK_DIFFERENCE_MS = 60_000
const NEWEST = 50
/** Threads gives out at most this many at once. */
const MOST_READ = 100
const KINDS: Record<string, string> = { IMAGE: 'pictures', CAROUSEL_ALBUM: 'pictures', VIDEO: 'video' }

export default defineConnector({
  key: 'threads',
  name: 'Threads',
  icon: '@',
  version: '1.0.0',
  description: 'Posts on your own Threads profile, directly and without Buffer.',
  // Without the word, a post for several networks goes through Buffer.
  onlyIfSaid: /\bthreads\b/i,
  facts: {
    kind: 'social',
    cost: 'Free. It takes no place in your Buffer account.',
    approval: 'A free Meta app of your own, with the use case for Threads. Meta does not have to check it, because it posts only on your own profile.',
    limits: 'Threads allows 250 posts a day. A post has up to 500 characters, and up to 20 pictures or one video of five minutes.',
  },
  signIns: {
    app: {
      name: 'Your own Meta app',
      description: 'You approve on the page of Threads that your own free Meta app may post for you.',
      how: [
        'Open https://developers.facebook.com/apps and press “Create app”. Choose only “Access the Threads API”.',
        'On the page of the new app, open “Customize” next to “Access the Threads API”, and add the permission “threads_content_publish”.',
        'Open “Settings” there. Paste the return address that is shown below into all three boxes for addresses, and save.',
        'Open “App roles”, then “Roles”, press “Add people”, choose “Threads Tester”, and enter the name of your Threads profile.',
        'Open https://www.threads.com/settings/account, then “Website permissions” and “Invites”, and accept.',
        'Back in the settings of the use case, copy the Threads app ID and the Threads app secret, and paste them below. They are not the same as the other app ID and secret on that page.',
        'Press “Save, then approve” here, and allow everything that Threads asks.',
      ],
      fields: [
        { key: 'appId', label: 'Threads app ID', type: 'text', required: true, placeholder: '1234567890123456' },
        { key: 'appSecret', label: 'Threads app secret', type: 'secret', required: true },
      ],
      problems: (values) => (/^\d{10,20}$/.test(text(values, 'appId').trim()) ? [] : ['The Threads app ID has only digits. Copy it again from the settings of the use case.']),
      sites: () => [SITE],
      attach: (values, { headers }) => headers.set('authorization', `Bearer ${text(values, 'accessToken')}`),
      test: async (_values, request) => {
        await read(request, 'me', { fields: 'id,username' })
        return true
      },
      approval: {
        address: (values, { redirect, state }) =>
          `https://threads.com/oauth/authorize?${new URLSearchParams({ client_id: text(values, 'appId').trim(), redirect_uri: redirect, scope: 'threads_basic,threads_content_publish', response_type: 'code', state })}`,
        finish: (values, { redirect, code }, request) => finish({ id: text(values, 'appId').trim(), secret: text(values, 'appSecret').trim() }, redirect, code, request),
      },
      renew: (values, request) => renew(text(values, 'accessToken'), request),
    },
  },
  triggers: {},
  actions: {
    listPosts: {
      name: 'Get your newest posts',
      description: 'Reads what is already on your own profile, such as to see what is still missing there. It posts nothing.',
      connection: 'required',
      fields: [{ key: 'most', label: 'How many at most', type: 'number', default: 25, help: `Up to ${MOST_READ}.` }],
      sample: { count: 1, posts: [{ id: '17900000000000000', text: 'The new library opens its doors.', kind: 'pictures', time: '2026-12-26T10:00:00+0000', link: 'https://www.threads.com/@studio/post/EXAMPLE' }] },
      repeat: () => 'safe',
      really: () => null,
      run: async (input, { request }) => {
        const most = Number(input['most'] ?? 25)
        if (!Number.isInteger(most) || most < 1 || most > MOST_READ) throw new StepError('badData', `“How many at most” takes a whole number from 1 to ${MOST_READ}.`)
        const answer = await read(request, 'me/threads', { fields: 'id,text,timestamp,permalink,media_type', limit: String(most) })
        const posts = (Array.isArray(answer['data']) ? (answer['data'] as JsonObject[]) : [])
          // What somebody else wrote is not a post of yours.
          .filter((post) => text(post, 'media_type') !== 'REPOST_FACADE')
          .slice(0, most)
          .map((post) => ({ id: text(post, 'id'), text: text(post, 'text'), kind: KINDS[text(post, 'media_type')] ?? 'text', time: text(post, 'timestamp'), link: text(post, 'permalink') }))
        return { do: 'next', output: { count: posts.length, posts } }
      },
    },
    createPost: {
      name: 'Post on Threads',
      description: 'Posts text with pictures or a video on your own profile, right away.',
      connection: 'required',
      fields: [
        { key: 'text', label: 'Text', type: 'longText', help: `Threads takes up to ${MOST.characters} characters.` },
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: `Up to ${MOST.pictures}.` },
        { key: 'video', label: 'Video', type: 'text', placeholder: 'https://', help: 'The web address of one video, such as a reel from Instagram. A post has either pictures or a video.' },
      ],
      sample: { id: '17900000000000000', link: 'https://www.threads.com/@studio/post/EXAMPLE', pictures: 2, videos: 0 },
      repeat: () => 'ask',
      really: () => 'This really posts on your Threads profile, right away.',
      shows: () => ({ text: 'text', pictures: 'pictures', video: 'video', most: MOST.characters }),
      slow: true,
      find: async (input, { request, since, others }) => {
        const answer = await read(request, 'me/threads', { fields: 'id,text,timestamp,permalink', limit: String(NEWEST) })
        const posts = Array.isArray(answer['data']) ? (answer['data'] as JsonObject[]) : []
        const known = others.map((other) => (other as JsonObject | null)?.['id'])
        const found = posts.find((post) => Date.parse(text(post, 'timestamp')) >= since - CLOCK_DIFFERENCE_MS && !known.includes(text(post, 'id')) && plain(text(post, 'text')) === plain(text(input, 'text')))
        return found ? outputOf(input, text(found, 'id'), text(found, 'permalink')) : null
      },
      run: async (input, { request }) => {
        const words = text(input, 'text').trim()
        const all = pictures(input, 'pictures')
        const video = text(input, 'video').trim()
        if (words === '' && all.length === 0 && video === '') throw new StepError('badData', 'There is nothing to post: no text, no picture and no video.')
        if (all.length > 0 && video !== '') throw new StepError('badData', 'There are pictures and a video. A post can only have one of them.')
        if (all.length > MOST.pictures) throw new StepError('badData', `There are ${all.length} pictures. Threads takes at most ${MOST.pictures}.`)
        const length = lengthOnThreads(words)
        if (length > MOST.characters) throw new StepError('badData', `The text has ${length} characters. Threads takes at most ${MOST.characters}, and an emoji counts as several.`)

        // Nobody sees anything of this until it is published, and Threads throws it away after a day.
        const started = Date.now()
        const me = text(await read(request, 'me', { fields: 'id' }), 'id')
        const prepared = await prepare(request, me, words, all, video)
        if (all.length > 0 || video !== '') await wait(REST_SECONDS)
        if (Date.now() - started > READY_WITHIN_MS) throw new StepError('temporary', 'Threads needs very long to load the files.')
        const id = text(await publish(request, me, prepared), 'id')
        const about = await read(request, id, { fields: 'permalink' }).catch(() => ({}))
        return { do: 'next', output: outputOf(input, id, text(about, 'permalink')) }
      },
    },
  },
})

function outputOf(input: JsonObject, id: string, link: string): Json {
  return { id, link, pictures: pictures(input, 'pictures').length, videos: text(input, 'video').trim() === '' ? 0 : 1 }
}

/** Threads counts the bytes of an emoji, and everything else as one. */
function lengthOnThreads(words: string): number {
  return [...words].reduce((sum, sign) => sum + (/\p{Extended_Pictographic}/u.test(sign) ? new TextEncoder().encode(sign).length : 1), 0)
}

/** Lets Threads fetch everything for the post, and waits until it is ready. */
async function prepare(request: Request, me: string, words: string, all: Picture[], video: string): Promise<string> {
  const make = async (fields: Record<string, string>) => {
    try {
      return text(await patiently(() => send(request, `${me}/threads`, fields)), 'id')
    } catch (error) {
      // Nothing was posted yet, so a lost answer is no reason to worry.
      if (error instanceof StepError) throw new StepError(error.kind, error.message, error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs })
      throw error
    }
  }
  const saying: Record<string, string> = words === '' ? {} : { text: words }
  const picture = ({ url, alt }: Picture) => ({ media_type: 'IMAGE', image_url: url, ...(alt === '' ? {} : { alt_text: alt.slice(0, MOST.alt) }) })

  if (video !== '') return ready(request, await make({ media_type: 'VIDEO', video_url: video, ...saying }), 'video')
  if (all.length === 0) return ready(request, await make({ media_type: 'TEXT', ...saying }), 'picture')
  if (all.length === 1) return ready(request, await make({ ...picture(all[0]!), ...saying }), 'picture')
  const children: string[] = []
  // One after the other, so that their order is certain and Meta is not flooded.
  for (const one of all) children.push(await make({ ...picture(one), is_carousel_item: 'true' }))
  // Threads says that a picture does not exist while it is still loading it.
  for (const child of children) await ready(request, child, 'picture')
  return ready(request, await make({ media_type: 'CAROUSEL', children: children.join(','), ...saying }), 'picture')
}

async function ready(request: Request, id: string, kind: keyof typeof ASK_AGAIN_AFTER_SECONDS): Promise<string> {
  for (const seconds of ASK_AGAIN_AFTER_SECONDS[kind]) {
    const state = await patiently(() => read(request, id, { fields: 'status,error_message' }))
    if (state['status'] === 'FINISHED' || state['status'] === 'PUBLISHED') return id
    if (state['status'] === 'ERROR' || state['status'] === 'EXPIRED') throw new StepError('badData', `Threads could not use the ${kind}. It said: ${text(state, 'error_message') || 'nothing'}`)
    await wait(seconds)
  }
  throw new StepError('temporary', `Threads needs very long to load the ${kind}.`)
}

/** Publishing the same thing again gives the same post, so a lost answer can simply be asked for once more. */
async function publish(request: Request, me: string, id: string): Promise<JsonObject> {
  const once = () => patiently(() => send(request, `${me}/threads_publish`, { creation_id: id }))
  try {
    return await once()
  } catch (error) {
    if (!(error instanceof StepError) || error.received !== 'unknown') throw error
    await wait(3)
    return once()
  }
}

/** Only for "I do not know this file": then nothing has happened, and it can be asked again. */
async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (const seconds of LOOK_AGAIN_AFTER_SECONDS) {
    try {
      return await ask()
    } catch (error) {
      if (!(error instanceof NotThereYet)) throw error
      await wait(seconds)
    }
  }
  return ask()
}

const wait = (seconds: number) => new Promise<void>((done) => setTimeout(done, seconds * 1000))

/** Threads may tidy up links and spaces. */
const plain = (words: string): string => words.replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').trim()
