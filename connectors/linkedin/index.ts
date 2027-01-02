import { defineConnector, harmless, pictures, StepError, text, type Request } from '#connector-kit'
import type { Json, JsonObject, Picture } from '#shared'
import { ask, FILE_SITE, finish, inLittle, prepare, readMe, SCOPES, sendFile, SITE } from './api.ts'

/** LinkedIn takes 20 pictures. Each one needs three requests, and Cloudflare's free plan allows 50 for one step. */
const MOST = { characters: 3000, pictures: 15, alt: 4000, videoParts: 20 }
const MB = 1024 * 1024
/** How large LinkedIn wants the parts of a video. */
const PART = 4 * MB
/** LinkedIn prepares a video for a while. Lintel asks after these waits if it is done. */
const ASK_AGAIN_AFTER_SECONDS = [3, 5, 10, 20, 30]

export default defineConnector({
  key: 'linkedin',
  name: 'LinkedIn',
  icon: 'in',
  version: '1.0.0',
  description: 'Posts on your own LinkedIn profile, directly and without Buffer.',
  // Without these words, a post for LinkedIn goes through Buffer, because only that can reach a page.
  onlyIfSaid: /\bwithout buffer\b|\bdirectly (on|to) linked ?in\b/i,
  facts: {
    kind: 'social',
    cost: 'Free. It takes no place in your Buffer account.',
    approval: 'A free LinkedIn app of your own. LinkedIn does not check it, because it posts only on your own profile. For a company page, LinkedIn wants a registered organization and checks a request.',
    limits: `The approval lasts 60 days, then you approve again with one tap. A post has up to 3,000 characters, and up to ${MOST.pictures} pictures or one video of up to ${(MOST.videoParts * PART) / MB} MB.`,
  },
  signIns: {
    app: {
      name: 'Your own LinkedIn app',
      description: 'You approve on the page of LinkedIn that your own free LinkedIn app may post for you.',
      how: [
        'Open https://www.linkedin.com/developers/apps/new and sign in to LinkedIn.',
        'Give the app a name, such as “My posts”. The word LinkedIn may not be in it. Choose your company page, add any square picture as the logo, and create the app.',
        'Open “Products”, and request access to “Share on LinkedIn” and to “Sign In with LinkedIn using OpenID Connect”. Both are there right away.',
        'Open “Auth”. Under “Authorized redirect URLs”, add the return address that is shown below, and save.',
        'On the same page, copy the client ID and the primary client secret, and paste them below.',
        'Press “Save, then approve” here, and press “Allow” on the page of LinkedIn.',
      ],
      fields: [
        { key: 'clientId', label: 'Client ID', type: 'text', required: true, placeholder: '77abcdefghijkl' },
        { key: 'clientSecret', label: 'Primary client secret', type: 'secret', required: true },
      ],
      sites: () => [SITE, FILE_SITE],
      attach: (values, { url, headers }) => {
        // The other pages of LinkedIn have no business with it.
        if (url.host === SITE || url.pathname.startsWith('/dms-uploads/')) headers.set('authorization', `Bearer ${text(values, 'accessToken')}`)
      },
      test: async (_values, request) => {
        await readMe(request)
        return true
      },
      approval: {
        address: (values, { redirect, state }) => `https://${FILE_SITE}/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: text(values, 'clientId').trim(), redirect_uri: redirect, state, scope: SCOPES })}`,
        finish: (values, { redirect, code }, request) => finish({ id: text(values, 'clientId').trim(), secret: text(values, 'clientSecret').trim() }, redirect, code, request),
      },
    },
  },
  triggers: {},
  actions: {
    createPost: {
      name: 'Post on your profile',
      description: 'Posts text with pictures or a video on your own LinkedIn profile, right away. Everyone can see it.',
      connection: 'required',
      fields: [
        { key: 'text', label: 'Text', type: 'longText', help: 'LinkedIn takes up to 3,000 characters.' },
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: `Up to ${MOST.pictures}. If there are more, the first ones go out.` },
        { key: 'video', label: 'Video', type: 'text', placeholder: 'https://', help: 'The web address of one video, such as a reel from Instagram. A post has either pictures or a video.' },
      ],
      sample: { id: 'urn:li:share:7000000000000000000', link: 'https://www.linkedin.com/feed/update/urn:li:share:7000000000000000000/', pictures: 2, videos: 0, picturesLeftOut: 0 },
      // This permission can not read posts, so Lintel can not look if one arrived.
      repeat: () => 'ask',
      really: () => 'This really posts on your LinkedIn profile, right away.',
      shows: () => ({ text: 'text', pictures: 'pictures', video: 'video', most: MOST.characters }),
      slow: true,
      run: async (input, { request, sizeOf, now }) => {
        const words = text(input, 'text').trim()
        const all = pictures(input, 'pictures')
        const video = text(input, 'video').trim()
        if (words === '' && all.length === 0 && video === '') throw new StepError('badData', 'There is nothing to post: no text, no picture and no video.')
        if (all.length > 0 && video !== '') throw new StepError('badData', 'There are pictures and a video. A post can only have one of them.')
        if (words.length > MOST.characters) throw new StepError('badData', `The text has ${words.length} characters. LinkedIn takes at most ${MOST.characters}.`)

        const me = await readMe(request)
        const chosen = all.slice(0, MOST.pictures)
        const content = video === '' ? await uploadPictures(request, now, me, chosen) : { media: { id: await uploadVideo(request, now, me, video, await sizeOf({ address: video, kind: 'video' })) } }
        const response = await ask(request, now, 'posts', {
          author: me,
          commentary: inLittle(words),
          visibility: 'PUBLIC',
          distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
          ...(content && { content }),
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        })
        const id = response.headers.get('x-restli-id') ?? ''
        const output: Json = { id, link: id === '' ? '' : `https://www.linkedin.com/feed/update/${id}/`, pictures: chosen.length, videos: video === '' ? 0 : 1, picturesLeftOut: all.length - chosen.length }
        return { do: 'next', output }
      },
    },
  },
})

