import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeVault, minuteTick } from '#engine'
import type { ConnectionInfo, JsonObject, StepDefinition, TriggerDefinition } from '#shared'
import {
  changeConnection,
  checkAccounts,
  createConnection,
  deleteConnection,
  finishApproval,
  listConnections,
  startApproval,
  testConnection,
} from '../../apps/api/connections.ts'
import { listAttention } from '../../apps/api/attention.ts'
import { http, MINUTE, World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
  await env.DB.prepare('DELETE FROM audit_log').run()
})

const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const KEY = 'key/with+signs&4711'
const site = 'app.example.com'
const testAddress = `https://${site}/me`

async function add(signIn: string, values: JsonObject): Promise<string> {
  const saved = await createConnection(world.deps, 'owner', { connector: 'http-request', signIn, name: 'My app', values: { site, ...values } })
  if ('problems' in saved) throw new Error(saved.problems.join(' '))
  return saved.id
}
const info = async (id: string): Promise<ConnectionInfo> => (await listConnections(world.deps, 'owner')).find((c) => c.id === id)!
const withAccount = (step: StepDefinition, connection: string): StepDefinition => ({ ...step, connection })
const last = () => world.calls.at(-1)!

/** Everything that Lintel has written down anywhere, as one long text. */
async function everythingSaved(): Promise<string> {
  const { results: tables } = await env.DB.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`).all<{ name: string }>()
  const rows = await Promise.all(tables.map(({ name }) => env.DB.prepare(`SELECT * FROM "${name}"`).all()))
  return JSON.stringify(rows.map((r) => r.results))
}

describe('A saved key', () => {
  it('goes to the app, and is readable nowhere in Lintel', async () => {
    const logged = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')]
    // The rudest app: it repeats every header and the address in its answer.
    world.app = (call) => Response.json({ headers: Object.fromEntries(call.headers), url: call.url, again: [KEY, encodeURIComponent(KEY)] })
    for (const [signIn, values] of [
      ['key', { key: KEY }],
      ['key', { key: KEY, place: 'header', header: 'X-Api-Key' }],
      ['key', { key: KEY, place: 'address', parameter: 'api_key' }],
      ['login', { user: 'someone', password: KEY }],
    ] as const) {
      const id = await add(signIn, { testAddress, ...values })
      const run = await world.start(await world.workflow([withAccount(http('step1'), id)]))
      await world.work()
      expect(await world.status(run)).toBe('success')
    }
    expect(world.calls[1]!.headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(world.calls[3]!.headers.get('x-api-key')).toBe(KEY)
    expect(new URL(world.calls[5]!.url).searchParams.get('api_key')).toBe(KEY)
    expect(world.calls[7]!.headers.get('authorization')).toBe(`Basic ${btoa(`someone:${KEY}`)}`)

    const saved = (await everythingSaved()) + JSON.stringify(await listConnections(world.deps, 'owner')) + JSON.stringify(logged.map((l) => l.mock.calls))
    expect(saved).toContain('(hidden)')
    for (const form of [KEY, encodeURIComponent(KEY), btoa(`someone:${KEY}`)]) expect(saved).not.toContain(form)
    logged.forEach((l) => l.mockRestore())
  })

  it('is hidden in error messages too', async () => {
    const id = await add('key', { key: KEY })
    world.app = () => new Response(`Unknown field in request by ${KEY}`, { status: 422 })
    const run = await world.start(await world.workflow([withAccount(http('step1'), id)]))
    await world.work()
    expect((await world.run(run)).message).toContain('request by (hidden)')
  })

  it('is never sent to another site, or without https', async () => {
    const id = await add('key', { key: KEY })
    for (const url of ['https://evil.example.com/', 'https://app.example.com.evil.com/', 'https://sub.app.example.com/', 'https://app.example.com:8443/', 'http://app.example.com/']) {
      const run = await world.start(await world.workflow([withAccount(http('step1', { url }), id)]))
      await world.work()
      expect((await world.run(run)).status, url).toBe('error')
    }
    expect(world.calls).toHaveLength(0)
  })

  it('stays behind when the app sends Lintel on to another site', async () => {
    const id = await add('key', { key: KEY, place: 'header', header: 'X-Special' })
    world.app = (call) => (call.url.startsWith(`https://${site}`) ? Response.redirect('https://files.example.net/a', 307) : Response.json({ ok: 1 }))
    const run = await world.start(await world.workflow([withAccount(http('step1', { method: 'POST', body: '{}' }), id)]))
    await world.work()
    expect(await world.status(run)).toBe('success')
    expect(world.calls.map((c) => [new URL(c.url).host, c.headers.get('x-special')])).toEqual([[site, KEY], ['files.example.net', null]])

    // Also when the app itself puts the key in the new address.
    world.app = (call) => (call.url.startsWith(`https://${site}`) ? Response.redirect(`https://files.example.net/?k=${encodeURIComponent(KEY)}`, 302) : Response.json({}))
    world.calls = []
    const again = await world.start(await world.workflow([withAccount(http('step1'), id)]))
    await world.work()
    expect((await world.run(again)).message).toContain('Lintel stopped that')
    expect(world.calls).toHaveLength(1)
  })

  it('can not be moved to another record or opened with another code', async () => {
    const vault = makeVault('one-sign-in-code')
    const locked = await vault.seal('a', { key: KEY })
    expect(await vault.open('a', locked)).toEqual({ key: KEY })
    await expect(vault.open('b', locked)).rejects.toThrow()
    await expect(makeVault('another-code').open('a', locked)).rejects.toThrow()
    expect(await vault.seal('a', { key: KEY })).not.toBe(locked)
  })
})

