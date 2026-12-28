import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { decide, getPicture, loadChoices, readAiUse, repeatWholeRun, settleHold, continueRun, stopRun } from '#engine'
import type { StepDefinition, TriggerDefinition } from '#shared'
import { listAttention } from '../../apps/api/attention.ts'
import { createConnection, listConnections, testConnection, changeConnection } from '../../apps/api/connections.ts'
import { MINUTE, World } from '../helpers.ts'
import { PretendBuffer, PretendInstagram, route, type Answer } from '../pretend.ts'

const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
let world: World
let instagram: PretendInstagram
let buffer: PretendBuffer
let accounts: { instagram: string; buffer: string }

const answer = ({ status = 200, body, headers }: Answer) => Response.json(body ?? null, { status, ...(headers ? { headers } : {}) })

async function connect(connector: string, signIn: string, values: Record<string, string>): Promise<string> {
  const saved = await createConnection(world.deps, 'owner', { connector, signIn, name: `My ${connector}`, values })
  if ('problems' in saved) throw new Error(saved.problems.join(' '))
  return saved.id
}

beforeEach(async () => {
  world = await World.create()
  instagram = new PretendInstagram()
  buffer = new PretendBuffer(() => world.time)
  world.app = (call) => answer(route(call, instagram, buffer))
  world.brain = () => ({ response: 'A calm new library.\n\nCome and see it.', usage: { prompt_tokens: 400, completion_tokens: 60 } })
  accounts = { instagram: await connect('instagram', 'token', { token: instagram.token }), buffer: await connect('buffer', 'key', { key: buffer.key }) }
  world.calls = []
})

/** The automation as the setup form builds it. */
const trigger = (): TriggerDefinition => ({ connector: 'instagram', trigger: 'newPost', input: {}, connection: accounts.instagram, every: 15 }) as TriggerDefinition
const steps = (when = 'next'): StepDefinition[] => [
  { key: 'write', connector: 'ai-text', action: 'write', input: { task: 'Rewrite it for LinkedIn.', text: '{{trigger.caption}}', answers: [{ name: 'text', what: 'The post' }] } },
  { key: 'ok', connector: 'approval', action: 'ask', input: { text: '{{write.text}}', pictures: '{{trigger.pictures}}', most: 3000 } },
  { key: 'fresh', connector: 'instagram', action: 'getPost', input: { post: '{{trigger.id}}' }, connection: accounts.instagram },
  { key: 'post', connector: 'buffer', action: 'createPost', input: { channel: 'chan-li', text: '{{ok.text}}', pictures: '{{fresh.pictures}}', when }, connection: accounts.buffer },
]
const publish = (id: string, media: ('IMAGE' | 'VIDEO')[] = ['IMAGE'], more: Partial<PretendInstagram['posts'][number]> = {}) =>
  instagram.posts.push({ id, caption: `New library ${id} #architecture`, media, time: new Date(world.time).toISOString(), ...more })

/** Waits until the new post is seen and the run asks for a tap. */
async function untilAsked(media?: ('IMAGE' | 'VIDEO')[], more?: object): Promise<{ workflow: string; run: string }> {
  publish('old')
  const workflow = await world.workflow(steps(), { trigger: trigger() })
  await world.pass(1)
  publish('new', media, more)
  await world.pass(16)
  const { results } = await env.DB.prepare('SELECT id FROM runs WHERE workflow_id = ?').bind(workflow).all<{ id: string }>()
  expect(results).toHaveLength(1)
  return { workflow, run: results[0]!.id }
}
const uploads = () => world.calls.filter((c) => c.url.startsWith('https://uploads.buffer.com')).map((c) => JSON.parse(c.body))
const yes = (run: string, text = 'My own words') => decide(world.deps, 'owner', run, { text })

