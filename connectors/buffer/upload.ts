import { answerToError, harmless, readAnswer, StepError, text, type Request } from '#connector-kit'
import type { JsonObject } from '#shared'
import { KEY_PAGE, look, nodes, UPLOAD_SITE } from './api.ts'

/** Cloudflare lets a program talk to six sites at the same time. */
const AT_ONCE = 5
/** How long Buffer may take per file before it says "later". Below Lintel's own limit of 30 seconds. */
const WAIT_SECONDS = 20
/** Then Lintel asks again after these waits, as Buffer advises. A video needs longer. */
const ASK_AGAIN_AFTER_SECONDS = { picture: [5, 10, 20, 40], video: [5, 10, 20, 40, 60, 60, 60] }
const KINDS = { picture: ['jpg', 'jpeg', 'png', 'gif', 'webp'], video: ['mp4', 'mov', 'm4v', 'webm'] }
const LARGEST = { picture: '40 MB', video: '1 GB' }

const PICTURES = 'query ($input: AssetsInput!) { assets(input: $input) { edges { node { id status } } } }'
const VIDEOS = 'query ($input: AssetsInput!) { assets(input: $input) { edges { node { id status ... on VideoAsset { video { width height durationMs } } } } } }'

export interface File {
  url: string
  kind: 'picture' | 'video'
}

/** A file that Buffer has now. The sizes are 0 for a picture, and for a video that Buffer could not measure. */
export interface Stored {
  id: string
  width: number
  height: number
  durationMs: number
}

/**
 * Buffer fetches the files and keeps them, because links from Instagram stop
 * working after a while. Returns what Buffer has, in the same order. All files
 * are of the same kind.
 */
export async function upload(request: Request, organizationId: string, files: File[]): Promise<Stored[]> {
  const kind = files[0]?.kind ?? 'picture'
  const stored: Stored[] = new Array(files.length)
  const waiting = new Set<string>()
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => {
      for (let i = next++; i < files.length; i = next++) {
        const { file, ready } = await uploadOne(request, organizationId, files[i]!, i + 1)
        stored[i] = file
        if (!ready) waiting.add(file.id)
      }
    }),
  )
  for (const seconds of ASK_AGAIN_AFTER_SECONDS[kind]) {
    if (waiting.size === 0) return stored
    await new Promise((done) => setTimeout(done, seconds * 1000))
    const data = await look(request, kind === 'video' ? VIDEOS : PICTURES, { input: { organizationId, ids: [...waiting] } })
    for (const asset of nodes(data['assets'])) {
      if (asset['status'] === 'failed') throw new StepError('temporary', `Buffer could not load ${kind === 'video' ? 'the video' : 'one of the pictures'}.`)
      if (asset['status'] !== 'ready') continue
      waiting.delete(text(asset, 'id'))
      const at = stored.findIndex((file) => file.id === text(asset, 'id'))
      if (at >= 0) stored[at] = measure(asset)
    }
  }
  if (waiting.size > 0) throw new StepError('temporary', `Buffer needs very long to load the ${kind === 'video' ? 'video' : 'pictures'}.`)
  return stored
}

async function uploadOne(request: Request, organizationId: string, { url, kind }: File, number: number): Promise<{ file: Stored; ready: boolean }> {
  return harmless(async () => {
    const response = await request(`https://${UPLOAD_SITE}/uploads/url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', prefer: `wait=${WAIT_SECONDS}` },
      body: JSON.stringify({ url, metadata: { filename: `${kind}-${number}.${endingOf(url, kind)}`, organizationId } }),
    })
    const answer = readAnswer(response.text, response.cutShort)
    const body = (typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : {}) as JsonObject
    if ((response.status === 200 || response.status === 202) && text(body, 'id') !== '') return { file: measure(body), ready: body['status'] === 'ready' }

    const which = kind === 'video' ? 'the video' : `picture ${number}`
    const said = (text(body, 'error') || String(typeof answer === 'string' ? answer : '')).slice(0, 300)
    if (response.status === 403) {
      throw new StepError('permanent', `The key is not allowed to store pictures and videos in Buffer. Make a new one in ${KEY_PAGE}, with every permission that the guide names.`)
    }
    // Links to pictures run out, and the step before this one can get fresh ones. Trying again does not help then.
    if (response.status === 422) throw new StepError('badData', `Buffer could not load ${which}. It said: ${said}`)
    if (response.status === 413) throw new StepError('badData', `${which[0]!.toUpperCase()}${which.slice(1)} is too large for Buffer. The most is ${LARGEST[kind]}.`)
    if (response.status === 415) throw new StepError('badData', `Buffer can not use the kind of file of ${which}.`)
    throw response.status < 300 ? new StepError('temporary', 'Buffer answered in a form that Lintel does not understand.') : answerToError(response.status, answer, response.headers)
  })
}

function measure(asset: JsonObject): Stored {
  const video = (asset['video'] ?? {}) as JsonObject
  return { id: text(asset, 'id'), width: Number(video['width'] ?? 0), height: Number(video['height'] ?? 0), durationMs: Number(video['durationMs'] ?? 0) }
}

/** Buffer reads the kind of file from its name. Instagram sends JPEG and MP4, whatever the address says. */
function endingOf(url: string, kind: File['kind']): string {
  const ending = /\.([a-z0-9]+)$/i.exec(URL.canParse(url) ? new URL(url).pathname : '')?.[1]?.toLowerCase() ?? ''
  return KINDS[kind].includes(ending) ? ending : KINDS[kind][0]!
}
