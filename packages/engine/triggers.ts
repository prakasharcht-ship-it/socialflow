import { StepError, type CheckTrigger, type Item, type Request, type ScheduleTrigger } from '#connector-kit'
import { USUAL_EVERY, type Json, type TriggerDefinition, type TriggerPreview, type WorkflowDefinition } from '#shared'
import { openRequest, withAccount } from './connections.ts'
import { fill } from './fill.ts'
import { findTrigger } from './find.ts'
import { checkSwitchedOn, IS_ACTIVE, OWNER } from './shares.ts'
import { BLOCKED_NET, enqueue, SAFETY_NET, wakeSome, type EngineDeps } from './start.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** More new items than this in one look are held until you say so. */
export const MANY = 100
/** If the data of each item has to be read on its own, the rest follows at the next look. */
const MOST_READ = 2 * MANY
/** Every look counts against the 10 ms of processing time that one tick has. */
const LOOKS_PER_TICK = 3
const SCHEDULES_PER_TICK = 20
/** A look never takes this long, so then Cloudflare stopped it halfway. */
export const CUT_OFF_AFTER = 3 * MINUTE
export const CUT_OFF = 'The last look was cut off before it was done. The list is probably too large for the free plan. Ask the app for fewer items.'
/** A key is forgotten when its item has been gone from the list for this long. */
const FORGET_AFTER = 60 * DAY

interface DueRow {
  workflow_id: string
  owner_id: string
  live_version: number
  definition: string
  next_at: number
  every: number | null
  primed: number
  tidied_at: number
}

/** For the minute tick: starts what is scheduled for now, and looks for new items. The owner goes first. */
export async function runDueTriggers(deps: EngineDeps): Promise<void> {
  const due = (kind: string, limit: number) =>
    deps.db
      .prepare(
        `SELECT t.workflow_id, w.owner_id, w.live_version, v.definition, t.next_at, t.every, t.primed, t.tidied_at
         FROM trigger_state t JOIN workflows w ON w.id = t.workflow_id
         JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
         WHERE t.next_at <= ? AND t.every IS ${kind} AND w.is_on = 1 AND w.owner_id ${IS_ACTIVE} ORDER BY w.owner_id <> '${OWNER}', t.next_at LIMIT ${limit}`,
      )
      .bind(deps.now())
  const [schedules, looks] = await deps.db.batch<DueRow>([due('NULL', SCHEDULES_PER_TICK), due('NOT NULL', LOOKS_PER_TICK)])

  // A schedule has to be on time, so these go first and never wait for an app.
  for (const row of schedules!.results) await startScheduled(deps, row).catch((error) => report(deps, row, error))
  await Promise.all(looks!.results.map((row) => look(deps, row).catch((error) => report(deps, row, error))))
}

/**
 * Starting the run and moving on to the next time happen together, and only if
 * nobody else did it first. So a time can never start two runs, and never none.
 */
async function startScheduled(deps: EngineDeps, row: DueRow): Promise<void> {
  const { db, now } = deps
  const { trigger } = JSON.parse(row.definition) as WorkflowDefinition
  const found = findTrigger(deps.connectors, trigger.connector, trigger.trigger)
  if (found?.kind !== 'clock') return
  const input = fill(found.fields, trigger.input, {}).input
  const id = crypto.randomUUID()

  const [started] = await db.batch([
    db
      .prepare(
        `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, wake_at, created_at)
         SELECT ?, w.owner_id, w.id, w.live_version, ?, ?, 'waiting', ?, ? FROM workflows w JOIN trigger_state t ON t.workflow_id = w.id
         WHERE w.id = ? AND w.is_on = 1 AND w.live_version = ? AND t.next_at = ?
         ON CONFLICT (workflow_id, trigger_key) DO NOTHING RETURNING id`,
      )
      .bind(id, `time:${row.next_at}`, JSON.stringify(found.data(input, row.next_at)), now() + SAFETY_NET, now(), row.workflow_id, row.live_version, row.next_at),
    // After a long stop only one run starts, not one for every time that was missed.
    db
      .prepare('UPDATE trigger_state SET next_at = ?, checked_at = ?, problem = NULL, needs_you = 0 WHERE workflow_id = ? AND next_at = ?')
      .bind(found.next(input, now()), now(), row.workflow_id, row.next_at),
  ])
  if (started!.results.length > 0) await enqueue(deps, id)
}

