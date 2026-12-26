import { answerToError, readAnswer, StepError, text, type Request } from '#connector-kit'
import type { JsonObject, Picture } from '#shared'
import { harmless, KEY_PAGE, look, nodes, UPLOAD_SITE } from './api.ts'

/** Cloudflare lets a program talk to six sites at the same time. */
const AT_ONCE = 5
/** How long Buffer may take per picture before it says "later". Below Lintel's own limit of 30 seconds. */
const WAIT_SECONDS = 20
/** Then Lintel asks again after these waits, as Buffer advises. */
const ASK_AGAIN_AFTER_SECONDS = [5, 10, 20, 40]
const KINDS = ['jpg', 'jpeg', 'png', 'gif', 'webp']

const ASSETS = 'query ($input: AssetsInput!) { assets(input: $input) { edges { node { id status } } } }'

/**
 * Buffer fetches the pictures and keeps them, because links from Instagram stop
 * working after a while. Returns Buffer's numbers, in the same order.
 */
export async function upload(request: Request, organizationId: string, pictures: Picture[]): Promise<string[]> {
  const ids: string[] = new Array(pictures.length)
  const waiting = new Set<string>()
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, pictures.length) }, async () => {
      for (let i = next++; i < pictures.length; i = next++) {
        const { id, ready } = await uploadOne(request, organizationId, pictures[i]!.url, i + 1)
        ids[i] = id
        if (!ready) waiting.add(id)
      }
    }),
  )
  for (const seconds of ASK_AGAIN_AFTER_SECONDS) {
    if (waiting.size === 0) return ids
    await new Promise((done) => setTimeout(done, seconds * 1000))
    const data = await look(request, ASSETS, { input: { organizationId, ids: [...waiting] } })
    for (const asset of nodes(data['assets'])) {
      if (asset['status'] === 'failed') throw new StepError('temporary', 'Buffer could not load one of the pictures.')
      if (asset['status'] === 'ready') waiting.delete(text(asset, 'id'))
    }
  }
  if (waiting.size > 0) throw new StepError('temporary', 'Buffer needs very long to load the pictures.')
  return ids
}

async function uploadOne(request: Request, organizationId: string, url: string, number: number): Promise<{ id: string; ready: boolean }> {
  return harmless(async () => {
    const response = await request(`https://${UPLOAD_SITE}/uploads/url`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', prefer: `wait=${WAIT_SECONDS}` },
      body: JSON.stringify({ url, metadata: { filename: `picture-${number}.${kindOf(url)}`, organizationId } }),
    })
    const answer = readAnswer(response.text, response.cutShort)
    const body = (typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : {}) as JsonObject
    const id = text(body, 'id')
    if ((response.status === 200 || response.status === 202) && id !== '') return { id, ready: body['status'] === 'ready' }

    const said = (text(body, 'error') || String(typeof answer === 'string' ? answer : '')).slice(0, 300)
    if (response.status === 403) {
      throw new StepError('permanent', `The key is not allowed to store pictures in Buffer. Make a new one in ${KEY_PAGE}, with every permission that the guide names.`)
    }
    // Links to pictures run out, and the step before this one can get fresh ones. Trying again does not help then.
    if (response.status === 422) throw new StepError('badData', `Buffer could not load picture ${number}. It said: ${said}`)
    if (response.status === 413) throw new StepError('badData', `Picture ${number} is too large for Buffer. The most is 40 MB.`)
    if (response.status === 415) throw new StepError('badData', `Buffer can not use the kind of file of picture ${number}.`)
    throw response.status < 300 ? new StepError('temporary', 'Buffer answered in a form that Lintel does not understand.') : answerToError(response.status, answer, response.headers)
  })
}

/** Buffer reads the kind of file from its name. Instagram sends JPEG, whatever the address says. */
function kindOf(url: string): string {
  const ending = /\.([a-z]+)$/i.exec(URL.canParse(url) ? new URL(url).pathname : '')?.[1]?.toLowerCase() ?? ''
  return KINDS.includes(ending) ? ending : 'jpg'
}
