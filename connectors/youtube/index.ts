import { defineConnector, readAnswer, StepError, text, type OutboundResponse, type Request } from '#connector-kit'
import type { Json, JsonObject } from '#shared'
import { googleError, googleSignIn, readError } from '../google/sign-in.ts'
import { CATEGORIES, MOST_ON_YOUTUBE, readTexts } from './words.ts'

// YouTube Data API. Official documentation:
// https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
// Since November 2026, videos from small projects are no longer kept private:
// https://developers.google.com/youtube/v3/revision_history
const SITE = 'youtube.googleapis.com'
/** YouTube may send the video itself here. */
const OTHER_SITE = 'www.googleapis.com'
const API = `https://${SITE}/youtube/v3`
const UPLOAD = `https://${SITE}/upload/youtube/v3/videos`
/** If the answer to a video got lost, Lintel asks after these waits what became of it. */
const ASK_AGAIN_AFTER_SECONDS = [1, 3, 5]
/** The clocks of YouTube and Lintel may differ a little. */
const CLOCK_DIFFERENCE_MS = 60_000
const NEWEST = 50

const service = { api: 'YouTube Data API v3', library: SITE }

export default defineConnector({
  key: 'youtube',
  name: 'YouTube',
  icon: '▶',
  version: '1.0.0',
  description: 'Uploads videos to your own YouTube channel, directly and without Buffer.',
  onlyIfSaid: /\byou ?tube\b/i,
  facts: {
    kind: 'social',
    cost: 'Free. It takes no place in your Buffer account.',
    approval: 'A free Google Cloud project that only you can use. Google does not have to check it.',
    limits: 'YouTube allows 100 uploads a day by program. A channel can have a lower limit of its own.',
  },
  signIns: {
    google: googleSignIn({
      ...service,
      account: 'that has your YouTube channel',
      lookalikes: 'The “YouTube Analytics API” and the “YouTube Reporting API” look almost the same, but they can not upload anything.',
      sites: [SITE, OTHER_SITE],
      scopes: {
        'https://www.googleapis.com/auth/youtube.upload': 'Manage your YouTube videos',
        // Only to find out if a video arrived, when the answer got lost.
        'https://www.googleapis.com/auth/youtube.readonly': 'View your YouTube account',
      },
      test: async (request) => void (await readChannel(request)),
    }),
  },
  triggers: {},
  actions: {
    postVideo: {
      name: 'Upload a video',
      description: 'Puts one video on your channel, such as a reel from Instagram. YouTube turns an upright one of up to three minutes into a Short.',
      connection: 'required',
      fields: [
        { key: 'video', label: 'Video', type: 'text', mayTurnOutEmpty: true, needsData: true, help: 'The video of an earlier step, or its web address.' },
        { key: 'title', label: 'Title', type: 'text', help: `YouTube takes up to ${MOST_ON_YOUTUBE.title} characters. If this is empty, the first line of the description becomes the title.` },
        { key: 'text', label: 'Description', type: 'longText', help: 'YouTube takes up to 5,000 characters.' },
        { key: 'category', label: 'Category', type: 'dropdown', default: '22', options: CATEGORIES },
        {
          key: 'visibility',
          label: 'Who can see it',
          type: 'dropdown',
          default: 'public',
          options: [
            { value: 'public', label: 'Everyone' },
            { value: 'unlisted', label: 'Only people with the link' },
            { value: 'private', label: 'Only you' },
          ],
        },
        {
          key: 'madeWithAi',
          label: 'Made with AI',
          type: 'dropdown',
          default: 'no',
          options: [
            { value: 'no', label: 'No, or everyone can see that it is not real' },
            { value: 'yes', label: 'Yes, and it looks real' },
          ],
          help: 'YouTube wants to know if a scene that looks real was made or changed with AI.',
        },
      ],
      sample: { id: 'EXAMPLE1234', link: 'https://www.youtube.com/watch?v=EXAMPLE1234', title: 'The new library', channel: 'Studio films', videos: 1 },
      repeat: () => 'ask',
      really: (input) => (input['visibility'] === 'private' ? 'This really uploads a video to your YouTube channel. Only you can see it there.' : 'This really uploads a video to your YouTube channel, right away.'),
      shows: (input) => (input['visibility'] === 'private' ? null : { text: 'text', video: 'video', most: MOST_ON_YOUTUBE.description }),
      slow: true,
      find: async (input, { request, since, others }) => {
        const { title } = readTexts(input)
        const known = others.map((other) => (other as JsonObject | null)?.['id'])
        const found = (await readUploads(request)).find(({ id, snippet }) => Date.parse(text(snippet, 'publishedAt')) >= since - CLOCK_DIFFERENCE_MS && !known.includes(id) && plain(text(snippet, 'title')) === plain(title))
        return found ? outputOf(found.id, found.snippet) : null
      },
      run: async (input, { request }) => {
        const video = text(input, 'video').trim()
        if (video === '') throw new StepError('badData', 'There is no video. YouTube takes only videos, no pictures.')
        const { title, description } = readTexts(input)
        if (title === '') throw new StepError('badData', 'A video on YouTube needs a title, and there is no text to make one from.')
        // Nobody sees anything of this until the whole video has arrived.
        const place = await prepare(request, {
          snippet: { title, description, categoryId: text(input, 'category') || '22' },
          status: { privacyStatus: text(input, 'visibility') || 'public', selfDeclaredMadeForKids: false, containsSyntheticMedia: input['madeWithAi'] === 'yes' },
        })
        const made = await send(request, place, video)
        return { do: 'next', output: outputOf(text(made, 'id'), (made['snippet'] ?? {}) as JsonObject) }
      },
    },
  },
})

