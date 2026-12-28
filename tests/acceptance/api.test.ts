import { SELF } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { prepareDatabase } from '#database'
import type { RunDetail, WorkflowDetail } from '#shared'
import { readSession, sessionCookie } from '../../apps/api/session.ts'
import { fromInstagram, PLACES, type Answers } from '../../apps/web/src/recipes.ts'
import { filter, http } from '../helpers.ts'

const ORIGIN = 'https://lintel.example.workers.dev'
const CODE = 'a-test-code-that-is-long-enough-1234'
let cookie = ''

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await SELF.fetch(ORIGIN + path, {
    method,
    headers: { origin: ORIGIN, cookie, 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, headers: response.headers, body: (await response.json()) as any }
}

async function signIn() {
  const answer = await call('POST', '/api/sign-in', { code: CODE })
  cookie = answer.headers.get('set-cookie')!.split(';')[0]!
}

const definition = (steps = [filter('step1', '{{trigger.body.go}}', 'is', 'yes')], connector = 'webhook', trigger = 'received') => ({
  trigger: { connector, trigger, input: {} },
  steps,
})

async function finished(id: string): Promise<RunDetail> {
  await expect
    .poll(async () => (await call('GET', `/api/runs/${id}`)).body.status, { timeout: 8000 })
    .not.toMatch(/waiting|running/)
  return (await call('GET', `/api/runs/${id}`)).body
}

beforeEach(async () => {
  await prepareDatabase(env.DB)
  await env.DB.batch([env.DB.prepare('DELETE FROM workflows'), env.DB.prepare('DELETE FROM connections')])
  cookie = ''
})

describe('Signing in', () => {
  it('everything is closed without it', async () => {
    for (const [method, path] of [['GET', '/api/workflows'], ['POST', '/api/workflows'], ['GET', '/api/runs'], ['GET', '/api/connectors'], ['DELETE', '/api/workflows/x'], ['POST', '/api/runs/x/stop'], ['GET', '/api/connections'], ['POST', '/api/connections'], ['PUT', '/api/connections/x'], ['DELETE', '/api/connections/x'], ['POST', '/api/connections/x/test'], ['POST', '/api/connections/x/approve'], ['POST', '/api/connections/finish'], ['POST', '/api/triggers/preview'], ['POST', '/api/workflows/x/held'], ['GET', '/api/attention'], ['POST', '/api/runs/x/approve'], ['POST', '/api/runs/x/refuse'], ['POST', '/api/choices'], ['GET', '/api/picture?url=https://example.com/a.jpg'], ['GET', '/api/usage'], ['GET', '/api/settings'], ['PATCH', '/api/settings'], ['POST', '/api/devices'], ['DELETE', '/api/devices/x'], ['POST', '/api/alerts/test'], ['GET', '/api/log'], ['POST', '/api/sign-out-everywhere'], ['PATCH', '/api/workflows/x'], ['PUT', '/api/workflows/x/draft'], ['POST', '/api/workflows/x/drop-draft'], ['POST', '/api/workflows/x/publish'], ['GET', '/api/workflows/x/versions'], ['POST', '/api/workflows/x/versions/1/open'], ['GET', '/api/workflows/x/examples'], ['PUT', '/api/workflows/x/example'], ['POST', '/api/workflows/x/listen'], ['POST', '/api/workflows/x/test'], ['POST', '/api/drafts'], ['DELETE', '/api/workflows/x/described'], ['GET', '/api/folders'], ['POST', '/api/folders'], ['PATCH', '/api/folders/x'], ['DELETE', '/api/folders/x'], ['GET', '/api/helpers'], ['POST', '/api/helpers/ask'], ['POST', '/api/helpers/allow'], ['POST', '/api/helpers/refuse'], ['PATCH', '/api/helpers/x'], ['DELETE', '/api/helpers/x']] as const) {
      expect((await call(method, path)).status, path).toBe(401)
    }
  })

  it('a wrong code is refused', async () => {
    expect((await call('POST', '/api/sign-in', { code: `${CODE}x` })).status).toBe(401)
    expect((await call('POST', '/api/sign-in', { code: 12 })).status).toBe(401)
    expect((await call('POST', '/api/sign-in')).status).toBe(401)
  })

  it('the cookie can not be read by scripts or sent from other sites', async () => {
    const answer = await call('POST', '/api/sign-in', { code: ` ${CODE}\n` })
    expect(answer.status).toBe(200)
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict']) expect(answer.headers.get('set-cookie')).toContain(part)
    await signIn()
    expect((await call('GET', '/api/session')).body).toEqual({ signInCode: 'ready', signedIn: true })
  })

  it('a changed, expired or foreign cookie is worthless', async () => {
    const now = Date.now()
    const good = (await sessionCookie('owner', CODE, now)).split(';')[0]!
    expect(await readSession(good, CODE, now)).toEqual({ userId: 'owner', began: now })
    expect(await readSession(good.replace('owner', 'other'), CODE, now)).toBeNull()
    expect(await readSession(good, CODE, now + 31 * 86_400_000)).toBeNull()
    expect(await readSession(good, `${CODE}-new`, now)).toBeNull()
    expect(await readSession('lintel_session=owner.99999999999999.', CODE, now)).toBeNull()
  })

  it('signing out everywhere ends every session and every alert, but keeps the connections', async () => {
    await signIn()
    const phone = cookie
    await call('POST', '/api/sign-in', { code: CODE, device: 'Lost phone, Chrome' })
    await signIn()
    expect((await call('POST', '/api/connections', { connector: 'http-request', signIn: 'key', name: 'Shop', values: { site: 'api.example.com', key: 'the-secret-key', place: 'bearer' } })).status).toBe(201)
    await env.DB.prepare(`INSERT INTO devices (id, owner_id, name, secrets, created_at) VALUES ('d', 'owner', 'Lost phone', 'x', 0)`).run()

    const answer = await call('POST', '/api/sign-out-everywhere')
    expect(answer.headers.get('set-cookie')).toContain('Max-Age=0')
    for (const old of [cookie, phone]) {
      expect((await call('GET', '/api/workflows', undefined, { cookie: old })).status).toBe(401)
      expect((await call('GET', '/api/session', undefined, { cookie: old })).body).toEqual({ signInCode: 'ready', signedIn: false })
    }
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM devices').first<{ n: number }>())!.n).toBe(0)

    await new Promise((done) => setTimeout(done, 5))
    await signIn()
    expect((await call('GET', '/api/connections')).body.connections).toMatchObject([{ name: 'Shop', state: 'ready' }])
    const log = (await call('GET', '/api/log')).body.map((entry: { what: string }) => entry.what)
    expect(log.slice(0, 5)).toEqual(['signed in', 'signed out on every device', 'added the connection “Shop”', 'signed in', 'signed in on “Lost phone, Chrome”'])
  })

  it('a button on another website does nothing', async () => {
    await signIn()
    expect((await call('POST', '/api/workflows', {}, { origin: 'https://evil.example' })).status).toBe(403)
  })
})

describe('Workflows', () => {
  beforeEach(signIn)

  it('can be made, changed, switched and deleted', async () => {
    const made = await call('POST', '/api/workflows', { name: 'First', definition: definition() })
    expect(made.status).toBe(201)
    const path = `/api/workflows/${made.body.id}`
    const before: WorkflowDetail = (await call('GET', path)).body
    expect(before).toMatchObject({ name: 'First', version: 1, isOn: false })
    expect(before.webhookUrl).toMatch(/^https:\/\/lintel\.example\.workers\.dev\/hooks\/[\w-]{43}$/)

    const changed = definition([http('step1')])
    expect((await call('PUT', `${path}/draft`, { revision: 1, definition: changed })).body).toEqual({ revision: 2, changed: true, problems: [] })
    // A second tab still shows how it was before.
    for (const [method, what] of [['PUT', 'draft'], ['POST', 'publish'], ['POST', 'drop-draft'], ['POST', 'versions/1/open'], ['POST', 'test']] as const) {
      expect((await call(method, `${path}/${what}`, { revision: 1, definition: definition(), step: 'step1' })).status, what).toBe(409)
    }
    expect((await call('GET', '/api/workflows')).body).toMatchObject([{ name: 'First', published: true, hasDraft: true, steps: ['filter'], lastRun: null }])
    expect((await call('POST', `${path}/publish`, { revision: 2 })).body).toEqual({ version: 2 })
    expect((await call('PATCH', path, { name: 'Second' })).status).toBe(200)
    expect((await call('PATCH', path, { name: ' ' })).status).toBe(422)
    expect((await call('GET', '/api/workflows')).body).toMatchObject([{ name: 'Second', hasDraft: false, steps: ['http-request'] }])
    expect((await call('DELETE', path)).status).toBe(200)
    expect((await call('GET', path)).status).toBe(404)
  })

  it('mistakes are explained before anything is saved', async () => {
    const steps = [http('step1', { url: '', headers: [{ name: 'Authorization', value: 'x' }] }), { ...http('step2'), action: '__proto__' }]
    const answer = await call('POST', '/api/workflows', { name: ' ', definition: definition(steps) })
    expect(answer.status).toBe(422)
    expect(answer.body.problems).toHaveLength(4)
    expect(answer.body.problems[1]).toBe('Step 1: “Web address” is empty.')
    expect((await call('POST', '/api/workflows', { name: 'x', definition: definition([http('step1'), http('step1')]) })).status).toBe(422)
    const swapped = await call('POST', '/api/workflows', { name: 'x', definition: definition([http('step1', { url: 'https://x.com/{{step2.body.id}}' }), http('step2')]) })
    expect(swapped.body.problems[0]).toContain('{{step2.body.id}} is not available here')
    expect((await call('POST', '/api/workflows', 'nonsense')).status).toBe(422)
    expect((await call('POST', '/api/workflows', { name: 'x', definition: { trigger: { connector: '__proto__', trigger: 'constructor' } } })).status).toBe(422)
  })
})

describe('Connections, schedules and timed checks', () => {
  beforeEach(signIn)
  const values = { site: 'api.example.com', key: 'the-secret-key', place: 'bearer' }
  const make = async () => (await call('POST', '/api/connections', { connector: 'http-request', signIn: 'key', name: 'Shop', values })).body.id as string
  const workflow = (trigger: object, steps: object[] = []) => ({ name: 'x', definition: { trigger, steps: steps.length > 0 ? steps : [http('step1')] } })

  it('a saved key never comes back out', async () => {
    const id = await make()
    const answers = [await call('GET', '/api/connections'), await call('POST', `/api/connections/${id}/test`), await call('PUT', `/api/connections/${id}`, { name: 'New name', values: { site: 'api.example.com' } })]
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
    expect(JSON.stringify(answers)).not.toContain('the-secret-key')
    expect((await call('GET', '/api/connections')).body).toMatchObject({ returnAddress: `${ORIGIN}/connect/back`, connections: [{ id, name: 'New name', state: 'ready', usedBy: [] }] })
    expect((await call('PUT', '/api/connections/unknown', { name: 'x' })).status).toBe(404)
  })

  it('a workflow can only use an account that exists, and then it can not be deleted', async () => {
    const id = await make()
    const by = { connector: 'manual', trigger: 'button', input: {} }
    expect((await call('POST', '/api/workflows', workflow(by, [{ ...http('step1'), connection: 'unknown' }]))).body.problems[0]).toContain('no longer exists')
    expect((await call('POST', '/api/workflows', workflow(by, [{ ...filter('step1', 'a', 'is', 'a'), connection: id }]))).status).toBe(422)
    expect((await call('POST', '/api/workflows', workflow(by, [{ ...http('step1'), connection: id }]))).status).toBe(201)
    expect((await call('DELETE', `/api/connections/${id}`)).body.message).toContain('Still used by “x”')
  })

  it('shows the next times without starting anything', async () => {
    const trigger = { connector: 'schedule', trigger: 'time', input: { often: 'day', time: '09:00', timeZone: 'Asia/Kolkata' } }
    const { body } = await call('POST', '/api/triggers/preview', { trigger })
    expect(body.times).toHaveLength(3)
    for (const time of body.times) expect(new Date(time).toISOString()).toContain('T03:30:00')
    const made = (await call('POST', '/api/workflows', workflow(trigger, [filter('step1', '{{trigger.weekday}}', 'exists')]))).body.id
    expect((await call('POST', `/api/workflows/${made}/switch`, { on: true })).status).toBe(200)
    expect((await call('GET', '/api/workflows')).body[0].nextAt).toBeGreaterThan(Date.now())
    const { runId } = (await call('POST', `/api/workflows/${made}/run`, {})).body
    expect(await finished(runId)).toMatchObject({ status: 'success', triggerData: { timeZone: 'Asia/Kolkata' } })
  })

  it('explains mistakes in what starts it', async () => {
    const problem = async (trigger: object) => ((await call('POST', '/api/workflows', workflow(trigger))).body.problems ?? []).join(' ')
    const time = (input: object) => ({ connector: 'schedule', trigger: 'time', input: { often: 'day', time: '09:00', timeZone: 'Asia/Kolkata', ...input } })
    const list = (input: object, every = 5) => ({ connector: 'http-request', trigger: 'newItems', every, input: { url: 'https://api.example.com/list', ...input } })
    expect(await problem(time({ time: '25:00' }))).toContain('09:00')
    expect(await problem(time({ timeZone: 'Moon/Base' }))).toContain('time zone')
    expect(await problem(time({ timeZone: '' }))).toContain('Time zone')
    expect(await problem(time({ often: 'month', monthDay: 32 }))).toContain('1 to 31')
    expect(await problem(list({}, 1))).toContain('how often')
    expect(await problem(list({ url: 'https://api.example.com/{{step1.id}}' }))).toContain('inserted data')
    expect(await problem(list({ url: 'https://api.example.com/?api_key=abc' }))).toContain('key or password')
    expect(await problem(list({ startOn: 'changed' }))).toContain('time of the change')
  })

  it('a check that can not look stays off', async () => {
    const trigger = { connector: 'http-request', trigger: 'newItems', every: 5, input: { url: 'https://localhost/list' } }
    const made = (await call('POST', '/api/workflows', workflow(trigger))).body.id
    const answer = await call('POST', `/api/workflows/${made}/switch`, { on: true })
    expect(answer).toMatchObject({ status: 422, body: { message: expect.stringMatching(/stays off.*private address/) } })
    expect((await call('GET', `/api/workflows/${made}`)).body.isOn).toBe(false)
  })
})

describe('The webhook', () => {
  let workflow: WorkflowDetail
  beforeEach(async () => {
    await signIn()
    const { body } = await call('POST', '/api/workflows', { name: 'Hook', definition: definition() })
    workflow = (await call('GET', `/api/workflows/${body.id}`)).body
  })
  const send = (init: RequestInit = {}) => SELF.fetch(workflow.webhookUrl, { method: 'POST', body: '{"go":"yes"}', ...init } as never)
  const turnOn = () => call('POST', `/api/workflows/${workflow.id}/switch`, { on: true })

  it('starts a run within seconds, all the way through the real queue', async () => {
    await turnOn()
    expect((await send()).status).toBe(200)
    const { runs } = (await call('GET', '/api/runs')).body
    expect(runs).toHaveLength(1)
    const run = await finished(runs[0].id)
    expect(run).toMatchObject({ status: 'success', workflowName: 'Hook', triggerData: { method: 'POST', body: { go: 'yes' } } })
  })

  it('keeps the next data as an example when you ask for it, also before the first publishing', async () => {
    const drafted = (await call('POST', '/api/workflows', { name: 'New hook', draft: true, definition: definition([]) })).body.id
    const { webhookUrl } = (await call('GET', `/api/workflows/${drafted}`)).body
    const knock = async (body: string) => (await SELF.fetch(webhookUrl, { method: 'POST', body } as never)).status
    expect(await knock('{"too":"early"}')).toBe(404)
    expect(await call('POST', `/api/workflows/${drafted}/run`)).toMatchObject({ status: 422, body: { problems: ['Publish the workflow first.'] } })
    await call('POST', `/api/workflows/${drafted}/listen`)
    expect((await call('GET', `/api/workflows/${drafted}/examples`)).body).toMatchObject({ listening: true, found: { trigger: { from: 'made up' } } })
    expect(await knock('{"name":"Ravi"}')).toBe(200)
    expect((await call('GET', `/api/workflows/${drafted}/examples`)).body).toMatchObject({ listening: false, found: { trigger: { from: 'test', data: { body: { name: 'Ravi' } } } } })
    // One example is enough. After that the address is closed again.
    expect(await knock('{"name":"Late"}')).toBe(404)
    expect((await call('GET', '/api/runs')).body.runs).toEqual([])

    // A workflow that is on does both.
    await turnOn()
    await call('POST', `/api/workflows/${workflow.id}/listen`)
    expect((await send()).status).toBe(200)
    expect((await call('GET', '/api/runs')).body.runs).toHaveLength(1)
    expect((await call('GET', `/api/workflows/${workflow.id}/examples`)).body.found.trigger.data.body).toEqual({ go: 'yes' })
  })

  it('does nothing while the workflow is off', async () => {
    expect((await send()).status).toBe(409)
    expect((await call('GET', '/api/runs')).body.runs).toEqual([])
  })

  it('starts one run for an event that is sent twice', async () => {
    await turnOn()
    await send({ headers: { 'webhook-id': 'evt_1' } })
    await send({ headers: { 'webhook-id': 'evt_1' } })
    expect((await call('GET', '/api/runs')).body.runs).toHaveLength(1)
  })

  it('refuses unknown addresses and too much data', async () => {
    await turnOn()
    expect((await SELF.fetch(`${ORIGIN}/hooks/${'a'.repeat(43)}`, { method: 'POST' })).status).toBe(404)
    expect((await SELF.fetch(`${ORIGIN}/hooks/`)).status).toBe(404)
    expect((await send({ body: 'x'.repeat(300_000) })).status).toBe(413)
  })

  it('reads forms and plain text too', async () => {
    await turnOn()
    await send({ body: 'go=yes&n=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    await send({ body: 'just text', headers: { 'content-type': 'text/plain' } })
    const { runs } = (await call('GET', '/api/runs')).body
    const bodies = await Promise.all(runs.map(async (r: { id: string }) => ((await call('GET', `/api/runs/${r.id}`)).body.triggerData.body)))
    expect(bodies).toEqual(expect.arrayContaining([{ go: 'yes', n: '1' }, 'just text']))
  })

  it('two apps that answer each other forever are stopped, and nothing is lost', async () => {
    await turnOn()
    const add = (count: number, name: string, hold: string | null, at = Date.now()) =>
      env.DB.batch(Array.from({ length: count }, (_, i) =>
        env.DB.prepare(`INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, hold, created_at) VALUES (?, 'owner', ?, 1, ?, '{}', ?, ?, ?)`).bind(`${name}-${i}`, workflow.id, `${name}-${i}`, hold ? 'on hold' : 'success', hold, at)))
    // Yesterday does not count.
    await add(150, 'old', null, Date.now() - 86_400_000)
    await add(99, 'loop', null)
    expect(await (await send()).json()).toMatchObject({ message: 'Received. A run has started.' })
    const late = await send({ body: '{"go":"later"}', headers: { 'webhook-id': 'late' } })
    expect([late.status, await late.json()]).toEqual([200, { ok: true, message: 'Received. It waits, because very much came at once.' }])
    expect(await (await send({ headers: { 'webhook-id': 'late' } })).json()).toMatchObject({ message: 'Received before. Nothing new was started.' })
    expect((await call('GET', `/api/workflows/${workflow.id}`)).body.status.held).toBe(1)
    expect((await call('GET', '/api/attention')).body).toMatchObject([{ title: 'Hook: one new item waits', href: `/workflows/${workflow.id}` }])
    const held = (await call('GET', '/api/runs?status=on%20hold')).body.runs[0].id
    expect((await call('GET', `/api/runs/${held}`)).body).toMatchObject({ hold: { why: 'many' }, message: 'More than 100 came within 5 minutes. Lintel waits for you before it starts the rest.' })

    await call('POST', `/api/workflows/${workflow.id}/held`, { start: true })
    expect(await finished(held)).toMatchObject({ status: 'filtered', triggerData: { body: { go: 'later' } } })

    await add(500, 'flood', 'many')
    const full = await send()
    expect([full.status, full.headers.get('retry-after')]).toEqual([429, '60'])
    // Even without looking into the database again.
    await env.DB.prepare(`DELETE FROM runs WHERE id LIKE 'flood%'`).run()
    expect((await send()).status).toBe(429)
  })

  it('an old address stops working when you make a new one', async () => {
    await turnOn()
    await call('POST', `/api/workflows/${workflow.id}/new-address`)
    expect((await send()).status).toBe(404)
  })
})

describe('Run now and history', () => {
  beforeEach(signIn)

  it('works while the workflow is still off, and pages through history', async () => {
    const { body } = await call('POST', '/api/workflows', { name: 'Manual', definition: definition(undefined, 'manual', 'button') })
    const { runId } = (await call('POST', `/api/workflows/${body.id}/run`, { data: { body: { go: 'no' } } })).body
    expect(await finished(runId)).toMatchObject({ status: 'filtered', steps: [{ status: 'filtered' }] })

    await env.DB.batch(Array.from({ length: 35 }, (_, i) =>
      env.DB.prepare(`INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, created_at) VALUES (?, 'owner', ?, 1, ?, '{}', 'success', 1000)`).bind(`old-${i}`, body.id, `k${i}`)))
    const first = (await call('GET', '/api/runs')).body
    expect(first).toMatchObject({ more: true })
    const last = first.runs.at(-1)
    const second = (await call('GET', `/api/runs?before=${last.createdAt}_${last.id}`)).body
    expect(new Set([...first.runs, ...second.runs].map((r: { id: string }) => r.id)).size).toBe(36)
    expect((await call('GET', '/api/runs?status=filtered')).body.runs).toHaveLength(1)
  })
})

describe('A tap that is sent twice, because the answer got lost', () => {
  beforeEach(signIn)
  it('starts one run', async () => {
    const { body } = await call('POST', '/api/workflows', { name: 'Manual', definition: definition(undefined, 'manual', 'button') })
    const once = crypto.randomUUID()
    const tap = async (path: string, word?: unknown) => (await call('POST', path, { data: { body: { go: 'yes' } }, once: word })).body.runId as string
    const run = `/api/workflows/${body.id}/run`
    const first = await tap(run, once)
    expect(await tap(run, once)).toBe(first)
    expect(await tap(run, crypto.randomUUID())).not.toBe(first)
    // Without a proper word, each tap counts.
    for (const word of [undefined, 'short', 7, 'x'.repeat(300)]) expect(await tap(run, word)).not.toBe(await tap(run, word))

    await finished(first)
    const again = `/api/runs/${first}/repeat`
    const second = await tap(again, once)
    expect(second).not.toBe(first)
    expect(await tap(again, once)).toBe(second)
  })
})

describe('Waiting for a tap', () => {
  beforeEach(signIn)
  const ask = (input: object) => [{ key: 'step1', connector: 'approval', action: 'ask', input }, filter('step2', '{{step1.text}}', 'is', 'Changed')]
  const start = async () => {
    const { body } = await call('POST', '/api/workflows', { name: 'Ask', definition: { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: ask({ text: 'Hello {{trigger.body.name}}', most: '20' }) } })
    const { runId } = (await call('POST', `/api/workflows/${body.id}/run`, { data: { body: { name: 'you' } } })).body
    await finished(runId)
    return `/api/runs/${runId}`
  }

  it('shows the text, and goes on with the changed one', async () => {
    const path = await start()
    expect((await call('GET', path)).body).toMatchObject({ status: 'on hold', hold: { why: 'decision', review: { text: 'Hello you', pictures: [], most: 20 } } })
    expect((await call('GET', '/api/attention')).body).toMatchObject([{ title: 'Ask: waiting for your OK', detail: 'Hello you' }])
    expect((await call('POST', `${path}/approve`)).status).toBe(409)
    expect((await call('POST', `${path}/approve`, { text: 'x'.repeat(21) })).body.message).toContain('The most is 20')
    expect((await call('POST', `${path}/approve`, { text: 'Changed' })).status).toBe(200)
    expect((await finished(path.split('/').at(-1)!)).status).toBe('success')
    expect((await call('POST', `${path}/approve`, { text: 'Changed' })).status).toBe(409)
  })

  it('can be refused', async () => {
    const path = await start()
    expect((await call('POST', `${path}/refuse`)).status).toBe(200)
    expect((await call('GET', path)).body).toMatchObject({ status: 'filtered', message: 'You said no, so nothing was sent.' })
  })
})

describe('Help for the forms', () => {
  beforeEach(signIn)

  const answers: Answers = { place: 'linkedin', instagram: 'x', which: 'all', tone: 'warm', about: 'We build houses.', askFirst: true, through: { connector: 'buffer', connection: 'y' }, target: { channel: 'z', when: 'next' } }

  it('the setup forms build workflows that the server accepts', async () => {
    const forms = (Object.keys(PLACES) as Answers['place'][]).flatMap((place) => [true, false].map((askFirst): Answers => ({ ...answers, place, askFirst })))
    forms.push(...[true, false].map((askFirst): Answers => ({ ...answers, place: 'threads', askFirst, through: { connector: 'threads', connection: 'y' }, target: {} })))
    for (const form of forms) {
      const definition = fromInstagram(form)
      const { problems } = (await call('POST', '/api/workflows', { name: 'Ready', definition })).body
      // Only the accounts are missing here.
      expect(problems.every((p: string) => p.includes('no longer exists')), problems.join()).toBe(true)
      expect(problems).toHaveLength(3)
      expect(JSON.stringify(definition)).toContain('We build houses.')
      expect(definition.steps.map((step) => step.connector)).toEqual(['ai-text', ...(form.askFirst ? ['approval'] : []), 'instagram', form.through.connector])
    }
  })

  it('each tone gives its own instructions, and none of them may invent or lose facts', () => {
    for (const place of Object.keys(PLACES) as Answers['place'][]) {
      const tasks = ['warm', 'factual', 'story'].map((tone) => String(fromInstagram({ ...answers, place, tone }).steps[0]!.input['task']))
      expect(new Set(tasks).size).toBe(3)
      for (const task of tasks) expect(task).toMatch(/Every fact, name, number and reason[^]*Add nothing[^]*Take out emojis/)
      if (place === 'linkedin' || place === 'youtube') for (const task of tasks) expect(task).toMatch(/reason stays[^]*empty line between two paragraphs/)
    }
  })

  it('choices and pictures say calmly what is wrong', async () => {
    expect((await call('POST', '/api/choices', { connector: 'filter', part: 'onlyIf', field: 'x', connection: 'y' })).status).toBe(404)
    expect((await call('POST', '/api/choices', { connector: 'buffer', part: 'createPost', field: 'channel', connection: 'gone' })).status).toBe(422)
    for (const url of ['', 'nonsense', 'http://127.0.0.1/a.jpg', 'https://10.0.0.1/a.jpg', 'https://localhost/a.jpg', 'file:///etc/passwd', `${ORIGIN}/api/runs`]) {
      expect((await call('GET', `/api/picture?${new URLSearchParams({ url })}`)).status, url).toBe(404)
    }
    expect((await call('GET', '/api/usage')).body).toMatchObject({ ai: { used: 0, free: 10_000 } })
  })

  it('names for the answers of the AI are checked', async () => {
    const step = (name: string) => ({ key: 'step1', connector: 'ai-text', action: 'write', input: { task: 'x', text: 'y', answers: [{ name, what: 'z' }, { name: 'text', what: 'z' }] } })
    const save = async (name: string) => (await call('POST', '/api/workflows', { name: 'x', definition: definition([step(name)] as never) })).body
    expect((await save('1st.one')).problems[0]).toContain('can not be a name')
    expect((await save('text')).problems[0]).toContain('the same name')
    expect((await save('My headline')).id).toBeTruthy()
  })
})
