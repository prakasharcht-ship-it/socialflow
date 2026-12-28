import type { Approved, Json, Review } from '#shared'
import { enqueue, SAFETY_NET, startRun, wakeBlocked, wakeCallers, type EngineDeps } from './start.ts'
import { countConfirmed } from './usage.ts'

export type ControlResult = { ok: true; runId: string } | { ok: false; why: string }

const NOT_POSSIBLE: ControlResult = { ok: false, why: 'This run has moved on in the meantime. Reload the page to see where it is now.' }

/** Continues from the step where it stopped, on the version it started with. */
export async function continueRun(deps: EngineDeps, ownerId: string, runId: string): Promise<ControlResult> {
  const can = `id = ? AND owner_id = ? AND lease IS NULL AND (status IN ('error', 'stopped', 'retrying') OR hold IN ('many', 'connection'))`
  const [, run] = await deps.db.batch([
    // So that the step knows that you want another try.
    deps.db
      .prepare(`UPDATE run_steps SET status = 'retrying' WHERE status IN ('error', 'on hold') AND run_id = ? AND position = (SELECT position FROM runs WHERE ${can})`)
      .bind(runId, runId, ownerId),
    deps.db
      .prepare(
        `UPDATE runs SET status = 'waiting', hold = NULL, hold_connection = NULL, waits_for = NULL, tries = 0, crashes = 0, message = NULL, finished_at = NULL, wake_at = ?
         WHERE ${can} RETURNING id`,
      )
      .bind(deps.now() + SAFETY_NET, runId, ownerId),
  ])
  return goOn(deps, runId, run!)
}

async function goOn(deps: EngineDeps, runId: string, moved: D1Result): Promise<ControlResult> {
  if (moved.results.length === 0) return NOT_POSSIBLE
  await enqueue(deps, runId)
  return { ok: true, runId }
}

/** Ends a delay early. */
export async function goOnNow(deps: EngineDeps, ownerId: string, runId: string): Promise<ControlResult> {
  const { db } = deps
  const now = deps.now()
  const can = `id = ? AND owner_id = ? AND status = 'delayed' AND waits_for IS NULL`
  const [, moved] = await db.batch([
    db.prepare(`UPDATE run_steps SET wait_until = ? WHERE run_id = ? AND position = (SELECT position FROM runs WHERE ${can})`).bind(now, runId, runId, ownerId),
    db.prepare(`UPDATE runs SET status = 'waiting', wake_at = ? WHERE ${can} RETURNING id`).bind(now + SAFETY_NET, runId, ownerId),
  ])
  return goOn(deps, runId, moved!)
}

const IN_LOOP = `COALESCE(json_array_length(place, '$.loops'), 0) > 0`

/** Leaves out the rest of a round that can not work, and goes on with the next item of the loop. */
export async function skipRound(deps: EngineDeps, ownerId: string, runId: string): Promise<ControlResult> {
  const { db } = deps
  const can = `id = ? AND owner_id = ? AND status = 'error' AND ${IN_LOOP}`
  const [, moved] = await db.batch([
    db.prepare(`UPDATE run_steps SET status = 'filtered' WHERE status = 'error' AND run_id = ? AND position = (SELECT position FROM runs WHERE ${can})`).bind(runId, runId, ownerId),
    db
      .prepare(`UPDATE runs SET status = 'waiting', tries = 0, crashes = 0, message = NULL, finished_at = NULL, wake_at = ? WHERE ${can} RETURNING id`)
      .bind(deps.now() + SAFETY_NET, runId, ownerId),
  ])
  return goOn(deps, runId, moved!)
}

/**
 * Starts a new run with the same trigger data, on the version that is live now.
 * `once` names this wish. The same wish twice, because the answer got lost on the
 * way, is still one run.
 */
