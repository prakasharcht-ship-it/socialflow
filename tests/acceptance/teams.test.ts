import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { pieces } from '#connector-kit'
import { loadChoices, previewTrigger, settleHold } from '#engine'
import type { JsonObject, StepDefinition, TriggerDefinition } from '#shared'
import { createConnection, listConnections, testConnection } from '../../apps/api/connections.ts'
import { checkDefinition } from '../../apps/api/workflows.ts'
import { MINUTE, World } from '../helpers.ts'
import { PretendDiscord, PretendNotion, PretendSlack, PretendTelegram, routeTeams, type Teams } from '../pretend-teams.ts'

let world: World
let teams: Teams
let film: () => Response

beforeEach(async () => {
  world = await World.create()
  teams = { telegram: new PretendTelegram(), discord: new PretendDiscord(), slack: new PretendSlack(), notion: new PretendNotion(() => world.time) }
  film = () => new Response(new Uint8Array(1), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-0/5000000' } })
  world.app = (call) => {
    if (call.url.endsWith('.mp4')) return film()
    const answer = routeTeams(call, teams)
    if (!answer) throw new Error(`Nobody lives at ${call.url}`)
    return answer
  }
})

type App = keyof Teams
const SIGN_IN: Record<App, { signIn: string; values: () => Record<string, string>; secret: () => string }> = {
  telegram: { signIn: 'bot', values: () => ({ token: teams.telegram.token }), secret: () => teams.telegram.token },
  discord: { signIn: 'webhook', values: () => ({ address: teams.discord.address }), secret: () => teams.discord.secret },
  slack: { signIn: 'webhook', values: () => ({ address: teams.slack.address }), secret: () => teams.slack.secret },
  notion: { signIn: 'token', values: () => ({ token: teams.notion.token }), secret: () => teams.notion.token },
}
const APPS = Object.keys(SIGN_IN) as App[]

async function connect(app: App): Promise<string> {
  const { signIn, values } = SIGN_IN[app]
  const saved = await createConnection(world.deps, 'owner', { connector: app, signIn, name: `My ${app}`, values: values() })
  if ('problems' in saved) throw new Error(saved.problems.join(' '))
  world.calls = []
  return saved.id
}
const state = async (id: string) => (await listConnections(world.deps, 'owner')).find((c) => c.id === id)!
const step = (app: App, connection: string, input: JsonObject, action = 'send'): StepDefinition => ({ key: 'step1', connector: app, action, connection, input })
async function run(one: StepDefinition, body: JsonObject = {}) {
  const id = await world.start(await world.workflow([one]), { body })
  await world.work()
  return world.run(id)
}
const pictures = (count: number) => Array.from({ length: count }, (_, i) => ({ url: `https://scontent.example.net/v/${i}.jpg`, alt: i === 0 ? 'A house' : '' }))
const WITH_PICTURES = { pictures: '{{trigger.body.pictures}}' }
/** Everything that Lintel keeps about runs. */
const kept = async () => JSON.stringify([(await env.DB.prepare('SELECT * FROM runs').all()).results, (await env.DB.prepare('SELECT * FROM run_steps').all()).results, await listConnections(world.deps, 'owner')])

describe('Connecting them', () => {
  it('works, and is tested without anything appearing anywhere', async () => {
    for (const app of APPS) {
      const id = await connect(app)
      expect(await state(id), app).toMatchObject({ state: 'ready', proven: true })
      expect(await testConnection(world.deps, 'owner', id), app).toEqual({ proven: true })
    }
    expect([teams.telegram.sent, teams.discord.sent, teams.slack.sent, teams.notion.pages]).toEqual([[], [], [], []])
  })

  it('says at once if something else was pasted', async () => {
    const wrong: [App, JsonObject, string][] = [
      ['telegram', { token: 'lintel_bot' }, 'not a whole token'],
      ['discord', { address: 'https://discord.com/channels/1/2' }, 'not the address of a webhook'],
      ['discord', { address: 'https://discord.com.evil.example/api/webhooks/1/abc' }, 'not the address of a webhook'],
      ['slack', { address: 'https://example.slack.com/archives/C01' }, 'not the address of an incoming webhook'],
      ['slack', { address: 'https://hooks.slack.com/services/T1/B1/../x' }, 'not the address of an incoming webhook'],
      ['notion', { token: 'my token' }, 'not a whole token'],
    ]
    for (const [app, values, problem] of wrong) expect(await createConnection(world.deps, 'owner', { connector: app, signIn: SIGN_IN[app].signIn, name: 'x', values })).toMatchObject({ problems: [expect.stringContaining(problem)] })
    expect(world.calls).toEqual([])
  })

  it('takes the old form of a Discord address too', async () => {
    const saved = await createConnection(world.deps, 'owner', { connector: 'discord', signIn: 'webhook', name: 'x', values: { address: ` ${teams.discord.address.replace('discord.com', 'discordapp.com')}/ ` } })
    expect(await state((saved as { id: string }).id)).toMatchObject({ proven: true })
  })

  it('waits for you when the key was taken back, and says where to get a new one', async () => {
    const gone: [App, () => void, string][] = [
      ['telegram', () => (teams.telegram.token = teams.telegram.token.replace('AAF', 'BBF')), 'BotFather'],
      ['discord', () => (teams.discord.secret = `${teams.discord.secret}X`), 'no longer in Discord'],
      ['slack', () => (teams.slack.secret = `${teams.slack.secret}X`), 'no longer in Slack'],
      ['notion', () => (teams.notion.token = `${teams.notion.token}X`), 'does not accept this token'],
    ]
    for (const [app, end, why] of gone) {
      const connection = await connect(app)
      end()
      const input: JsonObject = app === 'notion' ? { database: teams.notion.id, cells: { Name: 'x' } } : { text: 'Hello', ...(app === 'telegram' ? { chat: '77' } : {}) }
      expect((await run(step(app, connection, input, app === 'notion' ? 'addPage' : 'send'))).hold, app).toMatchObject({ why: 'connection' })
      expect(await state(connection), app).toMatchObject({ state: 'needs reconnecting', problem: expect.stringContaining(why) })
    }
  })

  it('never shows a key in the history, not even if the app repeats it', async () => {
    for (const app of ['telegram', 'discord', 'slack'] as const) {
      const connection = await connect(app)
      const normal = world.app
      world.app = (call) => new Response(`{"ok":false,"description":"Look at ${call.url}","message":"Look at ${call.url} and ${SIGN_IN[app].secret()}"}`, { status: 400 })
      const { status, message } = await run(step(app, connection, { text: 'Hello', ...(app === 'telegram' ? { chat: '77' } : {}) }))
      world.app = normal
      expect([status, message], app).toEqual(['error', expect.stringContaining('(hidden)')])
      expect(world.calls.at(-1)!.url, app).toContain(SIGN_IN[app].secret())
      expect(await kept(), app).not.toContain(SIGN_IN[app].secret())
    }
    // A broken connection to the app says nothing about the address either.
    const connection = await connect('telegram')
    world.app = (call) => {
      throw new Error(`fetch failed: ${call.url}`)
    }
    await run(step('telegram', connection, { text: 'Hello', chat: '77' }))
    expect(await kept()).not.toContain(teams.telegram.token)
  })

  it('never sends the key along to where the pictures are', async () => {
    for (const app of ['discord', 'notion'] as const) {
      const connection = await connect(app)
      const input = app === 'notion' ? { database: teams.notion.id, cells: { Name: 'x' }, ...WITH_PICTURES } : WITH_PICTURES
      expect(await run(step(app, connection, input, app === 'notion' ? 'addPage' : 'send'), { pictures: pictures(1) })).toMatchObject({ status: 'success' })
      const fetched = world.calls.find(({ url }) => url.includes('scontent'))!
      expect([fetched.url, fetched.headers.get('authorization')], app).toEqual(['https://scontent.example.net/v/0.jpg', null])
    }
  })
})

describe('Telegram', () => {
  let connection: string
  const sent = () => teams.telegram.sent.map(({ method, given }) => [method, given])
  const send = (input: JsonObject, body: JsonObject = {}) => run(step('telegram', connection, { chat: '77', ...input }), body)
  const load = (kind: 'trigger' | 'action', part: string) => loadChoices(world.deps, 'owner', { connector: 'telegram', kind, part, field: 'chat', connection, input: {} })
  beforeEach(async () => {
    connection = await connect('telegram')
  })

  it('knows the chats that somebody wrote in, and says what to do if there is none', async () => {
    await expect(load('action', 'send')).rejects.toThrow('write “Hello” to it')
    teams.telegram.write('/start')
    teams.telegram.write('Hello', { id: -100200, type: 'supergroup', title: 'The studio' })
    teams.telegram.write('News', { id: -100300, type: 'channel', title: 'Our channel' }, 'channel_post')
    teams.telegram.write('', { id: -100400, type: 'channel', title: 'Another one' }, 'my_chat_member')
    teams.telegram.write('Hello again')
    const chats = [{ value: '77', label: 'Asha Rao (person)' }, { value: '-100400', label: 'Another one (channel)' }, { value: '-100300', label: 'Our channel (channel)' }, { value: '-100200', label: 'The studio (group)' }]
    expect(await load('action', 'send')).toEqual(chats)
    expect(await load('trigger', 'newMessage')).toEqual([{ value: 'all', label: 'Every chat' }, ...chats])
  })

  it('sends a text, one picture, several, or a video', async () => {
    expect((await send({ text: 'Hello <b>you</b> & @everyone' })).steps[0]!.output).toEqual({ id: '1', chat: 'Asha Rao', pictures: 0, picturesLeftOut: 0, videos: 0, videosLeftOut: 0 })
    await send({ text: 'One', ...WITH_PICTURES }, { pictures: pictures(1) })
    expect((await send({ text: 'Many', ...WITH_PICTURES }, { pictures: pictures(12) })).steps[0]!.output).toMatchObject({ id: '30', pictures: 10, picturesLeftOut: 2 })
    await send({ text: 'A film', video: 'https://scontent.example.net/v/a.mp4' })
    const chat_id = '77'
    expect(sent()).toEqual([
      ['sendMessage', { chat_id, text: 'Hello <b>you</b> & @everyone' }],
      ['sendPhoto', { chat_id, photo: 'https://scontent.example.net/v/0.jpg', caption: 'One' }],
      ['sendMediaGroup', { chat_id, media: pictures(10).map(({ url }, i) => ({ type: 'photo', media: url, ...(i === 0 ? { caption: 'Many' } : {}) })) }],
      ['sendVideo', { chat_id, video: 'https://scontent.example.net/v/a.mp4', supports_streaming: true, caption: 'A film' }],
    ])
  })

  it('puts a long text into a message of its own', async () => {
    const long = 'A long text. '.repeat(100).trim()
    expect(await send({ text: long, ...WITH_PICTURES }, { pictures: pictures(2) })).toMatchObject({ status: 'success' })
    expect(sent().map(([method, given]) => [method, given.text ?? given.media[0].caption])).toEqual([['sendMediaGroup', undefined], ['sendMessage', long]])
    expect(await send({ text: 'x'.repeat(4097) })).toMatchObject({ status: 'error', message: expect.stringContaining('at most 4096') })
  })

  it('asks you if the pictures are there and the text may not be', async () => {
    teams.telegram.says = (method) => (method === 'sendMessage' ? teams.telegram.no(400, 'Bad Request: something is wrong') : null)
    const held = await send({ text: 'Long. '.repeat(300), ...WITH_PICTURES }, { pictures: pictures(1) })
    expect(held).toMatchObject({ status: 'on hold', hold: { why: 'unclear' }, message: expect.stringContaining('the text that belongs to them may be missing') })
    await world.pass(200)
    expect(sent()).toHaveLength(1)
  })

  it('leaves out a video that is too large, but not the text', async () => {
    film = () => new Response(new Uint8Array(1), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-0/30000000' } })
    const video = 'https://scontent.example.net/v/a.mp4'
    expect((await send({ text: 'A film', video })).steps[0]!.output).toMatchObject({ videos: 0, videosLeftOut: 1 })
    expect(sent()).toEqual([['sendMessage', { chat_id: '77', text: 'A film' }]])
    expect(await send({ video })).toMatchObject({ status: 'error', message: expect.stringContaining('more than 20 MB') })
    // If nobody knows how large it is, Telegram decides.
    film = () => new Response(new Uint8Array(1), { headers: { 'content-type': 'video/mp4' } })
    expect((await send({ text: 'A film', video })).steps[0]!.output).toMatchObject({ videos: 1 })
    expect(await send({ video, ...WITH_PICTURES }, { pictures: pictures(1) })).toMatchObject({ status: 'error', message: expect.stringContaining('only have one of them') })
    expect(await send({ text: ' ' })).toMatchObject({ status: 'error' })
  })

  it('waits as long as Telegram says, and follows a group to its new number', async () => {
    teams.telegram.says = () => teams.telegram.no(429, 'Too Many Requests: retry after 90', { retry_after: 90 })
    const waiting = await send({ text: 'Hello' })
    expect(waiting).toMatchObject({ status: 'retrying' })
    teams.telegram.says = () => null
    await world.pass(1)
    expect(sent()).toHaveLength(0)
    await world.pass(1)
    expect(await world.status(waiting.id)).toBe('success')
    teams.telegram.says = (_, { chat_id }) => (chat_id === '-5' ? teams.telegram.no(400, 'Bad Request: group chat was upgraded to a supergroup chat', { migrate_to_chat_id: -1005 }) : null)
    expect(await send({ chat: '-5', text: 'Hello' })).toMatchObject({ status: 'success' })
    expect(sent()[1]).toEqual(['sendMessage', { chat_id: -1005, text: 'Hello' }])
  })

  it('is never sent twice: if nobody knows, Lintel asks', async () => {
    teams.telegram.loses = 1
    const { id } = await send({ text: 'Hello' })
    await world.pass(200)
    expect((await world.run(id)).hold).toMatchObject({ why: 'unclear' })
    expect(sent()).toHaveLength(1)
    await settleHold(world.deps, 'owner', id, 'it worked')
    await world.work()
    expect([await world.status(id), sent().length]).toEqual(['success', 1])
  })

  it('says what is wrong in words that help', async () => {
    const problems: [number, string, string][] = [
      [403, 'Forbidden: bot was blocked by the user', 'may not write there'],
      [400, 'Bad Request: chat not found', 'does not find this chat'],
      [400, 'Bad Request: failed to get HTTP URL content', 'failed to get HTTP URL content'],
    ]
    for (const [status, said, expected] of problems) {
      teams.telegram.says = () => teams.telegram.no(status, said)
      expect(await send({ text: 'Hello' })).toMatchObject({ status: 'error', message: expect.stringContaining(expected) })
    }
    teams.telegram.says = () => teams.telegram.no(409, "Conflict: can't use getUpdates method while webhook is active")
    await expect(load('action', 'send')).rejects.toThrow('Another program already reads')
  })

  const listen = (input: JsonObject = {}): TriggerDefinition => ({ connector: 'telegram', trigger: 'newMessage', every: 5, connection, input: { chat: 'all', ...input } })

  it('starts once for each message, also with two workflows for one bot, and answers it', async () => {
    teams.telegram.write('An old message')
    const answer = step('telegram', connection, { chat: '{{trigger.chat}}', text: 'You wrote: {{trigger.text}}' }, 'answer')
    const all = await world.workflow([answer], { trigger: listen() })
    const group = await world.workflow([answer], { trigger: listen({ chat: '-9' }) })
    await world.pass(6)
    expect(await world.started(all)).toEqual([])
    teams.telegram.write('/start')
    teams.telegram.write('An idea')
    teams.telegram.write('Hello', { id: -9, type: 'group', title: 'The studio' })
    await world.pass(12)
    expect(await world.started(all)).toMatchObject([
      { id: '1002', text: 'An idea', from: 'Asha Rao', chat: '77', chatName: 'Asha Rao', time: expect.stringMatching(/^20\d\d-/), status: 'success' },
      { text: 'Hello', chat: '-9', chatName: 'The studio' },
    ])
    expect(await world.started(group)).toMatchObject([{ text: 'Hello' }])
    expect(sent().map(([, given]) => [given.chat_id, given.text])).toEqual(expect.arrayContaining([['77', 'You wrote: An idea'], ['-9', 'You wrote: Hello']]))
    expect(sent()).toHaveLength(3)
    expect(await previewTrigger(world.deps, 'owner', listen())).toBeTruthy()
  })
})

describe('Discord', () => {
  let connection: string
  const send = (input: JsonObject, body: JsonObject = {}) => run(step('discord', connection, input), body)
  beforeEach(async () => {
    connection = await connect('discord')
  })

  it('sends a text that calls nobody, and a long one in a box', async () => {
    expect((await send({ text: 'Hello @everyone', name: 'The studio' })).steps[0]!.output).toEqual({ id: '1190000000000000011', pictures: 0, picturesLeftOut: 0 })
    const long = 'Long. '.repeat(400).trim()
    await send({ text: long })
    // An emoji counts as one, as Discord counts it.
    await send({ text: '🏠'.repeat(1500) })
    expect(teams.discord.sent.map(({ message }) => message)).toEqual([
      { content: 'Hello @everyone', username: 'The studio', allowed_mentions: { parse: [] } },
      { embeds: [{ description: long }], allowed_mentions: { parse: [] } },
      { content: '🏠'.repeat(1500), allowed_mentions: { parse: [] } },
    ])
    expect(await send({ text: 'x'.repeat(4097) })).toMatchObject({ status: 'error', message: expect.stringContaining('at most 4096') })
    expect(await send({ text: '' })).toMatchObject({ status: 'error', message: expect.stringContaining('nothing to send') })
  })

  it('hands over the pictures themselves, so that they stay', async () => {
    expect((await send({ text: 'Two', ...WITH_PICTURES }, { pictures: pictures(2) })).steps[0]!.output).toMatchObject({ pictures: 2, picturesLeftOut: 0 })
    expect((await send(WITH_PICTURES, { pictures: pictures(12) })).steps[0]!.output).toMatchObject({ pictures: 10, picturesLeftOut: 2 })
    expect(teams.discord.sent[0]).toEqual({
      message: { content: 'Two', allowed_mentions: { parse: [] }, attachments: [{ id: 0, description: 'A house' }, { id: 1 }] },
      files: [0, 1].map((i) => ({ field: `files[${i}]`, name: `picture-${i + 1}.jpg`, type: 'image/jpeg', size: 1200 })),
    })
    expect(teams.discord.sent[1]!.files).toHaveLength(10)
  })

  it('sends nothing if a picture is gone or far too large', async () => {
    const normal = world.app
    world.app = (call) => (call.url.includes('scontent') ? new Response('Gone', { status: 404 }) : normal(call))
    expect(await send(WITH_PICTURES, { pictures: pictures(1) })).toMatchObject({ status: 'error', message: expect.stringContaining('is not at scontent.example.net any more') })
    world.app = (call) => (call.url.includes('scontent') ? new Response(new Uint8Array(13 * 1024 * 1024), { headers: { 'content-type': 'image/jpeg' } }) : normal(call))
    expect(await send(WITH_PICTURES, { pictures: pictures(2) })).toMatchObject({ status: 'error', message: expect.stringContaining('larger than 24 MB together') })
    world.app = (call) => (call.url.includes('scontent') ? new Response(new ReadableStream({ pull: (stream) => stream.error(new Error('lost')) }), { headers: { 'content-type': 'image/jpeg' } }) : normal(call))
    // Discord heard nothing of it, so Lintel simply tries again.
    expect(await send(WITH_PICTURES, { pictures: pictures(1) })).toMatchObject({ status: 'retrying' })
    expect(teams.discord.sent).toEqual([])
  })

  it('is never sent twice, waits when it is told to, and explains a forum', async () => {
    teams.discord.loses = 1
    const { id } = await send({ text: 'Hello' })
    await world.pass(200)
    expect((await world.run(id)).hold).toMatchObject({ why: 'unclear' })
    expect(teams.discord.sent).toHaveLength(1)
    teams.discord.says = () => ({ status: 429, body: { message: 'You are being rate limited.', retry_after: 0.5, global: false } })
    const waiting = await send({ text: 'Again' })
    expect(waiting).toMatchObject({ status: 'retrying' })
    teams.discord.says = () => null
    await world.pass(1)
    expect(await world.status(waiting.id)).toBe('success')
    teams.discord.says = () => ({ status: 400, body: { message: 'Webhooks posted to forum channels must have a thread_name or thread_id', code: 220001 } })
    expect(await send({ text: 'Hello' })).toMatchObject({ status: 'error', message: expect.stringContaining('This channel is a forum') })
  })
})

describe('Slack', () => {
  let connection: string
  const send = (input: JsonObject, body: JsonObject = {}) => run(step('slack', connection, input), body)
  beforeEach(async () => {
    connection = await connect('slack')
  })

  it('sends a text that calls nobody, and shows pictures', async () => {
    expect((await send({ text: 'Tom & Asha <!channel> https://example.com/?a=1&b=2' })).steps[0]!.output).toEqual({ sent: true, pictures: 0, picturesLeftOut: 0 })
    await send({ text: 'Two', ...WITH_PICTURES }, { pictures: pictures(2) })
    await send(WITH_PICTURES, { pictures: pictures(11) })
    const text = 'Tom &amp; Asha &lt;!channel&gt; https://example.com/?a=1&amp;b=2'
    expect(teams.slack.sent.slice(0, 2)).toEqual([
      { text },
      {
        text: 'Two',
        blocks: [
          { type: 'section', text: { type: 'mrkdwn', text: 'Two' } },
          { type: 'image', image_url: 'https://scontent.example.net/v/0.jpg', alt_text: 'A house' },
          { type: 'image', image_url: 'https://scontent.example.net/v/1.jpg', alt_text: 'Picture' },
        ],
      },
    ])
    expect(teams.slack.sent[2]).toMatchObject({ text: 'A new picture', blocks: { length: 10 } })
  })

  it('cuts a long text next to pictures, and nothing of it is lost', async () => {
    const long = `${'<Long> & wide. '.repeat(260)}`.trim()
    expect(await send({ text: long, ...WITH_PICTURES }, { pictures: pictures(1) })).toMatchObject({ status: 'success' })
    const parts = teams.slack.sent[0].blocks.filter(({ type }: any) => type === 'section').map(({ text }: any) => text.text)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join('').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')).toBe(long)
    expect(await send({ text: 'x'.repeat(4001) })).toMatchObject({ status: 'error', message: expect.stringContaining('at most 4000') })
  })

  it('says what is wrong, and is never sent twice', async () => {
    for (const [status, body, expected] of [[410, 'channel_is_archived', 'was archived'], [403, 'action_prohibited', 'does not allow'], [400, 'invalid_blocks', 'one of the pictures']] as const) {
      teams.slack.says = () => ({ status, body })
      expect(await send({ text: 'Hello' })).toMatchObject({ status: 'error', message: expect.stringContaining(expected) })
    }
    teams.slack.says = () => ({ status: 429, body: 'rate_limited', headers: { 'retry-after': '3' } })
    expect(await send({ text: 'Hello' })).toMatchObject({ status: 'retrying' })
    teams.slack.says = () => ({ status: 500, body: 'rollup_error' })
    expect((await send({ text: 'Hello' })).hold).toMatchObject({ why: 'unclear' })
  })
})

describe('Notion', () => {
  let connection: string
  const input = (more: JsonObject = {}): JsonObject => ({ database: teams.notion.id, ...more })
  const act = (action: string, more: JsonObject, body: JsonObject = {}) => run(step('notion', connection, input(more), action), body)
  const add = (cells: JsonObject, more: JsonObject = {}, body: JsonObject = {}) => act('addPage', { cells, ...more }, body)
  const load = (kind: 'trigger' | 'action', part: string, field: string, given: JsonObject = input()) => loadChoices(world.deps, 'owner', { connector: 'notion', kind, part, field, connection, input: given })
  const rich = (content: string) => [{ type: 'text', text: { content } }]
  beforeEach(async () => {
    connection = await connect('notion')
  })

  it('offers what is really there, and says what goes into each column', async () => {
    Object.assign(teams.notion.columns, { 'Day v1.0': { type: 'date' }, Price: { type: 'number' }, Files: { type: 'files' }, Made: { type: 'created_time' }, Subject: { type: 'multi_select', options: ['Wood', 'Stone'] } })
    expect(await load('action', 'addPage', 'database', {})).toEqual([{ value: teams.notion.id, label: 'Posts' }])
    expect((await load('action', 'addPage', 'cells'))!.map(({ label }) => label)).toEqual(['Name', 'Day v1 0 (a date)', 'Files (pictures)', 'Price (a number)', 'Ready (yes or no)', 'Status (one of: Idea, Ready to go, Posted)', 'Subject (one or several: Wood, Stone)', 'Text'])
    expect((await load('trigger', 'newPage', 'ready'))!.map(({ label }) => label)).toEqual(expect.arrayContaining(['As soon as it is made, even if it is still empty', 'When “Ready” is ticked', 'When “Status” is “Posted”', 'When something is in “Text”']))
    teams.notion.shared = false
    await expect(load('action', 'addPage', 'database', {})).rejects.toThrow('does not see any database yet')
    await expect(load('action', 'addPage', 'cells')).rejects.toThrow('add your connection there')
  })

  it('puts each thing into its column as Notion wants it', async () => {
    Object.assign(teams.notion.columns, { Day: { type: 'date' }, Moment: { type: 'date' }, Price: { type: 'number' }, Link: { type: 'url' }, Files: { type: 'files' }, Subject: { type: 'multi_select', options: ['Wood'] } })
    const cells = { Name: '{{trigger.body.name}}', Status: 'ready TO go', Ready: 'Yes', Day: '31 January 2027', Moment: '2027-01-31T09:00:00+05:30', Price: '12.50', Link: 'https://example.com', Files: '{{trigger.body.pictures}}', Subject: 'wood, Light, light', Text: '' }
    const done = await add(cells, {}, { name: 'The library', pictures: pictures(5) })
    expect(done.steps[0]!.output).toEqual({ id: teams.notion.pages[0]!.id, title: 'The library', link: expect.stringContaining('https://www.notion.so/'), pictures: 0, picturesLeftOut: 0 })
    expect(teams.notion.pages[0]!.properties).toEqual({
      Name: { title: rich('The library') },
      Status: { status: { name: 'Ready to go' } },
      Ready: { checkbox: true },
      Day: { date: { start: '2027-01-31' } },
      Moment: { date: { start: '2027-01-31T03:30:00.000Z' } },
      Price: { number: 12.5 },
      Link: { url: 'https://example.com' },
      Files: { files: [1, 2, 3].map((i) => ({ name: `Picture ${i}`, type: 'file_upload', file_upload: { id: `f0000000-0000-4000-8000-00000000000${i}` } })) },
      Subject: { multi_select: [{ name: 'Wood' }, { name: 'Light' }, { name: 'light' }] },
    })
  })

  it('says which column is wrong, and adds nothing then', async () => {
    Object.assign(teams.notion.columns, { Day: { type: 'date' }, Price: { type: 'number' }, Made: { type: 'created_time' } })
    for (const [cells, expected] of [
      [{ Price: 'cheap' }, 'The column “Price” takes a number'],
      [{ Ready: 'maybe' }, 'takes yes or no'],
      [{ Status: 'Done' }, 'takes one of these: Idea, Ready to go, Posted'],
      [{ Day: '03/04/2027' }, 'takes a date'],
      [{ Day: '2027-01-31 09:00' }, 'its time zone'],
      [{ Made: 'x' }, 'by itself'],
      [{ Author: 'x' }, 'has no column “Author” any more. It now has: Name, Day, Made, Price, Ready, Status, Text'],
      [{ Name: '' }, 'every box is empty'],
    ] as [JsonObject, string][]) {
      expect(await add(cells), expected).toMatchObject({ status: 'error', message: expect.stringContaining(expected) })
    }
    expect(teams.notion.pages).toEqual([])
  })

  it('writes the text in paragraphs, and keeps the pictures', async () => {
    const long = 'A long line. '.repeat(300).trim()
    const done = await add({ Name: 'x' }, { text: `First\nstill first\n\n${long}`, ...WITH_PICTURES }, { pictures: pictures(11) })
    expect(done.steps[0]!.output).toMatchObject({ pictures: 10, picturesLeftOut: 1 })
    const { children } = teams.notion.pages[0]!
    expect(children).toHaveLength(12)
    expect(children[0]).toEqual({ object: 'block', type: 'paragraph', paragraph: { rich_text: rich('First\nstill first') } })
    const parts = children[1].paragraph.rich_text.map((part: any) => part.text.content)
    expect([parts.length, parts.join('')]).toEqual([2, long])
    expect(children[2]).toEqual({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: 'f0000000-0000-4000-8000-000000000001' }, caption: rich('A house') } })
    // One step may only open so many addresses.
    expect(world.calls.length).toBeLessThan(45)
    await add({ Name: 'y' }, { text: Array.from({ length: 200 }, (_, i) => `Part ${i}`).join('\n\n') })
    expect(teams.notion.pages[1]!.children).toHaveLength(85)
    expect(JSON.stringify(teams.notion.pages[1]!.children.at(-1))).toContain('Part 199')
  })

  it('looks in Notion when an answer got lost, and adds nothing twice', async () => {
    teams.notion.add({ Name: { title: rich('The library') } })
    world.time += 5 * MINUTE + 40_000
    teams.notion.loses = 1
    const { id, status } = await add({ Name: 'The library' })
    expect(status).toBe('retrying')
    await world.pass(1)
    expect(await world.run(id)).toMatchObject({ status: 'success', steps: [{ output: { id: teams.notion.pages[1]!.id, title: 'The library' } }] })
    expect(teams.notion.pages).toHaveLength(2)
    // This one really did not arrive.
    teams.notion.says = (_, path) => (path === 'pages' ? teams.notion.no(500, 'internal_server_error', 'Unexpected error occurred.') : null)
    const again = await add({ Name: 'Another one' })
    teams.notion.says = () => null
    await world.pass(1)
    expect(await world.status(again.id)).toBe('success')
    expect(teams.notion.pages).toHaveLength(3)
  })

  it('changes and reads a page', async () => {
    const page = teams.notion.add({ Name: { title: rich('The library') }, Ready: { checkbox: true } }, [
      { type: 'heading_1', heading_1: { rich_text: rich('We open') } },
      { type: 'paragraph', paragraph: { rich_text: [] } },
      { type: 'bulleted_list_item', bulleted_list_item: { rich_text: rich('Books') } },
      { type: 'bulleted_list_item', bulleted_list_item: { rich_text: rich('Light') } },
      { type: 'image', image: { type: 'external', external: { url: 'https://example.com/a.jpg' }, caption: rich('A shelf') } },
      { type: 'paragraph', paragraph: { rich_text: rich('Come and see.') } },
      { type: 'video', video: { type: 'external', external: { url: 'https://example.com/a.mp4' } } },
    ])
    const link = `https://www.notion.so/studio/The-library-${page.id.replaceAll('-', '')}?pvs=4`
    expect((await act('readPage', { page: link })).steps[0]!.output).toEqual({
      id: page.id,
      title: 'The library',
      link: expect.any(String),
      time: page.created_time,
      cells: { Name: 'The library', Text: '', Ready: true, Status: '' },
      text: 'We open\n\n• Books\n• Light\n\nCome and see.',
      pictures: [{ url: 'https://example.com/a.jpg', alt: 'A shelf' }],
      video: 'https://example.com/a.mp4',
    })
    expect(await act('changePage', { page: page.id, cells: { Status: 'Posted', Ready: 'no' } })).toMatchObject({ status: 'success' })
    expect(page.properties).toMatchObject({ Name: { title: rich('The library') }, Status: { status: { name: 'Posted' } }, Ready: { checkbox: false } })
    expect(await act('readPage', { page: 'https://www.notion.so/other' })).toMatchObject({ status: 'error', message: expect.stringContaining('not a page of Notion') })
    const flaws = await checkDefinition(world.deps, 'owner', null, { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [step('notion', connection, { page: 'my page' }, 'readPage')] })
    expect(flaws.map(({ text }) => text)).toEqual([expect.stringContaining('not the link of a page')])
    teams.notion.says = () => teams.notion.no(403, 'restricted_resource', 'Insufficient permissions for this endpoint.')
    expect(await act('changePage', { page: page.id, cells: { Ready: 'yes' } })).toMatchObject({ status: 'error', message: expect.stringContaining('allow it to read, update and insert') })
  })

  const watch = async (ready: string) => {
    const id = await world.workflow([step('notion', connection, input({ page: '{{trigger.id}}', cells: { Text: 'Seen' } }), 'changePage')], { trigger: { connector: 'notion', trigger: 'newPage', every: 5, connection, input: input({ ready }) } })
    await world.pass(6)
    return id
  }
  const titles = async (id: string) => (await world.started(id)).map(({ title }) => title)

  it('starts once for each page, when it is made, ticked or moved on', async () => {
    const old = teams.notion.add({ Name: { title: rich('Old') } })
    const [made, ticked, moved] = [await watch('right away'), await watch('Ready'), await watch('Status = Ready to go')]
    teams.notion.add({ Name: { title: rich('New') } })
    await world.pass(6)
    expect([await titles(made), await titles(ticked), await titles(moved)]).toEqual([['New'], [], []])
    old.properties['Ready'] = { checkbox: true }
    old.properties['Status'] = { status: { name: 'Ready to go' } }
    await world.pass(12)
    expect([await titles(made), await titles(ticked), await titles(moved)]).toEqual([['New'], ['Old'], ['Old']])
    expect((await world.started(ticked))[0]).toMatchObject({ id: old.id, cells: { Name: 'Old', Ready: true, Status: 'Ready to go' }, status: 'success' })
    expect(old.properties['Text']).toEqual({ rich_text: rich('Seen') })
  })

  it('manages very many pages, and very long ones', async () => {
    const id = await watch('right away')
    const normal = world.app
    world.app = async (call) => {
      const answer = await normal(call)
      const asked = call.body.startsWith('{') ? JSON.parse(call.body).page_size : 0
      // Now each page has so much in it that only a few fit into one answer.
      return asked > 20 && !call.url.includes('filter_properties') ? new Response(`{"results":["${'x'.repeat(300_000)}"]}`) : answer
    }
    for (let i = 1; i <= 60; i++) teams.notion.add({ Name: { title: rich(`Page ${i}`) } })
    world.calls = []
    await world.pass(4)
    world.app = normal
    expect((await titles(id)).sort()).toEqual(Array.from({ length: 60 }, (_, i) => `Page ${i + 1}`).sort())
    expect(world.calls.filter(({ url }) => url.includes('/query')).length).toBeLessThan(12)
  })

  it('says it if the column that counts is gone', async () => {
    const id = await watch('Ready')
    delete teams.notion.columns['Ready']
    await world.pass(6)
    expect(await world.trigger(id)).toMatchObject({ problem: expect.stringContaining('has no “Ready” any more') })
  })
})

describe('Cutting a long text', () => {
  it('loses nothing, and never cuts through an emoji', () => {
    for (const text of ['', 'short', 'a '.repeat(50), 'x'.repeat(95), `${'word '.repeat(5)}\n${'word '.repeat(9)}`, '🏠'.repeat(40), `x${'🏠'.repeat(40)}`]) {
      const parts = pieces(text, 20)
      expect(parts.join('')).toBe(text)
      for (const part of parts) {
        expect(part.length).toBeLessThanOrEqual(20)
        expect(part.isWellFormed()).toBe(true)
      }
    }
    expect(pieces('one two three four', 10)).toEqual(['one two ', 'three four'])
  })
})
