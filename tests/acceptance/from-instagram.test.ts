import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decide, loadChoices, minuteTick, settleHold } from '#engine'
import type { StepDefinition } from '#shared'
import { listAttention } from '../../apps/api/attention.ts'
import { createConnection, finishApproval, listConnections, startApproval } from '../../apps/api/connections.ts'
import { cutTo } from '../../packages/engine/ai.ts'
import { fromInstagram, type Answers } from '../../apps/web/src/recipes.ts'
import { MINUTE, World } from '../helpers.ts'
import { inLittle } from '../../connectors/linkedin/api.ts'
import { PretendBuffer, PretendGoogle, PretendInstagram, PretendLinkedIn, PretendThreads, route, type Answer } from '../pretend.ts'

const DAY = 24 * 60 * MINUTE
const HOST = 'https://lintel.example.workers.dev'
let world: World
let instagram: PretendInstagram
let buffer: PretendBuffer
let threads: PretendThreads
let google: PretendGoogle
let linkedin: PretendLinkedIn
/** What the address of a video on Instagram gives. */
let film: () => Response
let accounts: { instagram: string; buffer: string }

const answer = ({ status = 200, body, headers }: Answer) => Response.json(body ?? null, { status, ...(headers ? { headers } : {}) })
const says = (words: string) => ({ response: words, usage: { prompt_tokens: 400, completion_tokens: 60 } })

async function connect(connector: string, signIn: string, values: Record<string, string>): Promise<string> {
  const saved = await createConnection(world.deps, 'owner', { connector, signIn, name: `My ${connector}`, values })
  if ('problems' in saved) throw new Error(saved.problems.join(' '))
  return saved.id
}

const appValues = () => ({ appId: threads.appId, appSecret: threads.appSecret })

async function approve(id: string, app: { approve: (page: string) => string } = threads): Promise<{ name: string } | { problems: string[] }> {
  const { address } = (await startApproval(world.deps, 'owner', id, HOST)) as { address: string }
  const back = new URL(app.approve(address)).searchParams
  return finishApproval(world.deps, 'owner', { state: back.get('state')!, code: back.get('code')!, error: '' }, HOST)
}

async function connectThreads(): Promise<string> {
  const id = await connect('threads', 'app', appValues())
  expect(await approve(id)).toEqual({ name: 'My threads' })
  return id
}

async function connectYouTube(): Promise<string> {
  const id = await connect('youtube', 'google', { clientId: google.clientId, clientSecret: google.clientSecret })
  expect(await approve(id, google)).toEqual({ name: 'My youtube' })
  return id
}

const FILM_SIZE = 3_000_000
/** A video that comes in pieces, as on the real internet. */
function filmOf({ size = FILM_SIZE, breaksAt = Infinity, ...headers }: { size?: number; breaksAt?: number; [name: string]: unknown } = {}): Response {
  let given = 0
  const body = new ReadableStream({
    pull(c) {
      if (given >= breaksAt) return c.error(new Error('The connection broke'))
      if (given >= size) return c.close()
      const piece = Math.min(65_536, size - given)
      given += piece
      c.enqueue(new Uint8Array(piece))
    },
  })
  return new Response(body, { headers: { 'content-type': 'video/mp4', 'content-length': String(size), ...(headers as Record<string, string>) } })
}

/** Only some bytes of it, as sites with files give them. */
function partOf(whole: Response, first: number, last: number): Response {
  const size = Number(whole.headers.get('content-length'))
  if (whole.status !== 200 || !(size > 0)) return whole
  return new Response(new Uint8Array(last - first + 1), { status: 206, headers: { 'content-type': whole.headers.get('content-type')!, 'content-length': String(last - first + 1), 'content-range': `bytes ${first}-${last}/${size}` } })
}

async function connectLinkedIn(): Promise<string> {
  const id = await connect('linkedin', 'app', { clientId: linkedin.clientId, clientSecret: linkedin.clientSecret })
  expect(await approve(id, linkedin)).toEqual({ name: 'My linkedin' })
  return id
}

beforeEach(async () => {
  world = await World.create()
  instagram = new PretendInstagram()
  buffer = new PretendBuffer(() => world.time)
  threads = new PretendThreads(() => world.time)
  buffer.channels.push({ id: 'chan-yt', name: 'studio', displayName: 'Studio films', service: 'youtube', descriptor: 'YouTube Channel', isDisconnected: false, isLocked: false, organizationId: 'org1' })
  google = new PretendGoogle()
  google.now = () => world.time
  linkedin = new PretendLinkedIn()
  film = () => filmOf()
  world.app = (call) => {
    const { host, pathname } = new URL(call.url)
    if (host !== 'scontent.example.net') return answer(route(call, instagram, buffer, threads, google, linkedin))
    if (pathname.endsWith('.jpg')) return new Response(new Uint8Array(500), { headers: { 'content-type': 'image/jpeg' } })
    const range = /^bytes=(\d+)-(\d+)$/.exec(call.headers.get('range') ?? '')
    return range ? partOf(film(), Number(range[1]), Number(range[2])) : film()
  }
  world.brain = () => says('A calm new library.')
  accounts = { instagram: await connect('instagram', 'token', { token: instagram.token }), buffer: await connect('buffer', 'key', { key: buffer.key }) }
  world.calls = []
})

const publish = (id: string, media: ('IMAGE' | 'VIDEO')[] = ['IMAGE'], more: Partial<PretendInstagram['posts'][number]> = {}) =>
  instagram.posts.push({ id, caption: `New library ${id} #architecture`, media, time: new Date(world.time).toISOString(), ...more })

