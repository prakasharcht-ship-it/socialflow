import { answerToError, defineConnector, readAnswer, StepError, text, type Item, type Request } from '#connector-kit'
import type { Field, Json, JsonObject, Picture } from '#shared'

// Instagram API with Unified Login. Official documentation:
// https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
const SITE = 'graph.facebook.com'
const API = `https://${SITE}/v27.0`
const POST_FIELDS = 'id,caption,media_type,media_url,permalink,timestamp,alt_text,children{id,media_type,media_url,alt_text}'
const NEWEST = 25
const HOUR_MS = 60 * 60_000

const token: Field = {
  key: 'token',
  label: 'Access token',
  type: 'secret',
  required: true,
  help: 'The long text that Meta shows after “Generate token”. Meta shows it only once.',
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
  video: '',
  videosLeftOut: 0,
}

const FADES = { parts: ['pictures', 'video'], again: 'getPost', from: { post: 'id' } }

export default defineConnector({
  key: 'instagram',
  name: 'Instagram',
  icon: '◎',
  version: '1.0.0',
  description: 'Reads the posts of your own Instagram account.',
  facts: {
    kind: 'social',
    cost: 'Free.',
    approval: 'A professional account that is public, and a free Meta app of your own that belongs to your business portfolio. Meta does not have to check it, because it reads only your own account.',
    limits: 'The access token works until you take it back, unless you chose an end for it in your Meta app.',
  },
  signIns: {
    token: {
      name: 'Your own Meta app',
      description: 'An access token from your own free Meta app.',
      how: [
        'In the Instagram app, switch your account to a professional account. It is free. The account has to be public.',
        'Open https://developers.facebook.com/apps and press “Create app”. Choose only “Manage messaging & content on Instagram”, and then your business portfolio.',
        'On the page of your new app, open “Customize”, and then “API setup with Unified login”.',
        'Under “Configure your app”, press “Create new configuration”. With “Edit permissions”, take out the two for ads, ads_management and ads_read. Then press “Use this configuration”. Leave the box for a redirect URL empty.',
        'Under “Generate access tokens”, press “Add account” and invite your Instagram account. Accept it on instagram.com, under Settings, Website permissions, Apps and websites, Tester invites. Then load the page of Meta again.',
        'Press “Generate token” and choose only this Instagram account. Lintel needs no ad account. If Meta does not go on without one, a new and empty one costs nothing, as long as you add no card.',
        'Copy the long text, and paste it below.',
      ],
      fields: [token],
      sites: () => [SITE],
      attach: (values, { url }) => url.searchParams.set('access_token', text(values, 'token').trim()),
      problems: (values) => {
        const given = text(values, 'token').trim()
        if (/^[0-9a-f]{32}$/i.test(given)) return ['This looks like the app secret. Lintel needs the access token, which is much longer. Meta shows it after “Generate token”.']
        if (/^IG/.test(given)) return ['This token is from “API setup with Instagram login”. Lintel needs one from “API setup with Unified login”, on the same page of your Meta app.']
        return []
      },
      test: async (_values, request) => {
        await findAccount(request)
        return true
      },
    },
  },
  triggers: {
    newPost: {
      name: 'When you post on Instagram',
      description: 'Starts for each new post with pictures. You can also choose reels and other videos.',
      kind: 'check',
      connection: 'required',
      fields: [
        {
          key: 'which',
          label: 'Which posts',
          type: 'dropdown',
          default: 'pictures',
          options: [
            { value: 'pictures', label: 'Posts with pictures' },
            { value: 'videos', label: 'Reels and other videos' },
            { value: 'all', label: 'Every post' },
          ],
          help: 'YouTube takes only videos. LinkedIn, X and Threads take both.',
        },
      ],
      sample,
      tells: ['caption'],
      fades: FADES,
      look: async (input, request) => {
        const answer = await read(request, `${API}/${await findAccount(request)}/media?${new URLSearchParams({ fields: POST_FIELDS, limit: String(NEWEST) })}`)
        const list = Array.isArray(answer['data']) ? (answer['data'] as JsonObject[]) : []
        return list
          .map(readPost)
          .filter(({ kind }) => input['which'] === 'all' || kind === (input['which'] === 'videos' ? 'video' : 'pictures'))
          .map(({ missing: _, kind: __, ...post }): Item => ({ key: post.id, data: post as unknown as Json }))
          .reverse()
      },
    },
  },
  actions: {
    getPost: {
      name: 'Get a post again',
      description: 'Links to pictures and videos on Instagram stop working after a while. This step gets fresh ones, so put it right before the step that uses them.',
      connection: 'required',
      fields: [{ key: 'post', label: 'ID of the post', type: 'text', required: true, default: '{{trigger.id}}' }],
      sample,
      fades: FADES,
      repeat: () => 'safe',
      really: () => null,
      run: async (input, { request }) => {
        const { missing, kind, ...post } = readPost(await read(request, `${API}/${encodeURIComponent(text(input, 'post').trim())}?${new URLSearchParams({ fields: POST_FIELDS })}`))
        if (missing > 0 && kind === 'video') throw new StepError('temporary', 'Instagram does not give out this video. Most often that is because of the music in it. Then you have to upload the video by hand.')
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
  /** The address of the video, if the post is one. Empty if there are pictures. */
  video: string
  videosLeftOut: number
  /** Pictures without an address, or the video. */
  missing: number
  kind: 'pictures' | 'video'
}

function readPost(post: JsonObject): Post {
  const children = (post['children'] as JsonObject | undefined)?.['data']
  const media = post['media_type'] === 'CAROUSEL_ALBUM' && Array.isArray(children) ? (children as JsonObject[]) : [post]
  const images = media.filter((item) => item['media_type'] === 'IMAGE')
  const found = images.filter((item) => text(item, 'media_url') !== '')
  // A post of videos alone has one that stands for it. Next to pictures, videos are left out.
  const film = images.length === 0 ? media[0] : undefined
  const video = film ? text(film, 'media_url') : ''
  return {
    id: text(post, 'id'),
    caption: text(post, 'caption'),
    link: text(post, 'permalink'),
    time: text(post, 'timestamp'),
    pictures: found.map((item) => ({ url: text(item, 'media_url'), alt: text(item, 'alt_text') })),
    video,
    videosLeftOut: media.length - images.length - (film ? 1 : 0),
    missing: film ? Number(video === '') : images.length - found.length,
    kind: film ? 'video' : 'pictures',
  }
}

/** The token belongs to a business and not to an Instagram account, so Meta has to say which account it opens. */
async function findAccount(request: Request): Promise<string> {
  const answer = await read(request, `${API}/me/assigned_instagram_accounts?fields=id,username`)
  const found = Array.isArray(answer['data']) ? (answer['data'] as JsonObject[]) : []
  if (found.length === 1) return encodeURIComponent(text(found[0]!, 'id'))
  if (found.length === 0) throw new StepError('signIn', 'This access token opens no Instagram account. Make a new one in your Meta app, and choose your Instagram account when Meta asks.')
  const names = found.map((account) => text(account, 'username')).join(', ')
  throw new StepError('signIn', `This access token opens ${found.length} Instagram accounts: ${names}. Make a new one in your Meta app, and choose only the account whose posts Lintel should read.`)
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
  if ([4, 17, 32, 613, 80002].includes(code)) return new StepError('temporary', 'Instagram says Lintel asked too often. Lintel waits an hour.', { retryAfterMs: HOUR_MS })
  if (code === 1 || code === 2 || error['is_transient'] === true) return new StepError('temporary', `Instagram has a problem of its own right now. It said: ${said}`)
  if (code === 10 || (code >= 200 && code < 300)) return new StepError('permanent', `The access token is not allowed to read this. Make a new one in your Meta app for your own account. Instagram said: ${said}`)
  if (code === 100 && Number(error['error_subcode']) === 33) return new StepError('permanent', 'This post is no longer on Instagram, or it belongs to another account.')
  return new StepError('badData', `Instagram did not accept the request. It said: ${said}`)
}
