import { Hono, type Context as ContextOf } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { StepError } from '#connector-kit'
import { connectors } from '#connectors'
import { decideHeld, findTrigger, getPicture, keepExample, listen, loadChoices, previewTrigger, readExamples, readOwnHost, OWNER, ShareUsedUp, type EngineDeps } from '#engine'
import type { ConnectorInfo, Json, JsonObject, SessionInfo } from '#shared'
import { controls, readOnce, runNow, tryStep } from './acts.ts'
import { audit, readLog } from './audit.ts'
import { listAttention, watchClock } from './attention.ts'
import { changeConnection, checkAccounts, createConnection, deleteConnection, finishApproval, listConnections, returnAddress, startApproval, testConnection } from './connections.ts'
import { makeDeps } from './deps.ts'
import { describeDraft } from './drafts.ts'
import { createFolder, deleteFolder, listFolders, renameFolder } from './folders.ts'
import { changeHelper, listHelpers, removeHelper } from './helpers/list.ts'
import { allow, askAbout, DOOR, sayNo } from './helpers/sign-in.ts'
import { getRound, getRun, listRuns } from './history.ts'
import { changePerson, invite, inviteBack, join, leave, listPeople, noteVisit, readInvitation, removePerson, renewCode, takeBack, whoseCode } from './people.ts'
import { addDevice, changeSettings, readSettings, readUsage, removeDevice, signOutEverywhere, testAlerts } from './settings.ts'
import { forget, listRemembered } from './storage.ts'
import { clearedCookie, codeState, isRightCode, readSession, sessionCookie, whoIs } from './session.ts'
import {
  checkDefinition,
  checkTrigger,
  createWorkflow,
  deleteWorkflow,
  describeWorkflow,
  dropDraft,
  getWorkflow,
  hideDescribed,
  inWords,
  listCallable,
  listVersions,
  listWorkflows,
  newWebhookAddress,
  openVersion,
  publish,
  readDefinition,
  readName,
  readTrigger,
  saveDraft,
  switchWorkflow,
} from './workflows.ts'

const NOT_FOUND = { message: 'This no longer exists.' }
const CHANGED = { message: 'This workflow was changed somewhere else, for example in another tab. Reload the page to see how it is now.' }

interface Context {
  Bindings: Env
  Variables: { deps: EngineDeps; userId: string }
}

export const api = new Hono<Context>().basePath('/api')

api.use(async (c, next) => {
  await next()
  c.header('cache-control', 'no-store')
  c.header('x-content-type-options', 'nosniff')
})

// A page on another site must never be able to press buttons here.
api.use(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.header('origin') !== new URL(c.req.url).origin) {
    return c.json({ message: 'This request did not come from Lintel.' }, 403)
  }
  return next()
})

api.use(bodyLimit({ maxSize: 300 * 1024, onError: (c) => c.json({ message: 'This is too big to save.' }, 413) }))

api.onError((error, c) => {
  // The person sees only the code. With it, the reason can be found in the logs.
  const code = crypto.randomUUID().slice(0, 8)
  console.error(JSON.stringify({ message: 'Request failed', code, method: c.req.method, path: c.req.path, error: String(error) }))
  return c.json({ message: `Something inside Lintel broke. Try again in a moment. If it happens again, note this code, because the reason can be found with it: ${code}` }, 500)
})

api.notFound((c) => c.json(NOT_FOUND, 404))

// ---- Signing in

api.get('/session', async (c) => {
  const state = codeState(c.env.SIGN_IN_CODE)
  const session = state === 'ready' ? await readSession(c.req.header('cookie'), c.env.SIGN_IN_CODE!, Date.now()) : null
  const deps = session && (await makeDeps(c.env))
  const person = deps && (await whoIs(deps.db, session))
  if (person) await noteVisit(deps, person.id)
  return c.json({ signInCode: state, signedIn: person !== null, person: person && { name: person.name, isOwner: person.id === OWNER } } satisfies SessionInfo)
})