/** The automation exactly as the form builds it. */
const form = (more: Partial<Answers>) =>
  fromInstagram({ place: 'x', instagram: accounts.instagram, which: 'all', tone: 'warm', about: '', askFirst: false, through: { connector: 'buffer', connection: accounts.buffer }, target: { channel: 'chan-x', when: 'now' }, ...more })

async function switchOn(more: Partial<Answers>): Promise<string> {
  publish('old')
  publish('old-reel', ['VIDEO'])
  const { trigger, steps } = form(more)
  const workflow = await world.workflow(steps, { trigger })
  await world.pass(1)
  return workflow
}

async function runs(workflow: string): Promise<string[]> {
  const { results } = await env.DB.prepare('SELECT id FROM runs WHERE workflow_id = ? ORDER BY created_at').bind(workflow).all<{ id: string }>()
  return results.map(({ id }) => id)
}

/** Posts something new on Instagram, and gives the run that it started. */
async function newPost(workflow: string, media?: ('IMAGE' | 'VIDEO')[], more?: object) {
  const before = await runs(workflow)
  publish(`new${before.length + 1}`, media, more)
  await world.pass(16)
  const after = await runs(workflow)
  expect(after).toHaveLength(before.length + 1)
  return world.run(after.at(-1)!)
}

/** Runs a single step. */
async function runStep(step: StepDefinition) {
  const run = await world.start(await world.workflow([step]))
  await world.work()
  return world.run(run)
}

const sentTo = (post: PretendBuffer['posts'][number]) => post.sent.assets.map((a: any) => new URL(buffer.assets.get((a.image ?? a.video).id)!.url).pathname)

describe('From Instagram to X', () => {
  const x = { place: 'x', target: { channel: 'chan-x', when: 'now' } } as const

  it('posts a new post by itself, with its pictures, and a reel with its video', async () => {
    const workflow = await switchOn(x)
    expect(buffer.posts).toHaveLength(0)
    expect(await newPost(workflow, ['IMAGE', 'IMAGE'])).toMatchObject({ status: 'success', steps: [{}, {}, { output: { pictures: 2, videos: 0, picturesLeftOut: 0 } }] })
    expect(await newPost(workflow, ['VIDEO'])).toMatchObject({ status: 'success', steps: [{}, {}, { output: { pictures: 0, videos: 1 } }] })
    expect(buffer.posts.map((post) => [post.sent.channelId, post.sent.mode, sentTo(post)])).toEqual([
      ['chan-x', 'shareNow', ['/v/new1-0.jpg', '/v/new1-1.jpg']],
      ['chan-x', 'shareNow', ['/v/new2-0.mp4']],
    ])
  })

  it('never sends a text that is too long', async () => {
    const workflow = await switchOn(x)
    const long = `${'The library is built from local stone and timber. '.repeat(12)}#architecture`
    world.brain = () => says(long)
    expect(await newPost(workflow)).toMatchObject({ status: 'success' })
    // Asked once to write it, once to shorten it, and then cut after a sentence.
    expect(world.asked).toHaveLength(2)
    expect(world.asked[1].messages[0].content).toMatch(/at most 208 characters/)
    expect(world.asked[1].messages[1].content).toContain('local stone')
    expect(buffer.posts[0]!.text.length).toBeLessThanOrEqual(260)
    expect(buffer.posts[0]!.text).toMatch(/timber\.$/)
  })

  it('sends the first pictures if it does not take all of them, and says so', async () => {
    buffer.mostOnX = 4
    const workflow = await switchOn(x)
    expect(await newPost(workflow, Array(7).fill('IMAGE'))).toMatchObject({ status: 'success', steps: [{}, {}, { output: { pictures: 4, picturesLeftOut: 3 } }] })
    expect(buffer.posts).toHaveLength(1)
    expect(sentTo(buffer.posts[0]!)).toEqual([0, 1, 2, 3].map((i) => `/v/new1-${i}.jpg`))
  })

  it('looks before it sends again, also if fewer pictures arrived', async () => {
    buffer.mostOnX = 4
    const workflow = await switchOn(x)
    buffer.afterCreate = () => {
      buffer.afterCreate = () => null
      throw new Error('The connection broke')
    }
    const { id } = await newPost(workflow, Array(6).fill('IMAGE'))
    await world.pass(4)
    expect(await world.run(id)).toMatchObject({ status: 'success', steps: [{}, {}, { output: { id: 'post1', pictures: 4, picturesLeftOut: 2 } }] })
    expect(buffer.posts).toHaveLength(1)
  })

  it('a refusal for another reason is told as it is', async () => {
    const workflow = await switchOn(x)
    buffer.beforeCreate = () => ({ body: { data: { createPost: { __typename: 'InvalidInputError', message: 'This post was already shared.' } } } })
    expect(await newPost(workflow, Array(6).fill('IMAGE'))).toMatchObject({ status: 'error', message: expect.stringContaining('already shared') })
  })

  it('a reel that Instagram does not give out, mostly because of its music', async () => {
    const workflow = await switchOn(x)
    const { id, message } = await newPost(workflow, ['VIDEO'], { noLink: true })
    expect(message).toContain('music')
    expect(buffer.posts).toHaveLength(0)
    // Sometimes it only takes a while.
    instagram.posts.at(-1)!.noLink = false
    await world.pass(30)
    expect(await world.status(id)).toBe('success')
  })

  it('shows it to you first, if you want that, also a video', async () => {
    const workflow = await switchOn({ ...x, askFirst: true })
    const { id, hold } = await newPost(workflow, ['VIDEO'], { caption: undefined })
    expect(hold).toMatchObject({ why: 'decision', review: { text: '', pictures: [], video: expect.stringContaining('/v/new1-0.mp4'), most: 280 } })
    expect(await decide(world.deps, 'owner', id, { text: 'x'.repeat(281) })).toMatchObject({ ok: false })
    expect(await decide(world.deps, 'owner', id, { text: '' })).toMatchObject({ ok: true })
    await world.work()
    expect(await world.run(id)).toMatchObject({ status: 'success', steps: [{}, { output: { approved: true, video: expect.stringContaining('.mp4') } }, {}, {}] })
    expect(sentTo(buffer.posts[0]!)).toEqual(['/v/new1-0.mp4'])
  })
})

