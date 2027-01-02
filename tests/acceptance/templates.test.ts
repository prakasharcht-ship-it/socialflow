import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { connectors } from '#connectors'
import { decide, findAction, findTrigger } from '#engine'
import type { JsonObject, WorkflowDefinition } from '#shared'
import { createConnection, finishApproval, startApproval } from '../../apps/api/connections.ts'
import { checkDefinition, readDefinition } from '../../apps/api/workflows.ts'
import { GROUPS, templateAt, TEMPLATES } from '../../apps/web/src/templates.ts'
import { MINUTE, World } from '../helpers.ts'
import { PretendDiscord, PretendNotion, PretendSlack, PretendTelegram, routeTeams, type Teams } from '../pretend-teams.ts'
import { PretendBuffer, PretendGoogle, PretendInstagram, PretendLinkedIn, PretendThreads, route } from '../pretend.ts'

const HOST = 'https://lintel.example.workers.dev'
const DAY = 24 * 60 * MINUTE
const FEED = 'https://news.example.com/feed.xml'
const COLUMNS = ['Date', 'Text', 'Link', 'Title', 'Name', 'Email', 'Project', 'Message']
let world: World
let instagram: PretendInstagram
let buffer: PretendBuffer
let google: PretendGoogle
let linkedin: PretendLinkedIn
let threads: PretendThreads
let teams: Teams
let articles: { title: string; text: string }[]
let site: () => Response
let accounts: Record<string, string>