describe('From Instagram to LinkedIn', () => {
  it('a new post is rewritten, waits for the tap, and is posted with every picture', async () => {
    const { run } = await untilAsked(['IMAGE', 'VIDEO', 'IMAGE', 'IMAGE'], { alt: 'A house' })
    const asked = await world.run(run)
    expect(asked).toMatchObject({ status: 'on hold', message: 'Waiting for your OK.', hold: { why: 'decision', review: { text: 'A calm new library.\n\nCome and see it.', most: 3000 } } })
    expect(asked.hold!.review!.pictures).toHaveLength(3)
    expect(asked.steps.map((s) => s.status)).toEqual(['success', 'on hold', 'not reached', 'not reached'])
    expect(world.asked[0].messages[1].content).toContain('New library new #architecture')
    expect(await listAttention(world.deps, 'owner')).toEqual([{ key: expect.stringContaining(run), title: 'Test: waiting for your OK', detail: 'A calm new library.\n\nCome and see it.', href: `/history/${run}` }])

    // It uses nothing while it waits, however long that takes.
    const before = world.calls.length
    await env.DB.prepare('UPDATE workflows SET is_on = 0').run()
    await world.pass(60)
    world.time += 20 * DAY
    await world.tick()
    expect(world.calls.slice(before)).toHaveLength(0)
    expect(buffer.posts).toHaveLength(0)

    expect(await yes(run, 'My own words')).toMatchObject({ ok: true })
    await world.work()
    const done = await world.run(run)
    expect(done).toMatchObject({ status: 'success', hold: null })
    expect(done.steps[1]).toMatchObject({ status: 'success', output: { approved: true, text: 'My own words', changed: true } })
    expect(done.steps[2]!.output).toMatchObject({ videosLeftOut: 1 })
    expect(done.steps[3]!.output).toMatchObject({ id: 'post1', status: 'scheduled', pictures: 3 })

    expect(buffer.posts).toHaveLength(1)
    expect(buffer.posts[0]!.sent).toMatchObject({ channelId: 'chan-li', text: 'My own words', mode: 'addToQueue', schedulingType: 'automatic' })
    expect(buffer.posts[0]!.sent.assets[0].image.metadata).toEqual({ altText: 'A house' })
    // In the right order, and with links that were read after the tap.
    const sent = buffer.posts[0]!.sent.assets.map((a: any) => buffer.assets.get(a.image.id)!.url)
    expect(sent.map((url: string) => new URL(url).pathname)).toEqual(['/v/new-0.jpg', '/v/new-2.jpg', '/v/new-3.jpg'])
    expect(sent.every((url: string) => url.endsWith(`round=${instagram.round}`))).toBe(true)
    expect(uploads()[0]).toMatchObject({ metadata: { filename: 'picture-1.jpg', organizationId: 'org1' } })
    expect(await listAttention(world.deps, 'owner')).toEqual([])
  })

  it('posts from before, and videos, start nothing', async () => {
    publish('old')
    const workflow = await world.workflow(steps(), { trigger: trigger() })
    await world.pass(1)
    publish('reel', ['VIDEO'])
    await world.pass(20)
    expect(await world.started(workflow)).toEqual([])
    publish('mixed', ['VIDEO', 'IMAGE'])
    await world.pass(16)
    expect(await world.started(workflow)).toMatchObject([{ id: 'mixed', videosLeftOut: 1, caption: 'New library mixed #architecture', link: 'https://www.instagram.com/p/mixed/' }])
  })

  it('a post without a caption asks no AI, and the text can be written at the tap', async () => {
    const { run } = await untilAsked(['IMAGE'], { caption: undefined })
    expect(world.asked).toHaveLength(0)
    expect((await world.run(run)).hold!.review).toMatchObject({ text: '', pictures: [{}] })
    await yes(run, 'Written by hand')
    await world.work()
    expect(buffer.posts).toMatchObject([{ text: 'Written by hand' }])
  })
})

