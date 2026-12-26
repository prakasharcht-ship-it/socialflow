import { connectors } from '#connectors'
import { CUT_OFF, CUT_OFF_AFTER, checkSaved, findAction, findTrigger, onVersionSaved, switchOff, switchOn, usedPaths, type EngineDeps } from '#engine'
import { EVERY, USUAL_EVERY, type JsonObject, type RunStatus, type StepDefinition, type TriggerDefinition, type WorkflowDefinition, type WorkflowDetail, type WorkflowSummary } from '#shared'

const MAX_STEPS = 50

export interface Draft {
  name: string
  definition: WorkflowDefinition
}

/** Checks everything that comes from the screen before it is saved. */
export function readDraft(body: Record<string, unknown> | null): Draft | { problems: string[] } {
  const problems: string[] = []
  const name = typeof body?.['name'] === 'string' ? body['name'].trim().slice(0, 100) : ''
  if (name === '') problems.push('Give the workflow a name.')

  const definition = asObject(body?.['definition'])
  const trigger = readTrigger(definition['trigger'])
  if ('problems' in trigger) problems.push(...trigger.problems)

  const given = Array.isArray(definition['steps']) ? definition['steps'] : []
  if (given.length > MAX_STEPS) problems.push(`A workflow can have at most ${MAX_STEPS} steps.`)
  const steps: StepDefinition[] = []
  given.slice(0, MAX_STEPS).forEach((value, i) => {
    const step = asObject(value)
    const key = String(step['key'])
    const input = asObject(step['input'])
    const action = findAction(connectors, String(step['connector']), String(step['action']))
    const where = `Step ${i + 1}: `
    if (!action) return problems.push(`${where}Choose what this step does.`)
    if (!/^step\d{1,4}$/.test(key) || steps.some((s) => s.key === key)) return problems.push(`${where}This step has no valid name of its own.`)
    problems.push(...checkSaved(action.fields, input, where), ...(action.problems?.(input) ?? []).map((p) => where + p))
    const known = ['trigger', ...steps.map((s) => s.key)]
    const early = [...new Set(usedPaths(input))].filter((path) => !known.includes(path.split(/[.[]/)[0]!.trim()))
    problems.push(...early.map((path) => `${where}{{${path}}} is not available here. A step can only use data from the start or from steps above it.`))
    return steps.push({ key, connector: String(step['connector']), action: String(step['action']), ...connectionOf(step), input })
  })

  if (problems.length > 0 || 'problems' in trigger) return { problems }
  return { name, definition: { trigger, steps } }
}

/** Checks the part of a workflow that says what starts it. */
export function readTrigger(given: unknown): TriggerDefinition | { problems: string[] } {
  const trigger = asObject(given)
  const connector = String(trigger['connector'])
  const key = String(trigger['trigger'])
  const input = asObject(trigger['input'])
  const found = findTrigger(connectors, connector, key)
  if (!found) return { problems: ['Choose what starts the workflow.'] }
  const problems = checkSaved(found.fields, input)
  if (problems.length === 0) problems.push(...(found.problems?.(input) ?? []))
  if (usedPaths(input).length > 0) problems.push('What starts the workflow can not use inserted data, because there is none yet.')
  const every = trigger['every'] ?? USUAL_EVERY
  if (found.kind === 'check' && !EVERY.includes(Number(every))) problems.push('Choose how often to look.')
  if (problems.length > 0) return { problems }
  return { connector, trigger: key, ...connectionOf(trigger), ...(found.kind === 'check' ? { every: Number(every) } : {}), input }
}

function connectionOf(value: JsonObject): { connection?: string } {
  return typeof value['connection'] === 'string' && value['connection'] !== '' ? { connection: value['connection'] } : {}
}

export async function createWorkflow({ db, now }: EngineDeps, ownerId: string, draft: Draft): Promise<string> {
  const id = crypto.randomUUID()
  const at = now()
  await db.batch([
    db
      .prepare('INSERT INTO workflows (id, owner_id, name, live_version, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .bind(id, ownerId, draft.name, at, at),
    db
      .prepare('INSERT INTO workflow_versions (workflow_id, version, definition, created_at) VALUES (?, 1, ?, ?)')
      .bind(id, JSON.stringify(draft.definition), at),
    db.prepare('INSERT INTO trigger_state (workflow_id, webhook_token) VALUES (?, ?)').bind(id, newToken()),
    audit(db, ownerId, 'created', id, at),
  ])
  return id
}

/**
 * Saves a new version and makes it live. Runs that already started keep the
 * version they started with. Returns null if someone else saved in between.
 */
export async function saveWorkflow(deps: EngineDeps, ownerId: string, id: string, version: number, draft: Draft): Promise<number | null> {
  if (!Number.isInteger(version)) return null
  const { db, now } = deps
  const before = await db
    .prepare('SELECT v.definition FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version WHERE w.id = ? AND w.owner_id = ? AND w.live_version = ?')
    .bind(id, ownerId, version)
    .first<string>('definition')
  if (before === null) return null
  const at = now()
  const results = await db.batch([
    ...onVersionSaved(deps, id, version, (JSON.parse(before) as WorkflowDefinition).trigger, draft.definition.trigger),
    db
      .prepare(
        `INSERT INTO workflow_versions (workflow_id, version, definition, created_at)
         SELECT id, live_version + 1, ?, ? FROM workflows WHERE id = ? AND owner_id = ? AND live_version = ?`,
      )
      .bind(JSON.stringify(draft.definition), at, id, ownerId, version),
    db
      .prepare('UPDATE workflows SET name = ?, live_version = live_version + 1, updated_at = ? WHERE id = ? AND owner_id = ? AND live_version = ? RETURNING id')
      .bind(draft.name, at, id, ownerId, version),
  ])
  if (results.at(-1)!.results.length === 0) return null
  await audit(db, ownerId, `saved version ${version + 1}`, id, at).run()
  return version + 1
}

export async function listWorkflows({ db }: EngineDeps, ownerId: string): Promise<WorkflowSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT w.id, w.name, w.is_on, v.definition, t.next_at, r.id AS run_id, r.status AS run_status, r.created_at AS run_at
       FROM workflows w
       JOIN trigger_state t ON t.workflow_id = w.id
       JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       LEFT JOIN runs r ON r.id = (SELECT id FROM runs WHERE owner_id = w.owner_id AND workflow_id = w.id ORDER BY created_at DESC LIMIT 1)
       WHERE w.owner_id = ? ORDER BY w.created_at DESC`,
    )
    .bind(ownerId)
    .all<{ id: string; name: string; is_on: number; definition: string; next_at: number | null; run_id: string | null; run_status: RunStatus; run_at: number }>()
  return results.map((row) => {
    const { trigger, steps } = JSON.parse(row.definition) as WorkflowDefinition
    return {
      id: row.id,
      name: row.name,
      isOn: row.is_on === 1,
      trigger: { connector: trigger.connector, trigger: trigger.trigger },
      steps: steps.length,
      nextAt: row.next_at,
      lastRun: row.run_id === null ? null : { id: row.run_id, status: row.run_status, createdAt: row.run_at },
    }
  })
}

export async function getWorkflow({ db, now }: EngineDeps, ownerId: string, id: string, origin: string): Promise<WorkflowDetail | null> {
  const row = await db
    .prepare(
      `SELECT w.id, w.name, w.is_on, w.live_version, v.definition, t.webhook_token, t.next_at, t.checked_at, t.looking_since, t.found, t.problem,
         (SELECT COUNT(*) FROM runs r WHERE r.workflow_id = w.id AND r.hold = 'many') AS held
       FROM workflows w
       JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       JOIN trigger_state t ON t.workflow_id = w.id
       WHERE w.id = ? AND w.owner_id = ?`,
    )
    .bind(id, ownerId)
    .first<{
      id: string
      name: string
      is_on: number
      live_version: number
      definition: string
      webhook_token: string
      next_at: number | null
      checked_at: number | null
      looking_since: number | null
      found: number | null
      problem: string | null
      held: number
    }>()
  if (row === null) return null
  return {
    id: row.id,
    name: row.name,
    isOn: row.is_on === 1,
    version: row.live_version,
    definition: JSON.parse(row.definition) as WorkflowDefinition,
    webhookUrl: `${origin}/hooks/${row.webhook_token}`,
    status: { nextAt: row.next_at, checkedAt: row.checked_at, found: row.found, problem: row.looking_since !== null && row.looking_since < now() - CUT_OFF_AFTER ? CUT_OFF : row.problem, held: row.held },
  }
}

/** Throws a StepError if a timed check can not look, and then it stays off. */
export async function switchWorkflow(deps: EngineDeps, ownerId: string, id: string, on: boolean): Promise<boolean> {
  const done = await (on ? switchOn : switchOff)(deps, ownerId, id)
  if (done) await audit(deps.db, ownerId, on ? 'switched on' : 'switched off', id, deps.now()).run()
  return done
}

export async function newWebhookAddress({ db, now }: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  const changed = await db
    .prepare('UPDATE trigger_state SET webhook_token = ? WHERE workflow_id = (SELECT id FROM workflows WHERE id = ? AND owner_id = ?) RETURNING workflow_id')
    .bind(newToken(), id, ownerId)
    .first()
  if (changed !== null) await audit(db, ownerId, 'made a new webhook address', id, now()).run()
  return changed !== null
}

/** Also deletes its versions, runs and history. */
export async function deleteWorkflow({ db, now }: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  const gone = await db.prepare('DELETE FROM workflows WHERE id = ? AND owner_id = ? RETURNING id').bind(id, ownerId).first()
  if (gone !== null) await audit(db, ownerId, 'deleted', id, now()).run()
  return gone !== null
}

export function audit(db: D1Database, ownerId: string, what: string, workflowId: string | null, at: number): D1PreparedStatement {
  return db.prepare('INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES (?, ?, ?, ?)').bind(ownerId, what, workflowId, at)
}

/** 256 random bits. Nobody can guess a webhook address. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function asObject(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : {}
}
