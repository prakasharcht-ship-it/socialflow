import { answerToError, defineConnector, readAnswer, StepError, text, type Item, type Request } from '#connector-kit'
import type { Field, Json, JsonObject, Picture } from '#shared'

// Instagram API with Instagram Login. Official documentation:
// https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login
const SITE = 'graph.instagram.com'
const API = `https://${SITE}/v27.0`
const POST_FIELDS = 'id,caption,media_type,media_url,permalink,timestamp,alt_text,children{id,media_type,media_url,alt_text}'
const NEWEST = 25
const DAY = 86_400
const HOUR_MS = 60 * 60_000

const token: Field = {
  key: 'token',
  label: 'Access token',
  type: 'secret',
  required: true,
  help: 'The long text that Meta shows after “Generate token”. It works for 60 days, and Lintel renews it every week by itself.',
}

const sample = {
  id: '17900000000000000',
  caption: 'The new library opens its doors.',
  link: 'https://www.instagram.com/p/EXAMPLE/',
  time: '2026-12-26T10:00:00+0000',
  pictures: [
    { url: 'https://example.com/1.jpg', alt: '' },
    { url: 'https://example.com/2.jpg', alt: '' },
  ],
  videosLeftOut: 0,
}

const FADES = { part: 'pictures', again: 'getPost', from: { post: 'id' } }

export default defineConnector({
  key: 'instagram',
  name: 'Instagram',
  icon: '◎',
  version: '1.0.0',
  description: 'Reads the posts of your own Instagram account.',
  facts: {
    cost: 'Free.',
    approval: 'A professional account that is public, and a free Meta app of your own. Meta does not have to check it, because it reads only your own account.',
    limits: 'The access token ends after 60 days. Lintel renews it every week.',
  },
  signIns: {
    token: {
      name: 'Your own Meta app',
      description: 'An access token from your own free Meta app.',
      how: [
        'In the Instagram app, switch your account to a professional account. It is free. The account has to be public.',
        'Open https://developers.facebook.com/apps and press “Create app”. Choose “Other”, then “Business”, and give it any name.',
        'On the page of your new app, find “Instagram” and press “Set up”.',
        'Under “Generate access tokens”, add your Instagram account and log in to Instagram.',
        'Press “Generate token”, copy the long text, and paste it below.',
      ],
      fields: [token],
      sites: () => [SITE],
      attach: (values, { url }) => url.searchParams.set('access_token', text(values, 'token').trim()),
      problems: (values) =>
        /^[0-9a-f]{32}$/i.test(text(values, 'token').trim()) ? ['This looks like the app secret. Lintel needs the access token, which is much longer. Meta shows it after “Generate token”.'] : [],
      test: async (_values, request) => {
        await read(request, `${API}/me?fields=user_id,username`)
        return true
      },
      byHand: { lastsSeconds: 60 * DAY, renewAfterSeconds: 25 * 60 * 60 },
      renew: async (values, request) => {
        const address = `https://${SITE}/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: text(values, 'token').trim() })}`
        let answer: JsonObject
        try {
          answer = await read(request, address)
        } catch (error) {
          // The old one can still work for weeks. Only a token that Instagram no longer knows is lost.
          if (error instanceof StepError && error.kind !== 'signIn') throw new StepError('temporary', error.message)
          throw error
        }
        const fresh = answer['access_token']
        if (typeof fresh !== 'string' || fresh === '') throw new StepError('temporary', 'Instagram did not send a new token.')
        return { secrets: { token: fresh }, lastsSeconds: Number(answer['expires_in']) || 60 * DAY }
      },
    },
  },
  triggers: {
    newPost: {
      name: 'When you post on Instagram',
      description: 'Starts for each new post with one or more pictures. Reels and videos do not start anything yet.',
      kind: 'check',
      connection: 'required',
      fields: [],
      sample,
      tells: ['caption'],
      fades: FADES,
      look: async (_input, request) => {
        const answer = await read(request, `${API}/me/media?${new URLSearchParams({ fields: POST_FIELDS, limit: String(NEWEST) })}`)
        const list = Array.isArray(answer['data']) ? (answer['data'] as JsonObject[]) : []
        return list
          .map(readPost)
          .filter((post) => post.pictures.length > 0 || post.missing > 0)
          .map(({ missing: _, ...post }): Item => ({ key: post.id, data: post as unknown as Json }))
          .reverse()
      },
    },
  },
  actions: {
    getPost: {
      name: 'Get a post again',
      description: 'Links to pictures on Instagram stop working after a while. This step gets fresh ones, so put it right before the step that uses the pictures.',
      connection: 'required',
      fields: [{ key: 'post', label: 'ID of the post', type: 'text', required: true, default: '{{trigger.id}}' }],
      sample,
      fades: FADES,
      repeat: () => 'safe',
      really: () => null,
      run: async (input, { request }) => {
        const { missing, ...post } = readPost(await read(request, `${API}/${encodeURIComponent(text(input, 'post').trim())}?${new URLSearchParams({ fields: POST_FIELDS })}`))
        // Better late than a post without one of its pictures.
        if (missing > 0) throw new StepError('temporary', `Instagram does not give ${missing === 1 ? 'one of the pictures' : `${missing} of the pictures`} of this post right now.`)
        return { do: 'next', output: post as unknown as Json }
      },
    },
  },
})

