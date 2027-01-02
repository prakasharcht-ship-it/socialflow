import { connectors } from '#connectors'
import { CUT_OFF, CUT_OFF_AFTER, checkSaved, findAction, findTrigger, onPublish, switchOff, switchOn, usedPaths, type EngineDeps } from '#engine'
import {
  branchesOf,
  DEEPEST,
  EVERY,
  groupsAround,
  inReach,
  sampleOf,
  USUAL_EVERY,
  within,
  type CallableWorkflow,
  type Described,
  type Flaw,
  type Inside,
  type JsonObject,
  type RunStatus,
  type StepDefinition,
  type TriggerDefinition,
  type VersionInfo,
  type WorkflowDefinition,
  type WorkflowDetail,
  type WorkflowSummary,
} from '#shared'
import { audit } from './audit.ts'
import { checkAccounts } from './connections.ts'
import { newToken } from './token.ts'

const MAX_STEPS = 50

/** Everything that has to be put right before this can run. An empty list means: ready. The id is null for a new workflow. */
export async function checkDefinition(deps: EngineDeps, ownerId: string, id: string | null, definition: WorkflowDefinition): Promise<Flaw[]> {
  return [...findFlaws(definition), ...(await checkAccounts(deps, ownerId, definition)), ...(await checkCalls(deps, ownerId, id, definition))]
}

