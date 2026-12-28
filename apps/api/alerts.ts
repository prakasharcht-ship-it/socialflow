import { StepError } from '#connector-kit'
import { dayOf, IS_ACTIVE, monthOf, OWNER, readAiUse, readLimit, readOwnHost, readQueueUse, readStepUse, withAccount, type EngineDeps, type Limit } from '#engine'
import type { FreeUse } from '#shared'
import { listAttention } from './attention.ts'
import { push, pushKey, type Device } from './push.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** From here on, something free counts as nearly used up. */
export const NEARLY = 0.8
/** The free plan has this much room for one database. */
export const ROOM = 500_000_000
/** The same thing is told again only if it went away in between, and not more often than this. */
const QUIET_FOR = HOUR
/** Something that failed a moment ago may not be saved everywhere yet. It is told a minute later. */
const JUST_NOW = 5_000
/** More than this at once become one message. */
const ONE_BY_ONE = 3
/** Tries come after 1, 4, 9, 16 and so on minutes. */
const MOST_TRIES = 12
/** Each message costs processing time, and a minute tick has little of it. */
export const MOST_DEVICES = 5

export interface Alert {
  key: string
  title: string
  detail: string
  /** The page of Lintel that it is about. */
  href: string
}

/** One tick has 10 ms of processing time. So the owner is told each minute, and the others take turns. */
const OTHERS_PER_TICK = 2

/** For the minute tick: finds out what is new, and tells each person about it once. */
export async function sendAlerts(deps: EngineDeps): Promise<void> {
  // Whoever has no device and no email for alerts can not be told anything.
  const { results } = await deps.db
    .prepare(
      `SELECT id FROM users WHERE id <> '${OWNER}' AND id ${IS_ACTIVE} AND (alert_connection IS NOT NULL OR EXISTS (SELECT 1 FROM devices WHERE owner_id = users.id)) ORDER BY id`,
    )
    .all<{ id: string }>()
  const first = Math.floor(deps.now() / MINUTE) * OTHERS_PER_TICK
  const others = results.length <= OTHERS_PER_TICK ? results : Array.from({ length: OTHERS_PER_TICK }, (_, i) => results[(first + i) % results.length]!)
  const problems: unknown[] = []
  for (const id of [OWNER, ...others.map((person) => person.id)]) {
    try {
      await notice(deps, id)
      await tell(deps, id)
    } catch (error) {
      // The others still get theirs. The minute tick notes that something is wrong.
      problems.push(error)
    }
  }
  if (problems.length > 0) throw problems[0]
}

async function notice(deps: EngineDeps, ownerId: string): Promise<void> {
  const { db } = deps
  const at = deps.now() - JUST_NOW
  const lasting = [...(await listAttention(deps, ownerId)), ...(await nearlyUsedUp(deps, ownerId))]
  const failed = await listFailed(deps, ownerId, at)
  const all = [...lasting.map((item) => ({ ...item, isOver: 0 })), ...failed.map((item) => ({ ...item, isOver: 1 }))]
  await db.batch([
    db
      .prepare('UPDATE alerts SET is_over = 1 WHERE owner_id = ? AND is_over = 0 AND key NOT IN (SELECT value FROM json_each(?))')
      .bind(ownerId, JSON.stringify(lasting.map((item) => item.key))),
    db
      .prepare(
        `INSERT INTO alerts (owner_id, key, title, detail, href, is_over, told_at)
         SELECT ?1, value ->> 'key', value ->> 'title', value ->> 'detail', value ->> 'href', value ->> 'isOver', ?3 FROM json_each(?2) WHERE true
         ON CONFLICT (owner_id, key) DO UPDATE SET
           title = excluded.title, detail = excluded.detail, href = excluded.href, is_over = excluded.is_over, told_at = excluded.told_at, sent_at = NULL, tries = 0
         WHERE alerts.is_over = 1 AND alerts.told_at <= ?3 - ${QUIET_FOR}`,
      )
      .bind(ownerId, JSON.stringify(all), at),
    db.prepare('DELETE FROM alerts WHERE owner_id = ? AND is_over = 1 AND told_at < ?').bind(ownerId, at - 60 * DAY),
  ])
}

/** Failed runs since the last time this was told, together for each workflow. */
async function listFailed({ db }: EngineDeps, ownerId: string, at: number): Promise<Alert[]> {
  const { results } = await db
    .prepare(
      // Next to MAX, the database gives the other values of that same run.
      `SELECT w.id, w.name, COUNT(*) AS failed, MAX(r.finished_at), r.id AS run, r.message
       FROM runs r INDEXED BY runs_failed JOIN workflows w ON w.id = r.workflow_id LEFT JOIN alerts a ON a.owner_id = ?1 AND a.key = 'failed:' || w.id
       WHERE r.status = 'error' AND r.finished_at > ?2 AND r.finished_at <= ?3 AND r.finished_at > COALESCE(a.told_at, 0) AND r.owner_id = ?1 AND r.called_by IS NULL
       GROUP BY w.id`,
    )
    .bind(ownerId, at - 2 * QUIET_FOR, at)
    .all<{ id: string; name: string; failed: number; run: string; message: string | null }>()
  return results.map(({ id, name, failed, run, message }) => ({
    key: `failed:${id}`,
    title: failed === 1 ? `${name}: failed` : `${name}: ${failed} runs failed`,
    detail: message ?? 'Open it to see what went wrong.',
    href: failed === 1 ? `/history/${run}` : `/history?workflow=${id}&status=error`,
  }))
}