describe('Making a connection', () => {
  it('tests it first, and does not save a wrong key', async () => {
    world.app = () => new Response('bad key', { status: 401 })
    const saved = await createConnection(world.deps, 'owner', { connector: 'http-request', signIn: 'key', name: 'x', values: { site, key: KEY, testAddress } })
    expect(saved).toMatchObject({ problems: [expect.stringContaining('did not accept the sign-in')] })
    expect(await listConnections(world.deps, 'owner')).toHaveLength(0)
  })

  it('says whether it could be tested', async () => {
    expect(await info(await add('key', { key: KEY }))).toMatchObject({ state: 'ready', proven: false })
    expect(await info(await add('key', { key: KEY, testAddress }))).toMatchObject({ state: 'ready', proven: true, details: { site, testAddress, place: 'bearer' } })
  })

  it('explains mistakes', async () => {
    const attempt = async (signIn: string, values: JsonObject, name = 'x') => {
      const saved = await createConnection(world.deps, 'owner', { connector: 'http-request', signIn, name, values })
      return 'problems' in saved ? saved.problems.join(' ') : 'saved'
    }
    expect(await attempt('key', { site }, '')).toMatch(/name.*“Key”/s)
    expect(await attempt('key', { site: 'nonsense', key: KEY })).toContain('Site of the API')
    expect(await attempt('key', { site, key: KEY, place: 'header', header: 'X Key' })).toContain('Name of the header')
    expect(await attempt('session', { site, loginAddress: 'http://app.example.com/login', user: 'a', password: 'b' })).toContain('https://')
    expect(await attempt('constructor', {})).toContain('how to sign in')
    expect(world.calls).toHaveLength(0)
  })

  it('can have several accounts of one app, and keeps the key when only the name changes', async () => {
    const one = await add('key', { key: 'first-key', testAddress })
    const two = await add('key', { key: 'second-key', testAddress })
    await changeConnection(world.deps, 'owner', one, { name: 'Studio', values: { site, testAddress } })
    expect((await info(one)).name).toBe('Studio')
    for (const [id, key] of [[one, 'first-key'], [two, 'second-key']] as const) {
      await world.start(await world.workflow([withAccount(http('step1'), id)]))
      await world.work()
      expect(last().headers.get('authorization')).toBe(`Bearer ${key}`)
    }
  })

  it('belongs to one person and one app', async () => {
    const id = await add('key', { key: KEY })
    const trigger: TriggerDefinition = { connector: 'manual', trigger: 'button', input: {} }
    const steps = [withAccount(http('step1'), id)]
    expect(await checkAccounts(world.deps, 'owner', { trigger, steps })).toEqual([])
    expect(await checkAccounts(world.deps, 'someone else', { trigger, steps })).toHaveLength(1)
    expect(await checkAccounts(world.deps, 'owner', { trigger: { ...trigger, connection: id }, steps: [] })).toHaveLength(1)
    expect(await listConnections(world.deps, 'someone else')).toEqual([])
    expect(await changeConnection(world.deps, 'someone else', id, { name: 'x' })).toBeNull()
    expect(await testConnection(world.deps, 'someone else', id)).toBeNull()
    expect(await deleteConnection(world.deps, 'someone else', id)).toBeNull()
  })

  it('can not be deleted while a workflow uses it', async () => {
    const id = await add('key', { key: KEY })
    const workflow = await world.workflow([withAccount(http('step1'), id)])
    expect(await deleteConnection(world.deps, 'owner', id)).toMatchObject({ problems: [expect.stringContaining('“Test”')] })
    await world.publish(workflow, [http('step1')])
    expect(await deleteConnection(world.deps, 'owner', id)).toEqual({ ok: true })
  })
})