const outputOf = (id: string, snippet: JsonObject): Json => ({ id, link: `https://www.youtube.com/watch?v=${id}`, title: text(snippet, 'title'), channel: text(snippet, 'channelTitle'), videos: 1 })

const plain = (words: string): string => words.replace(/\s+/g, ' ').trim()

const isSuccess = ({ status }: OutboundResponse): boolean => status === 200 || status === 201

function explain(response: OutboundResponse): StepError {
  const { reasons } = readError(readAnswer(response.text, response.cutShort))
  if (reasons.includes('uploadLimitExceeded')) return new StepError('permanent', 'YouTube takes no more videos for this channel today. Continue this run tomorrow.')
  if (reasons.includes('youtubeSignupRequired')) return noChannel()
  return googleError(service, response)
}

/** The fix is to approve with another account, or again after making a channel. */
const noChannel = () => new StepError('signIn', 'This Google account has no YouTube channel yet. Open https://www.youtube.com, make one there, and approve again.')

async function readChannel(request: Request): Promise<JsonObject> {
  const response = await request(`${API}/channels?part=snippet,contentDetails&mine=true`)
  if (response.status !== 200) throw explain(response)
  const [channel] = itemsOf(response)
  if (!channel) throw noChannel()
  return channel
}

/** The newest videos of the channel, also those that only you can see. */
async function readUploads(request: Request): Promise<{ id: string; snippet: JsonObject }[]> {
  const details = (await readChannel(request))['contentDetails'] as JsonObject | undefined
  const playlist = text((details?.['relatedPlaylists'] ?? {}) as JsonObject, 'uploads')
  const response = await request(`${API}/playlistItems?${new URLSearchParams({ part: 'snippet', playlistId: playlist, maxResults: String(NEWEST) })}`)
  // A channel without any video does not have this list yet.
  if (response.status === 404) return []
  if (response.status !== 200) throw explain(response)
  return itemsOf(response).map((item) => {
    const snippet = (item['snippet'] ?? {}) as JsonObject
    return { id: text((snippet['resourceId'] ?? {}) as JsonObject, 'videoId'), snippet }
  })
}

function itemsOf(response: OutboundResponse): JsonObject[] {
  const items = (readAnswer(response.text, response.cutShort) as JsonObject | null)?.['items']
  return Array.isArray(items) ? (items as JsonObject[]) : []
}

/** Tells YouTube about the video, and gets the address where it has to go. */
async function prepare(request: Request, about: JsonObject): Promise<string> {
  const response = await request(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'video/*' },
    body: JSON.stringify(about),
  }).catch((error: unknown) => {
    // No video was sent yet, so a lost answer is no reason to worry.
    throw error instanceof StepError ? new StepError(error.kind, error.message) : error
  })
  const place = response.headers.get('location')
  if (!isSuccess(response)) throw explain(response)
  if (place === null) throw new StepError('temporary', 'YouTube did not say where to send the video.')
  return place
}

async function send(request: Request, place: string, video: string): Promise<JsonObject> {
  let lost: StepError
  try {
    const response = await request(place, { method: 'PUT', headers: { 'content-type': 'video/*' }, file: { address: video, kind: 'video' } })
    if (isSuccess(response)) return readAnswer(response.text) as JsonObject
    if (response.status < 500 && response.status !== 308) throw explain(response)
    lost = new StepError('temporary', `YouTube has a problem of its own right now (${response.status}).`, { received: 'unknown' })
  } catch (error) {
    if (!(error instanceof StepError) || error.received !== 'unknown') throw error
    lost = error
  }
  for (const seconds of ASK_AGAIN_AFTER_SECONDS) {
    await new Promise((done) => setTimeout(done, seconds * 1000))
    const response = await request(place, { method: 'PUT', headers: { 'content-range': 'bytes */*' }, body: '' }).catch(() => null)
    if (response === null || response.status >= 500) continue
    if (isSuccess(response)) return readAnswer(response.text) as JsonObject
    // YouTube has only a part of it, and never shows that to anybody.
    if (response.status === 308) throw new StepError('temporary', 'The connection to YouTube broke while the video was on its way. Nothing of it is online.')
    break
  }
  throw lost
}