/** One after the other, so that their order is certain. */
async function uploadPictures(request: Request, now: number, owner: string, all: Picture[]): Promise<JsonObject | null> {
  const images: JsonObject[] = []
  for (const { url, alt } of all) {
    const place = await prepare(request, now, 'images', 'initializeUpload', { owner })
    await sendFile(request, text(place, 'uploadUrl'), { address: url, kind: 'picture' })
    images.push({ id: text(place, 'image'), ...(alt === '' ? {} : { altText: alt.slice(0, MOST.alt) }) })
  }
  if (images.length === 0) return null
  return images.length === 1 ? { media: images[0]! } : { multiImage: { images } }
}

/** LinkedIn takes a video in parts of 4 MB. Each part is fetched and passed on by itself, so nothing large is ever kept. */
async function uploadVideo(request: Request, now: number, owner: string, address: string, size: number): Promise<string> {
  if (size > MOST.videoParts * PART) throw new StepError('badData', `The video has ${Math.ceil(size / MB)} MB. Lintel can pass on up to ${(MOST.videoParts * PART) / MB} MB to LinkedIn.`)
  const place = await prepare(request, now, 'videos', 'initializeUpload', { owner, fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false })
  const video = text(place, 'video')
  const uploadedPartIds: string[] = []
  for (const part of (place['uploadInstructions'] ?? []) as JsonObject[]) {
    const { headers } = await sendFile(request, text(part, 'uploadUrl'), { address, kind: 'video', part: { first: Number(part['firstByte']), last: Number(part['lastByte']) } })
    uploadedPartIds.push((headers.get('etag') ?? '').replace(/^"|"$/g, ''))
  }
  await prepare(request, now, 'videos', 'finalizeUpload', { video, uploadToken: text(place, 'uploadToken'), uploadedPartIds })

  for (const seconds of ASK_AGAIN_AFTER_SECONDS) {
    await new Promise((done) => setTimeout(done, seconds * 1000))
    const response = await harmless(() => ask(request, now, `videos/${encodeURIComponent(video)}`)).catch((error: unknown) => {
      // This permission may not allow looking. Then LinkedIn finishes the video after the post.
      if (error instanceof StepError && error.kind === 'permanent') return null
      throw error
    })
    if (response === null) return video
    const { status, processingFailureReason } = JSON.parse(response.text) as { status?: string; processingFailureReason?: string }
    if (status === 'AVAILABLE') return video
    if (status === 'PROCESSING_FAILED') throw new StepError('badData', `LinkedIn could not use the video. It said: ${processingFailureReason ?? 'nothing'}`)
  }
  throw new StepError('temporary', 'LinkedIn needs very long to prepare the video.')
}