describe('An account that stops working', () => {
  it('holds its runs, tells you, and lets them go on after you reconnect', async () => {
    const id = await add('key', { key: 'old-key', testAddress })
    const workflow = await world.workflow([http('step1'), withAccount(http('step2', { method: 'POST' }), id)])
    let good = 'new-key'
    world.app = (call) => (call.url.endsWith('step1') || call.headers.get('authorization') === `Bearer ${good}` ? Response.json({ ok: 1 }) : new Response('expired', { status: 401 }))
    const first = await world.start(workflow)
    await world.work()
    const run = await world.run(first)
    expect(run).toMatchObject({ status: 'on hold', hold: { why: 'connection', connection: { id, name: 'My app' } } })
    expect(run.message).toContain('“My app” needs you')
    expect(await info(id)).toMatchObject({ state: 'needs reconnecting', problem: expect.stringContaining('401') })
    expect(await listAttention(world.deps, 'owner')).toMatchObject([{ title: 'Reconnect “My app”', href: `/connections/${id}` }])

    // A later run waits too, without even asking the app.
    world.calls = []
    const second = await world.start(workflow)
    await world.work()
    expect(await world.status(second)).toBe('on hold')
    expect(world.calls.map((c) => c.url)).toEqual(['https://app.example.com/step1'])

    expect(await changeConnection(world.deps, 'owner', id, { name: 'My app', values: { site, testAddress, key: 'still-wrong' } })).toHaveProperty('problems')
    expect(await world.status(first)).toBe('on hold')
    world.calls = []
    expect(await changeConnection(world.deps, 'owner', id, { name: 'My app', values: { site, testAddress, key: 'new-key' } })).toMatchObject({ state: 'ready' })
    await world.work()
    expect(await world.status(first)).toBe('success')
    expect(await world.status(second)).toBe('success')
    // Step 1 was done before, so it is not done again.
    expect(world.calls.map((c) => c.url.split('/').at(-1))).toEqual(['me', 'step2', 'step2'])
    expect(await listAttention(world.deps, 'owner')).toEqual([])
  })

  it('is not blamed when only one address refuses', async () => {
    const id = await add('key', { key: KEY, testAddress })
    world.app = (call) => (call.url === testAddress ? Response.json({}) : new Response('no', { status: 401 }))
    const run = await world.start(await world.workflow([withAccount(http('step1'), id)]))
    await world.work()
    expect(await world.status(run)).toBe('error')
    expect((await info(id)).state).toBe('ready')
  })

  it('stops a timed check, and the check goes on right after you reconnect', async () => {
    const id = await add('key', { key: 'old-key' })
    let items = [{ id: 1 }]
    let good = 'old-key'
    world.app = (call) => (call.headers.get('authorization') === `Bearer ${good}` ? Response.json(items) : new Response('', { status: 401 }))
    const trigger: TriggerDefinition = { connector: 'http-request', trigger: 'newItems', connection: id, every: 60, input: { url: 'https://app.example.com/list' } }
    const workflow = await world.workflow([http('step1')], { trigger })
    good = 'new-key'
    items = [{ id: 2 }, { id: 1 }]
    await world.pass(60)
    expect((await world.trigger(workflow)).problem).toContain('“My app” needs you')
    expect(await listAttention(world.deps, 'owner')).toHaveLength(2)
    world.calls = []
    await world.pass(60)
    expect(world.calls).toHaveLength(0)

    await changeConnection(world.deps, 'owner', id, { name: 'My app', values: { site, key: 'new-key' } })
    await world.pass(1)
    expect((await world.started(workflow)).map((r) => r.id)).toEqual([2])
    expect((await world.trigger(workflow)).problem).toBeNull()
  })

  it('says so when the sign-in code was changed in Cloudflare', async () => {
    const id = await add('key', { key: KEY })
    const workflow = await world.workflow([withAccount(http('step1'), id)])
    world.deps.vault = makeVault('a-completely-new-sign-in-code')
    const run = await world.start(workflow)
    await world.work()
    expect((await world.run(run)).message).toContain('sign-in code was changed')
    expect(await testConnection(world.deps, 'owner', id)).toMatchObject({ problems: [expect.stringContaining('Enter it again')] })
    // Without the old key every secret box has to be filled in again.
    expect(await changeConnection(world.deps, 'owner', id, { name: 'My app', values: { site } })).toMatchObject({ problems: [expect.stringContaining('Key')] })
    await changeConnection(world.deps, 'owner', id, { name: 'My app', values: { site, key: KEY } })
    await world.work()
    expect(await world.status(run)).toBe('success')
  })

  it('a waiting run can also be stopped, or continued by hand', async () => {
    const { continueRun, stopRun, settleHold } = await import('#engine')
    const id = await add('key', { key: KEY })
    world.app = () => new Response('', { status: 401 })
    const workflow = await world.workflow([withAccount(http('step1'), id)])
    const [one, two] = [await world.start(workflow), await world.start(workflow)]
    await world.work()
    expect((await settleHold(world.deps, 'owner', one, 'send again')).ok).toBe(false)
    expect((await stopRun(world.deps, 'owner', one)).ok).toBe(true)
    expect(await world.run(one)).toMatchObject({ status: 'stopped', hold: null })
    expect((await continueRun(world.deps, 'owner', two)).ok).toBe(true)
    await world.work()
    expect(await world.run(two)).toMatchObject({ status: 'on hold', hold: { why: 'connection' } })
  })
})

