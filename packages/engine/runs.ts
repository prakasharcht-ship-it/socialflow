import { StepError, type Action, type ActionContext, type ActionResult, type Connector } from '#connector-kit'
import type { Json, JsonObject, Review, StepDefinition, WorkflowDefinition } from '#shared'
import { makeAi, type RunModel } from './ai.ts'
import { ConnectionProblem, openConnection, type OpenConnection } from './connections.ts'
import { fill, isEmpty } from './fill.ts'
import { findAction } from './find.ts'
import { request } from './outbound.ts'
import type { Vault } from './vault.ts'

const MINUTE = 60_000

/** Waits before trying again: about 1, 5, 30 and 120 minutes. Then stop. */
const RETRY_AFTER = [1 * MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE]
const LONGEST_WAIT = 24 * 60 * MINUTE

/** Longer than any step can take, so an expired lease means the server stopped. */
const LEASE = 2 * MINUTE
/** For a step that can take minutes. Cloudflare stops a turn after 15. */
const SLOW_LEASE = 10 * MINUTE

/** If the queue loses a message, the minute tick sends it again after this. */
export const SAFETY_NET = 2 * MINUTE

/** Runs held back by the limit are woken by a finishing run. This is the backup. */
export const BLOCKED_NET = 15 * MINUTE

/** Per step, input and output together have to fit in one database row of 2 MB. */
const MAX_SAVED = 300_000

export interface EngineDeps {
  db: D1Database
  connectors: Connector[]
  /** Puts a run in the queue, so a worker takes its next step. */
  enqueue: (runId: string) => Promise<void>
  fetch: typeof fetch
  now: () => number
  /** Locks keys and passwords before they are saved. */
  vault: Vault
  ai: RunModel
}

export interface StartResult {
  runId: string
  /** The same event arrived before, so no new run was started. */
  duplicate: boolean
}

/**
 * Creates a run and queues it. Returns null if the workflow does not exist, was
 * never published or is switched off. The same key never starts a second run.
 */