function findFlaws({ trigger, steps }: WorkflowDefinition): Flaw[] {
  const flaws = checkTrigger(trigger)
  steps.forEach((step, i) => {
    const say = (text: string) => flaws.push({ at: step.key, text })
    const action = findAction(connectors, step.connector, step.action)
    if (!action) return say('Choose what this step does.')
    checkSaved(action.fields, step.input).forEach(say)
    action.problems?.(step.input).forEach(say)

    const names = branchesOf(action.holds, step.input).map((branch) => branch.name.toLowerCase())
    if (new Set(names).size < names.length) say('Give every branch a name of its own.')
    if (action.holds && within(steps, step.key).length === 0) flaws.push({ at: step.key, text: 'Put at least one step into it.', isAround: true })
    const holder = step.inside && steps.find((s) => s.key === step.inside!.step)
    if (holder && !branchesOf(findAction(connectors, holder.connector, holder.action)?.holds, holder.input).some((branch) => branch.key === step.inside!.branch)) {
      say('The branch that this step was in is gone. Move the step or delete it.')
    }
    if (groupsAround(steps, step.inside).length > DEEPEST) say(`Branches and loops can be in each other ${DEEPEST} times at most.`)

    const known = ['trigger', ...inReach(steps, step.inside, step.key)]
    for (const path of new Set(usedPaths(step.input))) {
      const key = path.split(/[.[]/)[0]!.trim()
      if (known.includes(key)) continue
      const isAbove = steps.slice(0, i).some((s) => s.key === key)
      say(
        isAbove
          ? `{{${path}}} is not available here, because that step is in another branch or in a loop. After a loop, use the results of the loop itself.`
          : `{{${path}}} is not available here. A step can only use data from the start or from steps above it.`,
      )
    }
  })
  return flaws
}

/** Whether the workflows that are used as a step can be used that way. */
async function checkCalls(deps: EngineDeps, ownerId: string, id: string | null, { steps }: WorkflowDefinition): Promise<Flaw[]> {
  const calls = steps.flatMap((step) => {
    const field = findAction(connectors, step.connector, step.action)?.fields.find((f) => f.type === 'workflow')
    const workflow = field && step.input[field.key]
    return typeof workflow === 'string' && workflow !== '' ? [{ at: step.key, workflow }] : []
  })
  if (calls.length === 0) return []
  const callable = await listCallable(deps, ownerId)
  return calls.flatMap(({ at, workflow }) => {
    if (workflow === id) return [{ at, text: 'A workflow can not use itself, because it would never end.' }]
    return callable.some((w) => w.id === workflow) ? [] : [{ at, text: 'The workflow that this step uses was deleted, is not published, or does not start with “When another workflow uses this one”.' }]
  })
}

/** The published workflows that start when another one uses them as a step. */
export async function listCallable({ db }: EngineDeps, ownerId: string): Promise<CallableWorkflow[]> {
  const starts = connectors.flatMap((c) => Object.entries(c.triggers).flatMap(([key, trigger]) => (trigger.kind === 'call' ? [{ connector: c.key, key, trigger }] : [])))
  const { results } = await db
    .prepare(
      `SELECT w.id, w.name, v.definition ->> '$.trigger.trigger' AS part, v.definition ->> '$.trigger.connector' AS connector, v.definition -> '$.trigger.input' AS input
       FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       WHERE w.owner_id = ? AND connector IN (SELECT value FROM json_each(?)) ORDER BY w.name COLLATE NOCASE`,
    )
    .bind(ownerId, JSON.stringify(starts.map((start) => start.connector)))
    .all<{ id: string; name: string; part: string; connector: string; input: string }>()
  return results.flatMap(({ id, name, part, connector, input }) => {
    const start = starts.find((s) => s.connector === connector && s.key === part)
    if (!start) return []
    const given = sampleOf(start.trigger, JSON.parse(input) as JsonObject) as JsonObject
    return [{ id, name, given: Object.entries(given).map(([key, example]) => ({ name: key, example: String(example) })) }]
  })
}

export function checkTrigger({ connector, trigger, every, input }: TriggerDefinition): Flaw[] {
  const flaws: Flaw[] = []
  const say = (text: string) => flaws.push({ at: 'trigger', text })
  const found = findTrigger(connectors, connector, trigger)
  if (!found) return (say('Choose what starts the workflow.'), flaws)
  checkSaved(found.fields, input).forEach(say)
  if (flaws.length === 0) found.problems?.(input).forEach(say)
  if (usedPaths(input).length > 0) say('What starts the workflow can not use inserted data, because there is none yet.')
  if (found.kind === 'check' && !EVERY.includes(Number(every))) say('Choose how often to look.')
  return flaws
}

/** As sentences that also make sense outside of the editor. */
export function inWords(flaws: Flaw[], { steps }: WorkflowDefinition): string[] {
  return flaws.map(({ at, text }) => {
    const position = steps.findIndex((step) => step.key === at)
    return position < 0 ? text : `Step ${position + 1}: ${text}`
  })
}

/**
 * Brings what came from the screen into its fixed shape. It may be unfinished,
 * but nothing secret stays in it, because drafts are not encrypted. Returns null
 * if it is not a workflow at all.
 */
export function readDefinition(given: unknown): WorkflowDefinition | null {
  const { trigger, steps: list } = asObject(given)
  if (!Array.isArray(list) || list.length > MAX_STEPS) return null
  const steps: StepDefinition[] = []
  for (const value of list) {
    const step = asObject(value)
    const key = word(step['key'])
    if (!/^step\d{1,4}$/.test(key) || steps.some((s) => s.key === key)) return null
    const inside = readInside(step['inside'])
    // What holds a step always comes before it, so nothing can be inside of itself.
    if (inside && !steps.some((s) => s.key === inside.step)) return null
    const [connector, action, input] = [word(step['connector']), word(step['action']), asObject(step['input'])]
    steps.push({ key, ...(inside ? { inside } : {}), connector, action, ...connectionOf(step), input: findAction(connectors, connector, action)?.hide?.(input) ?? input })
  }
  return { trigger: readTrigger(trigger), steps }
}

function readInside(given: unknown): Inside | null {
  const { step, branch } = asObject(given)
  return typeof step === 'string' && typeof branch === 'string' ? { step, branch: branch.slice(0, 40) } : null
}

export function readTrigger(given: unknown): TriggerDefinition {
  const value = asObject(given)
  const [connector, trigger, input] = [word(value['connector']), word(value['trigger']), asObject(value['input'])]
  const found = findTrigger(connectors, connector, trigger)
  return { connector, trigger, ...connectionOf(value), ...(found?.kind === 'check' ? { every: Number(value['every'] ?? USUAL_EVERY) } : {}), input: found?.hide?.(input) ?? input }
}

function connectionOf(value: JsonObject): { connection?: string } {
  return typeof value['connection'] === 'string' && value['connection'] !== '' ? { connection: value['connection'] } : {}
}

export function readName(given: unknown): string {
  return word(given).trim().slice(0, 100)
}

/** Published from the start, or only a draft that nothing can start yet. */
export async function createWorkflow(
  { db, now, by }: EngineDeps,
  ownerId: string,
  name: string,
  definition: WorkflowDefinition,
  { publish, described = null }: { publish: boolean; described?: Described | null },
): Promise<string> {
  const id = crypto.randomUUID()
  const at = now()
  const text = JSON.stringify(definition)
  await db.batch([
    db
      .prepare('INSERT INTO workflows (id, owner_id, name, live_version, draft, draft_at, described, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, ownerId, name, publish ? 1 : 0, publish ? null : text, publish ? null : at, described && JSON.stringify(described), at, at),
    ...(publish ? [db.prepare('INSERT INTO workflow_versions (workflow_id, version, definition, created_at) VALUES (?, 1, ?, ?)').bind(id, text, at)] : []),
    db.prepare('INSERT INTO trigger_state (workflow_id, webhook_token) VALUES (?, ?)').bind(id, newToken()),
    audit({ db, by }, ownerId, publish ? 'created' : 'created as a draft', id, at),
  ])
  return id
}

/**
 * Saves the draft. What runs stays as it is. Returns the new revision and
 * whether the draft still differs from what runs, or null if the workflow was
 * changed somewhere else in between.
 */
export async function saveDraft({ db, now }: EngineDeps, ownerId: string, id: string, revision: number, definition: WorkflowDefinition): Promise<{ revision: number; changed: boolean } | null> {
  const saved = await db
    .prepare(
      // Undoing every change by hand leaves no draft behind.
      `UPDATE workflows SET revision = revision + 1, draft_at = ?1,
         draft = CASE WHEN ?2 = (SELECT definition FROM workflow_versions v WHERE v.workflow_id = workflows.id AND v.version = live_version) THEN NULL ELSE ?2 END
       WHERE id = ?3 AND owner_id = ?4 AND revision = ?5 RETURNING revision, draft IS NOT NULL AS changed`,
    )
    .bind(now(), JSON.stringify(definition), id, ownerId, revision)
    .first<{ revision: number; changed: number }>()
  return saved && { revision: saved.revision, changed: saved.changed === 1 }
}

/** Goes back to what runs. A workflow that was never published keeps its draft, because there is nothing else. */
export async function dropDraft({ db }: EngineDeps, ownerId: string, id: string, revision: number): Promise<boolean> {
  const dropped = await db
    .prepare('UPDATE workflows SET revision = revision + 1, draft = NULL, draft_at = NULL WHERE id = ? AND owner_id = ? AND revision = ? AND live_version > 0 RETURNING id')
    .bind(id, ownerId, revision)
    .first()
  return dropped !== null
}

/**
 * Makes the draft the version that runs. Runs that already started keep the
 * version they started with. Returns null if it was changed somewhere else.
 */
export async function publish(deps: EngineDeps, ownerId: string, id: string, revision: number): Promise<{ version: number } | { problems: string[] } | null> {
  const { db, now } = deps
  const row = await db
    .prepare(
      `SELECT w.draft, v.definition FROM workflows w LEFT JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       WHERE w.id = ? AND w.owner_id = ? AND w.revision = ?`,
    )
    .bind(id, ownerId, revision)
    .first<{ draft: string | null; definition: string | null }>()
  if (row === null) return null
  if (row.draft === null) return { problems: ['There is nothing new to publish.'] }
  const definition = JSON.parse(row.draft) as WorkflowDefinition
  const flaws = await checkDefinition(deps, ownerId, id, definition)
  if (flaws.length > 0) return { problems: inWords(flaws, definition) }

  const before = row.definition === null ? null : (JSON.parse(row.definition) as WorkflowDefinition).trigger
  const at = now()
  const same = 'id = ? AND owner_id = ? AND revision = ?'
  const results = await db.batch<{ live_version: number }>([
    ...onPublish(deps, id, revision, before, definition.trigger),
    // Examples of steps that are gone would only take up space.
    db
      .prepare(`DELETE FROM examples WHERE workflow_id = (SELECT id FROM workflows WHERE ${same}) AND step <> 'trigger' AND step NOT IN (SELECT value FROM json_each(?))`)
      .bind(id, ownerId, revision, JSON.stringify(definition.steps.map((step) => step.key))),
    db.prepare(`INSERT INTO workflow_versions (workflow_id, version, definition, created_at) SELECT id, live_version + 1, draft, ? FROM workflows WHERE ${same}`).bind(at, id, ownerId, revision),
    db
      .prepare(`UPDATE workflows SET live_version = live_version + 1, revision = revision + 1, draft = NULL, draft_at = NULL, described = NULL, updated_at = ?, judged_from = ? WHERE ${same} RETURNING live_version`)
      .bind(at, at, id, ownerId, revision),
  ])
  const version = results.at(-1)!.results[0]?.live_version
  if (version === undefined) return null
  await audit(deps, ownerId, `published version ${version}`, id, at).run()
  return { version }
}

export async function listVersions({ db }: EngineDeps, ownerId: string, id: string): Promise<VersionInfo[]> {
  const { results } = await db
    .prepare(
      `SELECT v.version, v.created_at, ${outline('v.definition')} FROM workflow_versions v JOIN workflows w ON w.id = v.workflow_id
       WHERE v.workflow_id = ? AND w.owner_id = ? ORDER BY v.version DESC LIMIT 100`,
    )
    .bind(id, ownerId)
    .all<{ version: number; created_at: number; outline: string }>()
  return results.map((row) => ({ version: row.version, createdAt: row.created_at, ...(JSON.parse(row.outline) as Outline) }))
}

/** Puts an old version into the draft. It runs only after you publish it. */
export async function openVersion({ db, now }: EngineDeps, ownerId: string, id: string, revision: number, version: number): Promise<boolean> {
  const opened = await db
    .prepare(
      `UPDATE workflows SET revision = revision + 1, draft_at = ?1, draft = (SELECT definition FROM workflow_versions v WHERE v.workflow_id = workflows.id AND v.version = ?2)
       WHERE id = ?3 AND owner_id = ?4 AND revision = ?5 AND live_version <> ?2 AND EXISTS (SELECT 1 FROM workflow_versions v WHERE v.workflow_id = workflows.id AND v.version = ?2) RETURNING id`,
    )
    .bind(now(), version, id, ownerId, revision)
    .first()
  return opened !== null
}

/** The name, the folder and the star change nothing about what runs, so they need no publishing. */
export async function describeWorkflow({ db }: EngineDeps, ownerId: string, id: string, { name, folderId, isFavorite }: { name?: string; folderId?: string | null; isFavorite?: boolean }): Promise<boolean> {
  const changed = await db
    .prepare(
      `UPDATE workflows SET name = COALESCE(?1, name),
         folder_id = CASE WHEN ?2 = 1 THEN (SELECT id FROM folders WHERE id = ?3 AND owner_id = ?4) ELSE folder_id END,
         is_favorite = COALESCE(?6, is_favorite)
       WHERE id = ?5 AND owner_id = ?4 RETURNING id`,
    )
    .bind(name ?? null, folderId === undefined ? 0 : 1, folderId ?? null, ownerId, id, isFavorite === undefined ? null : Number(isFavorite))
    .first()
  return changed !== null
}

/** You have read what became of your description. */
export async function hideDescribed({ db }: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  return (await db.prepare('UPDATE workflows SET described = NULL WHERE id = ? AND owner_id = ? RETURNING id').bind(id, ownerId).first()) !== null
}

/** Which connectors a workflow uses, without sending every setting along. */
const outline = (definition: string) => `json_object(
  'trigger', json_object('connector', ${definition} ->> '$.trigger.connector', 'trigger', ${definition} ->> '$.trigger.trigger'),
  'steps', json((SELECT json_group_array(s.value ->> '$.connector') FROM json_each(${definition}, '$.steps') s))) AS outline`

type Outline = Pick<WorkflowSummary, 'trigger' | 'steps'>

export async function listWorkflows({ db }: EngineDeps, ownerId: string): Promise<WorkflowSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT w.id, w.name, w.folder_id, w.is_favorite, w.is_on, w.live_version, w.draft IS NOT NULL AS has_draft, ${outline('COALESCE(v.definition, w.draft)')},
         t.next_at, r.id AS run_id, r.status AS run_status, r.created_at AS run_at
       FROM workflows w
       JOIN trigger_state t ON t.workflow_id = w.id
       LEFT JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       LEFT JOIN runs r ON r.id = (SELECT id FROM runs WHERE owner_id = w.owner_id AND workflow_id = w.id ORDER BY created_at DESC LIMIT 1)
       WHERE w.owner_id = ? ORDER BY w.created_at DESC`,
    )
    .bind(ownerId)
    .all<{
      id: string
      name: string
      folder_id: string | null
      is_favorite: number
      is_on: number
      live_version: number
      has_draft: number
      outline: string
      next_at: number | null
      run_id: string | null
      run_status: RunStatus
      run_at: number
    }>()
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    folderId: row.folder_id,
    isFavorite: row.is_favorite === 1,
    isOn: row.is_on === 1,
    published: row.live_version > 0,
    hasDraft: row.has_draft === 1,
    ...(JSON.parse(row.outline) as Outline),
    nextAt: row.next_at,
    lastRun: row.run_id === null ? null : { id: row.run_id, status: row.run_status, createdAt: row.run_at },
  }))
}

export async function getWorkflow(deps: EngineDeps, ownerId: string, id: string, origin: string): Promise<WorkflowDetail | null> {
  const row = await deps.db
    .prepare(
      `SELECT w.id, w.name, w.folder_id, w.is_on, w.live_version, w.revision, w.draft, w.switched_off, w.described, v.definition, t.webhook_token, t.next_at, t.checked_at, t.looking_since, t.found, t.problem,
         (SELECT COUNT(*) FROM runs r WHERE r.workflow_id = w.id AND r.hold = 'many') AS held
       FROM workflows w
       LEFT JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       JOIN trigger_state t ON t.workflow_id = w.id
       WHERE w.id = ? AND w.owner_id = ?`,
    )
    .bind(id, ownerId)
    .first<{
      id: string
      name: string
      folder_id: string | null
      is_on: number
      live_version: number
      revision: number
      draft: string | null
      switched_off: string | null
      described: string | null
      definition: string | null
      webhook_token: string
      next_at: number | null
      checked_at: number | null
      looking_since: number | null
      found: number | null
      problem: string | null
      held: number
    }>()
  if (row === null) return null
  const live = row.definition === null ? null : (JSON.parse(row.definition) as WorkflowDefinition)
  const draft = row.draft === null ? null : (JSON.parse(row.draft) as WorkflowDefinition)
  const cutOff = row.looking_since !== null && row.looking_since < deps.now() - CUT_OFF_AFTER
  return {
    id: row.id,
    name: row.name,
    folderId: row.folder_id,
    isOn: row.is_on === 1,
    version: row.live_version,
    live,
    draft,
    revision: row.revision,
    problems: await checkDefinition(deps, ownerId, id, (draft ?? live)!),
    switchedOff: row.switched_off,
    described: row.described === null ? null : (JSON.parse(row.described) as Described),
    webhookUrl: `${origin}/hooks/${row.webhook_token}`,
    status: { nextAt: row.next_at, checkedAt: row.checked_at, found: row.found, problem: cutOff ? CUT_OFF : row.problem, held: row.held },
  }
}

/** Throws a StepError if a timed check can not look, and then it stays off. */
export async function switchWorkflow(deps: EngineDeps, ownerId: string, id: string, on: boolean): Promise<boolean> {
  const done = await (on ? switchOn : switchOff)(deps, ownerId, id)
  if (done) await audit(deps, ownerId, on ? 'switched on' : 'switched off', id, deps.now()).run()
  return done
}

export async function newWebhookAddress({ db, now, by }: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  const changed = await db
    .prepare('UPDATE trigger_state SET webhook_token = ? WHERE workflow_id = (SELECT id FROM workflows WHERE id = ? AND owner_id = ?) RETURNING workflow_id')
    .bind(newToken(), id, ownerId)
    .first()
  if (changed !== null) await audit({ db, by }, ownerId, 'made a new webhook address', id, now()).run()
  return changed !== null
}

/** Also deletes its versions, runs and history. Refuses while another workflow uses it as a step. */
export async function deleteWorkflow({ db, now, by }: EngineDeps, ownerId: string, id: string): Promise<boolean | { problems: string[] }> {
  const { results } = await db
    .prepare(
      `SELECT w.name FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       WHERE w.owner_id = ? AND w.id <> ? AND EXISTS (SELECT 1 FROM json_tree(v.definition, '$.steps') t WHERE t.atom = ?)`,
    )
    .bind(ownerId, id, id)
    .all<{ name: string }>()
  if (results.length > 0) return { problems: [`Still used as a step in ${results.map(({ name }) => `“${name}”`).join(', ')}. Take it out there first.`] }
  const gone = await db.prepare('DELETE FROM workflows WHERE id = ? AND owner_id = ? RETURNING name').bind(id, ownerId).first<string>('name')
  if (gone !== null) await audit({ db, by }, ownerId, `deleted the workflow “${gone}”`, null, now()).run()
  return gone !== null
}

function asObject(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : {}
}

function word(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