describe('Which posts start it', () => {
  const started = async (which: string) => {
    const workflow = await switchOn({ which })
    publish('photo')
    publish('reel', ['VIDEO'])
    publish('both', ['VIDEO', 'IMAGE'])
    publish('two-videos', ['VIDEO', 'VIDEO'])
    await world.pass(16)
    return (await world.started(workflow)).map((item: any) => [item.id, item.pictures.length, item.video !== '', item.videosLeftOut])
  }

  it('only those with pictures', async () => expect((await started('pictures')).toSorted()).toEqual([['both', 1, false, 1], ['photo', 1, false, 0]]))
  it('only videos', async () => expect((await started('videos')).toSorted()).toEqual([['reel', 0, true, 0], ['two-videos', 0, true, 1]]))
  it('all of them', async () => expect(await started('all')).toHaveLength(4))
})

describe('From Instagram to YouTube', () => {
  const youtube = { place: 'youtube', target: { channel: 'chan-yt', category: '26', when: 'now' } } as const
  const written = (title: string, text: string) => ({ response: { title, text }, usage: { prompt_tokens: 400, completion_tokens: 60 } })

  beforeEach(() => {
    world.brain = () => written('A calm new library', 'We used <local> stone.\n\n#architecture')
  })

  it('uploads a reel as a Short with title and description, and photos start nothing', async () => {
    const workflow = await switchOn(youtube)
    publish('photo')
    await world.pass(16)
    expect(await runs(workflow)).toEqual([])
    expect(await newPost(workflow, ['VIDEO'])).toMatchObject({ status: 'success', steps: [{}, {}, { output: { title: 'A calm new library', videos: 1 } }] })
    expect(buffer.posts[0]!.sent).toMatchObject({ channelId: 'chan-yt', mode: 'shareNow', schedulingType: 'automatic', text: 'We used local stone.\n\n#architecture', metadata: { youtube: { title: 'A calm new library', categoryId: '26', type: 'short', madeForKids: false } } })
    expect(world.calls.filter((c) => c.url.includes('/uploads/url')).map((c) => JSON.parse(c.body).metadata.filename)).toEqual(['video-1.mp4'])
  })

  it('a wide or a long one becomes a normal video', { timeout: 20_000 }, async () => {
    const workflow = await switchOn(youtube)
    buffer.film = { width: 1920, height: 1080, durationMs: 32_000 }
    await newPost(workflow, ['VIDEO'])
    // Buffer tells the size only when it is done.
    buffer.film = { width: 1080, height: 1920, durationMs: 200_000 }
    buffer.uploads = () => 'later'
    setTimeout(() => buffer.assets.forEach((asset) => (asset.status = 'ready')), 2000)
    await newPost(workflow, ['VIDEO'])
    expect(buffer.posts.map((post) => post.sent.metadata.youtube.type)).toEqual(['regularVideo', 'regularVideo'])
  })

  it('after your tap, the first line is the title', async () => {
    const workflow = await switchOn({ ...youtube, askFirst: true })
    const { id, hold } = await newPost(workflow, ['VIDEO'])
    expect(hold!.review).toMatchObject({ text: 'A calm new library\n\nWe used <local> stone.\n\n#architecture', video: expect.any(String) })
    await decide(world.deps, 'owner', id, { text: `My own title\n\nMy own words.` })
    await world.work()
    expect(buffer.posts[0]!.sent).toMatchObject({ text: 'My own words.', metadata: { youtube: { title: 'My own title' } } })
  })

  it('a long title ends after a word, and without any text it says what is missing', async () => {
    const step = (input: object): StepDefinition => ({ key: 'post', connector: 'buffer', action: 'postVideo', connection: accounts.buffer, input: { channel: 'chan-yt', video: 'https://x.example/a.mp4', title: '', text: '', when: 'now', ...input } })
    const run = (input: object) => runStep(step(input))
    expect(await run({ text: `${'Library '.repeat(20)}\nMore` })).toMatchObject({ status: 'success', steps: [{ output: { title: expect.stringMatching(/^(Library ){11}Library…$|^(Library ){10,11}Library…$/) } }] })
    expect(buffer.posts[0]!.sent.text).toMatch(/^Library[^]*More$/)
    expect(await run({})).toMatchObject({ status: 'error', message: expect.stringContaining('needs a title') })
    expect(await run({ title: 'x', video: ' ' })).toMatchObject({ status: 'error', message: expect.stringContaining('only videos') })
  })

  it('only the right pages can be chosen for each', async () => {
    const list = async (part: string) => (await loadChoices(world.deps, 'owner', { connector: 'buffer', kind: 'action', part, field: 'channel', connection: accounts.buffer, input: {} }))!.map(({ label, group }) => `${group}: ${label}`)
    expect(await list('postVideo')).toEqual(['YouTube: Studio films (YouTube Channel)'])
    expect(await list('createPost')).toEqual(['LinkedIn: Studio Page (LinkedIn Page)', 'X: me (Twitter Profile, X)'])
  })
})