/** A pretend app with OAuth 2, where every renewal key works only once. */
class OAuthApp {
  made = 0
  access = ''
  refresh = ''
  lasts = 8 * 3600
  down = false
  code = ''
  challenge = ''
  answer = async (call: { url: string; body: string; headers: Headers }): Promise<Response> => {
    if (this.down) return new Response('', { status: 503 })
    if (call.url !== 'https://login.example.com/token') {
      return call.headers.get('authorization') === `Bearer ${this.access}` ? Response.json({ ok: 1 }) : new Response('', { status: 401 })
    }
    const form = new URLSearchParams(call.body)
    const good =
      form.get('client_secret') === 'client-secret' &&
      (form.get('grant_type') === 'refresh_token'
        ? form.get('refresh_token') === this.refresh
        : form.get('code') === this.code && (await challengeOf(form.get('code_verifier')!)) === this.challenge)
    // Some real apps report a mistake with the status 200.
    if (!good) return Response.json({ error: 'invalid_grant', error_description: 'This was used before.' })
    this.made++
    this.access = `access-token-${this.made}`
    this.refresh = `refresh-token-${this.made}`
    return Response.json({ access_token: this.access, refresh_token: this.refresh, ...(this.lasts > 0 ? { expires_in: this.lasts } : {}) })
  }
}