/** Told once for each day or month. Nothing has to be done about it, so it is not on the first page. */
async function nearlyUsedUp(deps: EngineDeps, ownerId: string): Promise<Alert[]> {
  const isOwner = ownerId === OWNER
  const [ai, queue, own] = await Promise.all([readAiUse(deps, ownerId), isOwner ? readQueueUse(deps) : readStepUse(deps, ownerId), readLimit(deps, ownerId).all<Limit>()])
  const { most: limit = null, used = 0 } = own.results[0] ?? {}
  const now = deps.now()
  const day = dayOf(now)
  const list: Alert[] = []
  const say = (key: string, title: string, detail: string) => list.push({ key, title, detail, href: '/usage' })
  const again = ({ resetsAt }: FreeUse) => `Counting starts anew in about ${Math.max(1, Math.round((resetsAt - now) / HOUR))} hours.`
  if (ai.used >= ai.free) say(`ai-out:${day}`, 'The free AI of today is used up', `Steps with AI wait, and go on by themselves. ${again(ai)}`)
  else if (ai.used >= ai.free * NEARLY) say(`ai:${day}`, 'The free AI of today is nearly used up', `${count(ai.used)} of ${count(ai.free)} are used. ${again(ai)}`)
  if (queue.used >= queue.free * NEARLY) say(`queue:${day}`, 'The free steps of today are nearly used up', `${isOwner ? 'When they are, every workflow becomes slow until tomorrow.' : 'When they are, your workflows wait until tomorrow.'} ${again(queue)}`)
  if (limit !== null && used >= limit * NEARLY && used < limit) say(`month:${monthOf(now)}:${limit}`, 'Your monthly limit is nearly reached', `${count(used)} of ${count(limit)} actions are used. After that, workflows wait for the next month.`)
  if (isOwner && own.meta.size_after >= ROOM * NEARLY) say('room', 'The history is nearly full', 'Let Lintel keep finished runs for fewer days. You find that in Settings.')
  return list
}

const count = (value: number) => value.toLocaleString('en')

/** Brings what was not sent yet to every device, and to your own email if you chose that. */
async function tell(deps: EngineDeps, ownerId: string): Promise<void> {
  const { db, now } = deps
  const { results: due } = await db
    .prepare(
      `UPDATE alerts SET tries = tries + 1 WHERE owner_id = ?1 AND sent_at IS NULL AND tries < ${MOST_TRIES} AND told_at + tries * tries * ${MINUTE} <= ?2
       RETURNING key, title, detail, href`,
    )
    .bind(ownerId, now())
    .all<Alert>()
  if (due.length === 0) return
  const messages = due.length <= ONE_BY_ONE ? due : [{ key: 'many', title: `${due.length} things need you`, detail: due.map((alert) => alert.title).join('\n'), href: '/' }]

  const reached = await sendTo(deps, ownerId, messages)
  // Without a device or an email there is nobody to tell, now or later.
  if (reached.sent === 0 && reached.failed > 0) return
  await db
    .prepare('UPDATE alerts SET sent_at = ? WHERE owner_id = ? AND key IN (SELECT value FROM json_each(?))')
    .bind(now(), ownerId, JSON.stringify(due.map((alert) => alert.key)))
    .run()
}

export interface Reached {
  sent: number
  failed: number
  /** Why the email did not go out, in plain words. */
  mailProblem: string | null
}

/** Sends messages everywhere this person wants them. One place that fails never keeps the others from working. */
export async function sendTo(deps: EngineDeps, ownerId: string, messages: Alert[]): Promise<Reached> {
  const { db, vault } = deps
  const [devices, users] = await db.batch<Record<string, string | null>>([
    db.prepare(`SELECT id, secrets FROM devices WHERE owner_id = ? ORDER BY created_at DESC LIMIT ${MOST_DEVICES}`).bind(ownerId),
    db.prepare('SELECT c.id, c.connector FROM users u JOIN connections c ON c.id = u.alert_connection AND c.owner_id = u.id WHERE u.id = ?').bind(ownerId),
  ])
  const ownHost = await readOwnHost(db)
  const key = devices!.results.length > 0 ? await pushKey(deps) : null
  const reached: Reached = { sent: 0, failed: 0, mailProblem: null }

  const toDevice = async (id: string, secrets: string): Promise<boolean> => {
    try {
      const device = (await vault.open(id, secrets)) as unknown as Device
      for (const { title, detail, href, key: tag } of messages) {
        const result = await push(deps, key!, ownHost, device, { title, body: detail.slice(0, 300), href, tag })
        // It left, for example because you removed Lintel from the phone.
        if (result === 'gone') await db.prepare('DELETE FROM devices WHERE id = ?').bind(id).run()
        if (result !== 'sent') return false
      }
      return true
    } catch (error) {
      if (!(error instanceof StepError)) console.error(JSON.stringify({ message: 'A device could not be reached', error: String(error) }))
      return false
    }
  }
  const byMail = async (connection: string, connector: string): Promise<boolean> => {
    try {
      const send = deps.connectors.find((c) => c.key === connector)?.sendToMe
      if (!send) return false
      await withAccount(deps, ownerId, connection, async (request) => {
        for (const { title, detail, href } of messages) await send({ title, text: ownHost === null ? detail : `${detail}\n\nhttps://${ownHost}${href}` }, request)
      })
      return true
    } catch (error) {
      reached.mailProblem = error instanceof StepError ? error.message : 'Something inside Lintel broke while sending the email.'
      if (!(error instanceof StepError)) console.error(JSON.stringify({ message: 'An alert could not be sent by email', error: String(error) }))
      return false
    }
  }

  const mail = users!.results[0]
  const done = await Promise.all([
    ...devices!.results.map((row) => toDevice(row['id']!, row['secrets']!)),
    ...(mail ? [byMail(mail['id']!, mail['connector']!)] : []),
  ])
  for (const worked of done) reached[worked ? 'sent' : 'failed']++
  return reached
}
