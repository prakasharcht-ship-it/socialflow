import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { decide, loadChoices, settleHold } from '#engine'
import type { StepDefinition } from '#shared'
import { createConnection, finishApproval, listConnections, startApproval } from '../../apps/api/connections.ts'
import { cutTo } from '../../packages/engine/ai.ts'
import { fromInstagram, type Answers } from '../../apps/web/src/recipes.ts'
import { MINUTE, World } from '../helpers.ts'
import { PretendBuffer, PretendInstagram, PretendThreads, route, type Answer } from '../pretend.ts'

const DAY = 24 * 60 * MINUTE
const HOST = 'https://lintel.example.workers.dev'
let world: World
let instagram: PretendInstagram
let buffer: PretendBuffer
let threads: PretendThreads
let accounts: { instagram: string; buffer: string }

const answer = ({ status = 200, body, headers }: Answer) => Response.json(body ?? null, { status, ...(headers ? { headers } : {}) })
const says = (words: string) => ({ response: words, usage: { prompt_tokens: 400, completion_tokens: 60 } })

async function connect(connector: string, signIn: string, values: Record<string, string>): Promise<string> {
  const saved = await createConnection(world.deps, 'owner', { connector, signIn, name: `My ${connector}`, values })
  if ('problems' in saved) throw new Error(saved.problems.join(' '))
  return saved.id
}

const appValues = () => ({ appId: threads.appId, appSecret: threads.appSecret })

async function approve(id: string): Promise<{ name: string } | { problems: string[] }> {
  const { address } = (await startApproval(world.deps, 'owner', id, HOST)) as { address: string }
  const back = new URL(threads.approve(address)).searchParams
  return finishApproval(world.deps, 'owner', { state: back.get('state')!, code: back.get('code')!, error: '' }, HOST)
}

async function connectThreads(): Promise<string> {
  const id = await connect('threads', 'app', appValues())
  expect(await approve(id)).toEqual({ name: 'My threads' })
  return id
}

beforeEach(async () => {
  world = await World.create()
  instagram = new PretendInstagram()
  buffer = new PretendBuffer(() => world.time)
  threads = new PretendThreads(() => world.time)
  buffer.channels.push({ id: 'chan-yt', name: 'studio', displayName: 'Studio films', service: 'youtube', descriptor: 'YouTube Channel', isDisconnected: false, isLocked: false, organizationId: 'org1' })
  world.app = (call) => answer(route(call, instagram, buffer, threads))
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

describe('From Instagram to Threads, without Buffer', () => {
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
