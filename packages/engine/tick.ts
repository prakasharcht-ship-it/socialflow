import { renewDue } from './connections.ts'
import { BLOCKED_NET, enqueue, wakeBlocked, wakeCallers, type EngineDeps } from './start.ts'
import { runDueTriggers } from './triggers.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const AT_ONCE = 40
const MAX_CRASHES = 5

/** Runs every minute. One part that breaks never keeps the others from working. */
export async function minuteTick(deps: EngineDeps, options: { keepHistoryDays: number }): Promise<void> {
  const parts = {
    'waking runs': () => wakeRuns(deps),
    'waking callers': () => wakeCallers(deps),
    triggers: () => runDueTriggers(deps),
    'renewing sign-ins': () => renewDue(deps),
    'deleting old history': () => deleteOld(deps, options.keepHistoryDays),
  }
  for (const [part, work] of Object.entries(parts)) {
    try {
      await work()
    } catch (error) {
      console.error(JSON.stringify({ message: `The minute tick failed at ${part}`, error: String(error) }))
    }
  }
}

/**
 * Finds runs whose wake-up time has passed: a retry that is due, a message the
 * queue lost, or a run left behind when the server stopped.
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
    db.prepare('UPDATE runs SET wake_at = ? WHERE wake_at <= ? AND blocked = 1 RETURNING workflow_id').bind(now + BLOCKED_NET, now),
  ])
  for (const id of new Set([...given!.results, ...blocked!.results].map((run) => run.workflow_id))) await wakeBlocked(deps, id)

  const due = await db
    .prepare(
      `UPDATE runs SET
         status = CASE status WHEN 'retrying' THEN 'waiting' WHEN 'delayed' THEN 'waiting' ELSE status END,
         crashes = crashes + (lease IS NOT NULL),
         lease = NULL,
         wake_at = ?2
       WHERE id IN (SELECT id FROM runs WHERE wake_at <= ?1 ORDER BY wake_at LIMIT ${AT_ONCE})
       RETURNING id`,
    )
    .bind(now, now + 2 * MINUTE)
    .all<{ id: string }>()
  for (const { id } of due.results) await enqueue(deps, id)
}

/** Once an hour, in small portions. */
async function deleteOld({ db, now }: EngineDeps, days: number): Promise<void> {
  if (Math.floor(now() / MINUTE) % 60 !== 7) return
  await db
    .prepare('DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE created_at < ?1 AND finished_at < ?1 ORDER BY created_at LIMIT 200)')
    .bind(now() - days * DAY)
    .run()
}