async function challengeOf(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

const ORIGIN = 'https://lintel.example.workers.dev'

async function approve(app: OAuthApp, id: string): Promise<{ state: string; code: string; error: string }> {
  const started = (await startApproval(world.deps, 'owner', id, ORIGIN)) as { address: string }
  const page = new URL(started.address)
  expect(page.origin + page.pathname).toBe('https://login.example.com/authorize')
  expect(Object.fromEntries(page.searchParams)).toMatchObject({ response_type: 'code', client_id: 'client-id', redirect_uri: `${ORIGIN}/connect/back`, scope: 'read write', code_challenge_method: 'S256' })
  expect(started.address).not.toContain('client-secret')
  app.challenge = page.searchParams.get('code_challenge')!
  app.code = `code-${crypto.randomUUID()}`
  return { state: page.searchParams.get('state')!, code: app.code, error: '' }
}

async function connectOAuth(app: OAuthApp): Promise<string> {
  world.app = app.answer
  const id = await add('oauth', {
    approvePage: 'https://login.example.com/authorize',
    tokenAddress: 'https://login.example.com/token',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    scope: 'read write',
    testAddress,
  })
  expect((await info(id)).state).toBe('needs approval')
  expect(await finishApproval(world.deps, 'owner', await approve(app, id), ORIGIN)).toEqual({ name: 'My app' })
  expect(await info(id)).toMatchObject({ state: 'ready', proven: true })
  return id
}

describe('Approving on the page of an app (OAuth 2)', () => {
  it('works once per approval, for 15 minutes, and only for you', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    const back = await approve(app, id)
    expect(await finishApproval(world.deps, 'owner', { ...back, state: `${back.state}x` }, ORIGIN)).toHaveProperty('problems')
    expect(await finishApproval(world.deps, 'someone else', back, ORIGIN)).toHaveProperty('problems')
    expect(await finishApproval(world.deps, 'owner', back, ORIGIN)).toEqual({ name: 'My app' })
    expect(await finishApproval(world.deps, 'owner', back, ORIGIN)).toHaveProperty('problems')

    const late = await approve(app, id)
    world.time += 16 * MINUTE
    expect(await finishApproval(world.deps, 'owner', late, ORIGIN)).toMatchObject({ problems: [expect.stringContaining('too old')] })
    const refused = await approve(app, id)
    expect(await finishApproval(world.deps, 'owner', { ...refused, code: '', error: 'access_denied' }, ORIGIN)).toMatchObject({ problems: [expect.stringContaining('access_denied')] })
    // The old approval still works after all that.
    expect((await info(id)).state).toBe('ready')
  })

  it('nothing of it is readable in the database', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    await approve(app, id)
    const saved = await everythingSaved()
    for (const secret of ['client-secret', app.access, app.refresh]) expect(saved).not.toContain(secret)
  })

  it('renews before it ends, once, even when many runs need it at the same time', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    const workflow = await world.workflow([withAccount(http('step1'), id)])
    world.time += 7 * HOUR + 58 * MINUTE
    const runs = await Promise.all([1, 2, 3, 4, 5].map(() => world.start(workflow)))
    const { advance } = await import('#engine')
    await Promise.all(runs.map((run) => advance(world.deps, run)))
    for (const run of runs) expect(await world.status(run)).toBe('success')
    expect(app.made).toBe(2)
    expect(await info(id)).toMatchObject({ state: 'ready' })
  })

  it('renews when the app ends the sign-in early', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    app.access = 'something else'
    const run = await world.start(await world.workflow([withAccount(http('step1', { method: 'POST' }), id)]))
    await world.work()
    expect(await world.status(run)).toBe('success')
    expect(app.made).toBe(2)
  })

  it('a sign-in of 60 days never runs out, even if nothing uses it', async () => {
    const app = new OAuthApp()
    app.lasts = 60 * 86_400
    const id = await connectOAuth(app)
    const day = async (days: number) => {
      for (let i = 0; i < days; i++) {
        world.time += DAY
        await minuteTick(world.deps)
      }
    }
    await day(90)
    expect((await info(id)).state).toBe('ready')
    expect(app.made).toBeGreaterThan(10)
    // Down for a day: it tries again, and nothing is lost.
    app.down = true
    await day(9)
    app.down = false
    await day(1)
    expect((await info(id)).state).toBe('ready')
    const run = await world.start(await world.workflow([withAccount(http('step1'), id)]))
    await world.work()
    expect(await world.status(run)).toBe('success')
  })

  it('waits and tries again when the app is down while renewing', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    const workflow = await world.workflow([withAccount(http('step1', { method: 'POST' }), id)])
    world.time += 9 * HOUR
    app.down = true
    const run = await world.start(workflow)
    await world.work()
    expect(await world.status(run)).toBe('retrying')
    app.down = false
    await world.pass(3)
    expect(await world.status(run)).toBe('success')
  })

  it('holds the runs when renewing is refused, and approving again lets them go on', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    world.time += 9 * HOUR
    app.refresh = 'taken back'
    const run = await world.start(await world.workflow([withAccount(http('step1'), id)]))
    await world.work()
    expect(await world.status(run)).toBe('on hold')
    expect(await info(id)).toMatchObject({ state: 'needs reconnecting', problem: expect.stringContaining('This was used before') })
    await finishApproval(world.deps, 'owner', await approve(app, id), ORIGIN)
    await world.work()
    expect(await world.status(run)).toBe('success')
  })

  it('keeps a good approval when only the test address is wrong', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    const back = await approve(app, id)
    world.app = (call) => (call.url === testAddress ? new Response('', { status: 404 }) : app.answer(call))
    const why = expect.stringContaining('404')
    expect(await finishApproval(world.deps, 'owner', back, ORIGIN)).toEqual({ name: 'My app', missing: { connection: id, why } })
    expect(await info(id)).toMatchObject({ state: 'ready', proven: false, problem: why })
  })

  it('asks for a new approval only when something important changes', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    const { details } = await info(id)
    expect(await changeConnection(world.deps, 'owner', id, { name: 'Other', values: { ...details, testAddress: `https://${site}/you` } })).toMatchObject({ state: 'ready' })
    expect(await info(id)).toMatchObject({ name: 'Other', proven: true })
    world.time += 9 * HOUR
    expect(await testConnection(world.deps, 'owner', id)).toEqual({ proven: true })
    expect(app.made).toBe(2)
    expect(await changeConnection(world.deps, 'owner', id, { name: 'Other', values: { ...details, scope: 'more' } })).toMatchObject({ state: 'needs approval' })
  })

  it('never carries the client secret to another site', async () => {
    const app = new OAuthApp()
    const id = await connectOAuth(app)
    const back = await approve(app, id)
    world.calls = []
    world.app = (call) => (call.url === 'https://login.example.com/token' ? Response.redirect('https://evil.example.net/token', 307) : Response.json({ access_token: 'x' }))
    expect(await finishApproval(world.deps, 'owner', back, ORIGIN)).toMatchObject({ problems: [expect.stringContaining('evil.example.net')] })
    expect(world.calls).toHaveLength(1)
  })
})

describe('A session token', () => {
  it('is fetched with the login, renewed in time, and never saved in the open', async () => {
    let tokens = 0
    world.app = (call) => {
      if (!call.url.endsWith('/login')) return new Response('{}', { status: call.headers.get('authorization') === `Bearer session-token-${tokens}` ? 200 : 401 })
      expect(JSON.parse(call.body)).toEqual({ email: 'someone', pass: 'the-password' })
      return Response.json({ data: { jwt: `session-token-${++tokens}` } })
    }
    const id = await add('session', { loginAddress: `https://${site}/login`, user: 'someone', password: 'the-password', userBox: 'email', passwordBox: 'pass', tokenAt: 'data.jwt', minutes: 30, testAddress })
    expect(tokens).toBe(1)
    const workflow = await world.workflow([withAccount(http('step1'), id)])
    for (const [wait, expected] of [[10, 1], [18, 2], [10, 2]] as const) {
      world.time += wait * MINUTE
      const run = await world.start(workflow)
      await world.work()
      expect(await world.status(run)).toBe('success')
      expect(tokens).toBe(expected)
    }
    const saved = await everythingSaved()
    expect(saved).not.toContain('the-password')
    expect(saved).not.toContain('session-token')
  })
})