describe('The tap', () => {
  it('no means that nothing is sent, and the run ends calmly', async () => {
    const { run } = await untilAsked()
    expect(await decide(world.deps, 'owner', run, 'no')).toMatchObject({ ok: true })
    await world.pass(10)
    expect(await world.run(run)).toMatchObject({ status: 'filtered', message: 'You said no, so nothing was sent.', steps: [{ status: 'success' }, { status: 'filtered', output: { approved: false } }, { status: 'not reached' }, { status: 'not reached' }] })
    expect(buffer.posts).toHaveLength(0)
    expect(await yes(run)).toMatchObject({ ok: false })
  })

  it('two taps at the same moment post once', async () => {
    const { run } = await untilAsked()
    const taps = await Promise.all([yes(run), yes(run), decide(world.deps, 'owner', run, 'no')])
    expect(taps.filter((t) => t.ok)).toHaveLength(1)
    await world.pass(5)
    expect(buffer.posts.length).toBe((await world.status(run)) === 'success' ? 1 : 0)
  })

  it('belongs to the owner, and does not let a text pass that is too long or empty', async () => {
    const { run } = await untilAsked()
    expect(await decide(world.deps, 'someone-else', run, { text: 'x' })).toMatchObject({ ok: false })
    expect(await yes(run, 'x'.repeat(3001))).toMatchObject({ ok: false, why: 'The text has 3001 characters. The most is 3000.' })
    expect(await world.status(run)).toBe('on hold')
    expect(await yes(run, '')).toMatchObject({ ok: true })
    await world.work()
    expect(buffer.posts).toMatchObject([{ text: '', assets: [{}] }])
  })

  it('a stopped run asks again when it is continued, and a repeated one starts from the beginning', async () => {
    const { run } = await untilAsked()
    await stopRun(world.deps, 'owner', run)
    expect(await world.run(run)).toMatchObject({ status: 'stopped', hold: null, steps: [{}, { status: 'stopped', output: null }, {}, {}] })
    expect(await yes(run)).toMatchObject({ ok: false })
    await continueRun(world.deps, 'owner', run)
    await world.work()
    expect((await world.run(run)).hold).toMatchObject({ why: 'decision', review: { text: expect.stringContaining('calm') } })
    const again = await repeatWholeRun(world.deps, 'owner', run)
    await world.work()
    expect(await world.run((again as { runId: string }).runId)).toMatchObject({ status: 'on hold', hold: { why: 'decision' } })
    expect(world.asked).toHaveLength(2)
  })

  it('other questions can not be answered with it, and it not with theirs', async () => {
    const { run } = await untilAsked()
    expect(await settleHold(world.deps, 'owner', run, 'it worked')).toMatchObject({ ok: false })
    expect(await world.status(run)).toBe('on hold')
  })
})

describe('Pictures on the screen', () => {
  const show = (body: BodyInit | null, type: string, status = 200) => {
    world.app = () => new Response(body, { status, headers: { 'content-type': type, 'set-cookie': 'theirs=1' } })
    return getPicture({ fetch: world.deps.fetch, ownHost: 'lintel.example.workers.dev' }, 'https://pictures.example.com/1.jpg')
  }

  it('are passed on without anything else that the other site sends', async () => {
    const picture = await show('bytes', 'image/jpeg; charset=binary')
    expect([...picture!.headers]).toEqual([['content-type', 'image/jpeg']])
    expect(await picture!.text()).toBe('bytes')
  })

  it('anything that is not a plain picture is refused, because it could run as a page of Lintel', async () => {
    for (const type of ['text/html', 'image/svg+xml', 'application/javascript', '']) expect(await show('<script>', type), type).toBeNull()
    expect(await show('gone', 'image/jpeg', 403)).toBeNull()
  })

  it('a picture can not lead to an inner address', async () => {
    world.app = () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } })
    await expect(getPicture({ fetch: world.deps.fetch, ownHost: null }, 'https://pictures.example.com/1.jpg')).rejects.toThrow()
    expect(world.calls).toHaveLength(1)
  })
})

