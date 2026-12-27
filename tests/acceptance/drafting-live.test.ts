import { env } from 'cloudflare:workers'
import { beforeEach, expect, it } from 'vitest'
import { decide } from '#engine'
import type { JsonObject } from '#shared'
import { createConnection, finishApproval, startApproval } from '../../apps/api/connections.ts'
import { describeDraft } from '../../apps/api/drafts.ts'
import { checkDefinition, publish, switchWorkflow } from '../../apps/api/workflows.ts'
import { MINUTE, World } from '../helpers.ts'
import { PretendBuffer, PretendGoogle, PretendInstagram, route } from '../pretend.ts'

let world: World
let instagram: PretendInstagram
let buffer: PretendBuffer
let google: PretendGoogle

async function connect(connector: string, signIn: string, values: Record<string, string>): Promise<string> {
  const saved = await createConnection(world.deps, 'owner', { connector, signIn, name: `My ${connector}`, values })
  if ('problems' in saved) throw new Error(saved.problems.join(' '))
  if (signIn !== 'google') return saved.id
  const { address } = (await startApproval(world.deps, 'owner', saved.id, 'https://lintel.example.workers.dev')) as { address: string }
  const back = new URL(google.approve(address)).searchParams
  await finishApproval(world.deps, 'owner', { state: back.get('state')!, code: back.get('code')!, error: '' }, 'https://lintel.example.workers.dev')
  return saved.id
}

beforeEach(async () => {
  world = await World.create()
  instagram = new PretendInstagram()
  buffer = new PretendBuffer(() => world.time)
  google = new PretendGoogle()
  google.sheets[0]!.cells.push(['Date', 'Text', 'Link'])
  world.app = (call) => {
    const { status = 200, body = null, headers = {} } = /google(apis)?\.com$/.test(new URL(call.url).host) ? google.route(call) : route(call, instagram, buffer)
    return Response.json(body, { status, headers })
  }
  await connect('instagram', 'token', { token: instagram.token })
  await connect('buffer', 'key', { key: buffer.key })
  await connect('google-sheets', 'google', { clientId: google.clientId, clientSecret: google.clientSecret })
  world.calls = []
})

/** The AI plans, fills in, and later writes the text. */
function thinks(plan: JsonObject, boxes: JsonObject): void {
  world.brain = ({ response_format: { json_schema: schema } }) => {
    const { properties } = schema
    return { response: 'start' in properties ? plan : 'trigger' in properties || 'step1' in properties ? boxes : { text: 'A calm new library.' }, usage: { prompt_tokens: 100, completion_tokens: 50 } }
  }
}
const step = (number: number, action: string) => ({ number, what: '', do: action, inside: 0, branch: '' })

it('a description becomes a workflow that posts only after your OK, without anything else to fill in', async () => {
  thinks(
    { name: 'Instagram to LinkedIn', starts_when: '', start: 'instagram.newPost', steps: [step(1, 'ai-text.write'), step(2, 'buffer.createPost'), step(3, 'google-sheets.addRow')], cannot: [] },
    {
      trigger: { every: '15' },
      step1: { task: 'Rewrite the caption for LinkedIn', text: '{{trigger.caption}}' },
      step2: { text: '{{step1.text}}', pictures: '{{trigger.pictures}}', when: 'next' },
      step3: { spreadsheet: google.link, cells: [{ name: 'text', value: '{{step1.text}}' }, { name: 'Link', value: '{{trigger.link}}' }] },
    },
  )
  const wish = `When I post on Instagram, rewrite it for LinkedIn and post it with the pictures. Then note it in ${google.link}`
  const made = await describeDraft(world.deps, 'owner', { wish, timeZone: 'Asia/Kolkata' })
  if ('problems' in made) throw new Error(made.problems.join(' '))
  const { draft, revision, described } = await world.workflowNow(made.id)

  // The page, the sheet and its columns come from the accounts.
  expect(draft!.steps.map(({ connector }) => connector)).toEqual(['ai-text', 'approval', 'instagram', 'buffer', 'google-sheets'])
  expect(draft!.steps[3]!.input['channel']).toBe('chan-li')
  expect(draft!.steps[4]!.input).toMatchObject({ spreadsheet: google.link, sheet: '0', cells: { Text: '{{step2.text}}', Link: '{{trigger.link}}' } })
  expect(await checkDefinition(world.deps, 'owner', made.id, draft!)).toEqual([])
  expect(described!.notes).toHaveLength(1)

  // Nothing at all happened outside, except for looking.
  expect([buffer.posts.length, google.sheets[0]!.cells.length]).toEqual([0, 1])

  instagram.posts.push({ id: 'old', caption: 'Old', media: ['IMAGE'], time: new Date(world.time).toISOString() })
  await world.pass(20)
  expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM runs').first<{ n: number }>())!.n).toBe(0)

  expect(await publish(world.deps, 'owner', made.id, revision)).toEqual({ version: 1 })
  await switchWorkflow(world.deps, 'owner', made.id, true)
  await world.pass(1)
  instagram.posts.push({ id: 'new', caption: 'New library', media: ['IMAGE', 'IMAGE'], time: new Date(world.time).toISOString() })
  await world.pass(16)
  const [run] = (await env.DB.prepare('SELECT id, status FROM runs').all<{ id: string; status: string }>()).results
  expect(run!.status).toBe('on hold')
  expect(buffer.posts).toEqual([])

  world.time += 3 * 24 * 60 * MINUTE
  await decide(world.deps, 'owner', run!.id, { text: 'My own words' })
  await world.work()
  await world.pass(3)
  expect(await world.status(run!.id)).toBe('success')
  expect(buffer.posts.map(({ text, assets }) => [text, assets.length])).toEqual([['My own words', 2]])
  // The sheet gets what was really posted.
  expect(google.sheets[0]!.cells).toHaveLength(2)
  expect(google.sheets[0]!.cells[1]).toEqual([null, 'My own words', 'https://www.instagram.com/p/new/'])
})