describe('From Instagram to YouTube, without Buffer', () => {
  const settings = { category: '26', visibility: 'public', madeWithAi: 'yes' }
  const direct = async (more: object = {}) => ({ place: 'youtube', through: { connector: 'youtube', connection: await connectYouTube() }, target: { ...settings, ...more } }) as const
  const step = async (input: object = {}): Promise<StepDefinition> => ({ key: 'post', connector: 'youtube', action: 'postVideo', connection: await connectYouTube(), input: { video: 'https://scontent.example.net/v/a.mp4', title: 'The library', text: 'Words', ...input } })
  const uploads = () => world.calls.filter((c) => c.method === 'POST' && c.url.includes('/upload/'))

  beforeEach(() => {
    world.brain = () => ({ response: { title: 'A calm new library', text: 'We used <local> stone.' }, usage: { prompt_tokens: 400, completion_tokens: 60 } })
  })

  it('uploads each new reel by itself, whole, with everything that YouTube wants to know', async () => {
    const workflow = await switchOn(await direct())
    publish('photo')
    await world.pass(16)
    expect(await runs(workflow)).toEqual([])
    world.calls = []
    expect(await newPost(workflow, ['VIDEO'])).toMatchObject({
      status: 'success',
      steps: [{}, {}, { output: { id: 'video-1', link: 'https://www.youtube.com/watch?v=video-1', title: 'A calm new library', channel: 'Studio films', videos: 1 } }],
    })
    expect(google.videos).toMatchObject([{ size: FILM_SIZE, snippet: { title: 'A calm new library', description: 'We used local stone.', categoryId: '26' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false, containsSyntheticMedia: true } }])
    expect(world.calls.some((c) => c.url.includes('buffer.com'))).toBe(false)
  })

  it('the sign-in goes only to YouTube, never to the address of the video', async () => {
    expect(await runStep(await step())).toMatchObject({ status: 'success' })
    const call = world.calls.find((c) => c.url.includes('scontent.example.net'))!
    expect(new Headers(call.headers).has('authorization')).toBe(false)
    expect(world.calls.filter((c) => c.url.includes('/upload/')).every((c) => new Headers(c.headers).get('authorization')?.startsWith('Bearer ya29.'))).toBe(true)
  })

  it('refuses private addresses, web pages and videos that are gone, before anything is online', async () => {
    const one = await step()
    const run = (input: object) => runStep({ ...one, input: { ...one.input, ...input } })
    for (const video of ['http://169.254.169.254/a.mp4', 'http://localhost/a.mp4', 'http://10.0.0.7/a.mp4', 'file:///etc/passwd']) expect((await run({ video })).status, video).toBe('error')
    film = () => filmOf({ 'content-type': 'text/html' })
    expect(await run({})).toMatchObject({ status: 'error', message: expect.stringContaining('There is no video at this address') })
    film = () => new Response('URL signature expired', { status: 403 })
    expect(await run({})).toMatchObject({ status: 'error', message: expect.stringContaining('is not at scontent.example.net any more') })
    film = () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/a.mp4' } })
    expect(await run({})).toMatchObject({ status: 'error', message: expect.stringContaining('private address') })
    expect(await run({ video: ' ' })).toMatchObject({ status: 'error', message: expect.stringContaining('only videos') })
    expect(await run({ title: '', text: '' })).toMatchObject({ status: 'error', message: expect.stringContaining('needs a title') })
    expect(google.videos).toEqual([])
  })

  it('also takes a video whose size is not known', async () => {
    film = () => {
      const { body } = filmOf()
      return new Response(body, { headers: { 'content-type': 'application/octet-stream' } })
    }
    expect(await runStep(await step())).toMatchObject({ status: 'success' })
    expect(google.videos).toMatchObject([{ size: FILM_SIZE, status: { privacyStatus: 'public', containsSyntheticMedia: false } }])
  })

  it('if the video breaks off on its way, nothing is online, and it starts again by itself', { timeout: 20_000 }, async () => {
    let first = true
    film = () => (first ? ((first = false), filmOf({ breaksAt: 1_000_000 })) : filmOf())
    const run = await world.start(await world.workflow([await step()]))
    await world.work()
    expect(google.videos).toEqual([])
    await world.pass(5)
    expect(await world.run(run)).toMatchObject({ status: 'success' })
    expect(google.videos).toMatchObject([{ size: FILM_SIZE }])
  })

  it('if the answer to the video gets lost, it asks YouTube and never uploads twice', { timeout: 20_000 }, async () => {
    google.afterVideo = () => ({ status: 503, body: '' })
    expect(await runStep(await step())).toMatchObject({ status: 'success', steps: [{ output: { id: 'video-1', title: 'The library' } }] })
    expect(google.videos).toHaveLength(1)
    expect(uploads()).toHaveLength(1)
  })

  it('if YouTube is gone for a while after that, it looks through the channel first', { timeout: 40_000 }, async () => {
    google.videos.push({ id: 'older', time: new Date(world.time - DAY).toISOString(), size: 1, snippet: { title: 'The library' }, status: {} })
    let gone = false
    google.afterVideo = () => ((gone = true), { status: 503, body: '' })
    google.youtubeSays = () => (gone ? { status: 503, body: '' } : null)
    const run = await world.start(await world.workflow([await step()]))
    await world.work()
    gone = false
    google.afterVideo = () => null
    await world.pass(20)
    expect(await world.run(run)).toMatchObject({ status: 'success', steps: [{ output: { id: 'video-2', link: 'https://www.youtube.com/watch?v=video-2' } }] })
    expect(google.videos).toHaveLength(2)
  })

  it('says in plain words what is missing', async () => {
    const one = await step()
    const says = async (reason: string, status = 403) => {
      google.youtubeSays = () => ({ status, body: { error: { code: status, message: 'No.', errors: [{ reason }] } } })
      return (await runStep(one)).message
    }
    expect(await says('uploadLimitExceeded', 400)).toContain('no more videos for this channel today')
    expect(await says('accessNotConfigured')).toContain('The YouTube Data API v3 is not switched on in your Google project. Open https://console.cloud.google.com/apis/library/youtube.googleapis.com')
    // The older way of Google to name the project.
    google.youtubeSays = () => ({ status: 403, body: { error: { code: 403, message: 'YouTube Data API v3 has not been used in project 5678 before or it is disabled.', errors: [{ reason: 'accessNotConfigured' }] } } })
    expect((await runStep(one)).message).toContain('youtube.googleapis.com?project=5678, ')
    expect(await says('forbidden')).toContain('Google did not allow this')
    // The last one, because after that the connection waits for you.
    expect(await says('youtubeSignupRequired', 401)).toContain('needs you')
    expect((await listConnections(world.deps, 'owner')).find((c) => c.connector === 'youtube')).toMatchObject({ problem: expect.stringContaining('has no YouTube channel yet') })
    expect(google.videos).toEqual([])
  })

  it('needs both permissions and a channel before it counts as connected', async () => {
    const id = await connect('youtube', 'google', { clientId: google.clientId, clientSecret: google.clientSecret })
    google.gives = (asked) => asked.split(' ').filter((scope) => !scope.endsWith('readonly')).join(' ')
    expect(await approve(id, google)).toMatchObject({ problems: [expect.stringContaining('“View your YouTube account”')] })
    google.gives = (asked) => asked
    google.hasChannel = false
    expect(await approve(id, google)).toMatchObject({ problems: [expect.stringContaining('has no YouTube channel yet')] })
    google.hasChannel = true
    expect(await approve(id, google)).toEqual({ name: 'My youtube' })
  })

  it('after your tap, it takes your title, and only you can see it if you want that', async () => {
    const workflow = await switchOn({ ...(await direct({ visibility: 'private' })), askFirst: true })
    const { id } = await newPost(workflow, ['VIDEO'])
    await decide(world.deps, 'owner', id, { text: 'My own title\n\nMy own words.' })
    await world.work()
    expect(google.videos).toMatchObject([{ snippet: { title: 'My own title', description: 'My own words.' }, status: { privacyStatus: 'private' } }])
  })
})