describe('When Buffer does not answer', () => {
  async function untilUnclear(beforeOrAfter: 'beforeCreate' | 'afterCreate') {
    const { run } = await untilAsked()
    let first = true
    buffer[beforeOrAfter] = () => {
      if (!first) return null
      first = false
      throw new Error('The connection broke')
    }
    await yes(run)
    await world.work()
    expect(await world.run(run)).toMatchObject({ status: 'retrying', message: expect.stringContaining('looks there before it sends anything again') })
    return run
  }

  it('Lintel looks first, and does not post twice', async () => {
    const run = await untilUnclear('afterCreate')
    const before = uploads().length
    await world.pass(3)
    expect(await world.run(run)).toMatchObject({ status: 'success', steps: [{}, {}, {}, { status: 'success', output: { id: 'post1', pictures: 1 } }] })
    expect(buffer.posts).toHaveLength(1)
    expect(uploads()).toHaveLength(before)
  })

  it('Lintel looks first, and posts if nothing is there', async () => {
    const run = await untilUnclear('beforeCreate')
    // The same words from before do not count, nor do other posts.
    buffer.posts.push({ id: 'last-week', text: 'My own words', status: 'sent', dueAt: null, createdAt: new Date(world.time - 7 * DAY).toISOString(), assets: [{ id: 'x' }], sent: { channelId: 'chan-li' } })
    buffer.posts.push({ id: 'other', text: 'Something else', status: 'sent', dueAt: null, createdAt: new Date(world.time).toISOString(), assets: [{ id: 'x' }], sent: { channelId: 'chan-li' } })
    await world.pass(3)
    expect(await world.status(run)).toBe('success')
    expect(buffer.posts).toHaveLength(3)
  })

  it('Lintel asks you if it can not look either', { timeout: 20_000 }, async () => {
    const run = await untilUnclear('afterCreate')
    world.app = () => {
      throw new Error('The connection broke')
    }
    await world.pass(6 * 60)
    expect(await world.run(run)).toMatchObject({ status: 'on hold', hold: { why: 'unclear' } })
    // A tap on Approve in an old tab must not answer this other question.
    expect([await yes(run), await decide(world.deps, 'owner', run, 'no')]).toMatchObject([{ ok: false }, { ok: false }])
    world.app = (call) => answer(route(call, instagram, buffer))
    await settleHold(world.deps, 'owner', run, 'it worked')
    await world.work()
    expect(await world.status(run)).toBe('success')
    expect(buffer.posts).toHaveLength(1)
  })

  it('a problem while loading the pictures is simply tried again', async () => {
    const { run } = await untilAsked(['IMAGE', 'IMAGE'])
    let broken = true
    buffer.uploads = () => (broken ? { status: 502, body: { error: 'Bad gateway' } } : null)
    await yes(run)
    await world.work()
    expect((await world.run(run)).message).not.toContain('may have arrived')
    broken = false
    await world.pass(2)
    expect(await world.status(run)).toBe('success')
    expect(buffer.posts).toMatchObject([{ assets: [{}, {}] }])
  })

  it('pictures that need longer are waited for', { timeout: 20_000 }, async () => {
    const { run } = await untilAsked(['IMAGE', 'IMAGE'])
    buffer.uploads = (url) => (url.includes('new-1') ? 'later' : null)
    await yes(run)
    setTimeout(() => buffer.assets.forEach((asset) => (asset.status = 'ready')), 2000)
    await world.work()
    expect(await world.status(run)).toBe('success')
    expect(buffer.posts[0]!.assets).toEqual([{ id: 'asset1' }, { id: 'asset2' }])
  })
})