/** Asks the app for its newest items and starts a run for each one that is new. */
async function look(deps: EngineDeps, row: DueRow): Promise<void> {
  // First set the next time, so that two ticks never look together and a look
  // that breaks the server is not repeated every minute.
  const mine = await deps.db
    .prepare('UPDATE trigger_state SET next_at = ?, looking_since = ? WHERE workflow_id = ? AND next_at = ? RETURNING workflow_id')
    .bind(nextLook(deps.now(), row.every!), deps.now(), row.workflow_id, row.next_at)
    .first()
  if (mine === null) return

  const { trigger } = JSON.parse(row.definition) as WorkflowDefinition
  const found = await readItems(deps, row.owner_id, trigger)
  if (row.primed === 0) await rememberOnly(deps, row, found.items)
  else await startNew(deps, row, found)
}

/** On the whole minute, because the tick is never exactly on the second. */
function nextLook(now: number, every: number): number {
  return Math.floor(now / MINUTE) * MINUTE + every * MINUTE
}

interface Found {
  items: Item[]
  /** The same items with all their data. */
  complete: (some: Item[]) => Promise<Item[]>
}

async function readItems(deps: EngineDeps, ownerId: string, { connector, trigger, connection, input: saved }: TriggerDefinition): Promise<Found> {
  const found = findTrigger(deps.connectors, connector, trigger) as CheckTrigger | undefined
  if (found?.kind !== 'check') throw new StepError('permanent', `Lintel no longer knows how to look in “${connector}”.`)
  const { input, missing } = fill(found.fields, saved, {})
  if (missing.length > 0) throw new StepError('badData', `Fill in ${missing.map((label) => `“${label}”`).join(', ')} first.`)
  if (!connection && found.connection === 'required') throw new StepError('badData', 'Choose an account first.')

  const use = async <T>(work: (send: Request) => Promise<T>): Promise<T> => (connection ? withAccount(deps, ownerId, connection, work) : work(await openRequest(deps)))
  const byKey = new Map<string, Item>()
  for (const item of await use((send) => found.look(input, send))) {
    const key = await shortKey(item.key)
    if (!byKey.has(key)) byKey.set(key, { key, data: item.data })
  }
  return {
    items: [...byKey.values()],
    complete: async (some) => {
      if (!found.read || some.length === 0) return some
      const all = await use((send) => found.read!(input, some.map((item) => item.data), send))
      return some.map(({ key }, i) => ({ key, data: all[i]! }))
    },
  }
}