describe('From Instagram to your own LinkedIn profile, without Buffer', () => {
  const direct = async () => ({ place: 'linkedin', through: { connector: 'linkedin', connection: await connectLinkedIn() }, target: {} }) as const
  const step = async (input: object = {}): Promise<StepDefinition> => ({ key: 'post', connector: 'linkedin', action: 'createPost', connection: await connectLinkedIn(), input: { text: 'Words', ...input } })
  const pictures = (count: number) => Array.from({ length: count }, (_, i) => ({ url: `https://scontent.example.net/v/${i}.jpg`, alt: i === 0 ? 'A house' : '' }))

  it('posts one picture, several, and only text', async () => {
    const workflow = await switchOn(await direct())
    world.calls = []
    expect(await newPost(workflow, ['IMAGE'], { alt: 'A house' })).toMatchObject({
      status: 'success',
      steps: [{}, {}, { output: { id: 'urn:li:share:7001', link: 'https://www.linkedin.com/feed/update/urn:li:share:7001/', pictures: 1, videos: 0, picturesLeftOut: 0 } }],
    })
    await newPost(workflow, ['IMAGE', 'IMAGE', 'IMAGE'])
    expect(linkedin.posts).toMatchObject([
      { commentary: 'A calm new library.', content: { media: { id: 'urn:li:image:f1', altText: 'A house' } } },
      { content: { multiImage: { images: [{ id: 'urn:li:image:f2' }, { id: 'urn:li:image:f3' }, { id: 'urn:li:image:f4' }] } } },
    ])
    expect([...linkedin.files.values()].every((file) => file.size === 500)).toBe(true)
    expect(world.calls.some((c) => c.url.includes('buffer.com'))).toBe(false)
    expect(await runStep(await step({ text: 'Only words' }))).toMatchObject({ status: 'success', steps: [{ output: { pictures: 0 } }] })
    expect(linkedin.posts.at(-1)).not.toHaveProperty('content')
  })

  it('passes a reel on in parts, and waits until LinkedIn has prepared it', { timeout: 30_000 }, async () => {
    const workflow = await switchOn(await direct())
    film = () => filmOf({ size: 9_000_000 })
    linkedin.states = ['PROCESSING', 'AVAILABLE']
    expect(await newPost(workflow, ['VIDEO'])).toMatchObject({ status: 'success', steps: [{}, {}, { output: { videos: 1, pictures: 0 } }] })
    expect([...linkedin.files.values()]).toEqual([{ kind: 'video', size: 9_000_000, wanted: 9_000_000, parts: 3, done: true }])
    expect(linkedin.posts).toMatchObject([{ content: { media: { id: 'urn:li:video:f1' } } }])
  })

  it('the sign-in goes only to LinkedIn, and only to its addresses for programs', async () => {
    expect(await runStep(await step({ pictures: pictures(2) }))).toMatchObject({ status: 'success' })
    for (const call of world.calls) {
      const { host, pathname } = new URL(call.url)
      const may = host === 'api.linkedin.com' || (host === 'www.linkedin.com' && pathname.startsWith('/dms-uploads/'))
      expect(new Headers(call.headers).has('authorization'), call.url).toBe(may || host.endsWith('buffer.com') || host.endsWith('facebook.com'))
    }
  })

  it('stays under the number of requests that the free plan allows, also with very many pictures', async () => {
    const one = await step({ pictures: pictures(20) })
    world.calls = []
    expect(await runStep(one)).toMatchObject({ status: 'success', steps: [{ output: { pictures: 15, picturesLeftOut: 5 } }] })
    // Each picture is also fetched, which is a request of its own.
    expect(world.calls.length).toBeLessThanOrEqual(50)
    expect(linkedin.posts[0]!.content.multiImage.images[0]).toEqual({ id: 'urn:li:image:f1', altText: 'A house' })
  })

  it('writes signs and hashtags the way LinkedIn wants them', () => {
    expect(inLittle('A (small) house_v2 *now* #Architecture #TamilNadu2027 at 50% <ok>')).toBe('A \\(small\\) house\\_v2 \\*now\\* {hashtag|\\#|Architecture} {hashtag|\\#|TamilNadu2027} at 50% \\<ok\\>')
    expect(inLittle('No. #1 of a#b https://example.com/#top \\o/')).toBe('No. \\#1 of a\\#b https://example.com/\\#top \\\\o/')
    expect(inLittle('#கட்டிடக்கலை')).toBe('{hashtag|\\#|கட்டிடக்கலை}')
  })

  it('takes another version of the interface when LinkedIn has switched one off', async () => {
    // Three months before January 2027.
    linkedin.hasVersion = (version) => version !== '202610'
    expect(await runStep(await step({ pictures: pictures(1) }))).toMatchObject({ status: 'success' })
    linkedin.hasVersion = () => false
    expect(await runStep(await step())).toMatchObject({ status: 'error', message: expect.stringContaining('no longer has the versions') })
    expect(linkedin.posts).toHaveLength(1)
  })

  it('a lost answer never leads to two posts. It asks you, because LinkedIn does not let it look', { timeout: 20_000 }, async () => {
    linkedin.loses = 1
    const run = await world.start(await world.workflow([await step({ pictures: pictures(1) })]))
    await world.work()
    await world.pass(200)
    expect(await world.run(run)).toMatchObject({ hold: { why: 'unclear' } })
    expect(linkedin.posts).toHaveLength(1)
  })

  it('a lost answer while a file is on its way is no reason to ask. It starts again', { timeout: 20_000 }, async () => {
    const one = await step({ pictures: pictures(1) })
    let broken = 0
    linkedin.says = (method) => (method === 'PUT' && broken++ === 0 ? linkedin.no(500, 'INTERNAL_SERVER_ERROR', 'Oh') : null)
    const run = await world.start(await world.workflow([one]))
    await world.work()
    expect(linkedin.posts).toEqual([])
    await world.pass(5)
    expect(await world.run(run)).toMatchObject({ status: 'success' })
    expect(linkedin.posts).toHaveLength(1)
  })

  it('says in plain words what is wrong', { timeout: 20_000 }, async () => {
    const one = await step()
    const run = async (input: object) => (await runStep({ ...one, input: { ...one.input, ...input } })).message
    expect(await run({ text: ' ' })).toContain('nothing to post')
    expect(await run({ text: 'x'.repeat(3001) })).toContain('3001 characters')
    expect(await run({ pictures: pictures(1), video: 'https://scontent.example.net/v/a.mp4' })).toContain('only have one of them')
    expect(await run({ video: 'http://169.254.169.254/a.mp4' })).toContain('private')
    film = () => filmOf({ size: 90_000_000 })
    expect(await run({ video: 'https://scontent.example.net/v/a.mp4' })).toContain('86 MB')
    film = () => filmOf({ 'content-length': '0' })
    expect(await run({ video: 'https://scontent.example.net/v/a.mp4' })).toContain('only as a whole')
    film = () => filmOf()
    linkedin.states = ['PROCESSING_FAILED']
    expect(await run({ video: 'https://scontent.example.net/v/a.mp4' })).toContain('UNSUPPORTED_CODEC')
    expect(linkedin.posts).toEqual([])
    await run({ text: 'The same' })
    expect(await run({ text: 'The same' })).toContain('the same post is already there')
    linkedin.says = (_, url) => (url.pathname === '/rest/posts' ? linkedin.no(403, 'ACCESS_DENIED', 'Not enough permissions') : null)
    expect(await run({})).toContain('“Share on LinkedIn”')
  })

  it('the approval lasts its 60 days, you hear about it a week before, and one tap renews it', { timeout: 30_000 }, async () => {
    const id = await connectLinkedIn()
    const mine = async () => (await listConnections(world.deps, 'owner')).find((c) => c.id === id)!
    const alerts = async () => (await listAttention(world.deps, 'owner')).filter(({ href }) => href === `/connections/${id}`).map(({ title }) => title)
    const days = async (count: number) => {
      for (let i = 0; i < count; i++) {
        world.time += DAY
        await minuteTick(world.deps)
      }
    }
    expect((await mine()).endsAt).toBeGreaterThan(world.time + 59 * DAY)
    await days(30)
    expect(await mine()).toMatchObject({ state: 'ready' })
    expect(await alerts()).toEqual([])
    await days(24)
    expect(await mine()).toMatchObject({ state: 'ready' })
    expect(await alerts()).toEqual(['Approve “My linkedin” again'])
    expect(await approve(id, linkedin)).toEqual({ name: 'My linkedin' })
    expect(await alerts()).toEqual([])
    await days(59)
    expect(await mine()).toMatchObject({ state: 'ready' })
    await days(2)
    expect(await mine()).toMatchObject({ state: 'needs reconnecting', problem: expect.stringContaining('Approve it again') })
    expect(await alerts()).toEqual(['Reconnect “My linkedin”'])
    expect((await listConnections(world.deps, 'owner')).filter((c) => c.connector !== 'linkedin').every((c) => c.endsAt === null)).toBe(true)
  })
})

