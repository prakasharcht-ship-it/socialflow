import { SELF } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { prepareDatabase } from '#database'
import type { RunDetail, WorkflowDetail } from '#shared'
import { readSession, sessionCookie } from '../../apps/api/session.ts'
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
  await env.DB.prepare('DELETE FROM workflows').run()
  cookie = ''
})

describe('Signing in', () => {
  it('everything is closed without it', async () => {
    for (const [method, path] of [['GET', '/api/workflows'], ['POST', '/api/workflows'], ['GET', '/api/runs'], ['GET', '/api/connectors'], ['DELETE', '/api/workflows/x'], ['POST', '/api/runs/x/stop']] as const) {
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
    expect(await readSession(good, CODE, now)).toBe('owner')
    expect(await readSession(good.replace('owner', 'other'), CODE, now)).toBeNull()
    expect(await readSession(good, CODE, now + 31 * 86_400_000)).toBeNull()
    expect(await readSession(good, `${CODE}-new`, now)).toBeNull()
    expect(await readSession('lintel_session=owner.99999999999999.', CODE, now)).toBeNull()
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

    expect((await call('PUT', path, { name: 'Second', version: 1, definition: definition() })).body).toEqual({ version: 2 })
    // A second tab still shows version 1.
    expect((await call('PUT', path, { name: 'Third', version: 1, definition: definition() })).status).toBe(409)
    expect((await call('GET', '/api/workflows')).body).toMatchObject([{ name: 'Second', steps: 1, lastRun: null }])
    expect((await call('DELETE', path)).status).toBe(200)
    expect((await call('GET', path)).status).toBe(404)
  })

  it('mistakes are explained before anything is saved', async () => {
    const steps = [http('step1', { url: '', headers: [{ name: 'Authorization', value: 'x' }] }), http('step1')]
    const answer = await call('POST', '/api/workflows', { name: ' ', definition: definition(steps) })
    expect(answer.status).toBe(422)
    expect(answer.body.problems).toHaveLength(4)
    const swapped = await call('POST', '/api/workflows', { name: 'x', definition: definition([http('step1', { url: 'https://x.com/{{step2.body.id}}' }), http('step2')]) })
    expect(swapped.body.problems[0]).toContain('{{step2.body.id}} is not available here')
    expect((await call('POST', '/api/workflows', 'nonsense')).status).toBe(422)
    expect((await call('POST', '/api/workflows', { name: 'x', definition: { trigger: { connector: '__proto__', trigger: 'constructor' } } })).status).toBe(422)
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