beforeEach(async () => {
  world = await World.create()
  instagram = new PretendInstagram()
  buffer = new PretendBuffer(() => world.time)
  threads = new PretendThreads(() => world.time)
  google = new PretendGoogle()
  linkedin = new PretendLinkedIn()
  teams = { telegram: new PretendTelegram(), discord: new PretendDiscord(), slack: new PretendSlack(), notion: new PretendNotion(() => world.time) }
  teams.notion.columns = { Name: { type: 'title' }, Link: { type: 'url' }, Email: { type: 'email' }, Ready: { type: 'checkbox' }, Posted: { type: 'checkbox' } }
  google.sheets[0]!.cells = [COLUMNS]
  articles = [{ title: 'An old article', text: 'Old.' }]
  site = () => new Response('<h1>Hello</h1>')
  world.app = (call) => {
    if (call.url === FEED) return new Response(`<rss version="2.0"><channel><title>The News</title>${articles.map(({ title, text }) => `<item><title>${title}</title><link>https://news.example.com/${encodeURIComponent(title)}</link><description>${text}</description></item>`).join('')}</channel></rss>`)
    if (call.url.startsWith('https://www.example.com')) return site()
    const theirs = routeTeams(call, teams)
    if (theirs) return theirs
    const { status = 200, body, headers } = route(call, instagram, buffer, threads, google, linkedin)
    return Response.json(body ?? null, { status, ...(headers ? { headers } : {}) })
  }
  accounts = {}
  const ways: [string, string, Record<string, string>, { approve: (page: string) => string }?][] = [
    ['instagram', 'token', { token: instagram.token }],
    ['buffer', 'key', { key: buffer.key }],
    ['gmail', 'google', { clientId: google.clientId, clientSecret: google.clientSecret }, google],
    ['google-sheets', 'google', { clientId: google.clientId, clientSecret: google.clientSecret }, google],
    ['youtube', 'google', { clientId: google.clientId, clientSecret: google.clientSecret }, google],
    ['linkedin', 'app', { clientId: linkedin.clientId, clientSecret: linkedin.clientSecret }, linkedin],
    ['threads', 'app', { appId: threads.appId, appSecret: threads.appSecret }, threads],
    ['telegram', 'bot', { token: teams.telegram.token }],
    ['discord', 'webhook', { address: teams.discord.address }],
    ['slack', 'webhook', { address: teams.slack.address }],
    ['notion', 'token', { token: teams.notion.token }],
  ]
  for (const [connector, signIn, values, app] of ways) {
    const saved = await createConnection(world.deps, 'owner', { connector, signIn, name: connector, values })
    if ('problems' in saved) throw new Error(saved.problems.join(' '))
    accounts[connector] = saved.id
    if (!app) continue
    const { address } = (await startApproval(world.deps, 'owner', saved.id, HOST)) as { address: string }
    const back = new URL(app.approve(address)).searchParams
    expect(await finishApproval(world.deps, 'owner', { state: back.get('state')!, code: back.get('code')!, error: '' }, HOST)).toEqual({ name: connector })
  }
  world.calls = []
})

/** What a person fills in: their accounts, and the few boxes that no template can know. */
function fill({ trigger, steps }: WorkflowDefinition): WorkflowDefinition {
  const boxes: Record<string, JsonObject> = {
    'google-sheets': { spreadsheet: google.link, sheet: '0' },
    rss: { url: FEED },
    gmail: { to: 'me@example.com' },
    buffer: { channel: 'chan-li' },
    'http-request': { url: 'https://www.example.com/' },
    telegram: { chat: '77' },
    notion: { database: teams.notion.id },
  }
  const filled = <P extends { connector: string; input: JsonObject }>(part: P): P => ({ ...part, ...(accounts[part.connector] ? { connection: accounts[part.connector] } : {}), input: { ...boxes[part.connector], ...part.input } })
  return { trigger: filled(trigger), steps: steps.map(filled) }
}

const flawsOf = (definition: WorkflowDefinition) => checkDefinition(world.deps, 'owner', null, definition)

/** Builds the workflow from its template, as a person does, and switches it on. */
async function use(key: string, change: (definition: WorkflowDefinition) => void = () => {}): Promise<string> {
  const definition = structuredClone(fill(templateAt(key)!.definition))
  change(definition)
  const id = await world.workflow(definition.steps, { trigger: definition.trigger })
  await world.pass(1)
  return id
}

const newest = async (workflow: string) => world.run((await env.DB.prepare('SELECT id FROM runs WHERE workflow_id = ? ORDER BY created_at DESC, id').bind(workflow).first<string>('id'))!)
const everyRun = async (workflow: string) => (await env.DB.prepare('SELECT status FROM runs WHERE workflow_id = ? ORDER BY created_at').bind(workflow).all<{ status: string }>()).results.map(({ status }) => status)

async function approveIt(workflow: string, text?: string) {
  const run = await newest(workflow)
  expect(run).toMatchObject({ status: 'on hold', hold: { why: 'decision' } })
  const shown = run.hold!.review!.text
  expect(await decide(world.deps, 'owner', run.id, { text: text ?? shown })).toMatchObject({ ok: true })
  await world.work()
  return shown
}

/** The same data that the clock gives. */
function atThatTime({ trigger }: WorkflowDefinition) {
  const part = findTrigger(connectors, trigger.connector, trigger.trigger)!
  if (part.kind !== 'clock') throw new Error('No clock starts this one')
  return part.data!(trigger.input, world.time)
}

describe('The library', () => {
  it('has a name, a place and an address of its own for each template', () => {
    expect(new Set(TEMPLATES.map(({ key }) => key)).size).toBe(TEMPLATES.length)
    expect(new Set(TEMPLATES.map(({ title }) => title)).size).toBe(TEMPLATES.length)
    for (const { key } of TEMPLATES) expect(key).toMatch(/^[a-z]+(-[a-z]+)*$/)
    for (const group of Object.keys(GROUPS)) expect(TEMPLATES.filter((template) => template.group === group).length, group).toBeGreaterThanOrEqual(3)
  })

  it('misses nothing but your accounts and a few boxes, and says so in the right place', async () => {
    for (const { key, definition, form, opens } of TEMPLATES) {
      if (form) continue
      // Saving changes nothing about it, so no part of it is unknown to the server.
      expect(readDefinition(definition), key).toEqual(JSON.parse(JSON.stringify(definition)))
      if (opens) expect(definition.steps.some((step) => step.key === opens), key).toBe(true)
      const left = (await flawsOf(definition)).map(({ text }) => text)
      for (const text of left) expect(text, key).toMatch(/^(“(Web address|Where to post|Where to|To|Link of the spreadsheet|Sheet|Database)” is empty\.|Choose (an|the) account.*)$/)
      expect(await flawsOf(fill(definition)), key).toEqual([])
    }
  })

  it('uses only parts that exist, also in what the form for Instagram builds', () => {
    for (const { key, definition } of TEMPLATES) {
      expect(findTrigger(connectors, definition.trigger.connector, definition.trigger.trigger), key).toBeDefined()
      for (const step of definition.steps) expect(findAction(connectors, step.connector, step.action), `${key} ${step.key}`).toBeDefined()
    }
  })
})

describe('Each template does what it says', () => {
  const newArticle = async (title: string, text: string) => {
    articles.unshift({ title, text })
    await world.pass(61)
  }
  const newRow = async (cells: Record<string, string>) => {
    google.sheets[0]!.cells.push(COLUMNS.map((column) => cells[column] ?? null))
    await world.pass(16)
  }
  const rows = () => google.sheets[0]!.cells.slice(1).map((row) => Object.fromEntries(COLUMNS.flatMap((column, i) => (row[i] == null ? [] : [[column, row[i]]]))))

  it('posts from a sheet, now or on their own day', async () => {
    const now = await use('posts-from-a-sheet')
    await newRow({ Text: 'The roof is on.' })
    expect(await approveIt(now)).toBe('The roof is on.')
    expect(buffer.posts.map(({ text, sent }) => [text, sent.mode])).toEqual([['The roof is on.', 'addToQueue']])
    await env.DB.prepare('DELETE FROM workflows').run()

    const later = await use('posts-on-their-day', ({ steps }) => (steps[1]!.input['timeZone'] = 'Asia/Kolkata'))
    await newRow({ Date: '13 January 2027', Text: 'We open today.' })
    await approveIt(later, 'We open today!')
    expect(await newest(later)).toMatchObject({ status: 'delayed' })
    world.time = Date.parse('2027-01-13T03:29:00Z')
    await world.tick()
    expect(buffer.posts).toHaveLength(1)
    await world.pass(2)
    expect(await newest(later)).toMatchObject({ status: 'success' })
    expect(buffer.posts.map(({ text, sent }) => [text, sent.mode])[1]).toEqual(['We open today!', 'shareNow'])
  })

  it('news become a post, and ideas come on Monday', async () => {
    const news = await use('share-news')
    await newArticle('A new bridge', 'It is made of timber.')
    expect(await approveIt(news)).toBe('From the AI\n\nhttps://news.example.com/A%20new%20bridge')
    expect(buffer.posts).toHaveLength(1)
    expect(world.asked[0].messages[1].content).toContain('It is made of timber.\n\nPublished by The News')

    const ideas = await use('three-ideas')
    await world.start(ideas, atThatTime(templateAt('three-ideas')!.definition))
    await world.work()
    expect(await approveIt(ideas)).toBe('From the AI')
    expect(await newest(ideas)).toMatchObject({ status: 'success' })
  })

  it('a list of all your posts, also of reels', async () => {
    const list = await use('list-of-posts')
    instagram.posts.push({ id: 'p1', caption: 'A house', media: ['IMAGE'], time: '2027-01-10T04:30:00+0000' }, { id: 'p2', caption: 'A film', media: ['VIDEO'], time: '2027-01-10T04:40:00+0000' })
    await world.pass(61)
    expect(await everyRun(list)).toEqual(['success', 'success'])
    expect(rows()).toEqual([
      { Date: '2027-01-10', Text: 'A house', Link: 'https://www.instagram.com/p/p1/' },
      { Date: '2027-01-10', Text: 'A film', Link: 'https://www.instagram.com/p/p2/' },
    ])
  })

  it('articles by email, in short, only about your subject, or in a sheet', async () => {
    const all = await use('article-by-email')
    const short = await use('article-in-short')
    const mine = await use('only-your-subject')
    const list = await use('reading-list')
    await newArticle('Good Design for schools', 'A long text.')
    await newArticle('The weather', 'Rain.')
    const link = 'https://news.example.com/Good%20Design%20for%20schools'
    const sent = google.sent.map(({ subject, text }) => [subject, text.split('\r\n')[0]])
    expect(sent.filter(([subject]) => subject === 'The weather').map(([, first]) => first).sort()).toEqual(['From the AI', 'Rain.'])
    expect(sent.filter(([subject]) => subject !== 'The weather').map(([, first]) => first).sort()).toEqual(['A long text.', 'A long text.', 'From the AI'])
    expect(google.sent[0]!.text).toContain(`${link}\r\n\r\nFrom The News`)
    expect(await everyRun(mine)).toEqual(['success', 'filtered'])
    expect([await everyRun(all), await everyRun(short), await everyRun(list)]).toEqual(Array(3).fill(['success', 'success']))
    expect(rows()).toEqual([{ Date: '2027-01-10', Title: 'Good Design for schools', Link: link }, { Date: '2027-01-10', Title: 'The weather', Link: 'https://news.example.com/The%20weather' }])
  })

  it('reminders at a set time', async () => {
    for (const key of ['weekly-reminder', 'end-of-month']) {
      const id = await use(key)
      await world.start(id, atThatTime(fill(templateAt(key)!.definition)))
      await world.work()
      expect(await newest(id), key).toMatchObject({ status: 'success' })
    }
    expect(google.sent.map(({ to, subject }) => [to, subject])).toEqual([['me@example.com', 'What we want to finish this week'], ['me@example.com', 'Today: the invoices of this month']])
    expect(google.sent[1]!.text).toMatch(/^Today is 2027-01-10, the last day/)
  })

  it('asks again after a week, but only with your OK', async () => {
    const id = await use('ask-after-a-week')
    await newRow({ Name: 'Ravi', Email: 'ravi@example.com', Project: 'the garden house' })
    expect(await newest(id)).toMatchObject({ status: 'delayed' })
    world.time += 7 * DAY
    await world.pass(2)
    expect(google.sent).toEqual([])
    expect(await approveIt(id)).toContain('Hello Ravi,\n\na week ago I sent you our offer for the garden house.')
    expect(google.sent).toMatchObject([{ to: 'ravi@example.com', subject: 'Our offer for the garden house' }])
  })

  it('an email for each new row', async () => {
    await use('row-by-email')
    await newRow({ Title: 'Window details' })
    expect(google.sent).toMatchObject([{ to: 'me@example.com', subject: 'New in the sheet: Window details', text: expect.stringMatching(/^Window details\r\n\r\nhttps:\/\/docs\.google\.com/) }])
  })

  it('enquiries are kept, answered and sorted', async () => {
    const body = { name: 'Asha', email: 'asha@example.com', message: 'We want to build a small house.' }
    const write = async (key: string, words = body) => {
      const id = await use(key)
      await world.start(id, { method: 'POST', query: {}, body: words })
      await world.work()
      return id
    }
    await write('enquiries-in-a-sheet')
    expect(rows()).toEqual([{ Date: '2027-01-10', Name: 'Asha', Email: 'asha@example.com', Message: body.message }])

    const answered = await write('answer-an-enquiry')
    expect(google.sent).toEqual([])
    await approveIt(answered, 'Dear Asha, thank you.')
    expect(google.sent).toMatchObject([{ to: 'asha@example.com', subject: 'Your message to us', text: 'Dear Asha, thank you.' }])

    expect(await newest(await write('sort-enquiries'))).toMatchObject({ status: 'success' })
    expect(google.sent[1]).toMatchObject({ to: 'me@example.com', subject: 'A new project? Asha wrote to you' })
    await write('sort-enquiries', { ...body, message: 'Do you take students?' })
    expect(google.sent).toHaveLength(2)
    expect(rows()).toHaveLength(3)
  })

  it('tells you when your website is down', async () => {
    const id = await use('is-my-website-up')
    const look = async () => {
      await world.start(id, atThatTime(fill(templateAt('is-my-website-up')!.definition)))
      await world.work()
    }
    await look()
    expect(await newest(id)).toMatchObject({ status: 'success' })
    site = () => new Response('Broken', { status: 503 })
    world.time += MINUTE
    await look()
    expect(await newest(id)).toMatchObject({ status: 'retrying' })
    for (let hours = 0; hours < 8 && (await newest(id)).status === 'retrying'; hours++) await world.pass(60)
    const { results } = await env.DB.prepare(`SELECT title FROM alerts WHERE key LIKE 'failed:%'`).all<{ title: string }>()
    expect(results).toHaveLength(1)
    // Hours go by here, minute by minute.
  }, 20_000)

  it('posts from Notion go out with their pictures after your tap, and get their tick', async () => {
    const id = await use('posts-from-notion')
    const page = teams.notion.add({ Name: { title: [{ text: { content: 'Stairs' } }] } }, [
      { type: 'paragraph', paragraph: { rich_text: [{ text: { content: 'Light on the stairs.' } }] } },
      { type: 'image', image: { file_upload: { id: 'photo' }, caption: [] } },
    ])
    await world.pass(16)
    expect(await everyRun(id)).toEqual([])
    page.properties['Ready'] = { checkbox: true }
    await world.pass(16)
    await world.pass(120)
    expect(await approveIt(id)).toBe('Light on the stairs.')
    expect(await newest(id)).toMatchObject({ status: 'success' })
    expect(buffer.posts).toHaveLength(1)
    // The links are fresh ones, and not those from before your tap.
    expect([...buffer.assets.values()].map(({ url }) => url)).toEqual([`https://files.example.net/photo?fresh=${world.time}`])
    expect(page.properties['Posted']).toEqual({ checkbox: true })
  })

  it('things from elsewhere become pages in Notion', async () => {
    await use('reading-list-in-notion')
    await newArticle('A new bridge', 'It is made of timber.')
    const enquiries = await use('enquiries-in-notion')
    await world.start(enquiries, { method: 'POST', query: {}, body: { name: 'Asha', email: 'asha@example.com', message: 'Hello!' } })
    await world.work()
    expect(teams.notion.pages).toMatchObject([
      { properties: { Name: { title: [{ text: { content: 'A new bridge' } }] }, Link: { url: 'https://news.example.com/A%20new%20bridge' } }, children: [{ paragraph: { rich_text: [{ text: { content: 'It is made of timber.' } }] } }] },
      { properties: { Email: { email: 'asha@example.com' } }, children: [{ paragraph: { rich_text: [{ text: { content: 'Hello!' } }] } }] },
    ])
  })

  it('new posts appear in Telegram and Discord, also reels', async () => {
    await use('post-in-telegram')
    await use('post-in-discord')
    const normal = world.app
    world.app = (call) => (call.url.includes('.mp4') ? new Response(new Uint8Array(1), { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-0/5000000' } }) : normal(call))
    instagram.posts.push({ id: 'p1', caption: 'A house', media: ['IMAGE', 'IMAGE'], time: '2027-01-10T04:30:00+0000' }, { id: 'p2', caption: 'A film', media: ['VIDEO'], time: '2027-01-10T04:40:00+0000' })
    await world.pass(16)
    expect(teams.telegram.sent.map(({ method }) => method).sort()).toEqual(['sendMediaGroup', 'sendVideo'])
    expect(teams.discord.sent.map(({ message, files }) => [message.content, files.length]).sort()).toEqual([
      ['A film\n\nhttps://www.instagram.com/p/p2/', 0],
      ['A house\n\nhttps://www.instagram.com/p/p1/', 2],
    ])
  })

  it('short news, an idea that becomes a caption, and words for the team', async () => {
    await use('news-in-telegram')
    await newArticle('A new bridge', 'It is made of timber.')
    await use('idea-to-caption')
    teams.telegram.write('The stairs at noon')
    await world.pass(6)
    expect(teams.telegram.sent.map(({ given }) => given)).toEqual([
      { chat_id: '77', text: 'A new bridge\n\nFrom the AI\n\nhttps://news.example.com/A%20new%20bridge' },
      { chat_id: '77', text: 'From the AI' },
    ])
    const monday = await use('monday-in-slack')
    await world.start(monday, atThatTime(fill(templateAt('monday-in-slack')!.definition)))
    await world.work()
    await world.start(await use('enquiry-in-slack'), { method: 'POST', query: {}, body: { name: 'Asha', email: 'asha@example.com', message: 'Hello!' } })
    await world.work()
    expect(teams.slack.sent).toEqual([{ text: expect.stringContaining('What do you want to finish this week?') }, { text: 'Asha wrote to us:\n\nHello!\n\nasha@example.com' }])
  })

  it('the first steps show what they promise, without any account', async () => {
    for (const key of ['small-example', 'two-ways', 'one-by-one']) expect(templateAt(key)!.definition, key).toEqual(fill(templateAt(key)!.definition))
    const start = async (key: string, name: string) => {
      const id = await use(key)
      await world.start(id, { body: { name } })
      await world.work()
      return approveIt(id)
    }
    expect(await start('small-example', 'Asha')).toBe('From the AI')
    expect(await start('two-ways', 'asha')).toBe('This is the branch for Asha.')
    expect(await start('two-ways', 'Ravi')).toBe('This is the branch for everybody else. You typed Ravi.')
    expect(await start('one-by-one', '')).toBe('From the AI\nFrom the AI\nFrom the AI')
    expect(google.sent.length + buffer.posts.length).toBe(0)
  })
})
