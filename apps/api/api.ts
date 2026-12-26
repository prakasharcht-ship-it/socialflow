import { Hono, type Context as ContextOf } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { StepError } from '#connector-kit'
import { connectors } from '#connectors'
import {
  continueRun,
  dataForNow,
  decide,
  decideHeld,
  getPicture,
  loadChoices,
  previewTrigger,
  readAiUse,
  readOwnHost,
  repeatWholeRun,
  settleHold,
  startRun,
  stopRun,
  type ControlResult,
  type EngineDeps,
} from '#engine'
import type { ConnectorInfo, Json, JsonObject } from '#shared'
import { listAttention } from './attention.ts'
import { changeConnection, checkAccounts, createConnection, deleteConnection, finishApproval, listConnections, returnAddress, startApproval, testConnection } from './connections.ts'
import { makeDeps } from './deps.ts'
import { getRun, listRuns } from './history.ts'
import { clearedCookie, codeState, isRightCode, readSession, sessionCookie } from './session.ts'
import { createWorkflow, deleteWorkflow, getWorkflow, listWorkflows, newWebhookAddress, readDraft, readTrigger, saveWorkflow, switchWorkflow } from './workflows.ts'

const OWNER = 'owner'
const NOT_FOUND = { message: 'This no longer exists.' }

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
  console.error(JSON.stringify({ message: 'Request failed', path: c.req.path, error: String(error) }))
  return c.json({ message: 'Something inside Lintel broke. Try again in a moment.' }, 500)
})

api.notFound((c) => c.json(NOT_FOUND, 404))

// ---- Signing in

api.get('/session', async (c) => {
  const state = codeState(c.env.SIGN_IN_CODE)
  const userId = state === 'ready' ? await readSession(c.req.header('cookie'), c.env.SIGN_IN_CODE!, Date.now()) : null
  return c.json({ signInCode: state, signedIn: userId !== null })
})