interface Post {
  id: string
  caption: string
  link: string
  time: string
  pictures: Picture[]
  videosLeftOut: number
  /** Pictures without an address. */
  missing: number
}

function readPost(post: JsonObject): Post {
  const children = (post['children'] as JsonObject | undefined)?.['data']
  const media = post['media_type'] === 'CAROUSEL_ALBUM' && Array.isArray(children) ? (children as JsonObject[]) : [post]
  const images = media.filter((item) => item['media_type'] === 'IMAGE')
  const found = images.filter((item) => text(item, 'media_url') !== '')
  return {
    id: text(post, 'id'),
    caption: text(post, 'caption'),
    link: text(post, 'permalink'),
    time: text(post, 'timestamp'),
    pictures: found.map((item) => ({ url: text(item, 'media_url'), alt: text(item, 'alt_text') })),
    videosLeftOut: media.length - images.length,
    missing: images.length - found.length,
  }
}

async function read(request: Request, address: string): Promise<JsonObject> {
  const response = await request(address)
  const answer = readAnswer(response.text, response.cutShort)
  const data = typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : null
  if (data?.['error']) throw explain(data['error'] as JsonObject)
  if (response.status < 200 || response.status >= 300) throw answerToError(response.status, answer, response.headers)
  if (!data) throw new StepError('temporary', 'Instagram answered in a form that Lintel does not understand.')
  return data
}

/** Meta sends its own numbers for each kind of problem. */
function explain(error: JsonObject): StepError {
  const code = Number(error['code'])
  const said = text(error, 'message').slice(0, 300)
  if (code === 190 || code === 102) return new StepError('signIn', `Instagram no longer accepts the access token. Make a new one in your Meta app and enter it here. Instagram said: ${said}`)
  if ([4, 17, 32, 613].includes(code)) return new StepError('temporary', 'Instagram says Lintel asked too often. Lintel waits an hour.', { retryAfterMs: HOUR_MS })
  if (code === 1 || code === 2 || error['is_transient'] === true) return new StepError('temporary', `Instagram has a problem of its own right now. It said: ${said}`)
  if (code === 10 || (code >= 200 && code < 300)) return new StepError('permanent', `The access token is not allowed to read this. Make a new one in your Meta app for your own account. Instagram said: ${said}`)
  if (code === 100 && Number(error['error_subcode']) === 33) return new StepError('permanent', 'This post is no longer on Instagram, or it belongs to another account.')
  return new StepError('badData', `Instagram did not accept the request. It said: ${said}`)
}