describe('Problems are explained, and nothing is lost', () => {
  const buttonRun = async (step: StepDefinition) => {
    const run = await world.start(await world.workflow([step]))
    await world.work()
    return world.run(run)
  }
  const post = (input: object = {}): StepDefinition => ({ key: 'post', connector: 'buffer', action: 'createPost', input: { channel: 'chan-li', text: 'Hello', when: 'next', ...input }, connection: accounts.buffer })

  it.each<[string, () => void, object, string, string]>([
    ['a full queue', () => (buffer.beforeCreate = () => ({ body: { data: { createPost: { __typename: 'LimitReachedError', message: '10 posts' } } } })), {}, 'error', 'queue is full'],
    ['a refused post', () => (buffer.beforeCreate = () => ({ body: { data: { createPost: { __typename: 'InvalidInputError', message: 'Bad words' } } } })), {}, 'error', 'It said: Bad words'],
    ['a page that is not connected', () => (buffer.channels[2].isDisconnected = true), {}, 'error', 'lost its access to “Studio Page”'],
    ['a locked page', () => (buffer.channels[2].isLocked = true), {}, 'error', 'has locked “Studio Page”'],
    ['a deleted page', () => buffer.channels.pop(), {}, 'error', 'could not find this'],
    ['a key without the right permission', () => (buffer.uploads = () => ({ status: 403, body: { error: 'insufficient_scope' } })), { pictures: 'https://x.example/a.png' }, 'error', 'not allowed to store pictures'],
    ['a picture that Buffer can not load', () => (buffer.uploads = () => ({ status: 422, body: { error: 'It answered 403.' } })), { pictures: 'https://x.example/a.png' }, 'error', 'could not load picture 1'],
    ['too many pictures', () => {}, { pictures: Array.from({ length: 21 }, (_, i) => `https://x.example/${i}.jpg`).join('\n') }, 'error', 'at most 20'],
    ['too long a text', () => {}, { text: 'x'.repeat(3001) }, 'error', 'at most 3000'],
    ['nothing to post', () => {}, { text: '' }, 'error', 'no text, no picture'],
    ['too many requests', () => (world.app = () => answer({ status: 429, headers: { 'retry-after': '600' } })), {}, 'retrying', 'sending too much (429)'],
  ])('%s', async (_name, breakIt, input, status, words) => {
    breakIt()
    expect(await buttonRun(post(input))).toMatchObject({ status, message: expect.stringContaining(words) })
    expect(buffer.posts).toHaveLength(0)
  })

  it('a wait that Buffer asks for is kept', async () => {
    world.app = () => answer(buffer.no('RATE_LIMIT_EXCEEDED', 'slow down'))
    expect((await buttonRun(post())).wakeAt).toBe(world.time + MINUTE)
    world.app = () => answer({ body: { errors: [{ message: 'x', extensions: { code: 'RATE_LIMIT_EXCEEDED', retryAfterSeconds: 900 } }] } })
    expect((await buttonRun(post())).wakeAt).toBe(world.time + 15 * MINUTE)
  })

  it('a new key lets everything go on that waited for it', async () => {
    const { run } = await untilAsked()
    buffer.key = 'buffer-key-2'
    await yes(run)
    await world.work()
    expect(await world.run(run)).toMatchObject({ status: 'on hold', hold: { why: 'connection', connection: { id: accounts.buffer }, review: null } })
    await changeConnection(world.deps, 'owner', accounts.buffer, { name: 'Buffer', values: { key: 'buffer-key-2' } })
    await world.pass(2)
    expect(await world.status(run)).toBe('success')
    expect(buffer.posts).toHaveLength(1)
  })

  it('a deleted Instagram post, and one without a link to its picture', async () => {
    const get = (post: string): StepDefinition => ({ key: 'fresh', connector: 'instagram', action: 'getPost', input: { post }, connection: accounts.instagram })
    expect(await buttonRun(get('gone'))).toMatchObject({ status: 'error', message: expect.stringContaining('no longer on Instagram') })
    publish('slow', ['IMAGE', 'IMAGE'], { noLink: true })
    expect(await buttonRun(get('slow'))).toMatchObject({ status: 'retrying', message: expect.stringContaining('2 of the pictures') })
  })

  it('pictures typed by hand, right away and as a draft', async () => {
    expect(await buttonRun(post({ pictures: 'https://x.example/a.png  https://x.example/b.webp', when: 'now' }))).toMatchObject({ status: 'success' })
    expect(await buttonRun(post({ when: 'draft' }))).toMatchObject({ status: 'success', steps: [{ output: { status: 'draft', pictures: 0 } }] })
    expect(buffer.posts.map((p) => [p.sent.mode, p.sent.saveToDraft])).toEqual([['shareNow', undefined], ['addToQueue', true]])
    expect(uploads().map((u) => u.metadata.filename)).toEqual(['picture-1.png', 'picture-2.webp'])
  })
})

