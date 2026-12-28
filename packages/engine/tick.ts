import { renewDue } from './connections.ts'
import { BLOCKED_NET, enqueue, wakeBlocked, wakeCallers, type EngineDeps } from './start.ts'
import { IS_ACTIVE, OWNER } from './shares.ts'
import { runDueTriggers, switchOff } from './triggers.ts'
import { dayOf, releaseLimited } from './usage.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const AT_ONCE = 40
const MAX_CRASHES = 5

/** A workflow that fails this often helps nobody, and uses up the free allowance. */
const FAILING = { days: 7, moreRunsThan: 20, share: 0.95 }
/** For the numbers of each day. Those of each month stay. */
const KEEP_DAY_COUNTS = 60 * DAY
/** For the list of what you changed. */
const KEEP_LOG = 365 * DAY

/** How the last ring of the clock went, so that somebody notices when it stops. */
export interface Clock {
  /** When it last got to its end. */
  at: number
  /** The parts that fail, and since when. */
  broken: Record<string, number>
}

export async function readClock({ db }: EngineDeps): Promise<Clock | null> {
  const saved = await db.prepare(`SELECT value FROM settings WHERE key = 'clock'`).first<string>('value')
  return saved === null ? null : (JSON.parse(saved) as Clock)
}

/**
 * Runs every minute. One part that breaks never keeps the others from working.
 * `more` is work that does not belong to the engine.
 */
export async function minuteTick(deps: EngineDeps, more: Record<string, () => Promise<void>> = {}): Promise<void> {
  const before = await readClock(deps).catch(() => null)
  const broken: Clock['broken'] = {}
  const parts: Record<string, () => Promise<void>> = {
    'the monthly limit': () => releaseLimited(deps),
    'runs that wait': () => wakeRuns(deps),
    'workflows that wait for each other': () => wakeCallers(deps),
    'schedules and timed checks': () => runDueTriggers(deps),
    'renewing sign-ins': () => renewDue(deps),
    'switching off what keeps failing': () => switchOffFailing(deps),
    'deleting old history': () => deleteOld(deps),
    ...more,
  }
  for (const [part, work] of Object.entries(parts)) {
    try {
      await work()
    } catch (error) {
      broken[part] = before?.broken[part] ?? deps.now()
      console.error(JSON.stringify({ message: `The minute tick failed at ${part}`, error: String(error) }))
    }
  }
  const clock: Clock = { at: deps.now(), broken }
  await deps.db
    .prepare(`INSERT INTO settings (key, value) VALUES ('clock', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
    .bind(JSON.stringify(clock))
    .run()
}

/**
 * Finds runs whose wake-up time has passed: a retry that is due, a message the
 * queue lost, or a run left behind when the server stopped. Those of the owner go
 * first, so that other people never slow them down.
 */
async function wakeRuns(deps: EngineDeps): Promise<void> {
  const { db } = deps
  const now = deps.now()

  // The server stopped again and again on the same step. Trying forever would
  // use up the free allowance.
  const stuck = `status = 'running' AND lease IS NOT NULL AND wake_at <= ?1 AND crashes >= ${MAX_CRASHES - 1}`
  const message = `This step stopped unexpectedly ${MAX_CRASHES} times. It may need more processing time than the free plan allows.`
  const [, given, blocked] = await db.batch<{ workflow_id: string }>([
    db
      .prepare(`UPDATE run_steps SET status = 'error', error = ?2, finished_at = ?1, unsure_since = COALESCE(unsure_since, started_at) WHERE status = 'running' AND run_id IN (SELECT id FROM runs WHERE ${stuck})`)
      .bind(now, message),
    db
      .prepare(`UPDATE runs SET status = 'error', message = ?2, lease = NULL, wake_at = NULL, finished_at = ?1 WHERE ${stuck} RETURNING workflow_id`)
      .bind(now, message),
    // Runs in a long line are not queued one by one, because that would use up
    // the free queue. One per workflow is enough to get the line moving.
    db.prepare(`UPDATE runs SET wake_at = ? WHERE wake_at <= ? AND blocked = 1 AND owner_id ${IS_ACTIVE} RETURNING workflow_id`).bind(now + BLOCKED_NET, now),
  ])
  for (const id of new Set([...given!.results, ...blocked!.results].map((run) => run.workflow_id))) await wakeBlocked(deps, id)

  const due = await db
    .prepare(
      `UPDATE runs SET
         status = CASE status WHEN 'retrying' THEN 'waiting' WHEN 'delayed' THEN 'waiting' ELSE status END,
         crashes = crashes + (lease IS NOT NULL),
         lease = NULL,
         wake_at = ?2
       WHERE id IN (SELECT id FROM runs WHERE wake_at <= ?1 AND owner_id ${IS_ACTIVE} ORDER BY owner_id <> '${OWNER}', wake_at LIMIT ${AT_ONCE})
       RETURNING id`,
    )
    .bind(now, now + 2 * MINUTE)
    .all<{ id: string }>()
  for (const { id } of due.results) await enqueue(deps, id)
}

/** Looks every five minutes, and only at workflows that failed since the last time. */
async function switchOffFailing(deps: EngineDeps): Promise<void> {
  const { db } = deps
  const now = deps.now()
  if (Math.floor(now / MINUTE) % 5 !== 0) return
  const { results } = await db
    .prepare(
      `SELECT w.id, w.owner_id, COUNT(*) AS runs, SUM(r.status = 'error') AS failed
       FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.created_at >= MAX(?1, w.judged_from) AND r.status IN ('success', 'filtered', 'error')
       WHERE w.is_on = 1 AND w.id IN (SELECT workflow_id FROM runs WHERE status = 'error' AND finished_at > ?2)
       GROUP BY w.id HAVING runs > ${FAILING.moreRunsThan} AND failed >= runs * ${FAILING.share}`,
    )
    .bind(now - FAILING.days * DAY, now - 6 * MINUTE)
    .all<{ id: string; owner_id: string; runs: number; failed: number }>()
  for (const { id, owner_id, runs, failed } of results) {
    await switchOff(deps, owner_id, id, `${failed} of ${runs} runs failed in the last ${FAILING.days} days, so Lintel switched it off. Look at what went wrong, put it right, and switch it on again.`)
  }
}

/** Once an hour, in small portions. */
async function deleteOld({ db, now }: EngineDeps): Promise<void> {
  if (Math.floor(now() / MINUTE) % 60 !== 7) return
  const { results: owners } = await db.prepare('SELECT id, keep_days FROM users').all<{ id: string; keep_days: number }>()
  await db.batch([
    ...owners.flatMap(({ id, keep_days }) => [
      db
        .prepare('DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE owner_id = ?1 AND created_at < ?2 AND finished_at < ?2 ORDER BY created_at LIMIT 200)')
        .bind(id, now() - keep_days * DAY),
      db.prepare('DELETE FROM audit_log WHERE owner_id = ? AND created_at < ?').bind(id, now() - KEEP_LOG),
    ]),
    ...['ai_use', 'queue_use', 'step_use'].map((table) => db.prepare(`DELETE FROM ${table} WHERE day < ?`).bind(dayOf(now() - KEEP_DAY_COUNTS))),
  ])
}