export async function repeatWholeRun(deps: EngineDeps, ownerId: string, runId: string, once: string = crypto.randomUUID()): Promise<ControlResult> {
  const run = await deps.db
    .prepare('SELECT workflow_id, trigger_data FROM runs WHERE id = ? AND owner_id = ?')
    .bind(runId, ownerId)
    .first<{ workflow_id: string; trigger_data: string }>()
  if (run === null) return { ok: false, why: 'This run no longer exists.' }
  const started = await startRun(deps, {
    workflowId: run.workflow_id,
    key: `replay:${once}`,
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
       WHERE id = ? AND owner_id = ? AND status IN ('waiting', 'running', 'retrying', 'delayed', 'on hold') RETURNING workflow_id, called_by`,
    )
    .bind(deps.now(), runId, ownerId)
    .first<{ workflow_id: string; called_by: string | null }>()
  if (run === null) return NOT_POSSIBLE
  // What it started as a step belongs to it, so that stops as well.
  const called = await deps.db
    .prepare('SELECT called.id FROM runs caller JOIN runs called ON called.id = caller.waits_for WHERE caller.id = ? AND called.finished_at IS NULL')
    .bind(runId)
    .first<string>('id')
  if (called !== null) await stopRun(deps, ownerId, called)
  await wakeBlocked(deps, run.workflow_id)
  if (run.called_by !== null) await wakeCallers(deps, run.called_by)
  return { ok: true, runId }
}

/** The person has looked in the other app and knows what happened. */
export async function settleHold(deps: EngineDeps, ownerId: string, runId: string, answer: 'send again' | 'it worked'): Promise<ControlResult> {
  const { db } = deps
  const now = deps.now()
  const held = `SELECT id FROM runs WHERE id = ? AND owner_id = ? AND status = 'on hold' AND hold = 'unclear'`
  // The run then finds the finished step, and goes on after it.
  const results = await db.batch([
    ...(answer === 'it worked' ? [countConfirmed(deps, held, runId, ownerId)] : []),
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
        `UPDATE runs SET status = 'waiting', hold = NULL, tries = 0, crashes = 0, message = NULL, wake_at = ?
         WHERE id IN (${held}) RETURNING id`,
      )
      .bind(now + SAFETY_NET, runId, ownerId),
  ])
  return goOn(deps, runId, results.at(-1)!)
}

const REFUSED = 'You said no, so nothing was sent.'

/**
 * Your tap on a run that waits for you. With yes, it goes on with the text as you
 * left it. With no, nothing more happens. In a loop that is about this one item,
 * so the run goes on with the next.
 */
export async function decide(deps: EngineDeps, ownerId: string, runId: string, answer: { text: string } | 'no'): Promise<ControlResult> {
  const { db } = deps
  const now = deps.now()
  const waits = `r.id = ? AND r.owner_id = ? AND r.status = 'on hold' AND r.hold = 'decision'`
  const found = await db
    .prepare(`SELECT r.position, r.called_by, s.output, ${IN_LOOP} AS in_loop FROM runs r JOIN run_steps s ON s.run_id = r.id AND s.position = r.position WHERE ${waits}`)
    .bind(runId, ownerId)
    .first<{ position: number; called_by: string | null; output: string; in_loop: number }>()
  if (found === null) return NOT_POSSIBLE

  const review = JSON.parse(found.output) as Review
  let output: Approved | { approved: false } = { approved: false }
  if (answer !== 'no') {
    const { text } = answer
    if (review.most !== null && text.length > review.most) return { ok: false, why: `The text has ${text.length} characters. The most is ${review.most}.` }
    if (text.trim() === '' && review.pictures.length === 0 && !review.video) return { ok: false, why: 'There is no text and no picture. Write something first.' }
    output = { approved: true, text, pictures: review.pictures, video: review.video ?? '', changed: text !== review.text }
  }

  // Two taps at the same moment: the second one finds nothing that waits.
  const held = `SELECT r.id FROM runs r WHERE ${waits} AND r.position = ?`
  const goesOn = answer !== 'no' || found.in_loop === 1
  const [, moved] = await db.batch([
    db
      .prepare(`UPDATE run_steps SET status = ?, output = ?, notes = COALESCE(?, notes), finished_at = ? WHERE position = ? AND run_id IN (${held})`)
      .bind(answer === 'no' ? 'filtered' : 'success', JSON.stringify(output), answer === 'no' ? JSON.stringify([REFUSED]) : null, now, found.position, runId, ownerId, found.position),
    goesOn
      ? db
          .prepare(`UPDATE runs SET status = 'waiting', hold = NULL, tries = 0, crashes = 0, message = NULL, wake_at = ? WHERE id IN (${held}) RETURNING id`)
          .bind(now + SAFETY_NET, runId, ownerId, found.position)
      : db.prepare(`UPDATE runs SET status = 'filtered', hold = NULL, message = ?, finished_at = ? WHERE id IN (${held}) RETURNING id`).bind(REFUSED, now, runId, ownerId, found.position),
  ])
  if (goesOn) return goOn(deps, runId, moved!)
  if (moved!.results.length === 0) return NOT_POSSIBLE
  if (found.called_by !== null) await wakeCallers(deps, found.called_by)
  return { ok: true, runId }
}