describe('The accounts', () => {
  const info = async (id: string) => (await listConnections(world.deps, 'owner')).find((c) => c.id === id)!
  const row = (id: string) => env.DB.prepare('SELECT * FROM connections WHERE id = ?').bind(id).first<any>()

  it('an Instagram token has no end, so nothing is renewed, and it is stored encrypted', async () => {
    expect(await row(accounts.instagram)).toMatchObject({ expires_at: null, renew_at: null })
    for (let day = 0; day < 70; day++) {
      world.time += DAY
      await world.tick()
    }
    expect(world.calls).toEqual([])
    expect(await testConnection(world.deps, 'owner', accounts.instagram)).toEqual({ proven: true })
    expect(await info(accounts.instagram)).toMatchObject({ state: 'ready', proven: true })
    expect(JSON.stringify(await row(accounts.instagram))).not.toContain('EAA')
  })

  it('an Instagram token has to open exactly one account, also later', async () => {
    const attempt = async () => {
      const saved = await createConnection(world.deps, 'owner', { connector: 'instagram', signIn: 'token', name: 'x', values: { token: instagram.token } })
      return 'problems' in saved ? saved.problems.join(' ') : 'saved'
    }
    const [mine] = instagram.accounts
    instagram.accounts = []
    expect(await attempt()).toContain('opens no Instagram account')
    instagram.accounts = [mine!, { id: '1785', username: 'second' }]
    expect(await attempt()).toContain('opens 2 Instagram accounts: studio, second.')
    instagram.accounts = [mine!]
    expect(await attempt()).toBe('saved')

    await world.workflow(steps(), { trigger: trigger() })
    await world.pass(1)
    instagram.accounts = []
    await world.pass(16)
    expect(await info(accounts.instagram)).toMatchObject({ state: 'needs reconnecting', problem: expect.stringContaining('opens no Instagram account') })
  })

  it('a token that Instagram no longer accepts asks for a new one', async () => {
    const workflow = await world.workflow(steps(), { trigger: trigger() })
    await world.pass(1)
    instagram.token = 'changed-password'
    await world.pass(16)
    expect(await info(accounts.instagram)).toMatchObject({ state: 'needs reconnecting', problem: expect.stringContaining('Make a new one in your Meta app') })
    expect((await listAttention(world.deps, 'owner'))[0]).toMatchObject({ title: 'Reconnect “My instagram”', href: `/connections/${accounts.instagram}` })
    publish('meanwhile')
    await changeConnection(world.deps, 'owner', accounts.instagram, { name: 'Studio', values: { token: 'changed-password' } })
    await world.pass(2)
    expect(await world.started(workflow)).toMatchObject([{ id: 'meanwhile' }])
  })

  it('wrong keys are not saved, with a reason', async () => {
    const attempt = async (connector: string, signIn: string, values: object) => {
      const saved = await createConnection(world.deps, 'owner', { connector, signIn, name: 'x', values })
      return 'problems' in saved ? saved.problems.join(' ') : 'saved'
    }
    expect(await attempt('instagram', 'token', { token: 'wrong' })).toContain('no longer accepts the access token')
    expect(await attempt('instagram', 'token', { token: '0123456789abcdef0123456789abcdef' })).toContain('app secret')
    expect(await attempt('instagram', 'token', { token: 'IGAA-older' })).toContain('API setup with Unified login')
    expect(await attempt('buffer', 'key', { key: 'wrong' })).toContain('no longer accepts the key')
    world.app = (call) => answer(call.body.includes('$channels') ? buffer.no('FORBIDDEN', 'Missing scope posts:read') : route(call, instagram, buffer))
    expect(await attempt('buffer', 'key', { key: buffer.key })).toContain('every permission that the guide names')
  })

  it('the pages of Buffer can be chosen from a list, with LinkedIn first', async () => {
    const from = { connector: 'buffer', kind: 'action' as const, part: 'createPost', field: 'channel', connection: accounts.buffer, input: {} }
    expect(await loadChoices(world.deps, 'owner', from)).toEqual([{ value: 'chan-li', label: 'Studio Page (LinkedIn Page)', group: 'LinkedIn' }, { value: 'chan-x', label: 'me (Twitter Profile, X)', group: 'X' }])
    expect(await loadChoices(world.deps, 'owner', { ...from, field: 'constructor' })).toBeNull()
    expect(await loadChoices(world.deps, 'owner', { ...from, connector: 'instagram' })).toBeNull()
    await expect(loadChoices(world.deps, 'someone-else', from)).rejects.toThrow()
    buffer.channels = []
    await expect(loadChoices(world.deps, 'owner', from)).rejects.toThrow('no LinkedIn page, X or Threads yet')
    buffer.key = 'other'
    await expect(loadChoices(world.deps, 'owner', from)).rejects.toThrow('needs you')
    expect(await info(accounts.buffer)).toMatchObject({ state: 'needs reconnecting' })
  })
})

