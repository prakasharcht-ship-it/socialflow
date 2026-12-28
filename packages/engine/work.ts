import { StepError, type Action } from '#connector-kit'
import type { Json, JsonObject, Review, StepDefinition } from '#shared'
import { ConnectionProblem, type OpenConnection } from './connections.ts'
import { roundName, type Ended, type Move, type Place } from './route.ts'
import { enqueue, SAFETY_NET, wakeBlocked, wakeCallers, type EngineDeps } from './start.ts'
import { untilTomorrow } from './shares.ts'
import { countAction } from './usage.ts'

const MINUTE = 60_000

/** Waits before trying again: about 1, 5, 30 and 120 minutes. Then stop. */
const RETRY_AFTER = [1 * MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE]
const LONGEST_WAIT = 24 * 60 * MINUTE

/** Longer than any step can take, so an expired lease means the server stopped. */
export const LEASE = 2 * MINUTE
/** For a step that can take minutes. Cloudflare stops a turn after 15. */
const SLOW_LEASE = 10 * MINUTE

/** Per step, input and output together have to fit in one database row of 2 MB. */
export const MAX_SAVED = 300_000

export interface RunRow {
  id: string
  owner_id: string
  workflow_id: string
  version: number
  trigger_data: string
  position: number
  place: string | null
  tries: number
  called_by: string | null
  depth: number
}

/** The step that is being done right now, with everything needed to save how it went. */
export interface Turn {
  /** The how-manieth thing this run does. Each round of a loop counts on. */
  position: number
  place: Place
  step: StepDefinition
  action: Action
  input: JsonObject
  /** The input without anything secret. */
  shown: JsonObject
  notes: string[]
  /** Failed tries before this one. */
  tries: number
  /** An earlier request, sent after this time, may have arrived without an answer. */
  unsureSince: number | null
  account?: OpenConnection
}

interface Values {
  output?: Json
  error?: string
  items?: Json[]
  waitUntil?: number
}

/**
 * Saves what happened. Each method is one transaction, so a run can never
 * remember half of a step.
 */
export class Work {
  private readonly deps: EngineDeps
  private readonly run: RunRow
  private readonly lease: string

  constructor(deps: EngineDeps, run: RunRow, lease: string) {
    this.deps = deps
    this.run = run
    this.lease = lease
  }

  /** False if the run is not ours any more, because it was stopped. Then nothing may be sent. */
  async markStarted(turn: Turn): Promise<boolean> {
    const { db, now } = this.deps
    const [started] = await db.batch([
      this.saveStep(turn, 'running', {}, { onlyIfOurs: true }),
      ...(turn.action.slow ? [db.prepare('UPDATE runs SET wake_at = ? WHERE id = ? AND lease = ?').bind(now() + SLOW_LEASE, this.run.id, this.lease)] : []),
    ])
    return started!.meta.changes > 0
  }

  /**
   * Saving the step and moving on happen together, or not at all. False if this
   * turn is over: the run is done, or no longer ours, or `stay` was not asked.
   */
  async finishStep(turn: Turn, output: Json, move: Move, stay: boolean, items?: Json[]): Promise<boolean> {
    const { action, position } = turn
    if (action.local) return this.moveOn([this.saveStep(turn, 'success', { output, ...(items ? { items } : {}) }, { onlyIfOurs: true })], position, move, stay)
    // The app has already done its work, so that is saved even if the run was stopped meanwhile.
    const saveStep = this.deps.db
      .prepare(`UPDATE run_steps SET status = 'success', output = ?, error = NULL, finished_at = ? WHERE run_id = ? AND position = ?`)
      .bind(toSave(output), this.deps.now(), this.run.id, position)
    return this.moveOn([countAction(this.deps, this.run, position), saveStep], position, move, stay)
  }

  /** The rest of this round is left out, for example because a filter said no. */
  async finishRound(turn: Turn, output: Json, because: string, move: Move, stay: boolean): Promise<boolean> {
    return this.moveOn([this.saveStep({ ...turn, notes: [...turn.notes, because] }, 'filtered', { output }, { onlyIfOurs: true })], turn.position, move, stay)
  }