it('“email me” goes to your own address', async () => {
  await connect('gmail', 'google', { clientId: google.clientId, clientSecret: google.clientSecret })
  const to = async (said: string, wish: string) => {
    thinks({ name: 'x', start: 'webhook.received', steps: [step(1, 'gmail.send')], cannot: [] }, { step1: { to: said, subject: 'Hello', text: 'Hello' } })
    const made = (await describeDraft(world.deps, 'owner', { wish, timeZone: 'Asia/Kolkata' })) as { id: string }
    const { draft, described } = await world.workflowNow(made.id)
    return [draft!.steps.at(-1)!.input['to'], described!.notes.map(({ text }) => text)]
  }
  expect(await to('', 'Send me an email when data comes in')).toEqual(['studio@example.com', [expect.stringContaining('your own address')]])
  expect(await to('asha@example.com', 'Email asha@example.com when data comes in')).toEqual(['asha@example.com', []])
  expect(await to('{{trigger.body.email}}', 'Email the person who filled in the form')).toEqual(['{{trigger.body.email}}', [expect.stringContaining('without your OK')]])
  expect(google.sent).toEqual([])
})

it('each post goes to the page that was meant, and never to another one', async () => {
  const only = (...services: string[]) => (buffer.channels = services.map((service) => ({ ...buffer.channels[2], id: `chan-${service}`, service, descriptor: undefined })))
  const pages = async (wish: string, ...what: string[]) => {
    thinks({ name: 'x', start: 'manual.button', steps: what.map((words, i) => ({ ...step(i + 1, 'buffer.createPost'), what: words })), cannot: [] }, Object.fromEntries(what.map((_, i) => [`step${i + 1}`, { text: `Text ${i}`, when: 'draft' }])))
    const made = (await describeDraft(world.deps, 'owner', { wish, timeZone: 'Asia/Kolkata' })) as { id: string }
    const { draft, described } = await world.workflowNow(made.id)
    return [draft!.steps.map(({ input }) => input['channel']), described!.notes.map(({ text }) => text)]
  }
  only('linkedin', 'twitter')
  expect(await pages('Post a short text on LinkedIn and a shorter one on X', 'post it on LinkedIn', 'post it on X')).toEqual([['chan-linkedin', 'chan-twitter'], []])
  expect(await pages('Post a short text on LinkedIn and a shorter one on X', 'post it', 'post it')).toEqual([[undefined, undefined], []])
  // The only page is not the one that was asked for.
  only('linkedin')
  expect(await pages('Post it on Threads', 'post it')).toEqual([[undefined], ['Your Buffer account has no Threads yet, so nothing is chosen here.']])
  expect(await pages('Post it', 'post it')).toEqual([['chan-linkedin'], []])
})

it('if it is not clear which one is meant, you choose', async () => {
  google.sheets.push({ id: 7, title: 'Ideas', cells: [['Idea']], rows: 100 })
  thinks({ name: '', start: 'manual.button', steps: [step(1, 'buffer.createPost'), step(2, 'google-sheets.addRow')], cannot: [] }, { step1: { text: 'Hello', when: 'draft' }, step2: { spreadsheet: google.link, cells: [{ name: 'Date', value: 'today' }] } })
  const made = (await describeDraft(world.deps, 'owner', { wish: `Post Hello, and note it in ${google.link}`, timeZone: 'Asia/Kolkata' })) as { id: string }
  const { draft, described, name } = await world.workflowNow(made.id)
  expect(name).toBe('New workflow')
  expect(draft!.steps.map(({ input }) => [input['channel'], input['sheet']])).toEqual([[undefined, undefined], [undefined, undefined]])
  expect(described!.notes).toEqual([{ at: 'step2', text: 'The name Date is only a guess. It has to be the same as in your own list.' }])
})

it('if an app does not answer, the draft is made all the same', async () => {
  world.app = () => {
    throw new Error('No connection')
  }
  thinks({ name: 'x', start: 'manual.button', steps: [step(1, 'buffer.createPost')], cannot: [] }, { step1: { text: 'Hello' } })
  const made = (await describeDraft(world.deps, 'owner', { wish: 'Post Hello on LinkedIn', timeZone: 'Asia/Kolkata' })) as { id: string }
  expect((await world.workflowNow(made.id)).draft!.steps).toHaveLength(2)
})