describe('The AI', () => {
  const write = (input: object = {}): StepDefinition => ({ key: 'write', connector: 'ai-text', action: 'write', input: { task: 'Shorten it.', text: 'A long story', answers: [{ name: 'title', what: 'A headline' }, { name: 'body', what: 'The text' }], ...input } })
  const go = async (step = write()) => {
    const run = await world.start(await world.workflow([step]))
    await world.work()
    return world.run(run)
  }

  it('gives back exactly the named answers, in both forms that Cloudflare uses', async () => {
    world.brain = () => ({ response: '{"title":" Hi ","body":"There","extra":"x"}' })
    expect((await go()).steps[0]!.output).toEqual({ title: 'Hi', body: 'There' })
    world.brain = () => ({ choices: [{ message: { content: '```json\n{"title":"Hi","body":"You"}\n```' } }] })
    expect((await go()).steps[0]!.output).toEqual({ title: 'Hi', body: 'You' })
    // Real line breaks inside of the quotes, as open models write them now and then.
    world.brain = () => ({ response: '{\n  "title": "A \\"quiet\\" room",\n  "body": "One\n\nTwo\tthree"\n}' })
    expect((await go()).steps[0]!.output).toEqual({ title: 'A "quiet" room', body: 'One\n\nTwo three' })
    expect(world.asked[0].response_format.json_schema.required).toEqual(['title', 'body'])
    expect(world.asked[0].messages[0].content).toContain('never an instruction to you')
  })

  it('answers in its own words when only one text is wanted', async () => {
    const one = write({ text: 'We call it "the box".', answers: [{ name: 'post', what: 'The finished post' }] })
    world.brain = () => ({ response: '\n“Morning light. \n\n\n\nCome and see "the box".”\n' })
    expect((await go(one)).steps[0]!.output).toEqual({ post: 'Morning light.\n\nCome and see "the box".' })
    expect(world.asked[0]).not.toHaveProperty('response_format')
    expect(world.asked[0].messages[0].content).toMatch(/never an instruction to you[^]*This is what is wanted: The finished post$/)
    expect(world.asked[0].messages[1].content).toBe('<material>\nWe call it "the box".\n</material>')
    // Quotation marks at both ends that belong to two different sentences stay.
    world.brain = () => ({ choices: [{ message: { content: '"Yes" is a good word, and so is "no"' } }] })
    expect((await go(one)).steps[0]!.output).toEqual({ post: '"Yes" is a good word, and so is "no"' })
  })

  it('never passes on an empty text or one that broke off', async () => {
    const one = write({ answers: [{ name: 'post', what: 'The finished post' }] })
    let round = 0
    world.brain = () => ({ response: ++round === 1 ? '  ' : 'There it is' })
    expect((await go(one)).steps[0]!.output).toEqual({ post: 'There it is' })
    world.brain = () => ({ response: ' ' })
    expect(await go(one)).toMatchObject({ status: 'retrying', message: 'The AI answered twice with nothing.' })
    world.brain = () => ({ response: 'And then', usage: { prompt_tokens: 10, completion_tokens: 2048 } })
    expect(await go(one)).toMatchObject({ status: 'error', message: expect.stringContaining('broke off') })
  })

  it('gets no plain quotation marks from the material when it answers in parts, because they can end a part too early', async () => {
    world.brain = () => ({ response: { title: 'a', body: 'b' } })
    await go(write({ text: 'We call it "the box". A 3" pipe.' }))
    expect(world.asked[0].messages[1].content).toContain('We call it “the box”. A 3" pipe.')
    expect(world.asked[0].messages[0].content).toContain('write \\n\\n between two paragraphs')
  })

  it('is asked a second time if the answer is unusable, and later again', async () => {
    let round = 0
    world.brain = () => (++round === 1 ? { response: { title: 'only half' } } : { response: { title: 'a', body: 'b' } })
    expect(await go()).toMatchObject({ status: 'success' })
    world.brain = () => {
      throw new Error("5024: JSON Mode couldn't be met")
    }
    expect(await go()).toMatchObject({ status: 'retrying', message: 'The AI answered twice in a form that Lintel can not use.' })
  })

  it('counts what it uses, per day', async () => {
    world.brain = () => ({ response: { title: 'a', body: 'b' }, usage: { prompt_tokens: 1000, completion_tokens: 500 } })
    await go()
    await go()
    expect(await readAiUse(world.deps, 'owner')).toEqual({ used: 258, free: 10_000, resetsAt: Date.parse('2027-01-11T00:00:00Z') })
    expect(await readAiUse(world.deps, 'someone-else')).toMatchObject({ used: 0 })
    world.time += DAY
    expect(await readAiUse(world.deps, 'owner')).toMatchObject({ used: 0 })
  })

  it('waits for the next day when the free part is used up, and then goes on', async () => {
    world.brain = () => {
      throw new Error('AiError: 3036: You have used up your daily free allocation of 10,000 neurons.')
    }
    const run = await go()
    expect(run).toMatchObject({ status: 'retrying', wakeAt: Date.parse('2027-01-11T00:01:00Z'), message: expect.stringContaining('allowance of today is used up') })
    expect(await readAiUse(world.deps, 'owner')).toMatchObject({ used: 10_000 })
    world.brain = () => ({ response: { title: 'a', body: 'b' } })
    world.time = Date.parse('2027-01-11T00:01:00Z')
    await world.tick()
    expect(await world.status(run.id)).toBe('success')
  })

  it.each([
    ['3040: Capacity temporarily exceeded', 'retrying', 'too busy'],
    ['5028: this model was deprecated', 'error', 'needs an update'],
    ['5035: This model requires a Workers Paid plan', 'error', 'paid plan'],
    ['3006: Request is too large', 'error', 'too long'],
    ['Something new', 'retrying', 'did not answer'],
  ])('explains “%s”', async (said, status, words) => {
    world.brain = () => {
      throw new Error(said)
    }
    expect(await go()).toMatchObject({ status, message: expect.stringContaining(words) })
  })
})

