import type { Connector } from '#connector-kit'
import type { Json } from '#shared'
import type { RunModel } from './ai.ts'
import { IS_ACTIVE } from './shares.ts'
import type { Vault } from './vault.ts'

const MINUTE = 60_000

/** If the queue loses a message, the minute tick sends it again after this. */
export const SAFETY_NET = 2 * MINUTE

/** Runs held back by the limit are woken by a finishing run. This is the backup. */
export const BLOCKED_NET = 15 * MINUTE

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
  /** The app that does this for the owner, such as Claude. Missing if it is the owner in person. */
  by?: string
}

export interface StartResult {
  runId: string
  /** The same event arrived before, so no new run was started. */
  duplicate: boolean
}

export interface StartOptions {
  workflowId: string
  key: string
  data: Json
  evenIfOff?: boolean
  replayOf?: string
  caller?: Caller
  /** Saves the run without starting it, with this reason. The person decides about it. */
  tooMany?: string | undefined
}

/** Who asked for a run, if that was a step of another run. */
export interface Caller {
  runId: string
  ownerId: string
  /** How many workflows called each other to get to the new run. */
  depth: number
}

/**
 * Creates a run and queues it. Returns null if the workflow does not exist, was
 * never published, is switched off, or belongs to somebody whose account is paused. The same key never starts a second run.
 * A run for a caller is not queued here, because the caller first has to save
 * that it waits.
 */
export async function startRun(deps: EngineDeps, options: StartOptions): Promise<StartResult | null> {
  const id = crypto.randomUUID()
  const now = deps.now()
  const { caller, tooMany } = options
  const created = await deps.db
    .prepare(
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, hold, message, wake_at, replay_of, called_by, depth, created_at)
       SELECT ?, owner_id, id, live_version, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM workflows
       WHERE id = ? AND live_version > 0 AND (is_on = 1 OR ? = 1) AND owner_id = COALESCE(?, owner_id) AND owner_id ${IS_ACTIVE}
       ON CONFLICT (workflow_id, trigger_key) DO NOTHING
       RETURNING id`,
    )
    .bind(
      id,
      options.key,
      JSON.stringify(options.data),
      tooMany === undefined ? 'waiting' : 'on hold',
      tooMany === undefined ? null : 'many',
      tooMany ?? null,
      tooMany === undefined ? now + SAFETY_NET : null,
      options.replayOf ?? null,
      caller?.runId ?? null,
      caller?.depth ?? 0,
      now,
      options.workflowId,
      options.evenIfOff ? 1 : 0,
      caller?.ownerId ?? null,
    )
    .first()

  if (created === null) {
    const before = await deps.db
      .prepare('SELECT id FROM runs WHERE workflow_id = ? AND trigger_key = ?')
      .bind(options.workflowId, options.key)
      .first<{ id: string }>()
    return before ? { runId: before.id, duplicate: true } : null
  }
  if (!caller && tooMany === undefined) await enqueue(deps, id)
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

/** Not free to run: someone else has it, or the workflow is at its limit. */
export async function holdBack(deps: EngineDeps, runId: string): Promise<void> {
  const held = await deps.db
    .prepare(
      `UPDATE runs SET blocked = 1, wake_at = ? WHERE id = ? AND status = 'waiting' AND lease IS NULL AND owner_id ${IS_ACTIVE}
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

/**
 * Wakes the runs that waited for the result of another run, now that it is over.
 * A run that ends does this for the one that called it. The minute tick does it
 * for all, so an end that happened in any other way is noticed too.
 */
export async function wakeCallers(deps: EngineDeps, runId?: string): Promise<void> {
  const { results } = await deps.db
    .prepare(
      `UPDATE runs SET status = 'waiting', waits_for = NULL, message = NULL, wake_at = ?1
       WHERE status = 'delayed' AND id IN (
         SELECT caller.id FROM runs caller LEFT JOIN runs called ON called.id = caller.waits_for
         WHERE caller.waits_for IS NOT NULL AND (called.id IS NULL OR called.finished_at IS NOT NULL) AND ${runId === undefined ? '?2 IS NULL' : 'caller.id = ?2'})
       RETURNING id`,
    )
    .bind(deps.now() + SAFETY_NET, runId ?? null)
    .all<{ id: string }>()
  for (const { id } of results) await enqueue(deps, id)
}
