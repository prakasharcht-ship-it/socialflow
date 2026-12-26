import { enqueue, wakeBlocked, type EngineDeps } from './runs.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const AT_ONCE = 40
const MAX_CRASHES = 5

/**
 * Runs every minute. Finds runs whose wake-up time has passed: a retry that is
 * due, a message the queue lost, or a run left behind when the server stopped.
 */
export async function minuteTick(deps: EngineDeps, options: { keepHistoryDays: number }): Promise<void> {
  const { db } = deps
  const now = deps.now()

  // The server stopped again and again on the same step. Trying forever would
  // use up the free allowance.
  const stuck = `status = 'running' AND lease IS NOT NULL AND wake_at <= ?1 AND crashes >= ${MAX_CRASHES - 1}`
  const message = `This step stopped unexpectedly ${MAX_CRASHES} times. It may need more processing time than the free plan allows.`
  const [, given] = await db.batch<{ workflow_id: string }>([
    db
      .prepare(`UPDATE run_steps SET status = 'error', error = ?2, finished_at = ?1 WHERE status = 'running' AND run_id IN (SELECT id FROM runs WHERE ${stuck})`)
      .bind(now, message),
    db
      .prepare(`UPDATE runs SET status = 'error', message = ?2, lease = NULL, wake_at = NULL, finished_at = ?1 WHERE ${stuck} RETURNING workflow_id`)
      .bind(now, message),
  ])
  for (const { workflow_id } of given!.results) await wakeBlocked(deps, workflow_id)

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

  // Once an hour, delete old history in small portions.
  if (Math.floor(now / MINUTE) % 60 === 7) {
    await db
      .prepare('DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE created_at < ? AND finished_at IS NOT NULL ORDER BY created_at LIMIT 200)')
      .bind(now - options.keepHistoryDays * DAY)
      .run()
  }
}
