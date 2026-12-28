import { SELF } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { OWNER, readLimit, SHARE, startRun, type Limit } from '#engine'
import type { People, StepDefinition, TriggerDefinition, Usage } from '#shared'
import { controls } from '../../apps/api/acts.ts'
import { api } from '../../apps/api/api.ts'
import { listAttention, watchClock } from '../../apps/api/attention.ts'
import { addHelper, useHelper } from '../../apps/api/helpers/list.ts'
import { CHANGING } from '../../apps/api/helpers/tools/change.ts'
import { LOOKING } from '../../apps/api/helpers/tools/look.ts'
import { changePerson, invite, inviteBack, join, leave, listPeople, MOST_PEOPLE, removePerson, renewCode, takeBack, whoseCode } from '../../apps/api/people.ts'
import { changeSettings, readUsage } from '../../apps/api/settings.ts'
import { createWorkflow, switchWorkflow } from '../../apps/api/workflows.ts'
import { CODE, http, MINUTE, World } from '../helpers.ts'

const ORIGIN = 'https://lintel.example.workers.dev'
const DAY = 24 * 60 * MINUTE
/** Everything of the owner has this word in its name. */
const MARK = 'Quartz'

async function call(cookie: string, method: string, path: string, body?: unknown) {
  const response = await SELF.fetch(ORIGIN + path, {
    method,
    headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
    ...(body === undefined || method === 'GET' ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, text, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '', body: (text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null) as any }
}

const signIn = async (code: string) => (await call('', 'POST', '/api/sign-in', { code })).cookie
const tokenOf = (link: string) => link.split('#')[1]!

/** Somebody who was invited by the owner and came in, all through the real addresses. */
async function newcomer(name: string) {
  const { body } = await call(await signIn(CODE), 'POST', '/api/people/invitations', { name })
  const joined = await call('', 'POST', '/api/join', { token: tokenOf(body.link) })
  return { cookie: joined.cookie, code: joined.body.code as string, id: joined.cookie.split('=')[1]!.split('.')[0]! }
}

const BY_HAND: TriggerDefinition = { connector: 'manual', trigger: 'button', input: {} }
/** A step that needs no internet, for runs that go through the real queue. */
const COUNT: StepDefinition = { key: 'step1', connector: 'storage', action: 'count', input: { name: 'hooks', by: 1 } }
const HOOK: TriggerDefinition = { connector: 'webhook', trigger: 'received', input: {} }

let world: World
beforeEach(async () => {
  world = await World.create()
})

/** The same, but with the clock of the test. */
async function friend(name = 'Asha', allowance?: number) {
  const made = await invite(world.deps, ORIGIN, { name, ...(allowance === undefined ? {} : { allowance }) })
  const { userId, code } = (await join(world.deps, tokenOf((made as { link: string }).link)))!
  return { id: userId, code }
}

async function workflowOf(id: string, steps: StepDefinition[], { on = true, trigger = BY_HAND, name = 'Theirs' } = {}) {
  const made = await createWorkflow(world.deps, id, name, { trigger, steps }, { publish: true })
  if (on) await switchWorkflow(world.deps, id, made, true)
  return made
}

const statusOf = (run: string) => env.DB.prepare('SELECT status FROM runs WHERE id = ?').bind(run).first<string>('status')

describe('An invitation', () => {
  it('lets one person in, with an account of their own', async () => {
    const owner = await signIn(CODE)
    const made = await call(owner, 'POST', '/api/people/invitations', { name: '  Asha \n Rao ' })
    expect(made.body.link).toMatch(/^https:\/\/lintel\.example\.workers\.dev\/join#[\w-]{43}$/)
    const token = tokenOf(made.body.link)
    expect((await call('', 'POST', '/api/invitation', { token })).body).toEqual({ name: 'Asha Rao', isBack: false })

    const joined = await call('', 'POST', '/api/join', { token })
    expect(joined.body.code).toMatch(/^([0-9a-hjkmnp-tv-z]{4}-){7}[0-9a-hjkmnp-tv-z]{4}$/)
    expect((await call(joined.cookie, 'GET', '/api/session')).body).toEqual({ signInCode: 'ready', signedIn: true, person: { name: 'Asha Rao', isOwner: false } })
    expect((await call(joined.cookie, 'GET', '/api/workflows')).body).toEqual([])
    expect((await call(owner, 'GET', '/api/session')).body).toEqual({ signInCode: 'ready', signedIn: true, person: { name: 'Owner', isOwner: true } })

    const { people, invitations } = (await call(owner, 'GET', '/api/people')).body as People
    expect(people).toMatchObject([{ name: 'Asha Rao', allowance: SHARE.actions, used: 0, switchedOn: 0, pausedAt: null, seenAt: expect.any(Number) }])
    expect(invitations).toEqual([])
    // The owner hears about it, in case that somebody else had the link.
    expect(await env.DB.prepare(`SELECT title FROM alerts WHERE owner_id = 'owner' AND sent_at IS NULL`).first('title')).toBe('Asha Rao joined Lintel')
    expect((await call(owner, 'GET', '/api/log')).body.map((entry: { what: string }) => entry.what)).toEqual(['“Asha Rao” joined', 'invited “Asha Rao”', 'signed in'])
  })

  it('works only once, also when two people tap at the same moment', async () => {
    const { link } = (await invite(world.deps, ORIGIN, { name: 'Asha' })) as { link: string }
    const came = await Promise.all(Array.from({ length: 5 }, () => join(world.deps, tokenOf(link))))
    expect(came.filter((one) => one !== null)).toHaveLength(1)
    expect((await listPeople(world.deps)).people).toHaveLength(1)
    expect((await call('', 'POST', '/api/join', { token: tokenOf(link) })).status).toBe(404)
  })

  it('is worth nothing when it is too old, taken back or made up', async () => {
    const old = (await invite(world.deps, ORIGIN, { name: 'Asha' })) as { link: string }
    world.time += 7 * DAY
    expect(await join(world.deps, tokenOf(old.link))).toBeNull()
    const second = (await invite(world.deps, ORIGIN, { name: 'Ben' })) as { link: string }
    const { invitations } = await listPeople(world.deps)
    expect(invitations.map(({ name }) => name)).toEqual(['Ben'])
    expect(await takeBack(world.deps, invitations[0]!.id)).toBe(true)
    for (const token of [tokenOf(second.link), 'x'.repeat(43), '', 12, null, { a: 1 }, '%'.repeat(43)]) {
      expect(await join(world.deps, token)).toBeNull()
      const answers = [await call('', 'POST', '/api/invitation', { token }), await call('', 'POST', '/api/join', { token })]
      expect(answers.map((answer) => [answer.status, answer.cookie])).toEqual([[404, ''], [404, '']])
    }
    expect((await listPeople(world.deps)).people).toEqual([])
  })

  it('needs a name and a sensible number, and there is room for only some people', async () => {
    for (const body of [null, {}, { name: ' ' }, { name: 5 }, { name: 'Asha', allowance: 0 }, { name: 'Asha', allowance: 1.5 }, { name: 'Asha', allowance: 'many' }]) {
      expect(await invite(world.deps, ORIGIN, body)).toHaveProperty('problems')
    }
    for (let i = 0; i < MOST_PEOPLE; i++) expect(await invite(world.deps, ORIGIN, { name: `Person ${i}` })).toHaveProperty('link')
    expect(await invite(world.deps, ORIGIN, { name: 'One more' })).toEqual({ problems: [expect.stringContaining(`room for ${MOST_PEOPLE} people`)] })
    // Links that ended make room again.
    world.time += 8 * DAY
    expect(await invite(world.deps, ORIGIN, { name: 'One more' })).toHaveProperty('link')
  })

  it('stores neither the link nor the code, only fingerprints', async () => {
    const { link } = (await invite(world.deps, ORIGIN, { name: 'Asha' })) as { link: string }
    const open = JSON.stringify((await env.DB.prepare('SELECT * FROM invitations').all()).results)
    expect(open).not.toContain(tokenOf(link))
    const { code } = (await join(world.deps, tokenOf(link)))!
    const all = JSON.stringify([(await env.DB.prepare('SELECT * FROM users').all()).results, (await env.DB.prepare('SELECT * FROM audit_log').all()).results, (await env.DB.prepare('SELECT * FROM alerts').all()).results])
    for (const secret of [code, code.replaceAll('-', '')]) expect(all).not.toContain(secret)
  })
})

describe('The sign-in code of somebody who was invited', () => {
  it('opens only their own account, also when it is typed by hand', async () => {
    const asha = await newcomer('Asha')
    const ben = await newcomer('Ben')
    for (const typed of [asha.code, asha.code.toUpperCase(), ` ${asha.code.replaceAll('-', ' ')}\n`, asha.code.replaceAll('-', '').replaceAll('0', 'O').replaceAll('1', 'l')]) {
      const cookie = await signIn(typed)
      expect((await call(cookie, 'GET', '/api/session')).body.person).toEqual({ name: 'Asha', isOwner: false })
    }
    expect((await call(await signIn(ben.code), 'GET', '/api/session')).body.person.name).toBe('Ben')
    expect((await call(await signIn(CODE), 'GET', '/api/session')).body.person).toEqual({ name: 'Owner', isOwner: true })
    for (const wrong of [asha.code.slice(1), `${asha.code}0`, asha.id, '-', 'x'.repeat(5000), asha.code.replace(/^./, (sign) => (sign === '2' ? '3' : '2'))]) {
      expect((await call('', 'POST', '/api/sign-in', { code: wrong })).status, wrong.slice(0, 50)).toBe(401)
    }
  })

  it('can be replaced, and then the old one and every other device are out', async () => {
    const asha = await newcomer('Asha')
    const phone = await signIn(asha.code)
    const renewed = await call(asha.cookie, 'POST', '/api/account/code')
    expect((await call('', 'POST', '/api/sign-in', { code: asha.code })).status).toBe(401)
    expect((await call(phone, 'GET', '/api/workflows')).status).toBe(401)
    expect((await call(renewed.cookie, 'GET', '/api/workflows')).status).toBe(200)
    expect((await call(await signIn(renewed.body.code), 'GET', '/api/session')).body.person.name).toBe('Asha')
  })

  it('that was lost comes back with a new link, and everything is still there', async () => {
    const asha = await newcomer('Asha')
    const owner = await signIn(CODE)
    expect((await call(asha.cookie, 'POST', '/api/folders', { name: 'Work' })).status).toBe(201)
    await addHelper(world.deps, asha.id, { id: 'h', name: 'Claude', client: 'https://claude.ai/x', mayChange: true })
    const first = tokenOf((await call(owner, 'POST', `/api/people/${asha.id}/link`)).body.link)
    const token = tokenOf((await call(owner, 'POST', `/api/people/${asha.id}/link`)).body.link)
    expect((await call('', 'POST', '/api/join', { token: first })).status).toBe(404)
    // Until it is used, nothing has changed.
    expect((await call(asha.cookie, 'GET', '/api/workflows')).status).toBe(200)
    expect((await call('', 'POST', '/api/invitation', { token })).body).toEqual({ name: 'Asha', isBack: true })
    const back = await call('', 'POST', '/api/join', { token })
    expect((await call(back.cookie, 'GET', '/api/folders')).body).toMatchObject([{ name: 'Work' }])
    expect((await call('', 'POST', '/api/sign-in', { code: asha.code })).status).toBe(401)
    expect((await call(asha.cookie, 'GET', '/api/workflows')).status).toBe(401)
    expect((await call(await signIn(back.body.code), 'GET', '/api/session')).body.person.name).toBe('Asha')
    expect(await useHelper(world.deps, 'h')).toBeNull()
    expect((await listPeople(world.deps)).people).toHaveLength(1)
  })

  it('is not there for the owner, whose code is in Cloudflare', async () => {
    const owner = await signIn(CODE)
    expect((await call(owner, 'POST', '/api/account/code')).status).toBe(404)
    expect((await call(owner, 'DELETE', '/api/account')).status).toBe(404)
    for (const [method, path] of [['POST', '/link'], ['PATCH', ''], ['DELETE', '']] as const) expect((await call(owner, method, `/api/people/owner${path}`, { paused: true, allowance: 1 })).status).toBe(404)
    expect([await renewCode(world.deps, OWNER), await inviteBack(world.deps, ORIGIN, OWNER), await changePerson(world.deps, OWNER, { paused: true }), await removePerson(world.deps, OWNER), await leave(world.deps, OWNER)]).toEqual([null, null, null, false, false])
    expect((await call(owner, 'GET', '/api/workflows')).status).toBe(200)
  })
})

/** One of everything, all with the mark in its name. */
async function furnish() {
  const owner = await signIn(CODE)
  const made = (path: string, body: object) => call(owner, 'POST', path, body).then((answer) => (expect(answer.status, `${path} ${answer.text}`).toBeLessThan(300), answer.body.id as string))
  const connection = await made('/api/connections', { connector: 'http-request', signIn: 'key', name: `${MARK} shop`, values: { site: 'api.example.com', key: `${MARK}-secret-key`, place: 'bearer' } })
  const folder = await made('/api/folders', { name: `${MARK} folder` })
  const workflow = await made('/api/workflows', { name: `${MARK} workflow`, definition: { trigger: HOOK, steps: [http('step1', { url: `https://api.example.com/${MARK}` }), { key: 'step2', connector: 'storage', action: 'remember', input: { name: `${MARK} note`, value: '1' } }] } })
  const callable = await made('/api/workflows', { name: `${MARK} callable`, definition: { trigger: { connector: 'another-workflow', trigger: 'called', input: {} }, steps: [http('step1')] } })
  await call(owner, 'PATCH', `/api/workflows/${workflow}`, { folderId: folder })
  const at = Date.now()
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, hold, message, created_at) VALUES ('owners-run', 'owner', ?, 1, 'a', '{"body":"${MARK}"}', 'on hold', 'decision', '${MARK}', ?)`).bind(workflow, at),
    env.DB.prepare(`INSERT INTO run_steps (run_id, position, step_key, connector, action, status, round, output, started_at) VALUES ('owners-run', 0, 'step1', 'approval', 'ask', 'on hold', '', '{"text":"${MARK}","pictures":[],"most":null}', ?)`).bind(at),
    env.DB.prepare(`INSERT INTO devices (id, owner_id, name, secrets, created_at) VALUES ('owners-phone', 'owner', '${MARK} phone', 'x', 0)`),
    env.DB.prepare(`INSERT INTO storage (workflow_id, name, value, updated_at) VALUES (?, '${MARK} note', '1', 0)`).bind(workflow),
    env.DB.prepare(`INSERT INTO usage (owner_id, month, workflow_id, actions) VALUES ('owner', '2026-12', ?, 7)`).bind(workflow),
    env.DB.prepare(`INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES ('owner', '${MARK} was here', NULL, 5)`),
  ])
  await addHelper({ ...world.deps, now: Date.now }, 'owner', { id: 'owners-helper', name: `${MARK} helper`, client: 'https://claude.ai/x', mayChange: true })
  return { owner, connection, folder, workflow, callable, run: 'owners-run' }
}

/** Everything that belongs to the owner, as it is in the database. */
async function ownersThings(): Promise<string> {
  const mine = `SELECT id FROM workflows WHERE owner_id = 'owner'`
  const tables = [
    ...['workflows', 'runs', 'connections', 'folders', 'devices', 'helpers', 'usage', 'ai_use', 'audit_log', 'alerts'].map((table) => `SELECT * FROM ${table} WHERE owner_id = 'owner'`),
    ...['workflow_versions', 'trigger_state', 'examples', 'storage'].map((table) => `SELECT * FROM ${table} WHERE workflow_id IN (${mine})`),
    `SELECT * FROM run_steps WHERE run_id IN (SELECT id FROM runs WHERE owner_id = 'owner')`,
    `SELECT * FROM users WHERE id = 'owner'`,
    'SELECT * FROM invitations',
  ]
  return JSON.stringify((await env.DB.batch(tables.map((sql) => env.DB.prepare(sql)))).map((table) => table.results), null, 1)
}

describe('Two people in one Lintel', () => {
  it('no address of Lintel gives one of them anything of the other', async () => {
    const things = await furnish()
    const ben = await newcomer('Ben')
    const asha = await newcomer('Asha')
    await call(things.owner, 'POST', '/api/people/invitations', { name: `${MARK} guest` })
    const invitation = (await env.DB.prepare('SELECT id FROM invitations').first<string>('id'))!
    // What somebody could send who has seen all of these ids.
    const stolen = {
      name: 'Taken', revision: 1, on: true, start: true, step: 'step1', mayChange: true, paused: true, allowance: 1, once: 'x', text: 'Taken', folderId: things.folder,
      definition: { trigger: HOOK, steps: [http('step1')] }, data: { body: 'Taken' }, values: { site: 'api.example.com', key: 'Taken', place: 'bearer' }, connector: 'http-request', signIn: 'key',
    }
    const ids: Record<string, string> = { workflows: things.workflow, folders: things.folder, connections: things.connection, helpers: 'owners-helper', devices: 'owners-phone', runs: things.run, invitations: invitation, people: ben.id }
    /** These are about the person who asks, and change only that. */
    const own = ['POST /api/sign-in', 'POST /api/sign-out', 'POST /api/sign-out-everywhere', 'POST /api/account/code', 'DELETE /api/account', 'POST /api/join', 'POST /api/invitation']
    const before = await ownersThings()

    let tried = 0
    const routes = [...new Set(api.routes.filter((route) => route.method !== 'ALL').map((route) => `${route.method} ${route.path}`))].filter((route) => !own.includes(route))
    for (const route of routes) {
      const [method, pattern] = route.split(' ') as [string, string]
      const place = pattern.split('/').findLast((part, i, all) => all[i + 1] === ':id') ?? ''
      const paths = (pattern.includes(':control') ? Object.keys(controls) : ['']).map((control) => pattern.replace(':id', ids[place] ?? '').replace(':version', '1').replace(':control', control))
      for (const path of paths) {
        const answer = await call(asha.cookie, method, path, stolen)
        expect(answer.text, `${method} ${path}`).not.toContain(MARK)
        expect(answer.status, `${method} ${path}`).toBeLessThan(500)
        if (pattern.startsWith('/api/people')) expect(answer.status, `${method} ${path}`).toBe(404)
        // Nobody can find out that there is something with this id.
        if (pattern.includes(':id')) {
          const nothing = await call(asha.cookie, method, path.replace(ids[place]!, 'made-up'), stolen)
          expect([answer.status, answer.text], `${method} ${path}`).toEqual([nothing.status, nothing.text])
        }
        tried++
      }
    }
    expect(tried).toBeGreaterThan(50)
    expect(await ownersThings()).toBe(before)
    // The third person was not touched either, although Asha asked to pause and remove them.
    expect((await call(ben.cookie, 'GET', '/api/workflows')).body).toEqual([])
    // And the owner sees nothing of theirs.
    const theirs = await call(asha.cookie, 'POST', '/api/workflows', { name: 'Asha only', definition: { trigger: HOOK, steps: [http('step1')] } })
    expect((await call(things.owner, 'GET', `/api/workflows/${theirs.body.id}`)).status).toBe(404)
    expect((await call(things.owner, 'GET', '/api/workflows')).text).not.toContain('Asha only')
  })

  it('nobody can use the account, the folder or the workflow of somebody else inside of their own workflow', async () => {
    const things = await furnish()
    const asha = await newcomer('Asha')
    const own = (await call(asha.cookie, 'POST', '/api/workflows', { name: 'Own', definition: { trigger: HOOK, steps: [http('step1')] } })).body.id
    await call(asha.cookie, 'PATCH', `/api/workflows/${own}`, { folderId: things.folder })
    expect((await call(asha.cookie, 'GET', `/api/workflows/${own}`)).body.folderId).toBeNull()
    expect((await call(asha.cookie, 'PATCH', '/api/settings', { mail: things.connection })).status).toBe(422)

    const withAccount = { ...http('step1', { url: 'https://api.example.com/x' }), connection: things.connection }
    const withWorkflow = { key: 'step1', connector: 'another-workflow', action: 'use', input: { workflow: things.callable, give: {} } }
    for (const step of [withAccount, withWorkflow]) {
      const definition = { trigger: HOOK, steps: [step] }
      expect((await call(asha.cookie, 'POST', '/api/workflows', { name: 'Theft', definition })).status).toBe(422)
      const draft = (await call(asha.cookie, 'POST', '/api/workflows', { name: 'Theft', draft: true, definition })).body.id
      expect((await call(asha.cookie, 'POST', `/api/workflows/${draft}/publish`, { revision: 1 })).status).toBe(422)
      const tested = await call(asha.cookie, 'POST', `/api/workflows/${draft}/test`, { revision: 1, step: 'step1', really: true, once: 'x' })
      expect(tested.text).not.toContain(MARK)
      // Even if it got into the database in some way, the engine looks whose it is.
      const forced = await createWorkflow(world.deps, asha.id, 'Forced', definition as any, { publish: true })
      await switchWorkflow(world.deps, asha.id, forced, true)
      const run = await world.start(forced)
      await world.work()
      expect(world.calls, step.connector).toEqual([])
      expect(await statusOf(run)).not.toBe('success')
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM runs WHERE workflow_id = ?').bind(things.callable).first('n')).toBe(0)
    }
  })

  it('an AI app works only in the account of the person who let it in', async () => {
    const things = await furnish()
    const asha = await newcomer('Asha')
    const room = { deps: { ...world.deps, now: Date.now, by: 'Claude' }, ownerId: asha.id, origin: ORIGIN, finish: () => {} }
    const given = { id: things.workflow, run: things.run, revision: 1, version: 1, name: 'Taken', on: true, start: true, answer: 'yes', step: 'step1', really: true, once: 'x', trigger: { app: 'webhook', event: 'received' }, steps: [], folder: `${MARK} folder`, set: {}, workflow: things.workflow, connection: things.connection }
    const before = await ownersThings()
    let tried = 0
    for (const tool of [...LOOKING, ...CHANGING]) {
      const answer = await tool.run(room, given as any).then((value) => JSON.stringify(value), (error) => String(error))
      expect(answer, tool.name).not.toContain(MARK)
      tried++
    }
    expect(tried).toBeGreaterThan(20)
    expect(await ownersThings()).toBe(before)
  })
})

describe('Pausing somebody', () => {
  it('keeps them out and stops everything of theirs, and nothing of anybody else', async () => {
    const asha = await friend()
    const theirs = await workflowOf(asha.id, [http('step1'), http('step2')])
    const mine = await world.workflow([http('mine')])
    const run = await world.start(theirs)
    await addHelper(world.deps, asha.id, { id: 'h', name: 'Claude', client: 'https://claude.ai/x', mayChange: true })
    expect(await useHelper(world.deps, 'h')).not.toBeNull()

    expect(await changePerson(world.deps, asha.id, { paused: true })).toEqual({ ok: true })
    expect((await call('', 'POST', '/api/sign-in', { code: asha.code })).body).toEqual({ message: 'Your account is paused. Ask the person who invited you.' })
    expect(await useHelper(world.deps, 'h')).toBeNull()
    await world.work()
    await world.pass(30)
    expect(world.calls).toEqual([])
    expect(await startRun(world.deps, { workflowId: theirs, key: 'new', data: {} })).toBeNull()
    expect(await inviteBack(world.deps, ORIGIN, asha.id)).toBeNull()
    await world.start(mine)
    await world.work()
    expect(world.calls.map((one) => one.url)).toEqual(['https://app.example.com/mine'])

    await changePerson(world.deps, asha.id, { paused: false })
    await world.pass(3)
    expect(await statusOf(run)).toBe('success')
    expect(world.calls.filter((one) => /step[12]$/.test(one.url))).toHaveLength(2)
    expect(await useHelper(world.deps, 'h')).not.toBeNull()
  })

  it('ends their sessions at once, and closes their web addresses', async () => {
    const asha = await newcomer('Asha')
    const owner = await signIn(CODE)
    const { id } = (await call(asha.cookie, 'POST', '/api/workflows', { name: 'Hook', definition: { trigger: HOOK, steps: [COUNT] } })).body
    await call(asha.cookie, 'POST', `/api/workflows/${id}/switch`, { on: true })
    const { webhookUrl } = (await call(asha.cookie, 'GET', `/api/workflows/${id}`)).body
    const knock = () => SELF.fetch(webhookUrl, { method: 'POST', body: '{}' }).then((answer) => answer.status)
    expect(await knock()).toBe(200)
    await call(owner, 'PATCH', `/api/people/${asha.id}`, { paused: true })
    expect([await knock(), (await call(asha.cookie, 'GET', '/api/workflows')).status, (await call(asha.cookie, 'GET', '/api/session')).body.signedIn]).toEqual([409, 401, false])
    await call(owner, 'PATCH', `/api/people/${asha.id}`, { paused: false })
    expect([await knock(), (await call(asha.cookie, 'GET', '/api/workflows')).status]).toEqual([200, 200])
  })

  it('new things from the time of the pause do not all start when it ends', async () => {
    const asha = await friend()
    const feed = (count: number) => `<rss version="2.0"><channel><title>News</title>${Array.from({ length: count }, (_, i) => `<item><title>Item ${i}</title><guid>g${i}</guid><link>https://news.example.com/${i}</link></item>`).join('')}</channel></rss>`
    let items = 1
    world.app = (one) => (one.url.includes('news') ? new Response(feed(items), { headers: { 'content-type': 'application/rss+xml' } }) : Response.json({}))
    await workflowOf(asha.id, [http('step1')], { trigger: { connector: 'rss', trigger: 'newItem', every: 5, input: { url: 'https://news.example.com/feed' } } })
    const posted = () => world.calls.filter((one) => one.url.endsWith('step1')).length
    items = 2
    await world.pass(6)
    expect(posted()).toBe(1)
    await changePerson(world.deps, asha.id, { paused: true })
    items = 5
    const looks = world.calls.length
    await world.pass(20)
    expect(world.calls).toHaveLength(looks)
    await changePerson(world.deps, asha.id, { paused: false })
    await world.pass(12)
    expect(posted()).toBe(1)
    items = 6
    await world.pass(6)
    expect(posted()).toBe(2)
  })
})

describe('Removing somebody', () => {
  it('deletes everything of theirs and nothing else', async () => {
    const things = await furnish()
    const asha = await newcomer('Asha')
    const at = Date.now()
    const { id } = (await call(asha.cookie, 'POST', '/api/workflows', { name: 'Hook', definition: { trigger: HOOK, steps: [COUNT] } })).body
    const connection = (await call(asha.cookie, 'POST', '/api/connections', { connector: 'http-request', signIn: 'key', name: 'Shop', values: { site: 'api.example.com', key: 'a-secret-key', place: 'bearer' } })).body.id
    await call(asha.cookie, 'POST', '/api/folders', { name: 'Work' })
    await call(things.owner, 'POST', `/api/people/${asha.id}/link`)
    await env.DB.batch(
      [
        `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, created_at) VALUES ('ashas-run', '${asha.id}', '${id}', 1, 'a', '{}', 'success', ${at})`,
        `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, round, started_at) VALUES ('ashas-run', 0, 'step1', 'http-request', 'send', 'success', '', ${at})`,
        `INSERT INTO usage VALUES ('${asha.id}', '2026-12', '${id}', 3)`,
        `INSERT INTO ai_use VALUES ('${asha.id}', '2026-12-28', 3)`,
        `INSERT INTO step_use VALUES ('${asha.id}', '2026-12-28', 3)`,
        `INSERT INTO devices (id, owner_id, name, secrets, created_at) VALUES ('ashas-phone', '${asha.id}', 'Phone', 'x', 0)`,
        `INSERT INTO alerts (owner_id, key, title, detail, href, is_over, told_at) VALUES ('${asha.id}', 'k', 't', 'd', '/', 1, 0)`,
        `UPDATE users SET alert_connection = '${connection}' WHERE id = '${asha.id}'`,
      ].map((sql) => env.DB.prepare(sql)),
    )
    await addHelper(world.deps, asha.id, { id: 'h', name: 'Claude', client: 'https://claude.ai/x', mayChange: true })
    const counts = async () => {
      const { results } = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`).all<{ name: string }>()
      const rows = await env.DB.batch<{ n: number }>(results.map(({ name }) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${name}`)))
      return Object.fromEntries(results.map(({ name }, i) => [name, rows[i]!.results[0]!.n]))
    }
    const mine = await ownersThings()
    expect((await call(things.owner, 'DELETE', `/api/people/${asha.id}`)).status).toBe(200)
    expect((await call(things.owner, 'DELETE', `/api/people/${asha.id}`)).status).toBe(404)
    expect(JSON.stringify(await Promise.all(['users', 'workflows', 'runs', 'connections', 'audit_log', 'usage', 'ai_use', 'step_use', 'devices', 'alerts', 'helpers', 'folders', 'invitations'].map(async (table) => (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results)))).not.toContain(asha.id)
    expect(await counts()).toMatchObject({ users: 1, runs: 1, run_steps: 1, connections: 1, folders: 1, devices: 1, helpers: 1, invitations: 0, step_use: 0, workflows: 2, workflow_versions: 2, trigger_state: 2 })
    // Only the list of what happened got longer.
    const withoutLog = (all: string) => JSON.parse(all).filter((_: unknown, i: number) => i !== 8 && i !== 16)
    expect(withoutLog(await ownersThings())).toEqual(withoutLog(mine))
    expect([(await call(asha.cookie, 'GET', '/api/workflows')).status, (await call('', 'POST', '/api/sign-in', { code: asha.code })).status]).toEqual([401, 401])
  })

  it('people can also delete their own account', async () => {
    const asha = await newcomer('Asha')
    expect((await call(asha.cookie, 'DELETE', '/api/account')).status).toBe(200)
    expect((await call(asha.cookie, 'GET', '/api/session')).body).toEqual({ signInCode: 'ready', signedIn: false, person: null })
    expect((await call('', 'POST', '/api/sign-in', { code: asha.code })).status).toBe(401)
    expect((await listPeople(world.deps)).people).toEqual([])
    expect((await call(await signIn(CODE), 'GET', '/api/log')).body.map((entry: { what: string }) => entry.what)).toContain('“Asha” deleted their account')
  })
})

describe('What an invited person can use', () => {
  it('actions: up to what the owner gives, and their own limit can only be smaller', async () => {
    const asha = await friend('Asha', 2)
    const limit = async () => (await readLimit(world.deps, asha.id).first<Limit>())!.most
    expect(await limit()).toBe(2)
    expect(await changeSettings(world.deps, asha.id, { monthLimit: 3 })).toEqual([expect.stringContaining('Your part is 2 actions a month')])
    expect(await changeSettings(world.deps, asha.id, { monthLimit: 1 })).toEqual([])
    expect(await limit()).toBe(1)
    await changeSettings(world.deps, asha.id, { monthLimit: null })
    expect(await limit()).toBe(2)

    const id = await workflowOf(asha.id, [http('step1')])
    const runs = [await world.start(id), await world.start(id), await world.start(id)]
    await world.work()
    expect(world.calls).toHaveLength(2)
    expect(await statusOf(runs[2]!)).toBe('on hold')
    expect(await env.DB.prepare('SELECT message FROM runs WHERE id = ?').bind(runs[2]!).first('message')).toContain('Your part of 2 actions a month is used up')
    expect(await listAttention(world.deps, asha.id)).toMatchObject([{ key: 'limit', detail: expect.stringContaining('The person who invited you can give you more.') }])
    await world.pass(3)
    expect(world.calls).toHaveLength(2)
    await changePerson(world.deps, asha.id, { allowance: 5 })
    await world.pass(3)
    expect(await statusOf(runs[2]!)).toBe('success')
    expect((await listPeople(world.deps)).people).toMatchObject([{ allowance: 5, used: 3, switchedOn: 1 }])
    // Nobody tells the owner how much they may do.
    expect((await readLimit(world.deps, OWNER).first<Limit>())!.most).toBeNull()
  })

  it(`at most ${SHARE.switchedOn} workflows that are switched on`, async () => {
    const asha = await friend()
    const ids: string[] = []
    for (let i = 0; i < SHARE.switchedOn; i++) ids.push(await workflowOf(asha.id, [http('step1')]))
    const more = await workflowOf(asha.id, [http('step1')], { on: false })
    await expect(switchWorkflow(world.deps, asha.id, more, true)).rejects.toThrow('that is the most')
    await switchWorkflow(world.deps, asha.id, ids[0]!, false)
    expect(await switchWorkflow(world.deps, asha.id, more, true)).toBe(true)
    for (let i = 0; i <= SHARE.switchedOn; i++) await world.workflow([http('step1')])
  })

  it('AI: a part of each day for one, a part for all of them together, and the rest for the owner', async () => {
    const [asha, ben, eve] = [await friend('Asha'), await friend('Ben'), await friend('Eve')]
    const text: StepDefinition = { key: 'step1', connector: 'ai-text', action: 'write', input: { task: 'Say hello', text: 'Hi', answers: [{ name: 'text', what: 'The text' }] } }
    const spend = (id: string, neurons: number) => env.DB.prepare('INSERT INTO ai_use VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET neurons = excluded.neurons').bind(id, new Date(world.time).toISOString().slice(0, 10), neurons).run()
    const ask = async (id: string) => {
      const before = world.asked.length
      const run = await world.start(await workflowOf(id, [text]))
      await world.work()
      return { asked: world.asked.length > before, run }
    }
    expect((await ask(asha.id)).asked).toBe(true)
    await spend(asha.id, SHARE.ai)
    const waits = await ask(asha.id)
    expect([waits.asked, await statusOf(waits.run)]).toEqual([false, 'retrying'])
    expect((await ask(ben.id)).asked).toBe(true)
    // Three people used up what is there for all of them.
    await spend(ben.id, 1_990)
    await spend(eve.id, 2_010)
    expect((await ask(ben.id)).asked).toBe(false)
    expect((await ask(OWNER)).asked).toBe(true)
    expect((await readUsage(world.deps, asha.id)).ai).toMatchObject({ used: SHARE.ai, free: SHARE.ai })
    expect((await readUsage(world.deps, OWNER)).ai.used).toBeGreaterThan(6_000)
    world.time = Date.parse('2027-01-11T00:00:00Z')
    await world.pass(5)
    expect(await statusOf(waits.run)).toBe('success')
  })

  it('steps: when their part of the day is used up, they wait for the next one, and the owner does not', async () => {
    const asha = await friend()
    const id = await workflowOf(asha.id, [http('step1'), http('step2')], { trigger: HOOK })
    await env.DB.prepare('INSERT INTO step_use VALUES (?, ?, ?)').bind(asha.id, '2027-01-10', SHARE.steps - 1).run()
    const run = await world.start(id)
    await world.work()
    expect(world.calls.map((one) => one.url.slice(-5))).toEqual(['step1'])
    expect(await env.DB.prepare('SELECT status, message FROM runs WHERE id = ?').bind(run).first()).toEqual({ status: 'delayed', message: expect.stringContaining('no free steps left for you today') })
    await world.pass(10)
    expect(world.calls).toHaveLength(1)
    const mine = await world.start(await world.workflow([http('mine')]))
    await world.work()
    expect(await world.status(mine)).toBe('success')
    world.time = Date.parse('2027-01-11T00:00:00Z')
    await world.pass(5)
    expect(await statusOf(run)).toBe('success')
    expect(world.calls.filter((one) => one.url.endsWith('step1'))).toHaveLength(1)
  })

  it('a web address answers with "too much" then, so that nothing piles up', async () => {
    const asha = await newcomer('Asha')
    const { id } = (await call(asha.cookie, 'POST', '/api/workflows', { name: 'Hook', definition: { trigger: HOOK, steps: [COUNT] } })).body
    await call(asha.cookie, 'POST', `/api/workflows/${id}/switch`, { on: true })
    await env.DB.prepare('INSERT INTO step_use VALUES (?, ?, ?)').bind(asha.id, new Date().toISOString().slice(0, 10), SHARE.steps + 1).run()
    const { webhookUrl } = (await call(asha.cookie, 'GET', `/api/workflows/${id}`)).body
    expect((await SELF.fetch(webhookUrl, { method: 'POST', body: '{}' })).status).toBe(429)
    const usage = (await call(asha.cookie, 'GET', '/api/usage')).body as Usage
    expect(usage).toMatchObject({ limit: SHARE.actions, allowance: SHARE.actions, queue: { used: SHARE.steps, free: SHARE.steps }, room: null })
  })

  it('the workflows of the owner go first when much is due at the same moment', async () => {
    const asha = await friend()
    const ben = await friend('Ben')
    const trigger: TriggerDefinition = { connector: 'rss', trigger: 'newItem', every: 5, input: { url: 'https://news.example.com/theirs' } }
    world.app = () => new Response('<rss version="2.0"><channel><title>News</title></channel></rss>', { headers: { 'content-type': 'application/rss+xml' } })
    for (const { id } of [asha, ben]) for (let i = 0; i < 4; i++) await workflowOf(id, [http('step1')], { trigger })
    await world.workflow([http('step1')], { trigger: { ...trigger, input: { url: 'https://news.example.com/mine' } } })
    world.calls = []
    for (let i = 0; i < 5; i++) {
      world.time += MINUTE
      if (i === 4) break
      await world.tick()
    }
    await world.tick()
    expect(world.calls.map((one) => one.url)).toContain('https://news.example.com/mine')
    expect(world.calls).toHaveLength(3)
  })

  it('messages about Cloudflare and the whole of Lintel are only for the owner', async () => {
    const asha = await friend()
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('clock', ?)`).bind(JSON.stringify({ at: world.time - 60 * MINUTE, broken: { 'the monthly limit': world.time - 60 * MINUTE } })).run()
    expect(await listAttention(world.deps, asha.id)).toEqual([])
    expect(await listAttention(world.deps, OWNER)).toMatchObject([{ key: 'broken:the monthly limit' }])
    expect((await watchClock(world.deps, asha.id))[0]!.detail).not.toContain('Cloudflare')
    expect((await watchClock(world.deps, OWNER))[0]!.detail).toContain('Cloudflare')
  })
})

it('a code that belongs to nobody finds nobody', async () => {
  const asha = await friend()
  expect(await whoseCode(world.deps, asha.code)).toEqual({ id: asha.id, isPaused: false })
  expect([await whoseCode(world.deps, ''), await whoseCode(world.deps, CODE), await whoseCode(world.deps, 'z'.repeat(32)), await whoseCode(world.deps, 'u'.repeat(32))]).toEqual([null, null, null, null])
})