describe('From Instagram to Threads, without Buffer', () => {
  // Threads is given half a minute before each post. Here a second takes ten milliseconds.
  let waits: number[]
  beforeEach(() => {
    waits = []
    const real = globalThis.setTimeout
    vi.stubGlobal('setTimeout', (go: () => void, ms = 0) => {
      waits.push(ms / 1000)
      return real(go, ms / 100)
    })
  })
  afterEach(() => void vi.unstubAllGlobals())

  const direct = async () => ({ place: 'threads', through: { connector: 'threads', connection: await connectThreads() }, target: {} }) as const

  it('posts one picture, several, a video and only text', async () => {
    const workflow = await switchOn(await direct())
    expect(await newPost(workflow, ['IMAGE'], { alt: 'A house' })).toMatchObject({ status: 'success', steps: [{}, {}, { output: { id: 't1', link: 'https://www.threads.com/@studio/post/t1', pictures: 1, videos: 0 } }] })
    await newPost(workflow, ['IMAGE', 'IMAGE', 'IMAGE'])
    await newPost(workflow, ['VIDEO'])
    expect(threads.posts.map(({ text, media }) => [text, media.map((url) => new URL(url).pathname)])).toEqual([
      ['A calm new library.', ['/v/new1-0.jpg']],
      ['A calm new library.', [0, 1, 2].map((i) => `/v/new2-${i}.jpg`)],
      ['A calm new library.', ['/v/new3-0.mp4']],
    ])
    expect(world.calls.some((c) => c.url.includes('buffer.com'))).toBe(false)
    const connection = (await listConnections(world.deps, 'owner')).find((c) => c.connector === 'threads')!.id
    expect(await runStep({ key: 'post', connector: 'threads', action: 'createPost', connection, input: { text: 'Only words' } })).toMatchObject({ status: 'success' })
    expect(threads.posts.at(-1)).toMatchObject({ text: 'Only words', media: [] })
  })

  it('waits until Threads has fetched the file, and says what is wrong with it', async () => {
    const workflow = await switchOn(await direct())
    threads.slow = 1
    expect(await newPost(workflow)).toMatchObject({ status: 'success' })
    threads.slow = 0
    threads.broken = 'INVALID_ASPEC_RATIO'
    expect(await newPost(workflow)).toMatchObject({ status: 'error', message: expect.stringContaining('INVALID_ASPEC_RATIO') })
    expect(threads.posts).toHaveLength(1)
  })

  it('gives Threads the time that it asks for, and tries again if it does not know its own file yet', async () => {
    const workflow = await switchOn(await direct())
    threads.unknown = 3
    expect(await newPost(workflow, ['IMAGE', 'IMAGE'])).toMatchObject({ status: 'success', steps: [{}, {}, { output: { id: 't1', pictures: 2 } }] })
    // Before that there is only the clock of the AI step.
    expect(waits.slice(waits.indexOf(30)).filter((seconds) => seconds >= 5)).toEqual([30, 5, 10, 20])
    expect(threads.posts).toHaveLength(1)
    // It does not go on forever, and says what Threads said.
    threads.unknown = 100
    expect(await newPost(workflow)).toMatchObject({ status: 'error', message: expect.stringContaining('cannot be found') })
    expect(threads.posts).toHaveLength(1)
  })

  it('a lost answer leads to one post, not to two', { timeout: 20_000 }, async () => {
    const workflow = await switchOn(await direct())
    threads.loses = 1
    expect(await newPost(workflow)).toMatchObject({ status: 'success', steps: [{}, {}, { output: { id: 't1' } }] })
    // Both answers get lost. Then it looks at the profile.
    threads.loses = 1
    const real = threads.answer.bind(threads)
    let broken = 0
    threads.answer = (call) => {
      if (!call.url.endsWith('/threads_publish')) return real(call)
      const said = real(call)
      return broken++ < 2 ? { status: 500, body: { error: { message: 'An unknown error occurred', code: 1 } } } : said
    }
    world.brain = () => says('Another library.')
    const { id } = await newPost(workflow)
    await world.pass(5)
    expect(await world.run(id)).toMatchObject({ status: 'success', steps: [{}, {}, { output: { id: 't2', link: 'https://www.threads.com/@studio/post/t2' } }] })
    expect(threads.posts).toHaveLength(2)
  })

  it('asks you if it can not find out', { timeout: 20_000 }, async () => {
    const workflow = await switchOn(await direct())
    const real = threads.answer.bind(threads)
    threads.answer = (call) => (call.url.includes('/threads_publish') || call.url.includes('/me/threads') ? { status: 500, body: { error: { message: 'Down', code: 2 } } } : real(call))
    const { id } = await newPost(workflow)
    await world.pass(6 * 60)
    expect(await world.run(id)).toMatchObject({ status: 'on hold', hold: { why: 'unclear' } })
    expect(await settleHold(world.deps, 'owner', id, 'it worked')).toMatchObject({ ok: true })
    expect(threads.posts).toHaveLength(0)
  })

  it('tells what is already there, without posting anything', async () => {
    const connection = await connectThreads()
    const post = (input: object) => runStep({ key: 'post', connector: 'threads', action: 'createPost', connection, input: { ...input } })
    const list = async (input: StepDefinition['input'] = {}) => runStep({ key: 'list', connector: 'threads', action: 'listPosts', connection, input })
    expect(await list()).toMatchObject({ status: 'success', steps: [{ output: { count: 0, posts: [] } }] })

    await post({ text: 'Only words' })
    await post({ text: 'A house', pictures: 'https://scontent.example.net/1.jpg' })
    await post({ video: 'https://scontent.example.net/1.mp4' })
    threads.reposts = ['r1']
    world.calls = []
    expect((await list()).steps[0]!.output).toEqual({
      count: 3,
      posts: [
        { id: 't3', text: '', kind: 'video', time: expect.any(String), link: 'https://www.threads.com/@studio/post/t3' },
        { id: 't2', text: 'A house', kind: 'pictures', time: expect.any(String), link: 'https://www.threads.com/@studio/post/t2' },
        { id: 't1', text: 'Only words', kind: 'text', time: expect.any(String), link: 'https://www.threads.com/@studio/post/t1' },
      ],
    })
    expect(world.calls.map(({ method }) => method)).toEqual(['GET'])
    expect(threads.posts).toHaveLength(3)
    threads.reposts = []
    expect(await list({ most: 1 })).toMatchObject({ steps: [{ output: { count: 1, posts: [{ id: 't3' }] } }] })
    for (const most of [0, 101, 2.5]) expect((await list({ most })).message).toContain('from 1 to 100')
  })

  it('refuses what Threads would refuse, before anything is sent', async () => {
    const connection = await connectThreads()
    const run = async (input: object) => (await runStep({ key: 'post', connector: 'threads', action: 'createPost', connection, input: { text: 'x', ...input } })).message
    world.calls = []
    expect(await run({ text: 'x'.repeat(501) })).toContain('501 characters')
    // Threads counts an emoji by its bytes.
    expect(await run({ text: `${'x'.repeat(490)}🏡🏡🏡` })).toContain('502 characters')
    expect(await run({ pictures: Array.from({ length: 21 }, (_, i) => `https://x.example/${i}.jpg`).join('\n') })).toContain('at most 20')
    expect(await run({ pictures: 'https://x.example/1.jpg', video: 'https://x.example/1.mp4' })).toContain('only have one')
    expect(await run({ text: '' })).toContain('nothing to post')
    expect(world.calls).toEqual([])
  })

  it('the sign-in is renewed long before it ends, and its secrets stay hidden', async () => {
    const id = await connectThreads()
    const info = async () => (await listConnections(world.deps, 'owner')).find((c) => c.id === id)!
    expect(await info()).toMatchObject({ state: 'ready' })
    const first = threads.token
    world.time += 8 * DAY
    await world.pass(2)
    expect(threads.token).not.toBe(first)
    const row = JSON.stringify(await env.DB.prepare('SELECT * FROM connections WHERE id = ?').bind(id).first())
    for (const secret of [threads.token, first, threads.appSecret]) expect(row).not.toContain(secret)
    expect(JSON.stringify(await info())).not.toContain(threads.appSecret)
  })

  it('a wrong secret, and a sign-in that Threads ended', async () => {
    const id = await connect('threads', 'app', { ...appValues(), appSecret: 'not-the-right-one' })
    expect(await approve(id)).toMatchObject({ problems: [expect.stringContaining('Invalid platform app')] })
    expect(await createConnection(world.deps, 'owner', { connector: 'threads', signIn: 'app', name: 'x', values: { appId: 'my app', appSecret: 'y' } })).toMatchObject({ problems: [expect.stringContaining('only digits')] })
    const workflow = await switchOn(await direct())
    threads.token = 'another-one'
    expect(await newPost(workflow)).toMatchObject({ status: 'on hold', hold: { why: 'connection' } })
  })
})

describe('Texts that are too long', () => {
  it('end after a sentence, or at least after a word', () => {
    expect(cutTo('Short.', 20)).toBe('Short.')
    expect(cutTo('One sentence here. Another one that is longer.', 30)).toBe('One sentence here.')
    expect(cutTo('A headline\nThen a very long line without an end to it', 20)).toBe('A headline')
    expect(cutTo('word '.repeat(20).trim(), 22)).toBe('word word word word…')
    expect(cutTo('x'.repeat(50), 20)).toBe(`${'x'.repeat(19)}…`)
    // A sign that takes two places is not cut in half.
    expect(cutTo('🏡'.repeat(30), 20)).toBe(`${'🏡'.repeat(9)}…`)
    for (let most = 20; most < 60; most++) expect(cutTo('Stone, timber and light (all local). A house for two?! Yes 🏡 indeed, and more of it to come', most).length).toBeLessThanOrEqual(most)
  })
})
