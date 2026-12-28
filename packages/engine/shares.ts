import { StepError } from '#connector-kit'
import type { FreeUse } from '#shared'
import type { EngineDeps } from './start.ts'
import { dayOf, nextDay } from './usage.ts'

/** The person whose Cloudflare account Lintel runs in. Everybody else came with an invitation. */
export const OWNER = 'owner'

/**
 * What one invited person can use. All of Lintel shares what Cloudflare gives for
 * free, so without this, one of them could stop the workflows of everybody.
 */
export const SHARE = {
  /** Actions in a month, if the owner chose nothing else. */
  actions: 300,
  /** Workflows that are switched on at the same time. */
  switchedOn: 5,
  /** Neurons of the AI in a day. */
  ai: 2_000,
  /** Messages in the queue in a day. Most steps are one message. */
  steps: 600,
}

/** What all invited people can use together in a day. The rest is always left for the owner. */
const TOGETHER = { ai: 6_000, steps: 2_000 }

/** Goes after a column with the id of a person. Nothing happens for somebody whose account is paused. */
export const IS_ACTIVE = 'NOT IN (SELECT id FROM users WHERE paused_at IS NOT NULL)'

/** The time until an app or the AI has something free again, with a minute to spare. */
export const untilTomorrow = (now: number): number => nextDay(now) - now + 60_000

/** Something that is possible, but not with the share of this person. */
export class ShareUsedUp extends StepError {}

/** Throws if this person can not ask the AI any more today. */
export async function checkAiShare({ db, now }: EngineDeps, ownerId: string): Promise<void> {
  if (ownerId === OWNER) return
  const { results } = await db
    .prepare(`SELECT owner_id, neurons FROM ai_use WHERE day = ? AND owner_id <> '${OWNER}'`)
    .bind(dayOf(now()))
    .all<{ owner_id: string; neurons: number }>()
  const own = results.find((row) => row.owner_id === ownerId)?.neurons ?? 0
  const together = results.reduce((sum, row) => sum + row.neurons, 0)
  if (own < SHARE.ai && together < TOGETHER.ai) return
  throw new ShareUsedUp('temporary', 'There is no free AI left for you today. Lintel goes on by itself when the new day starts.', { retryAfterMs: untilTomorrow(now()) })
}

/** Counts one more message for somebody who was invited, and says what was used today. */
export function countStep({ db, now }: EngineDeps, ownerId: string): D1PreparedStatement {
  return db
    .prepare('INSERT INTO step_use (owner_id, day, messages) VALUES (?, ?, 1) ON CONFLICT (owner_id, day) DO UPDATE SET messages = messages + 1')
    .bind(ownerId, dayOf(now()))
}

export function readSteps({ db, now }: EngineDeps, ownerId: string): D1PreparedStatement {
  return db
    .prepare('SELECT COALESCE(SUM(messages) FILTER (WHERE owner_id = ?1), 0) AS own, COALESCE(SUM(messages), 0) AS together FROM step_use WHERE day = ?2')
    .bind(ownerId, dayOf(now()))
}

export interface StepsUsed {
  own: number
  together: number
}

export const isStepShareUsedUp = ({ own, together }: StepsUsed): boolean => own > SHARE.steps || together > TOGETHER.steps

/** For whatever starts a run from outside, before it is started. */
export async function hasStepsLeft(deps: EngineDeps, ownerId: string): Promise<boolean> {
  return ownerId === OWNER || !isStepShareUsedUp((await readSteps(deps, ownerId).first<StepsUsed>())!)
}

/** The part of the free steps that an invited person used today. */
export async function readStepUse(deps: EngineDeps, ownerId: string): Promise<FreeUse> {
  const { own } = (await readSteps(deps, ownerId).first<StepsUsed>())!
  return { used: Math.min(own, SHARE.steps), free: SHARE.steps, resetsAt: nextDay(deps.now()) }
}

/** Throws if this person has as many workflows switched on as their share allows. */
export async function checkSwitchedOn({ db }: EngineDeps, ownerId: string): Promise<void> {
  if (ownerId === OWNER) return
  const on = await db.prepare('SELECT COUNT(*) AS n FROM workflows WHERE owner_id = ? AND is_on = 1').bind(ownerId).first<number>('n')
  if (on! >= SHARE.switchedOn) throw new ShareUsedUp('permanent', `You have ${SHARE.switchedOn} workflows switched on, and that is the most. Switch another one off first.`)
}
