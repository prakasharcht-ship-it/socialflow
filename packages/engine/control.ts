import type { Approved, Json, Review } from '#shared'
import { enqueue, startRun, wakeBlocked, type EngineDeps } from './runs.ts'

export type ControlResult = { ok: true; runId: string } | { ok: false; why: string }

const NOT_POSSIBLE: ControlResult = { ok: false, why: 'This run has moved on in the meantime. Reload the page to see where it is now.' }

/** Continues from the step where it stopped, on the version it started with. */
export async function continueRun(deps: EngineDeps, ownerId: string, runId: string): Promise<ControlResult> {
  const run = await deps.db
    .prepare(
      `UPDATE runs SET status = 'waiting', hold = NULL, hold_connection = NULL, tries = 0, crashes = 0, message = NULL, finished_at = NULL, wake_at = ?
       WHERE id = ? AND owner_id = ? AND lease IS NULL AND (status IN ('error', 'stopped', 'retrying') OR hold IN ('many', 'connection')) RETURNING id`,
    )
    .bind(deps.now() + 120_000, runId, ownerId)
    .first()
  if (run === null) return NOT_POSSIBLE
  await enqueue(deps, runId)
  return { ok: true, runId }
}

/** Starts a new run with the same trigger data, on the version that is live now. */
export async function repeatWholeRun(deps: EngineDeps, ownerId: string, runId: string): Promise<ControlResult> {
  const run = await deps.db
    .prepare('SELECT workflow_id, trigger_data FROM runs WHERE id = ? AND owner_id = ?')
    .bind(runId, ownerId)
    .first<{ workflow_id: string; trigger_data: string }>()
  if (run === null) return { ok: false, why: 'This run no longer exists.' }
  const started = await startRun(deps, {
    workflowId: run.workflow_id,
    key: `replay:${crypto.randomUUID()}`,
    data: JSON.parse(run.trigger_data) as Json,
    evenIfOff: true,
    replayOf: runId,
  })
  return started ? { ok: true, runId: started.runId } : NOT_POSSIBLE
}

/** Stops a run. A request that is already on its way can not be called back. */
export async function stopRun(deps: EngineDeps, ownerId: string, runId: string): Promise<ControlResult> {
  const run = await deps.db
    .prepare(
      `UPDATE runs SET status = 'stopped', message = 'You stopped this run.', hold = NULL, hold_connection = NULL, lease = NULL, wake_at = NULL, blocked = 0, finished_at = ?
       WHERE id = ? AND owner_id = ? AND status IN ('waiting', 'running', 'retrying', 'delayed', 'on hold') RETURNING workflow_id`,
    )
    .bind(deps.now(), runId, ownerId)
    .first<{ workflow_id: string }>()
  if (run === null) return NOT_POSSIBLE
  await wakeBlocked(deps, run.workflow_id)
  return { ok: true, runId }
}

/** The person has looked in the other app and knows what happened. */
export async function settleHold(deps: EngineDeps, ownerId: string, runId: string, answer: 'send again' | 'it worked'): Promise<ControlResult> {
  const { db } = deps
  const now = deps.now()
  const held = `SELECT id FROM runs WHERE id = ? AND owner_id = ? AND status = 'on hold' AND hold = 'unclear'`
  const [, moved] = await db.batch<{ id: string }>([
    answer === 'it worked'
      ? db
          .prepare(
            `UPDATE run_steps SET status = 'success', output = '{"confirmedByYou":true}', error = NULL, finished_at = ?
             WHERE status = 'on hold' AND run_id IN (${held})`,
          )
          .bind(now, runId, ownerId)
      : db.prepare(`UPDATE run_steps SET status = 'retrying', unsure_since = NULL WHERE status = 'on hold' AND run_id IN (${held})`).bind(runId, ownerId),
    db
      .prepare(
        `UPDATE runs SET status = 'waiting', hold = NULL, position = position + ?, tries = 0, crashes = 0, message = NULL, wake_at = ?
         WHERE id IN (${held}) RETURNING id`,
      )
      .bind(answer === 'it worked' ? 1 : 0, now + 120_000, runId, ownerId),
  ])
  if (moved!.results.length === 0) return NOT_POSSIBLE
  await enqueue(deps, runId)
  return { ok: true, runId }
}

const REFUSED = 'You said no, so nothing was sent.'

/** Your tap on a run that waits for you. With yes, it goes on with the text as you left it. */
export async function decide(deps: EngineDeps, ownerId: string, runId: string, answer: { text: string } | 'no'): Promise<ControlResult> {
  const { db } = deps
  const now = deps.now()
  const waits = `r.id = ? AND r.owner_id = ? AND r.status = 'on hold' AND r.hold = 'decision'`
  const found = await db
    .prepare(`SELECT r.position, s.output FROM runs r JOIN run_steps s ON s.run_id = r.id AND s.position = r.position WHERE ${waits}`)
    .bind(runId, ownerId)
    .first<{ position: number; output: string }>()
  if (found === null) return NOT_POSSIBLE

  const review = JSON.parse(found.output) as Review
  let output: Approved | { approved: false } = { approved: false }
  if (answer !== 'no') {
    const { text } = answer
    if (review.most !== null && text.length > review.most) return { ok: false, why: `The text has ${text.length} characters. The most is ${review.most}.` }
    if (text.trim() === '' && review.pictures.length === 0) return { ok: false, why: 'There is no text and no picture. Write something first.' }
    output = { approved: true, text, pictures: review.pictures, changed: text !== review.text }
  }

  // Two taps at the same moment: the second one finds nothing that waits.
  const held = `SELECT r.id FROM runs r WHERE ${waits} AND r.position = ?`
  const [, moved] = await db.batch<{ id: string }>([
    db
      .prepare(`UPDATE run_steps SET status = ?, output = ?, finished_at = ? WHERE position = ? AND run_id IN (${held})`)
      .bind(answer === 'no' ? 'filtered' : 'success', JSON.stringify(output), now, found.position, runId, ownerId, found.position),
    answer === 'no'
      ? db.prepare(`UPDATE runs SET status = 'filtered', hold = NULL, message = ?, finished_at = ? WHERE id IN (${held}) RETURNING id`).bind(REFUSED, now, runId, ownerId, found.position)
      : db
          .prepare(`UPDATE runs SET status = 'waiting', hold = NULL, position = position + 1, tries = 0, crashes = 0, message = NULL, wake_at = ? WHERE id IN (${held}) RETURNING id`)
          .bind(now + 120_000, runId, ownerId, found.position),
  ])
  if (moved!.results.length === 0) return NOT_POSSIBLE
  if (answer !== 'no') await enqueue(deps, runId)
  return { ok: true, runId }
}
