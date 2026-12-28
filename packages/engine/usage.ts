import type { FreeUse } from '#shared'
import type { EngineDeps } from './start.ts'

/** One message is written, read and deleted, and Cloudflare counts all three. */
const OPERATIONS = 3
const FREE_OPERATIONS_PER_DAY = 10_000
const DAY = 24 * 60 * 60_000

/** Cloudflare counts in UTC, so Lintel does too. */
export const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10)
export const monthOf = (time: number): string => new Date(time).toISOString().slice(0, 7)
export const nextDay = (now: number): number => (Math.floor(now / DAY) + 1) * DAY

const ONE_MORE = 'ON CONFLICT (owner_id, month, workflow_id) DO UPDATE SET actions = actions + 1'

/**
 * Counts an action that another app has done. Goes right before the statement
 * that marks the step as done, in the same transaction. So a second try after a
 * lost answer finds a finished step and counts nothing.
 */
export function countAction({ db, now }: EngineDeps, run: { id: string; owner_id: string; workflow_id: string }, position: number): D1PreparedStatement {
  return db
    .prepare(`INSERT INTO usage (owner_id, month, workflow_id, actions) SELECT ?, ?, ?, 1 FROM run_steps WHERE run_id = ? AND position = ? AND status <> 'success' ${ONE_MORE}`)
    .bind(run.owner_id, monthOf(now()), run.workflow_id, run.id, position)
}

/** The same for a step that the person says has worked. `held` finds the run, if it still waits for this answer. */
export function countConfirmed({ db, now }: EngineDeps, held: string, ...values: string[]): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO usage (owner_id, month, workflow_id, actions)
       SELECT r.owner_id, ?, r.workflow_id, 1 FROM runs r JOIN run_steps s ON s.run_id = r.id AND s.position = r.position AND s.status = 'on hold' WHERE r.id IN (${held}) ${ONE_MORE}`,
    )
    .bind(monthOf(now()), ...values)
}

/** The smaller one of two limits: yours, and the one that the owner gave you. Empty if there is none. */
const LIMIT = 'MIN(COALESCE(u.month_limit, u.allowance), COALESCE(u.allowance, u.month_limit))'
const USED = `(SELECT COALESCE(SUM(actions), 0) FROM usage WHERE owner_id = u.id AND month = ?1)`

export interface Limit {
  /** The most actions in this month, or null. */
  most: number | null
  /** The part of a person who was invited. They can not make it larger. */
  allowance: number | null
  used: number
}

export function readLimit({ db, now }: EngineDeps, ownerId: string): D1PreparedStatement {
  return db.prepare(`SELECT ${LIMIT} AS most, u.allowance, ${USED} AS used FROM users u WHERE u.id = ?2`).bind(monthOf(now()), ownerId)
}

/** For the minute tick: a new month has begun, or you raised the limit. */
export async function releaseLimited({ db, now }: EngineDeps): Promise<void> {
  await db
    .prepare(
      // Every minute, so it must never look through all old runs.
      `UPDATE runs INDEXED BY runs_held SET status = 'waiting', hold = NULL, message = NULL, wake_at = ?2
       WHERE hold = 'limit' AND status = 'on hold' AND owner_id IN (SELECT u.id FROM users u WHERE ${LIMIT} IS NULL OR ${LIMIT} > ${USED})`,
    )
    .bind(monthOf(now()), now())
    .run()
}

export function countMessage({ db, now }: EngineDeps): D1PreparedStatement {
  return db.prepare('INSERT INTO queue_use (day, messages) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET messages = messages + 1').bind(dayOf(now()))
}

/** How much of the free queue was used today. */
export async function readQueueUse({ db, now }: EngineDeps): Promise<FreeUse> {
  const messages = await db.prepare('SELECT messages FROM queue_use WHERE day = ?').bind(dayOf(now())).first<number>('messages')
  return { used: (messages ?? 0) * OPERATIONS, free: FREE_OPERATIONS_PER_DAY, resetsAt: nextDay(now()) }
}