async function shortKey(key: string): Promise<string> {
  if (key.length <= 200) return key
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return `sha256:${[...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

const REMEMBER = `
  INSERT INTO seen_items (workflow_id, key, last_seen)
  SELECT w.id, j.value, ?1 FROM json_each(?2) j JOIN workflows w ON w.id = ?3 AND w.live_version = ?4 AND w.is_on = 1
  WHERE true ON CONFLICT (workflow_id, key) DO NOTHING`

/** The first look after switching on: everything that is already there counts as old. */
async function rememberOnly(deps: EngineDeps, row: DueRow, items: Item[]): Promise<void> {
  const { db, now } = deps
  await db.batch([
    db.prepare(REMEMBER).bind(now(), JSON.stringify(items.map((item) => item.key)), row.workflow_id, row.live_version),
    db
      .prepare(
        `UPDATE trigger_state SET primed = 1, looking_since = NULL, checked_at = ?1, found = ?2, problem = NULL, needs_you = 0
         WHERE workflow_id = ?3 AND (SELECT live_version FROM workflows WHERE id = ?3) = ?4`,
      )
      .bind(now(), items.length, row.workflow_id, row.live_version),
  ])
}

async function startNew(deps: EngineDeps, row: DueRow, { items, complete }: Found): Promise<void> {
  const { db, now } = deps
  const keys = JSON.stringify(items.map((item) => item.key))
  const { results } = await db
    .prepare('SELECT j.key AS i FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM seen_items s WHERE s.workflow_id = ? AND s.key = j.value) ORDER BY j.key')
    .bind(keys, row.workflow_id)
    .all<{ i: number }>()
  const fresh = await complete(results.slice(0, MOST_READ).map(({ i }) => items[i]!))

  const looked = db
    .prepare('UPDATE trigger_state SET looking_since = NULL, checked_at = ?, found = ?, problem = NULL, needs_you = 0 WHERE workflow_id = ? AND next_at IS NOT NULL')
    .bind(now(), items.length, row.workflow_id)

  if (fresh.length === 0) {
    await looked.run()
  } else {
    const many = fresh.length > MANY
    const [created] = await db.batch<{ id: string; blocked: number }>([
      // The key and its run are saved together, or not at all. A second look at
      // the same moment finds the key already there and starts nothing.
      db
        .prepare(
          `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, hold, message, blocked, wake_at, created_at)
           SELECT j.value ->> 'id', w.owner_id, w.id, w.live_version, 'item:' || (j.value ->> 'key'), j.value ->> 'data',
                  ?1, ?2, ?3, ?4 AND j.key >= w.max_at_once, CASE WHEN ?4 THEN ?5 + CASE WHEN j.key >= w.max_at_once THEN ${BLOCKED_NET} ELSE ${SAFETY_NET} END END, ?5 + j.key
           FROM json_each(?6) j JOIN workflows w ON w.id = ?7 AND w.live_version = ?8 AND w.is_on = 1
           WHERE NOT EXISTS (SELECT 1 FROM seen_items s WHERE s.workflow_id = w.id AND s.key = j.value ->> 'key')
           ON CONFLICT (workflow_id, trigger_key) DO NOTHING RETURNING id, blocked`,
        )
        .bind(
          many ? 'on hold' : 'waiting',
          many ? 'many' : null,
          many ? `${fresh.length} new items came at once. Lintel waits for you before it starts them.` : null,
          many ? 0 : 1,
          now(),
          JSON.stringify(fresh.map((item) => ({ id: crypto.randomUUID(), key: item.key, data: JSON.stringify(item.data) }))),
          row.workflow_id,
          row.live_version,
        ),
      db.prepare(REMEMBER).bind(now(), JSON.stringify(fresh.map((item) => item.key)), row.workflow_id, row.live_version),
      looked,
    ])
    if (!many) for (const run of created!.results) if (run.blocked === 0) await enqueue(deps, run.id)
  }

  if (row.tidied_at < now() - DAY) await tidy(deps, row.workflow_id, keys)
}

/** Once a day: note which items are still in the list, and forget the ones long gone. */
async function tidy({ db, now }: EngineDeps, workflowId: string, keys: string): Promise<void> {
  await db.batch([
    db.prepare('UPDATE seen_items SET last_seen = ? WHERE workflow_id = ? AND key IN (SELECT value FROM json_each(?))').bind(now(), workflowId, keys),
    db.prepare('DELETE FROM seen_items WHERE workflow_id = ? AND last_seen < ?').bind(workflowId, now() - FORGET_AFTER),
    db.prepare('UPDATE trigger_state SET tidied_at = ? WHERE workflow_id = ?').bind(now(), workflowId),
  ])
}

/** Keeps the reason, so the screens can show it. The next look comes by itself. */
async function report(deps: EngineDeps, row: DueRow, thrown: unknown): Promise<void> {
  let error: StepError
  if (thrown instanceof StepError) error = thrown
  else {
    console.error(JSON.stringify({ message: 'A trigger broke', workflowId: row.workflow_id, error: String(thrown) }))
    error = new StepError('temporary', 'Something inside Lintel broke while looking for something new.')
  }
  const askedToWait = deps.now() + Math.min(error.retryAfterMs ?? 0, DAY)
  await deps.db
    .prepare('UPDATE trigger_state SET looking_since = NULL, checked_at = ?, problem = ?, needs_you = ?, next_at = MAX(next_at, ?) WHERE workflow_id = ? AND next_at IS NOT NULL')
    .bind(deps.now(), error.message, error.kind === 'temporary' ? 0 : 1, askedToWait, row.workflow_id)
    .run()
}

/**
 * Switches a workflow on. A timed check first looks once and saves what already
 * exists, so old items never start a run. Throws if that look fails, and then
 * the workflow stays off. Returns false if there is no such workflow.
 */
export async function switchOn(deps: EngineDeps, ownerId: string, workflowId: string): Promise<boolean> {
  const { db, now } = deps
  const row = await db
    .prepare(
      `SELECT w.is_on, w.live_version, v.definition FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       WHERE w.id = ? AND w.owner_id = ?`,
    )
    .bind(workflowId, ownerId)
    .first<{ is_on: number; live_version: number; definition: string }>()
  if (row === null) return false
  if (row.is_on === 1) return true
  await checkSwitchedOn(deps, ownerId)

  const { trigger } = JSON.parse(row.definition) as WorkflowDefinition
  const kind = findTrigger(deps.connectors, trigger.connector, trigger.trigger)?.kind
  const items = kind === 'check' ? (await readItems(deps, ownerId, trigger)).items : []
  const { nextAt, every } = firstTime(deps, trigger)
  const [switched] = await db.batch([
    db.prepare('UPDATE workflows SET is_on = 1, updated_at = ?1, judged_from = ?1, switched_off = NULL WHERE id = ?2 AND live_version = ?3 RETURNING id').bind(now(), workflowId, row.live_version),
    db.prepare(REMEMBER).bind(now(), JSON.stringify(items.map((item) => item.key)), workflowId, row.live_version),
    db
      .prepare(
        `UPDATE trigger_state SET next_at = ?1, every = ?2, primed = 1, looking_since = NULL, checked_at = ?3, found = ?4, problem = NULL, needs_you = 0
         WHERE workflow_id = ?5 AND (SELECT live_version FROM workflows WHERE id = ?5) = ?6`,
      )
      .bind(kind === 'check' ? nextLook(now(), every!) : nextAt, every, kind === 'check' ? now() : null, kind === 'check' ? items.length : null, workflowId, row.live_version),
  ])
  if (switched!.results.length === 0) throw new StepError('temporary', 'The workflow was changed at the same moment. Try again.')
  return true
}

/** `because` is there if Lintel does it by itself. When you do it, you know why. */
export async function switchOff({ db, now }: EngineDeps, ownerId: string, workflowId: string, because: string | null = null): Promise<boolean> {
  const [changed] = await db.batch([
    db.prepare('UPDATE workflows SET is_on = 0, updated_at = ?, switched_off = ? WHERE id = ? AND owner_id = ? RETURNING id').bind(now(), because, workflowId, ownerId),
    db
      .prepare('UPDATE trigger_state SET next_at = NULL, looking_since = NULL, problem = NULL, needs_you = 0 WHERE workflow_id = (SELECT id FROM workflows WHERE id = ? AND owner_id = ?)')
      .bind(workflowId, ownerId),
    ...(because === null
      ? []
      : [db.prepare(`INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES (?, 'switched off by Lintel', ?, ?)`).bind(ownerId, workflowId, now())]),
  ])
  return changed!.results.length > 0
}

/** When the trigger is due for the first time, counted from now. */
function firstTime(deps: EngineDeps, trigger: TriggerDefinition): { nextAt: number | null; every: number | null } {
  const found = findTrigger(deps.connectors, trigger.connector, trigger.trigger)
  if (found?.kind === 'clock') return { nextAt: found.next(fill(found.fields, trigger.input, {}).input, deps.now()), every: null }
  if (found?.kind === 'check') return { nextAt: deps.now(), every: trigger.every ?? USUAL_EVERY }
  return { nextAt: null, every: null }
}

/**
 * Goes in the same transaction as publishing a version, before the revision
 * number moves. Another list has other items, so counting starts anew: the next
 * look saves what is there and runs nothing.
 */
export function onPublish(deps: EngineDeps, workflowId: string, revision: number, before: TriggerDefinition | null, after: TriggerDefinition): D1PreparedStatement[] {
  const { db } = deps
  const { nextAt, every } = firstTime(deps, after)
  const unchanged = `(SELECT revision FROM workflows WHERE id = ?1) = ?2`
  if (before && fingerprint(deps, before) === fingerprint(deps, after)) {
    if (every === null) return []
    return [
      db
        .prepare(`UPDATE trigger_state SET every = ?3, next_at = MIN(next_at, ?4) WHERE workflow_id = ?1 AND ${unchanged}`)
        .bind(workflowId, revision, every, nextLook(deps.now(), every)),
    ]
  }
  return [
    db.prepare(`DELETE FROM seen_items WHERE workflow_id = ?1 AND ${unchanged}`).bind(workflowId, revision),
    db
      .prepare(
        `UPDATE trigger_state SET primed = 0, looking_since = NULL, checked_at = NULL, found = NULL, problem = NULL, needs_you = 0, every = ?3,
           next_at = CASE WHEN (SELECT is_on FROM workflows WHERE id = ?1) = 1 THEN ?4 END
         WHERE workflow_id = ?1 AND ${unchanged}`,
      )
      .bind(workflowId, revision, every, nextAt),
  ]
}

function fingerprint(deps: EngineDeps, { connector, trigger, connection, input }: TriggerDefinition): string {
  const fields = findTrigger(deps.connectors, connector, trigger)?.fields ?? []
  return JSON.stringify([connector, trigger, connection ?? null, fill(fields, input, {}).input])
}

/** What would this trigger do? Starts and saves nothing. */
export async function previewTrigger(deps: EngineDeps, ownerId: string, trigger: TriggerDefinition): Promise<TriggerPreview | null> {
  const found = findTrigger(deps.connectors, trigger.connector, trigger.trigger)
  if (found?.kind === 'check') {
    const { items, complete } = await readItems(deps, ownerId, trigger)
    return { kind: 'items', count: items.length, items: (await complete(items.slice(-3))).reverse().map((item) => item.data) }
  }
  if (found?.kind !== 'clock') return null
  const input = fill(found.fields, trigger.input, {}).input
  const times: number[] = []
  for (let at = deps.now(); times.length < 3; ) times.push((at = found.next(input, at)))
  return { kind: 'times', times, timeZone: String(input['timeZone']) }
}

/** The data a schedule would start with at this moment, for "Run now". */
export function dataForNow(deps: EngineDeps, trigger: TriggerDefinition): Json | undefined {
  const found = findTrigger(deps.connectors, trigger.connector, trigger.trigger) as ScheduleTrigger | undefined
  return found?.kind === 'clock' ? found.data(fill(found.fields, trigger.input, {}).input, deps.now()) : undefined
}

/** You decide about the runs that were held because too many items came at once. */
export async function decideHeld(deps: EngineDeps, ownerId: string, workflowId: string, start: boolean): Promise<number> {
  const held = `workflow_id = ? AND owner_id = ? AND hold = 'many' AND status = 'on hold'`
  const { results } = await (
    start
      ? deps.db
          .prepare(`UPDATE runs SET status = 'waiting', hold = NULL, message = NULL, blocked = 1, wake_at = ? WHERE ${held} RETURNING id`)
          .bind(deps.now() + BLOCKED_NET, workflowId, ownerId)
      : deps.db
          .prepare(`UPDATE runs SET status = 'stopped', hold = NULL, message = 'You skipped this item.', finished_at = ? WHERE ${held} RETURNING id`)
          .bind(deps.now(), workflowId, ownerId)
  ).all()
  if (start && results.length > 0) await wakeSome(deps, workflowId)
  return results.length
}