  /** The step was finished outside of a turn, for example by your tap. */
  async passBy(position: number, move: Move): Promise<boolean> {
    return this.moveOn([], position, move, true)
  }

  private async moveOn(before: D1PreparedStatement[], position: number, { place, ended }: Move, stay: boolean): Promise<boolean> {
    const { db, now } = this.deps
    const isOver = place.at === null
    const moved = db
      .prepare(
        isOver
          ? `UPDATE runs SET status = 'success', position = ?1, place = ?2, tries = 0, crashes = 0, lease = NULL, wake_at = NULL, finished_at = ?3 WHERE id = ?4 AND lease = ?5 RETURNING id`
          : `UPDATE runs SET position = ?1, place = ?2, tries = 0, crashes = 0, lease = ${stay ? 'lease' : 'NULL'}, wake_at = ?3 WHERE id = ?4 AND lease = ?5 RETURNING id`,
      )
      .bind(position + 1, JSON.stringify(place), now() + (isOver ? 0 : stay ? LEASE : SAFETY_NET), this.run.id, this.lease)
    const ours = await persist(async () => (await db.batch([...before, ...ended.map((loop) => this.collect(loop)), moved])).at(-1)!.results.length > 0)
    if (isOver) await this.freePlace()
    else if (!stay) await enqueue(this.deps, this.run.id)
    return ours && !isOver && stay
  }

  /** A loop is over: puts together what the last step of each round gave. A round that was left halfway gave nothing. */
  private collect({ step, rounds, loops }: Ended): D1PreparedStatement {
    const all = Array.from({ length: rounds }, (_, i) => roundName([...loops, { step, round: i + 1, of: rounds }]))
    return this.deps.db
      .prepare(
        `UPDATE run_steps SET finished_at = ?5, output = json_set(output, '$.results', json((
           SELECT CASE WHEN COALESCE(SUM(LENGTH(gave)), 0) > ${MAX_SAVED} THEN '"${TOO_LONG}"' ELSE json_group_array(json(gave)) END FROM (
             SELECT output AS gave FROM run_steps WHERE run_id = ?1 AND position IN (
               SELECT MAX(position) FROM run_steps WHERE run_id = ?1 AND round IN (SELECT value FROM json_each(?2)) GROUP BY round HAVING MIN(status = 'success') = 1
             ) ORDER BY position))))
         WHERE run_id = ?1 AND round = ?3 AND step_key = ?4`,
      )
      .bind(this.run.id, JSON.stringify(all), roundName(loops), step, this.deps.now())
  }

