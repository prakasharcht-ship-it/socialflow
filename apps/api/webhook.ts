import { hasStepsLeft, IS_ACTIVE, keepExample, startRun } from '#engine'
import type { Json, JsonObject } from '#shared'
import { makeDeps } from './deps.ts'

const SIZE_LIMIT = 256 * 1024

/**
 * More than this in a few minutes is hardly ever meant: two apps that answer each
 * other forever, or somebody who found the address. The rest is saved, but waits.
 */
export const BUSY = { runs: 100, minutes: 5 }
/** When this many wait for you, more of them help nobody. */
export const MOST_HELD = 500
const CLOSED_FOR = 60_000

/** Addresses that are full, and until when. Saves the work of finding it out again each time. */
const full = new Map<string, number>()

/** Someone sent data to a workflow's secret address. */
export async function receive(request: Request, env: Env, token: string): Promise<Response> {
  if (!['GET', 'POST', 'PUT'].includes(request.method)) return answer(405, 'Use GET or POST.')
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return answer(404, 'There is no workflow at this address.')

  if ((full.get(token) ?? 0) > Date.now()) return tooMuch()

  const deps = await makeDeps(env)
  const workflow = await deps.db
    .prepare(
      `SELECT w.id, w.owner_id, w.is_on, w.owner_id ${IS_ACTIVE} AS active, v.definition ->> '$.trigger.connector' AS connector, t.listen_until > ?1 AS listening,
         COALESCE(w.draft, v.definition) ->> '$.trigger.connector' AS edited, COALESCE(w.draft, v.definition) ->> '$.trigger.trigger' AS part,
         (SELECT COUNT(*) FROM (SELECT 1 FROM runs r WHERE r.workflow_id = w.id AND r.created_at > ?3 LIMIT ${BUSY.runs})) AS lately,
         (SELECT COUNT(*) FROM (SELECT 1 FROM runs r WHERE r.workflow_id = w.id AND r.hold = 'many' LIMIT ${MOST_HELD})) AS held
       FROM trigger_state t JOIN workflows w ON w.id = t.workflow_id
       LEFT JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       WHERE t.webhook_token = ?2`,
    )
    .bind(deps.now(), token, deps.now() - BUSY.minutes * 60_000)
    .first<{ id: string; owner_id: string; is_on: number; active: number; connector: string | null; listening: number | null; edited: string; part: string; lately: number; held: number }>()
  const waitsForExample = workflow?.listening === 1 && workflow.edited === 'webhook'
  if (workflow === null || (workflow.connector !== 'webhook' && !waitsForExample)) return answer(404, 'There is no workflow at this address.')
  const runs = workflow.connector === 'webhook' && workflow.is_on === 1
  // The same answer as for a workflow that is off, because senders understand that one.
  if (workflow.active === 0) return answer(409, 'This workflow is switched off.')
  if (!runs && !waitsForExample) return answer(409, 'This workflow is switched off.')

  if (runs && !waitsForExample && (workflow.held >= MOST_HELD || !(await hasStepsLeft(deps, workflow.owner_id)))) {
    full.set(token, Date.now() + CLOSED_FOR)
    return tooMuch()
  }

  const body = await readBody(request)
  if (body === null) return answer(413, 'Too much data. The limit is 256 KB.')

  const query: JsonObject = Object.fromEntries(new URL(request.url).searchParams)
  // A GET request carries its data in the address, so it is offered as the body too.
  const data = { method: request.method, query, body: request.method === 'GET' ? query : body }
  if (waitsForExample) {
    await keepExample(deps, workflow.id, 'trigger', 'webhook', workflow.part, data)
    await deps.db.prepare('UPDATE trigger_state SET listen_until = NULL WHERE workflow_id = ?').bind(workflow.id).run()
    if (!runs) return answer(200, 'Received as an example. No run was started.')
  }

  // Senders that repeat themselves use one of these to say "same as before".
  const eventId = request.headers.get('webhook-id') ?? request.headers.get('idempotency-key')
  const started = await startRun(deps, {
    workflowId: workflow.id,
    key: eventId ? `webhook:${eventId.slice(0, 200)}` : `webhook:${crypto.randomUUID()}`,
    data,
    tooMany: workflow.lately >= BUSY.runs ? `More than ${BUSY.runs} came within ${BUSY.minutes} minutes. Lintel waits for you before it starts the rest.` : undefined,
  })
  if (started === null) return answer(409, 'This workflow is switched off.')
  if (workflow.lately >= BUSY.runs && !started.duplicate) return answer(200, 'Received. It waits, because very much came at once.')
  return answer(200, started.duplicate ? 'Received before. Nothing new was started.' : 'Received. A run has started.')
}

function answer(status: number, message: string, headers: Record<string, string> = {}): Response {
  return Response.json({ ok: status === 200, message }, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } })
}

function tooMuch(): Response {
  return answer(429, 'Too much came at once. Try again later.', { 'retry-after': String(CLOSED_FOR / 1000) })
}

/** Returns null if there is more than the limit. */
async function readBody(request: Request): Promise<Json | null> {
  if (request.body === null) return {}
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for await (const chunk of request.body as ReadableStream<Uint8Array>) {
    size += chunk.byteLength
    if (size > SIZE_LIMIT) return null
    text += decoder.decode(chunk, { stream: true })
  }
  text += decoder.decode()
  if (text.trim() === '') return {}
  if ((request.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  try {
    return (JSON.parse(text) as Json) ?? {}
  } catch {
    return text
  }
}