api.post('/sign-in', async (c) => {
  const code = c.env.SIGN_IN_CODE
  if (codeState(code) !== 'ready') return c.json({ message: 'Lintel has no sign-in code yet.' }, 503)
  const given = (await readJson(c.req.raw))?.['code']
  if (typeof given !== 'string' || !(await isRightCode(given, code!))) {
    return c.json({ message: 'That is not the right code. Copy it again and make sure nothing is missing at the end.' }, 401)
  }
  const deps = await makeDeps(c.env)
  // The engine needs to know its own address, to refuse calling itself.
  await deps.db
    .prepare(`INSERT INTO settings (key, value) VALUES ('host', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
    .bind(new URL(c.req.url).host)
    .run()
  c.header('set-cookie', await sessionCookie(OWNER, code!, Date.now()))
  return c.json({ ok: true })
})

api.post('/sign-out', (c) => {
  c.header('set-cookie', clearedCookie)
  return c.json({ ok: true })
})

// ---- Everything below needs a sign-in

api.use(async (c, next) => {
  const code = c.env.SIGN_IN_CODE
  const userId = codeState(code) === 'ready' ? await readSession(c.req.header('cookie'), code!, Date.now()) : null
  if (userId === null) return c.json({ message: 'Sign in first.' }, 401)
  c.set('userId', userId)
  c.set('deps', await makeDeps(c.env))
  return next()
})

api.get('/connectors', (c) => {
  const list: ConnectorInfo[] = connectors.map(({ key, name, icon, description, triggers, actions, signIns = {} }) => ({
    key,
    name,
    icon,
    description,
    triggers: Object.entries(triggers).map(([k, t]) => ({ key: k, name: t.name, description: t.description, kind: t.kind, connection: t.connection ?? null, fields: t.fields, sample: t.sample })),
    actions: Object.entries(actions).map(([k, a]) => ({ key: k, name: a.name, description: a.description, connection: a.connection ?? null, fields: a.fields, sample: a.sample })),
    signIns: Object.entries(signIns).map(([k, s]) => ({ key: k, name: s.name, description: s.description, fields: s.fields, how: s.how ?? [], needsApproval: s.approval !== undefined })),
  }))
  return c.json(list)
})

api.get('/workflows', async (c) => c.json(await listWorkflows(c.var.deps, c.var.userId)))

api.post('/workflows', async (c) => {
  const draft = await checkDraft(c, await readJson(c.req.raw))
  if ('problems' in draft) return refuse(c, draft.problems)
  return c.json({ id: await createWorkflow(c.var.deps, c.var.userId, draft) }, 201)
})

api.get('/workflows/:id', async (c) => {
  const workflow = await getWorkflow(c.var.deps, c.var.userId, c.req.param('id'), new URL(c.req.url).origin)
  return workflow ? c.json(workflow) : c.json(NOT_FOUND, 404)
})

api.put('/workflows/:id', async (c) => {
  const body = await readJson(c.req.raw)
  const draft = await checkDraft(c, body)
  if ('problems' in draft) return refuse(c, draft.problems)
  const saved = await saveWorkflow(c.var.deps, c.var.userId, c.req.param('id'), Number(body?.['version']), draft)
  if (saved === null) {
    return c.json({ message: 'This workflow was changed somewhere else, for example in another tab. Reload the page and make your change again.' }, 409)
  }
  return c.json({ version: saved })
})

api.post('/workflows/:id/switch', async (c) => {
  const on = (await readJson(c.req.raw))?.['on'] === true
  try {
    return (await switchWorkflow(c.var.deps, c.var.userId, c.req.param('id'), on)) ? c.json({ on }) : c.json(NOT_FOUND, 404)
  } catch (error) {
    if (error instanceof StepError) return refuse(c, [`It stays off, because Lintel could not look. ${error.message}`])
    throw error
  }
})

/** Shows what a trigger would do, without starting or saving anything. */
api.post('/triggers/preview', async (c) => {
  const trigger = readTrigger((await readJson(c.req.raw))?.['trigger'])
  if ('problems' in trigger) return refuse(c, trigger.problems)
  const problems = await checkAccounts(c.var.deps, c.var.userId, { trigger, steps: [] })
  if (problems.length > 0) return refuse(c, problems)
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
    const choices = await loadChoices(c.var.deps, c.var.userId, { connector: word('connector'), action: word('action'), field: word('field'), connection: word('connection'), input })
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

api.delete('/workflows/:id', async (c) =>
  (await deleteWorkflow(c.var.deps, c.var.userId, c.req.param('id'))) ? c.json({ ok: true }) : c.json(NOT_FOUND, 404),
)

/** Run now. Works while the workflow is off, so you can test before switching it on. */
api.post('/workflows/:id/run', async (c) => {
  const { deps, userId } = c.var
  const workflow = await getWorkflow(deps, userId, c.req.param('id'), '')
  if (!workflow) return c.json(NOT_FOUND, 404)
  const body = (await readJson(c.req.raw)) ?? {}
  const started = await startRun(deps, {
    workflowId: workflow.id,
    key: `manual:${crypto.randomUUID()}`,
    data: (body['data'] ?? dataForNow(deps, workflow.definition.trigger) ?? { body: {} }) as Json,
    evenIfOff: true,
  })
  return started ? c.json({ runId: started.runId }) : c.json(NOT_FOUND, 404)
})

// ---- Connections

api.get('/ai-use', async (c) => c.json(await readAiUse(c.var.deps, c.var.userId)))

api.get('/attention', async (c) => c.json(await listAttention(c.var.deps, c.var.userId)))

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

// ---- History

api.get('/runs', async (c) =>
  c.json(
    await listRuns(c.var.deps, c.var.userId, {
      workflowId: c.req.query('workflow'),
      status: c.req.query('status'),
      before: c.req.query('before'),
    }),
  ),
)

api.get('/runs/:id', async (c) => {
  const run = await getRun(c.var.deps, c.var.userId, c.req.param('id'))
  return run ? c.json(run) : c.json(NOT_FOUND, 404)
})

const controls: Record<string, (deps: EngineDeps, userId: string, runId: string, body: Record<string, unknown> | null) => Promise<ControlResult>> = {
  continue: continueRun,
  repeat: repeatWholeRun,
  stop: stopRun,
  'send-again': (deps, userId, runId) => settleHold(deps, userId, runId, 'send again'),
  'it-worked': (deps, userId, runId) => settleHold(deps, userId, runId, 'it worked'),
  approve: async (deps, userId, runId, body) =>
    typeof body?.['text'] === 'string' ? decide(deps, userId, runId, { text: body['text'] }) : { ok: false, why: 'The text did not arrive. Reload the page and try again.' },
  refuse: (deps, userId, runId) => decide(deps, userId, runId, 'no'),
}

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

async function checkDraft(c: Here, body: Record<string, unknown> | null) {
  const draft = readDraft(body)
  if ('problems' in draft) return draft
  const problems = await checkAccounts(c.var.deps, c.var.userId, draft.definition)
  return problems.length > 0 ? { problems } : draft
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json()
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