  /**
   * Changes what the workflow remembers, in the same transaction that finishes
   * the step. All of it happens only while the run is still at this step, so a
   * second try after a crash or a lost answer changes nothing. Returns what the
   * step gives, or null if the run is not ours any more.
   */
  async finishRemembering(turn: Turn, name: string, change: { set: Json } | { add: number }, move: Move): Promise<Json | null> {
    const { db, now } = this.deps
    const here = `EXISTS (SELECT 1 FROM runs WHERE id = ?1 AND lease = ?2 AND position = ?3)`
    const old = `(SELECT value FROM storage WHERE workflow_id = ?4 AND name = ?5)`
    const adds = 'add' in change
    // Counting starts from 0 if there is nothing yet, or no number.
    const before = adds ? `CASE WHEN json_type(${old}) IN ('integer', 'real') THEN ${old} ->> '$' ELSE 0 END` : `json(COALESCE(${old}, 'null'))`
    const value = adds ? `json(${before} + ?6)` : 'json(?6)'
    const bind = (sql: string, ...more: (string | number)[]) =>
      db.prepare(sql).bind(this.run.id, this.lease, turn.position, this.run.workflow_id, name, adds ? change.add : JSON.stringify(change.set), ...more)
    return persist(async () => {
      const results = await db.batch<{ output: string }>([
        this.saveStep(turn, 'success', { output: null }, { onlyIfOurs: true, at: turn.position }),
        bind(`UPDATE run_steps SET output = json_object('value', ${value}, 'before', ${before}) WHERE run_id = ?1 AND position = ?3 AND ${here}`),
        bind(
          `INSERT INTO storage (workflow_id, name, value, updated_at) SELECT ?4, ?5, ${value}, ?7 WHERE ${here}
           ON CONFLICT (workflow_id, name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          now(),
        ),
        ...move.ended.map((loop) => this.collect(loop)),
        db
          .prepare('UPDATE runs SET position = ?1 + 1, place = ?2, tries = 0, crashes = 0, wake_at = ?3 WHERE id = ?4 AND lease = ?5 AND position = ?1')
          .bind(turn.position, JSON.stringify(move.place), now() + LEASE, this.run.id, this.lease),
        // With a lost answer, the first try has moved on, and this reads what it did.
        db
          .prepare(`SELECT s.output FROM run_steps s JOIN runs r ON r.id = s.run_id WHERE s.run_id = ? AND s.position = ? AND s.status = 'success' AND r.lease = ?`)
          .bind(this.run.id, turn.position, this.lease),
      ])
      const output = results.at(-1)!.results[0]?.output
      return output === undefined ? null : (JSON.parse(output) as Json)
    })
  }

  async finishRun(): Promise<void> {
    await this.endRun('success', null).run()
    await this.freePlace()
  }

  async stopHere(turn: Turn, output: Json, because: string): Promise<void> {
    await this.deps.db.batch([this.saveStep(turn, 'filtered', { output }), this.endRun('filtered', because)])
    await this.freePlace()
  }

  /** Something that this step waited for was stopped by you. */
  async stopToo(turn: Turn, because: string): Promise<void> {
    await this.deps.db.batch([this.saveStep(turn, 'on hold', { error: because }), this.endRun('stopped', because)])
    await this.freePlace()
  }

  async fail(turn: Pick<Turn, 'position' | 'place' | 'step' | 'shown' | 'notes'>, error: StepError): Promise<void> {
    await this.deps.db.batch([this.saveStep(turn, 'error', { error: error.message }), this.endRun('error', error.message)])
    await this.freePlace()
  }

  /** A finished turn that has to go through the queue, to give other runs a chance. */
  async letOthersGo(): Promise<void> {
    await this.deps.db.prepare('UPDATE runs SET lease = NULL, wake_at = ? WHERE id = ? AND lease = ?').bind(this.deps.now() + SAFETY_NET, this.run.id, this.lease).run()
    await enqueue(this.deps, this.run.id)
  }

  /** The run uses nothing until then. The step is not done yet, so it says itself when the time has come. */
  async sleep(turn: Turn, until: number, output: Json): Promise<void> {
    await this.deps.db.batch([this.saveStep(turn, 'on hold', { output, waitUntil: until }), this.delay(until)])
    await this.freePlace()
  }

  /** It woke up too early, for example because you stopped it and let it go on. */
  async sleepOn(until: number): Promise<void> {
    await this.delay(until).run()
    await this.freePlace()
  }

  private delay(until: number): D1PreparedStatement {
    return this.deps.db.prepare(`UPDATE runs SET status = 'delayed', crashes = 0, lease = NULL, wake_at = ?, message = NULL WHERE id = ? AND lease = ?`).bind(until, this.run.id, this.lease)
  }

  /** The other run wakes this one when it is over. False if you stopped this one in the meantime. */
  async waitForRun(turn: Turn, calledRun: string, message: string): Promise<boolean> {
    const [, waits] = await this.deps.db.batch([
      this.saveStep(turn, 'on hold', {}, { onlyIfOurs: true }),
      this.deps.db
        .prepare(`UPDATE runs SET status = 'delayed', waits_for = ?, crashes = 0, lease = NULL, wake_at = NULL, message = ? WHERE id = ? AND lease = ? RETURNING id`)
        .bind(calledRun, message, this.run.id, this.lease),
    ])
    await this.freePlace()
    return waits!.results.length > 0
  }

  async handleError(turn: Turn, thrown: unknown): Promise<void> {
    const { action, step, input, tries, account } = turn
    let error: StepError
    if (thrown instanceof StepError) error = thrown
    else {
      console.error(JSON.stringify({ message: 'A connector broke', runId: this.run.id, step: step.connector, error: String(thrown) }))
      error = new StepError('permanent', 'Something inside Lintel broke while doing this step. This is a bug in Lintel, not in your workflow.')
    }
    const { db, now } = this.deps
    const mayHaveArrived = turn.unsureSince !== null || (error.received === 'unknown' && action.repeat(input) === 'ask')
    if (error.kind === 'signIn' && account && !(error instanceof ConnectionProblem)) error = (await account.refused(error.message)) ?? error
    if (error instanceof ConnectionProblem) return this.waitForAccount(turn, error, mayHaveArrived)

    const wait = RETRY_AFTER[tries]
    if (mayHaveArrived && (!action.find || error.kind !== 'temporary' || wait === undefined)) return this.hold(turn, error.message)
    if (error.kind !== 'temporary') return this.fail(turn, error)
    if (wait === undefined) return this.fail(turn, new StepError('temporary', `${error.message} Lintel tried ${tries + 1} times and gave up.`))
    const wakeAt = now() + Math.min(Math.max(wait, error.retryAfterMs ?? 0), LONGEST_WAIT)
    const message = mayHaveArrived ? `${error.message} It may have arrived anyway, so Lintel looks there before it sends anything again.` : error.message
    await db.batch([
      this.saveStep(turn, 'retrying', { error: message }),
      ...(mayHaveArrived ? [this.markUnsure(turn.position)] : []),
      db
        .prepare(`UPDATE runs SET status = 'retrying', tries = ?, crashes = 0, lease = NULL, wake_at = ?, message = ? WHERE id = ? AND lease = ?`)
        .bind(tries + 1, wakeAt, message, this.run.id, this.lease),
    ])
    await this.freePlace()
  }

  /** From now on Lintel looks first, or asks. The step keeps its start time, so that is where the search begins. */
  private markUnsure(position: number): D1PreparedStatement {
    return this.deps.db.prepare('UPDATE run_steps SET unsure_since = COALESCE(unsure_since, started_at) WHERE run_id = ? AND position = ?').bind(this.run.id, position)
  }

  /** What there is to see is saved with the step. The run uses nothing while it waits. */
  async waitForTap(turn: Turn, show: Review): Promise<void> {
    await this.putOnHold(turn, { output: show as unknown as Json }, 'decision', 'Waiting for your OK.')
  }

  /** Nothing is lost: the run goes on from this step when the account works again. */
  private async waitForAccount(turn: Turn, problem: ConnectionProblem, mayHaveArrived: boolean): Promise<void> {
    await this.putOnHold(turn, { error: problem.message }, 'connection', problem.message, { mayHaveArrived, connectionId: problem.connectionId })
  }

  /** The monthly limit is reached. The step has not begun, so there is nothing to save about it. */
  async waitForRoom(limit: number, isShare: boolean): Promise<void> {
    const actions = `${limit.toLocaleString('en')} ${limit === 1 ? 'action' : 'actions'} a month`
    const message = isShare
      ? `Your part of ${actions} is used up. This goes on when the next month begins, or when the person who invited you gives you more.`
      : `Your limit of ${actions} is reached. This goes on when the next month begins, or when you raise the limit.`
    await this.deps.db
      .prepare(`UPDATE runs SET status = 'on hold', hold = 'limit', crashes = 0, lease = NULL, wake_at = NULL, message = ? WHERE id = ? AND lease = ?`)
      .bind(message, this.run.id, this.lease)
      .run()
    await this.freePlace()
  }

  /** Somebody who was invited has used their part of the free steps. Nothing of this step has begun. */
  async waitForTomorrow(): Promise<void> {
    const now = this.deps.now()
    await this.deps.db
      .prepare(`UPDATE runs SET status = 'delayed', crashes = 0, lease = NULL, wake_at = ?, message = 'There are no free steps left for you today. This goes on by itself tomorrow.' WHERE id = ? AND lease = ?`)
      .bind(now + untilTomorrow(now), this.run.id, this.lease)
      .run()
    await this.freePlace()
  }

  /** The app may or may not have done the work. Only a person can tell. */
  async hold(turn: Turn, why: string): Promise<void> {
    const message = `${why} It is not clear whether the other app got the request. Check there first, then choose what to do.`
    await this.putOnHold(turn, { error: message }, 'unclear', message, { mayHaveArrived: true })
  }

  private async putOnHold(turn: Turn, values: Values, why: string, message: string, { mayHaveArrived = false, connectionId = null as string | null } = {}): Promise<void> {
    await this.deps.db.batch([
      this.saveStep(turn, 'on hold', values),
      ...(mayHaveArrived ? [this.markUnsure(turn.position)] : []),
      this.deps.db
        .prepare(`UPDATE runs SET status = 'on hold', hold = ?, hold_connection = ?, crashes = 0, lease = NULL, wake_at = NULL, message = ? WHERE id = ? AND lease = ?`)
        .bind(why, connectionId, message, this.run.id, this.lease),
    ])
    await this.freePlace()
  }

  private saveStep(
    { position, place, step, shown, notes }: Pick<Turn, 'position' | 'place' | 'step' | 'shown' | 'notes'>,
    status: string,
    { output, error, items, waitUntil }: Values,
    { onlyIfOurs = false, at = -1 } = {},
  ): D1PreparedStatement {
    const now = this.deps.now()
    // A step that was marked as started keeps its start time and its count. So
    // does one that waited on purpose, because the waiting was part of it.
    const waited = `(run_steps.status = 'on hold' AND run_steps.error IS NULL)`
    return this.deps.db
      .prepare(
        `INSERT INTO run_steps (run_id, position, round, step_key, connector, action, status, input, notes, output, error, items, wait_until, started_at, finished_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15
         WHERE ?16 = 0 OR EXISTS (SELECT 1 FROM runs WHERE id = ?1 AND lease = ?17 AND ?18 IN (-1, position))
         ON CONFLICT (run_id, position) DO UPDATE SET
           attempts = attempts + (excluded.status = 'running' OR (run_steps.status <> 'running' AND NOT ${waited})),
           started_at = CASE WHEN (run_steps.status = 'running' AND excluded.status <> 'running') OR ${waited} THEN started_at ELSE excluded.started_at END,
           status = excluded.status, input = excluded.input, notes = excluded.notes, items = excluded.items, wait_until = excluded.wait_until,
           output = excluded.output, error = excluded.error, finished_at = excluded.finished_at`,
      )
      .bind(
        this.run.id,
        position,
        roundName(place.loops),
        step.key,
        step.connector,
        step.action,
        status,
        toSave(shown),
        notes.length > 0 ? JSON.stringify(notes) : null,
        output === undefined ? null : toSave(output),
        error ?? null,
        items ? JSON.stringify(items) : null,
        waitUntil ?? null,
        now,
        status === 'running' ? null : now,
        onlyIfOurs ? 1 : 0,
        this.lease,
        at,
      )
  }

  private endRun(status: string, message: string | null): D1PreparedStatement {
    return this.deps.db
      .prepare(`UPDATE runs SET status = ?, message = ?, lease = NULL, wake_at = NULL, finished_at = ? WHERE id = ? AND lease = ?`)
      .bind(status, message, this.deps.now(), this.run.id, this.lease)
  }

  /** This run is over or waits, so another one may go. If it was called, its caller may be waiting for exactly this. */
  private async freePlace(): Promise<void> {
    await wakeBlocked(this.deps, this.run.workflow_id)
    if (this.run.called_by !== null) await wakeCallers(this.deps, this.run.called_by)
  }
}

/** The app has already done its work, or something was counted. Try hard to remember that. */
export async function persist<T>(save: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await save()
    } catch (error) {
      if (attempt >= 4) throw error
      await scheduler.wait(200 * 4 ** (attempt - 1))
    }
  }
}

const TOO_LONG = '(too long to keep)'

export function toSave(value: Json): string {
  const text = JSON.stringify(value)
  return text.length <= MAX_SAVED ? text : JSON.stringify(TOO_LONG)
}
