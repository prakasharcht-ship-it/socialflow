import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { connectors } from '#connectors'
import { continueRun, repeatWholeRun, settleHold, startRun, stopRun, type ControlResult, type EngineDeps } from '#engine'
import type { ConnectorInfo, Json } from '#shared'
import { makeDeps } from './deps.ts'
import { getRun, listRuns } from './history.ts'
import { clearedCookie, codeState, isRightCode, readSession, sessionCookie } from './session.ts'
import { createWorkflow, deleteWorkflow, getWorkflow, listWorkflows, newWebhookAddress, readDraft, saveWorkflow, switchWorkflow } from './workflows.ts'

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
  const list: ConnectorInfo[] = connectors.map(({ key, name, icon, description, triggers, actions }) => ({
    key,
    name,
    icon,
    description,
    triggers: Object.entries(triggers).map(([k, t]) => ({ key: k, name: t.name, description: t.description, kind: t.kind, fields: t.fields, sample: t.sample })),
    actions: Object.entries(actions).map(([k, a]) => ({ key: k, name: a.name, description: a.description, fields: a.fields, sample: a.sample })),
  }))
  return c.json(list)
})

api.get('/workflows', async (c) => c.json(await listWorkflows(c.var.deps, c.var.userId)))

api.post('/workflows', async (c) => {
  const draft = readDraft(await readJson(c.req.raw))
  if ('problems' in draft) return c.json({ message: draft.problems.join(' '), problems: draft.problems }, 422)
  return c.json({ id: await createWorkflow(c.var.deps, c.var.userId, draft) }, 201)
})

api.get('/workflows/:id', async (c) => {
  const workflow = await getWorkflow(c.var.deps, c.var.userId, c.req.param('id'), new URL(c.req.url).origin)
  return workflow ? c.json(workflow) : c.json(NOT_FOUND, 404)
})

api.put('/workflows/:id', async (c) => {
  const body = await readJson(c.req.raw)
  const draft = readDraft(body)
  if ('problems' in draft) return c.json({ message: draft.problems.join(' '), problems: draft.problems }, 422)
  const saved = await saveWorkflow(c.var.deps, c.var.userId, c.req.param('id'), Number(body?.['version']), draft)
  if (saved === null) {
    return c.json({ message: 'This workflow was changed somewhere else, for example in another tab. Reload the page and make your change again.' }, 409)
  }
  return c.json({ version: saved })
})

api.post('/workflows/:id/switch', async (c) => {
  const on = (await readJson(c.req.raw))?.['on'] === true
  return (await switchWorkflow(c.var.deps, c.var.userId, c.req.param('id'), on)) ? c.json({ on }) : c.json(NOT_FOUND, 404)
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
    data: (body['data'] ?? { body: {} }) as Json,
    evenIfOff: true,
  })
  return started ? c.json({ runId: started.runId }) : c.json(NOT_FOUND, 404)
})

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

const controls: Record<string, (deps: EngineDeps, userId: string, runId: string) => Promise<ControlResult>> = {
  continue: continueRun,
  repeat: repeatWholeRun,
  stop: stopRun,
  'send-again': (deps, userId, runId) => settleHold(deps, userId, runId, 'send again'),
  'it-worked': (deps, userId, runId) => settleHold(deps, userId, runId, 'it worked'),
}

api.post('/runs/:id/:control', async (c) => {
  const name = c.req.param('control')
  const control = Object.hasOwn(controls, name) ? controls[name] : undefined
  if (!control) return c.json(NOT_FOUND, 404)
  const result = await control(c.var.deps, c.var.userId, c.req.param('id'))
  return result.ok ? c.json({ runId: result.runId }) : c.json({ message: result.why }, 409)
})

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json()
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