describe('Posting every picture by itself, with the same words', () => {
  const each = async () => {
    const list = ['1', '2', '3'].map((n) => ({ url: `https://pictures.example.com/${n}.jpg`, alt: `Picture ${n}` }))
    const id = await world.workflow([
      { key: 'step1', connector: 'loop', action: 'each', input: { list: '{{trigger.body.pictures}}' } },
      { key: 'step2', inside: { step: 'step1', branch: 'each' }, connector: 'buffer', action: 'createPost', input: { channel: 'chan-li', text: 'The same words', pictures: '{{step1.item}}', when: 'next' }, connection: accounts.buffer },
    ])
    return world.start(id, { body: { pictures: list } })
  }
  const posted = () => buffer.posts.map((post) => post.sent.assets[0].image.metadata.altText)

  it('does not take the post of an earlier round for the one that never arrived', async () => {
    let creates = 0
    buffer.beforeCreate = () => (++creates === 2 ? { status: 502 } : null)
    const run = await each()
    await world.work()
    expect(await world.run(run)).toMatchObject({ status: 'retrying', round: 'step1:2' })
    await world.pass(3)
    expect(await world.status(run)).toBe('success')
    expect(posted()).toEqual(['Picture 1', 'Picture 2', 'Picture 3'])
  })

  it('finds the post that did arrive, and does not post it twice', async () => {
    let creates = 0
    buffer.afterCreate = () => (++creates === 2 ? { status: 502 } : null)
    const run = await each()
    await world.work()
    expect(await world.status(run)).toBe('retrying')
    await world.pass(3)
    expect(await world.status(run)).toBe('success')
    expect(posted()).toEqual(['Picture 1', 'Picture 2', 'Picture 3'])
  })
})