export async function startRun(
  deps: EngineDeps,
  options: { workflowId: string; key: string; data: Json; evenIfOff?: boolean; replayOf?: string },
): Promise<StartResult | null> {
  const id = crypto.randomUUID()
  const now = deps.now()
  const created = await deps.db
    .prepare(
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, wake_at, replay_of, created_at)
       SELECT ?, owner_id, id, live_version, ?, ?, 'waiting', ?, ?, ? FROM workflows
       WHERE id = ? AND live_version > 0 AND (is_on = 1 OR ? = 1)
       ON CONFLICT (workflow_id, trigger_key) DO NOTHING
       RETURNING id`,
    )
    .bind(
      id,
      options.key,
      JSON.stringify(options.data),
      now + SAFETY_NET,
      options.replayOf ?? null,
      now,
      options.workflowId,
      options.evenIfOff ? 1 : 0,
    )
    .first()

  if (created === null) {
    const before = await deps.db
      .prepare('SELECT id FROM runs WHERE workflow_id = ? AND trigger_key = ?')
      .bind(options.workflowId, options.key)
      .first<{ id: string }>()
    return before ? { runId: before.id, duplicate: true } : null
  }
  await enqueue(deps, id)
  return { runId: id, duplicate: false }
}

/** The run is already saved, so a queue problem only means a short delay. */
export async function enqueue(deps: EngineDeps, runId: string): Promise<void> {
  try {
    await deps.enqueue(runId)
  } catch (error) {
    console.error(JSON.stringify({ message: 'Could not queue a run. The minute tick will.', runId, error: String(error) }))
  }
}

interface RunRow {
  id: string
  owner_id: string
  workflow_id: string
  version: number
  trigger_data: string
  position: number
  tries: number
}

interface StepRow {
  position: number
  step_key: string
  status: string
  output: string | null
  started_at: number
  unsure_since: number | null
}

/** The step that is being done right now, with everything needed to save how it went. */
interface Turn {
  position: number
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

/**
 * Does the next step of a run. Steps that need no other app are done together
 * with the step after them. Safe to call twice for the same run: only one caller
 * gets the lease, the other does nothing.
 */
export async function advance(deps: EngineDeps, runId: string): Promise<void> {
  const { db } = deps
  const lease = crypto.randomUUID()

  const run = await db
    .prepare(
      `UPDATE runs SET status = 'running', lease = ?1, wake_at = ?2, blocked = 0, message = NULL
       WHERE id = ?3 AND lease IS NULL AND (
         status = 'running' OR (
           status = 'waiting' AND
           (SELECT COUNT(*) FROM runs AS other WHERE other.workflow_id = runs.workflow_id AND other.status = 'running')
             < (SELECT max_at_once FROM workflows WHERE workflows.id = runs.workflow_id)
         )
       )
       RETURNING id, owner_id, workflow_id, version, trigger_data, position, tries`,
    )
    .bind(lease, deps.now() + LEASE, runId)
    .first<RunRow>()

  if (run === null) return holdBack(deps, runId)

  const [versions, saved, settings] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT definition FROM workflow_versions WHERE workflow_id = ? AND version = ?').bind(run.workflow_id, run.version),
    db.prepare('SELECT position, step_key, status, output, started_at, unsure_since FROM run_steps WHERE run_id = ?').bind(run.id),
    db.prepare(`SELECT value FROM settings WHERE key = 'host'`),
  ])
  const definition = JSON.parse(String(versions!.results[0]!['definition'])) as WorkflowDefinition
  const stepRows = saved!.results as unknown as StepRow[]
  const ownHost = (settings!.results[0]?.['value'] as string | undefined) ?? null

  const data: JsonObject = { trigger: JSON.parse(run.trigger_data) as Json }
  for (const row of stepRows) {
    if (row.status === 'success') data[row.step_key] = JSON.parse(row.output ?? 'null') as Json
  }

  const work = new Work(deps, run, lease)
  const before = (at: number) => stepRows.find((row) => row.position === at)

  let position = run.position
  // If you stopped the run while a step was busy, that step may have finished
  // after all. A finished step is never done again.
  while (before(position)?.status === 'success') position++
  // Two tries of the same step can never both be "running". If this one still
  // is, the server stopped in the middle of it.
  const interrupted = before(position)?.status === 'running'

  let first = true
  for (;;) {
    const step = definition.steps[position]
    if (step === undefined) return work.finish('success', null)

    const action = findAction(deps.connectors, step.connector, step.action)
    if (action === undefined) {
      return work.fail(position, step, {}, [], new StepError('permanent', `Lintel no longer knows how to do “${step.connector}”.`))
    }

    const { input, missing, notes } = fill(action.fields, step.input, data)
    const shown = action.hide?.(input) ?? input
    if (missing.length > 0) {
      const list = missing.map((label) => `“${label}”`).join(', ')
      return work.fail(position, step, shown, notes, new StepError('badData', `Empty after filling in the data: ${list}.`))
    }

    const turn: Turn = { position, step, action, input, shown, notes, tries: first ? run.tries : 0, unsureSince: null }
    if (first && action.repeat(input) === 'ask') {
      turn.unsureSince = before(position)?.unsure_since ?? (interrupted ? before(position)!.started_at : null)
      if (turn.unsureSince !== null && !action.find) return work.hold(position, step, shown, notes, 'Lintel stopped in the middle of this step.')
    }

    let result: ActionResult
    try {
      const { account, context } = await equip(deps, run.owner_id, step, action, ownHost, `${run.id}-${step.key}`)
      if (account) turn.account = account
      const arrived = turn.unsureSince === null ? null : await action.find!(input, { ...context, since: turn.unsureSince })
      turn.unsureSince = null
      if (arrived !== null) result = { do: 'next', output: arrived }
      else {
        if (!action.local) await work.markStarted(position, step, action, shown, notes)
        result = await action.run(input, context)
      }
    } catch (error) {
      return work.handleError(turn, error)
    }

    const isLast = position + 1 >= definition.steps.length
    if (result.do === 'stop') return work.stopHere(position, step, shown, notes, result)
    if (result.do === 'wait') return work.waitForTap(position, step, shown, notes, result.show)
    data[step.key] = result.output
    // Straight on only after a local step. One step that calls an app per turn
    // keeps every turn small, and gives other runs a chance.
    const goOn = action.local === true && !isLast
    await work.saveSuccess(position, step, action, shown, notes, result.output, goOn ? 'keep' : isLast ? 'finish' : 'release')
    if (!goOn) return
    position++
    first = false
  }
}

/** Gives a step what it needs to do its work: its account, the internet and the AI. */
export async function equip(
  deps: EngineDeps,
  ownerId: string,
  step: StepDefinition,
  action: Action,
  ownHost: string | null,
  requestKey: string,
): Promise<{ account?: OpenConnection; context: ActionContext }> {
  if (!step.connection && action.connection === 'required') throw new StepError('badData', 'This step has no account yet. Choose one in the workflow.')
  const account = step.connection ? await openConnection(deps, ownerId, step.connection) : undefined
  return {
    ...(account ? { account } : {}),
    context: {
      request: account?.request ?? ((url, init) => request({ fetch: deps.fetch, ownHost }, url, init)),
      ai: makeAi(deps, ownerId),
      leftEmpty: (field) => isEmpty(step.input[field] ?? null),
      requestKey,
    },
  }
}

/** Saves what happened. Each method is one transaction. */
class Work {
  private readonly deps: EngineDeps
  private readonly run: RunRow
  private readonly lease: string

  constructor(deps: EngineDeps, run: RunRow, lease: string) {
    this.deps = deps
    this.run = run
    this.lease = lease
  }

  async markStarted(position: number, step: StepDefinition, action: Action, input: JsonObject, notes: string[]): Promise<void> {
    const { db, now } = this.deps
    await db.batch([
      this.saveStep(position, step, 'running', { input, notes }),
      ...(action.slow ? [db.prepare('UPDATE runs SET wake_at = ? WHERE id = ? AND lease = ?').bind(now() + SLOW_LEASE, this.run.id, this.lease)] : []),
    ])
  }

  /** Saving the step and moving on happen together, or not at all. */
  async saveSuccess(
    position: number,
    step: StepDefinition,
    action: Action,
    input: JsonObject,
    notes: string[],
    output: Json,
    then: 'keep' | 'release' | 'finish',
  ): Promise<void> {
    const { db, now } = this.deps
    const saveStep = action.local
      ? this.saveStep(position, step, 'success', { input, notes, output })
      : this.endStep(position, 'success', output, null)
    const moveOn =
      then === 'finish'
        ? db
            .prepare(
              `UPDATE runs SET status = 'success', position = ?, tries = 0, crashes = 0, lease = NULL, wake_at = NULL, finished_at = ?
               WHERE id = ? AND lease = ?`,
            )
            .bind(position + 1, now(), this.run.id, this.lease)
        : db
            .prepare(
              `UPDATE runs SET position = ?, tries = 0, crashes = 0, lease = ?, wake_at = ? WHERE id = ? AND lease = ?`,
            )
            .bind(position + 1, then === 'keep' ? this.lease : null, now() + (then === 'keep' ? LEASE : SAFETY_NET), this.run.id, this.lease)

    // The app has already done its work. Try hard to remember that.
    await persist(() => db.batch([saveStep, moveOn]))
    if (then === 'release') await enqueue(this.deps, this.run.id)
    if (then === 'finish') await this.wakeBlocked()
  }

  async finish(status: 'success', message: string | null): Promise<void> {
    await this.endRun(status, message).run()
    await this.wakeBlocked()
  }

  async stopHere(position: number, step: StepDefinition, input: JsonObject, notes: string[], result: { output: Json; because: string }): Promise<void> {
    await this.deps.db.batch([
      this.saveStep(position, step, 'filtered', { input, notes, output: result.output }),
      this.endRun('filtered', result.because),
    ])
    await this.wakeBlocked()
  }

  async fail(position: number, step: StepDefinition, input: JsonObject, notes: string[], error: StepError): Promise<void> {
    await this.deps.db.batch([
      this.saveStep(position, step, 'error', { input, notes, error: error.message }),
      this.endRun('error', error.message),
    ])
    await this.wakeBlocked()
  }

  async handleError(turn: Turn, thrown: unknown): Promise<void> {
    const { position, step, action, input, shown, notes, tries, account } = turn
    let error: StepError
    if (thrown instanceof StepError) error = thrown
    else {
      console.error(JSON.stringify({ message: 'A connector broke', runId: this.run.id, step: step.connector, error: String(thrown) }))
      error = new StepError('permanent', 'Something inside Lintel broke while doing this step. This is a bug in Lintel, not in your workflow.')
    }
    const { db, now } = this.deps
    const mayHaveArrived = turn.unsureSince !== null || (error.received === 'unknown' && action.repeat(input) === 'ask')
    if (error.kind === 'signIn' && account && !(error instanceof ConnectionProblem)) error = (await account.refused(error.message)) ?? error
    if (error instanceof ConnectionProblem) return this.waitForAccount(position, step, shown, notes, error, mayHaveArrived)

    const wait = RETRY_AFTER[tries]
    if (mayHaveArrived && (!action.find || error.kind !== 'temporary' || wait === undefined)) return this.hold(position, step, shown, notes, error.message)
    if (error.kind !== 'temporary') return this.fail(position, step, shown, notes, error)
    if (wait === undefined) {
      const message = `${error.message} Lintel tried ${tries + 1} times and gave up.`
      return this.fail(position, step, shown, notes, new StepError('temporary', message))
    }
    const wakeAt = now() + Math.min(Math.max(wait, error.retryAfterMs ?? 0), LONGEST_WAIT)
    const message = mayHaveArrived ? `${error.message} It may have arrived anyway, so Lintel looks there before it sends anything again.` : error.message
    await db.batch([
      this.saveStep(position, step, 'retrying', { input: shown, notes, error: message }),
      ...(mayHaveArrived ? [this.markUnsure(position)] : []),
      db
        .prepare(`UPDATE runs SET status = 'retrying', tries = ?, crashes = 0, lease = NULL, wake_at = ?, message = ? WHERE id = ? AND lease = ?`)
        .bind(tries + 1, wakeAt, message, this.run.id, this.lease),
    ])
    await this.wakeBlocked()
  }

  /** From now on Lintel looks first. The step keeps its start time, so that is where the search begins. */
  private markUnsure(position: number): D1PreparedStatement {
    return this.deps.db.prepare('UPDATE run_steps SET unsure_since = COALESCE(unsure_since, started_at) WHERE run_id = ? AND position = ?').bind(this.run.id, position)
  }

  /** What there is to see is saved with the step. The run uses nothing while it waits. */
  async waitForTap(position: number, step: StepDefinition, input: JsonObject, notes: string[], show: Review): Promise<void> {
    const { db } = this.deps
    await db.batch([
      this.saveStep(position, step, 'on hold', { input, notes, output: show as unknown as Json }),
      db
        .prepare(`UPDATE runs SET status = 'on hold', hold = 'decision', crashes = 0, lease = NULL, wake_at = NULL, message = 'Waiting for your OK.' WHERE id = ? AND lease = ?`)
        .bind(this.run.id, this.lease),
    ])
    await this.wakeBlocked()
  }

  /** Nothing is lost: the run goes on from this step when the account works again. */
  async waitForAccount(position: number, step: StepDefinition, input: JsonObject, notes: string[], problem: ConnectionProblem, mayHaveArrived: boolean): Promise<void> {
    const { db } = this.deps
    await db.batch([
      this.saveStep(position, step, 'on hold', { input, notes, error: problem.message }),
      ...(mayHaveArrived ? [this.markUnsure(position)] : []),
      db
        .prepare(
          `UPDATE runs SET status = 'on hold', hold = 'connection', hold_connection = ?, crashes = 0, lease = NULL, wake_at = NULL, message = ? WHERE id = ? AND lease = ?`,
        )
        .bind(problem.connectionId, problem.message, this.run.id, this.lease),
    ])
    await this.wakeBlocked()
  }

  /** The app may or may not have done the work. Only a person can tell. */
  async hold(position: number, step: StepDefinition, input: JsonObject, notes: string[], why: string): Promise<void> {
    const message = `${why} It is not clear whether the other app got the request. Check there first, then choose what to do.`
    const { db } = this.deps
    await db.batch([
      this.saveStep(position, step, 'on hold', { input, notes, error: message }),
      db
        .prepare(`UPDATE runs SET status = 'on hold', hold = 'unclear', lease = NULL, wake_at = NULL, message = ? WHERE id = ? AND lease = ?`)
        .bind(message, this.run.id, this.lease),
    ])
    await this.wakeBlocked()
  }

  private saveStep(
    position: number,
    step: StepDefinition,
    status: string,
    values: { input: JsonObject; notes: string[]; output?: Json; error?: string },
  ): D1PreparedStatement {
    const now = this.deps.now()
    // A step that was marked as started keeps its start time and its count.
    return this.deps.db
      .prepare(
        `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, input, notes, output, error, started_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT (run_id, position) DO UPDATE SET
           attempts = attempts + (run_steps.status <> 'running' OR excluded.status = 'running'),
           started_at = CASE WHEN run_steps.status = 'running' AND excluded.status <> 'running' THEN started_at ELSE excluded.started_at END,
           status = excluded.status, input = excluded.input, notes = excluded.notes,
           output = excluded.output, error = excluded.error, finished_at = excluded.finished_at`,
      )
      .bind(
        this.run.id,
        position,
        step.key,
        step.connector,
        step.action,
        status,
        toSave(values.input),
        values.notes.length > 0 ? JSON.stringify(values.notes) : null,
        values.output === undefined ? null : toSave(values.output),
        values.error ?? null,
        now,
        status === 'running' ? null : now,
      )
  }

  private endStep(position: number, status: string, output: Json, error: string | null): D1PreparedStatement {
    return this.deps.db
      .prepare('UPDATE run_steps SET status = ?, output = ?, error = ?, finished_at = ? WHERE run_id = ? AND position = ?')
      .bind(status, toSave(output), error, this.deps.now(), this.run.id, position)
  }

  private endRun(status: string, message: string | null): D1PreparedStatement {
    return this.deps.db
      .prepare(`UPDATE runs SET status = ?, message = ?, lease = NULL, wake_at = NULL, finished_at = ? WHERE id = ? AND lease = ?`)
      .bind(status, message, this.deps.now(), this.run.id, this.lease)
  }

  private async wakeBlocked(): Promise<void> {
    await wakeBlocked(this.deps, this.run.workflow_id)
  }
}

/** Not free to run: someone else has it, or the workflow is at its limit. */
async function holdBack(deps: EngineDeps, runId: string): Promise<void> {
  const held = await deps.db
    .prepare(
      `UPDATE runs SET blocked = 1, wake_at = ? WHERE id = ? AND status = 'waiting' AND lease IS NULL
       RETURNING workflow_id,
         (SELECT COUNT(*) FROM runs AS other WHERE other.workflow_id = runs.workflow_id AND other.status = 'running')
           < (SELECT max_at_once FROM workflows WHERE workflows.id = runs.workflow_id) AS free`,
    )
    .bind(deps.now() + BLOCKED_NET, runId)
    .first<{ workflow_id: string; free: number }>()
  // A place may have come free just before this run was marked.
  if (held?.free === 1) await wakeBlocked(deps, held.workflow_id)
}

/** Many runs became ready at once. Lets as many go as may run together. */
export async function wakeSome(deps: EngineDeps, workflowId: string): Promise<void> {
  const places = await deps.db.prepare('SELECT max_at_once FROM workflows WHERE id = ?').bind(workflowId).first<number>('max_at_once')
  for (let i = 0; i < (places ?? 0); i++) if (!(await wakeBlocked(deps, workflowId))) return
}

/** A place came free, so let the oldest held-back run of this workflow go. */
export async function wakeBlocked(deps: EngineDeps, workflowId: string): Promise<boolean> {
  const next = await deps.db
    .prepare(
      `UPDATE runs SET blocked = 0, wake_at = ?
       WHERE id = (SELECT id FROM runs INDEXED BY runs_blocked WHERE workflow_id = ? AND blocked = 1 AND status = 'waiting' ORDER BY created_at LIMIT 1)
       RETURNING id`,
    )
    .bind(deps.now() + SAFETY_NET, workflowId)
    .first<{ id: string }>()
  if (next) await enqueue(deps, next.id)
  return next !== null
}

export async function persist(save: () => Promise<unknown>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await save()
      return
    } catch (error) {
      if (attempt >= 4) throw error
      await scheduler.wait(200 * 4 ** (attempt - 1))
    }
  }
}

export function toSave(value: Json): string {
  const text = JSON.stringify(value)
  return text.length <= MAX_SAVED ? text : JSON.stringify('(too long to keep)')
}