api.post('/sign-in', async (c) => {
  const code = c.env.SIGN_IN_CODE
  if (codeState(code) !== 'ready') return c.json({ message: 'Lintel has no sign-in code yet.' }, 503)
  const body = await readJson(c.req.raw)
  const given = body?.['code']
  const wrong = { message: 'That is not the right code. Copy it again and make sure nothing is missing at the end.' }
  if (typeof given !== 'string') return c.json(wrong, 401)
  const deps = await makeDeps(c.env)
  const isOwner = await isRightCode(given, code!)
  const person = isOwner ? { id: OWNER, isPaused: false } : await whoseCode(deps, given)
  if (person === null) return c.json(wrong, 401)
  // Only somebody with the right code gets to know this.
  if (person.isPaused) return c.json({ message: 'Your account is paused. Ask the person who invited you.' }, 403)
  // The engine needs to know its own address, to refuse calling itself.
  const host = deps.db.prepare(`INSERT INTO settings (key, value) VALUES ('host', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(new URL(c.req.url).host)
  const device = typeof body?.['device'] === 'string' ? body['device'].trim().slice(0, 60) : ''
  await deps.db.batch([...(isOwner ? [host] : []), audit(deps, person.id, device === '' ? 'signed in' : `signed in on “${device}”`, null, deps.now())])
  c.header('set-cookie', await sessionCookie(person.id, code!, Date.now()))
  return c.json({ ok: true })
})

const NO_LONGER_GOOD = { message: 'This link is no longer good. Every link works only once and for 7 days. Ask the person who sent it for a new one.' }

/** Who an invitation is for. The secret comes in the body, because addresses end up in logs. */
api.post('/invitation', async (c) => {
  if (codeState(c.env.SIGN_IN_CODE) !== 'ready') return c.json(NO_LONGER_GOOD, 404)
  const invitation = await readInvitation(await makeDeps(c.env), (await readJson(c.req.raw))?.['token'])
  return invitation ? c.json(invitation) : c.json(NO_LONGER_GOOD, 404)
})

/** Uses the invitation. This is the only time that the new code is shown. */
api.post('/join', async (c) => {
  if (codeState(c.env.SIGN_IN_CODE) !== 'ready') return c.json(NO_LONGER_GOOD, 404)
  const joined = await join(await makeDeps(c.env), (await readJson(c.req.raw))?.['token'])
  if (joined === null) return c.json(NO_LONGER_GOOD, 404)
  c.header('set-cookie', await sessionCookie(joined.userId, c.env.SIGN_IN_CODE!, Date.now()))
  return c.json({ code: joined.code })
})

api.post('/sign-out', (c) => {
  c.header('set-cookie', clearedCookie)
  return c.json({ ok: true })
})

/** What Lintel can work with. It says nothing about anybody, and the public pages show it. */
api.get('/connectors', (c) => {
  const list: ConnectorInfo[] = connectors.map(({ key, name, icon, description, triggers, actions, signIns = {}, facts = null }) => ({
    facts,
    key,
    name,
    icon,
    description,
    triggers: Object.entries(triggers).map(([k, t]) => ({ key: k, name: t.name, description: t.description, kind: t.kind, connection: t.connection ?? null, fields: t.fields, sample: t.sample, gives: t.gives ?? null })),
    actions: Object.entries(actions).map(([k, a]) => ({ key: k, name: a.name, description: a.description, connection: a.connection ?? null, fields: a.fields, sample: a.sample, gives: a.gives ?? null, holds: a.holds ?? null, asks: a.asks ?? null })),
    signIns: Object.entries(signIns).map(([k, s]) => ({ key: k, name: s.name, description: s.description, fields: s.fields, how: s.how ?? [], trouble: s.trouble ?? [], needsApproval: s.approval !== undefined })),
  }))
  return c.json(list)
})

// ---- Everything below needs a sign-in

api.use(async (c, next) => {
  const code = c.env.SIGN_IN_CODE
  const session = codeState(code) === 'ready' ? await readSession(c.req.header('cookie'), code!, Date.now()) : null
  if (session === null) return c.json({ message: 'Sign in first.' }, 401)
  const deps = await makeDeps(c.env)
  if ((await whoIs(deps.db, session)) === null) return c.json({ message: 'Sign in first.' }, 401)
  c.set('userId', session.userId)
  c.set('deps', deps)
  return next()
})

api.get('/workflows', async (c) => c.json(await listWorkflows(c.var.deps, c.var.userId)))

/** Those that another workflow can use as a step. */
api.get('/callable', async (c) => c.json(await listCallable(c.var.deps, c.var.userId)))

/** A finished workflow is published right away. With `draft`, it may be unfinished, and nothing can start it yet. */
api.post('/workflows', async (c) => {
  const { deps, userId } = c.var
  const body = await readJson(c.req.raw)
  const name = readName(body?.['name'])
  const definition = readDefinition(body?.['definition'])
  if (definition === null) return refuse(c, ['This is not a workflow that Lintel can read.'])
  const publish = body?.['draft'] !== true
  const problems = [...(name === '' ? ['Give the workflow a name.'] : []), ...(publish ? inWords(await checkDefinition(deps, userId, null, definition), definition) : [])]
  if (problems.length > 0) return refuse(c, problems)
  return c.json({ id: await createWorkflow(deps, userId, name, definition, { publish }) }, 201)
})

/** The same, from a description in your own words. It is always a draft. */
api.post('/drafts', async (c) => answerFor(c, await describeDraft(c.var.deps, c.var.userId, await readJson(c.req.raw))))

api.delete('/workflows/:id/described', async (c) => ((await hideDescribed(c.var.deps, c.var.userId, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)))

api.get('/workflows/:id', async (c) => {
  const workflow = await getWorkflow(c.var.deps, c.var.userId, c.req.param('id'), new URL(c.req.url).origin)
  return workflow ? c.json(workflow) : c.json(NOT_FOUND, 404)
})

/** The name, the folder and the star. They work right away. */
api.patch('/workflows/:id', async (c) => {
  const body = (await readJson(c.req.raw)) ?? {}
  const name = body['name'] === undefined ? undefined : readName(body['name'])
  if (name === '') return refuse(c, ['Give the workflow a name.'])
  const folderId = body['folderId'] === undefined ? undefined : typeof body['folderId'] === 'string' ? body['folderId'] : null
  const isFavorite = typeof body['isFavorite'] === 'boolean' ? body['isFavorite'] : undefined
  const done = await describeWorkflow(c.var.deps, c.var.userId, c.req.param('id'), { ...(name === undefined ? {} : { name }), ...(folderId === undefined ? {} : { folderId }), ...(isFavorite === undefined ? {} : { isFavorite }) })
  return done ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)
})

// ---- Changing a workflow. What runs stays as it is until you publish.

api.put('/workflows/:id/draft', async (c) => {
  const { deps, userId } = c.var
  const body = await readJson(c.req.raw)
  const definition = readDefinition(body?.['definition'])
  if (definition === null) return refuse(c, ['This is not a workflow that Lintel can read.'])
  const saved = await saveDraft(deps, userId, c.req.param('id'), Number(body?.['revision']), definition)
  if (saved === null) return c.json(CHANGED, 409)
  return c.json({ ...saved, problems: await checkDefinition(deps, userId, c.req.param('id'), definition) })
})

api.post('/workflows/:id/drop-draft', async (c) => {
  const revision = Number((await readJson(c.req.raw))?.['revision'])
  return (await dropDraft(c.var.deps, c.var.userId, c.req.param('id'), revision)) ? c.json({ ok: true }) : c.json(CHANGED, 409)
})

api.post('/workflows/:id/publish', async (c) => {
  const revision = Number((await readJson(c.req.raw))?.['revision'])
  const done = await publish(c.var.deps, c.var.userId, c.req.param('id'), revision)
  if (done === null) return c.json(CHANGED, 409)
  return 'problems' in done ? refuse(c, done.problems) : c.json(done)
})

api.get('/workflows/:id/versions', async (c) => c.json(await listVersions(c.var.deps, c.var.userId, c.req.param('id'))))

api.post('/workflows/:id/versions/:version/open', async (c) => {
  const revision = Number((await readJson(c.req.raw))?.['revision'])
  const done = await openVersion(c.var.deps, c.var.userId, c.req.param('id'), revision, Number(c.req.param('version')))
  return done ? c.json({ ok: true }) : c.json(CHANGED, 409)
})

// ---- Trying out one step

/** Real data to pick from, where there is any. */
api.get('/workflows/:id/examples', async (c) => {
  const workflow = await getWorkflow(c.var.deps, c.var.userId, c.req.param('id'), '')
  return workflow ? c.json(await readExamples(c.var.deps, workflow.id, (workflow.draft ?? workflow.live)!)) : c.json(NOT_FOUND, 404)
})

/** What you typed or picked, as if the workflow had started with it. */
api.put('/workflows/:id/example', async (c) => {
  const { deps, userId } = c.var
  const workflow = await getWorkflow(deps, userId, c.req.param('id'), '')
  const data = (await readJson(c.req.raw))?.['data'] as Json | undefined
  if (!workflow) return c.json(NOT_FOUND, 404)
  const { trigger } = (workflow.draft ?? workflow.live)!
  if (data === undefined || !findTrigger(connectors, trigger.connector, trigger.trigger)) return refuse(c, ['Choose what starts the workflow first.'])
  await keepExample(deps, workflow.id, 'trigger', trigger.connector, trigger.trigger, data)
  return c.json({ ok: true })
})

api.post('/workflows/:id/listen', async (c) => {
  const workflow = await getWorkflow(c.var.deps, c.var.userId, c.req.param('id'), '')
  if (!workflow) return c.json(NOT_FOUND, 404)
  await listen(c.var.deps, workflow.id)
  return c.json({ ok: true })
})

api.post('/workflows/:id/test', async (c) => {
  const { deps, userId } = c.var
  const body = await readJson(c.req.raw)
  const workflow = await getWorkflow(deps, userId, c.req.param('id'), '')
  if (!workflow) return c.json(NOT_FOUND, 404)
  // What you said yes to has to be exactly what is tested.
  if (workflow.revision !== Number(body?.['revision'])) return c.json(CHANGED, 409)
  const work = tryStep(deps, userId, workflow, String(body?.['step']), readOnce(body?.['yes']) ?? null)
  // If the phone goes to sleep now, the test is still done to the end.
  c.executionCtx.waitUntil(work.catch(() => {}))
  return answerFor(c, await work)
})

// ---- What a workflow remembers

api.get('/workflows/:id/storage', async (c) => c.json(await listRemembered(c.var.deps, c.var.userId, c.req.param('id'))))

api.post('/workflows/:id/storage/forget', async (c) => {
  const name = String((await readJson(c.req.raw))?.['name'] ?? '')
  return (await forget(c.var.deps, c.var.userId, c.req.param('id'), name)) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)
})

// ---- Folders

api.get('/folders', async (c) => c.json(await listFolders(c.var.deps, c.var.userId)))

api.post('/folders', async (c) => {
  const name = readName((await readJson(c.req.raw))?.['name'])
  return name === '' ? refuse(c, ['Give the folder a name.']) : c.json({ id: await createFolder(c.var.deps, c.var.userId, name) }, 201)
})

api.patch('/folders/:id', async (c) => {
  const name = readName((await readJson(c.req.raw))?.['name'])
  if (name === '') return refuse(c, ['Give the folder a name.'])
  return (await renameFolder(c.var.deps, c.var.userId, c.req.param('id'), name)) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)
})

api.delete('/folders/:id', async (c) => ((await deleteFolder(c.var.deps, c.var.userId, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)))

// ---- A published workflow

api.post('/workflows/:id/switch', async (c) => {
  const on = (await readJson(c.req.raw))?.['on'] === true
  try {
    return (await switchWorkflow(c.var.deps, c.var.userId, c.req.param('id'), on)) ? c.json({ on }) : c.json(NOT_FOUND, 404)
  } catch (error) {
    if (error instanceof ShareUsedUp) return refuse(c, [error.message])
    if (error instanceof StepError) return refuse(c, [`It stays off, because Lintel could not look. ${error.message}`])
    throw error
  }
})

/** Shows what a trigger would do, without starting or saving anything. */
api.post('/triggers/preview', async (c) => {
  const trigger = readTrigger((await readJson(c.req.raw))?.['trigger'])
  const problems = [...checkTrigger(trigger), ...(await checkAccounts(c.var.deps, c.var.userId, { trigger, steps: [] }))]
  if (problems.length > 0) return refuse(c, problems.map((problem) => problem.text))
  try {
    const preview = await previewTrigger(c.var.deps, c.var.userId, trigger)
    return preview ? c.json(preview) : c.json(NOT_FOUND, 404)
  } catch (error) {
    if (error instanceof StepError) return refuse(c, [error.message])
    throw error
  }
})

/** The choices of a dropdown that depend on your account, such as your channels. */
api.post('/choices', async (c) => {
  const body = (await readJson(c.req.raw)) ?? {}
  const word = (key: string) => String(body[key] ?? '')
  const input = typeof body['input'] === 'object' && body['input'] !== null ? (body['input'] as JsonObject) : {}
  try {
    const kind = body['kind'] === 'trigger' ? 'trigger' : 'action'
    const choices = await loadChoices(c.var.deps, c.var.userId, { connector: word('connector'), kind, part: word('part'), field: word('field'), connection: word('connection'), input })
    return choices ? c.json(choices) : c.json(NOT_FOUND, 404)
  } catch (error) {
    if (error instanceof StepError) return refuse(c, [error.message])
    throw error
  }
})

/** Shows a picture from another site. The browser is only allowed to load pictures from Lintel. */
api.get('/picture', async (c) => {
  try {
    const picture = await getPicture({ fetch: c.var.deps.fetch, ownHost: await readOwnHost(c.var.deps.db) }, c.req.query('url') ?? '')
    if (picture) return picture
  } catch (error) {
    if (!(error instanceof StepError)) throw error
  }
  return c.json({ message: 'This picture can not be shown any more.' }, 404)
})

/** Start or skip the runs that wait because too many items came at once. */
api.post('/workflows/:id/held', async (c) => {
  const start = (await readJson(c.req.raw))?.['start'] === true
  return c.json({ count: await decideHeld(c.var.deps, c.var.userId, c.req.param('id'), start) })
})

api.post('/workflows/:id/new-address', async (c) =>
  (await newWebhookAddress(c.var.deps, c.var.userId, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404),
)

api.delete('/workflows/:id', async (c) => {
  const gone = await deleteWorkflow(c.var.deps, c.var.userId, c.req.param('id'))
  if (typeof gone === 'object') return refuse(c, gone.problems)
  return gone ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)
})

/** Run now. Works while the workflow is off, so you can test before switching it on. */
api.post('/workflows/:id/run', async (c) => {
  const { deps, userId } = c.var
  const workflow = await getWorkflow(deps, userId, c.req.param('id'), '')
  if (!workflow) return c.json(NOT_FOUND, 404)
  if (workflow.live === null) return refuse(c, ['Publish the workflow first.'])
  const body = (await readJson(c.req.raw)) ?? {}
  const runId = await runNow(deps, workflow, (body['data'] ?? undefined) as Json | undefined, readOnce(body['once']))
  return runId ? c.json({ runId }) : c.json(NOT_FOUND, 404)
})

// ---- Connections

api.get('/attention', async (c) => c.json([...(await watchClock(c.var.deps, c.var.userId)), ...(await listAttention(c.var.deps, c.var.userId))]))

api.get('/connections', async (c) => c.json({ connections: await listConnections(c.var.deps, c.var.userId), returnAddress: returnAddress(new URL(c.req.url).origin) }))

api.post('/connections', async (c) => {
  const saved = await createConnection(c.var.deps, c.var.userId, await readJson(c.req.raw))
  return 'problems' in saved ? refuse(c, saved.problems) : c.json(saved, 201)
})

api.post('/connections/finish', async (c) => {
  const body = await readJson(c.req.raw)
  const back = { state: String(body?.['state'] ?? ''), code: String(body?.['code'] ?? ''), error: String(body?.['error'] ?? '') }
  const done = await finishApproval(c.var.deps, c.var.userId, back, new URL(c.req.url).origin)
  return 'problems' in done ? refuse(c, done.problems) : c.json(done)
})

api.put('/connections/:id', async (c) => answerFor(c, await changeConnection(c.var.deps, c.var.userId, c.req.param('id'), await readJson(c.req.raw))))

api.post('/connections/:id/test', async (c) => answerFor(c, await testConnection(c.var.deps, c.var.userId, c.req.param('id'))))

api.post('/connections/:id/approve', async (c) => answerFor(c, await startApproval(c.var.deps, c.var.userId, c.req.param('id'), new URL(c.req.url).origin)))

api.delete('/connections/:id', async (c) => answerFor(c, await deleteConnection(c.var.deps, c.var.userId, c.req.param('id'))))

// ---- AI apps that work in Lintel for you, such as Claude or a code agent

api.get('/helpers', async (c) => c.json({ helpers: await listHelpers(c.var.deps, c.var.userId), address: new URL(c.req.url).origin + DOOR }))

/** Who asks to be let in. `search` is what stands in the address of the page after the question mark. */
api.post('/helpers/ask', async (c) => answerFor(c, await askAbout(c.env, new URL(c.req.url).origin, (await readJson(c.req.raw))?.['search'])))

api.post('/helpers/allow', async (c) => {
  const body = await readJson(c.req.raw)
  return answerFor(c, await allow(c.env, new URL(c.req.url).origin, c.var.userId, body?.['search'], body?.['mayChange'] === true))
})

api.post('/helpers/refuse', async (c) => answerFor(c, await sayNo(c.env, new URL(c.req.url).origin, (await readJson(c.req.raw))?.['search'])))

api.patch('/helpers/:id', async (c) => {
  const mayChange = (await readJson(c.req.raw))?.['mayChange'] === true
  return (await changeHelper(c.var.deps, c.var.userId, c.req.param('id'), mayChange)) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)
})

api.delete('/helpers/:id', async (c) => ((await removeHelper(c.var.deps, c.var.userId, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)))

// ---- Other people. For everybody but the owner, there is nothing here.

api.use('/people/*', async (c, next) => (c.var.userId === OWNER ? next() : c.json(NOT_FOUND, 404)))

api.get('/people', async (c) => c.json(await listPeople(c.var.deps)))

api.post('/people/invitations', async (c) => answerFor(c, await invite(c.var.deps, new URL(c.req.url).origin, await readJson(c.req.raw))))

api.delete('/people/invitations/:id', async (c) => ((await takeBack(c.var.deps, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)))

api.post('/people/:id/link', async (c) => {
  const made = await inviteBack(c.var.deps, new URL(c.req.url).origin, c.req.param('id'))
  return made ? c.json(made) : c.json(NOT_FOUND, 404)
})

api.patch('/people/:id', async (c) => {
  const changed = await changePerson(c.var.deps, c.req.param('id'), await readJson(c.req.raw))
  return changed ? answerFor(c, changed) : c.json(NOT_FOUND, 404)
})

api.delete('/people/:id', async (c) => ((await removePerson(c.var.deps, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)))

/** A new sign-in code for yourself. This device stays signed in. */
api.post('/account/code', async (c) => {
  const renewed = await renewCode(c.var.deps, c.var.userId)
  if (renewed === null) return c.json(NOT_FOUND, 404)
  c.header('set-cookie', await sessionCookie(c.var.userId, c.env.SIGN_IN_CODE!, renewed.began))
  return c.json({ code: renewed.code })
})

api.delete('/account', async (c) => {
  if (!(await leave(c.var.deps, c.var.userId))) return c.json(NOT_FOUND, 404)
  c.header('set-cookie', clearedCookie)
  return c.json({ ok: true })
})

// ---- Settings and usage

api.get('/usage', async (c) => c.json(await readUsage(c.var.deps, c.var.userId)))

api.get('/settings', async (c) => c.json(await readSettings(c.var.deps, c.var.userId)))

api.patch('/settings', async (c) => {
  const problems = await changeSettings(c.var.deps, c.var.userId, await readJson(c.req.raw))
  return problems.length > 0 ? refuse(c, problems) : c.json({ ok: true })
})

api.get('/log', async (c) => c.json(await readLog(c.var.deps.db, c.var.userId)))

api.post('/sign-out-everywhere', async (c) => {
  await signOutEverywhere(c.var.deps, c.var.userId)
  c.header('set-cookie', clearedCookie)
  return c.json({ ok: true })
})

api.post('/devices', async (c) => {
  try {
    return answerFor(c, await addDevice(c.var.deps, c.var.userId, await readJson(c.req.raw)))
  } catch (error) {
    if (error instanceof StepError) return refuse(c, [error.message])
    throw error
  }
})

api.delete('/devices/:id', async (c) => ((await removeDevice(c.var.deps, c.var.userId, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404)))

api.post('/alerts/test', async (c) => answerFor(c, await testAlerts(c.var.deps, c.var.userId)))

// ---- History

api.get('/runs', async (c) =>
  c.json(
    await listRuns(c.var.deps, c.var.userId, {
      workflowId: c.req.query('workflow'),
      status: c.req.query('status'),
      before: c.req.query('before'),
      words: c.req.query('words'),
    }),
  ),
)

api.get('/runs/:id', async (c) => {
  const run = await getRun(c.var.deps, c.var.userId, c.req.param('id'))
  return run ? c.json(run) : c.json(NOT_FOUND, 404)
})

/** What happened in one round of a loop. */
api.get('/runs/:id/round', async (c) => {
  const steps = await getRound(c.var.deps, c.var.userId, c.req.param('id'), c.req.query('round') ?? '')
  return steps ? c.json(steps) : c.json(NOT_FOUND, 404)
})

api.post('/runs/:id/:control', async (c) => {
  const name = c.req.param('control')
  const control = Object.hasOwn(controls, name) ? controls[name] : undefined
  if (!control) return c.json(NOT_FOUND, 404)
  const result = await control(c.var.deps, c.var.userId, c.req.param('id'), await readJson(c.req.raw))
  return result.ok ? c.json({ runId: result.runId }) : c.json({ message: result.why }, 409)
})

type Here = ContextOf<Context>

function refuse(c: Here, problems: string[]) {
  return c.json({ message: problems.join(' '), problems }, 422)
}

function answerFor(c: Here, result: object | { problems: string[] } | null) {
  if (result === null) return c.json(NOT_FOUND, 404)
  return 'problems' in result ? refuse(c, result.problems) : c.json(result)
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json()
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
