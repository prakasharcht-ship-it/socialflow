import { monthOf, OWNER, readAiUse, readLimit, readOwnHost, readQueueUse, readStepUse, type EngineDeps, type Limit } from '#engine'
import type { DeviceInfo, Settings, Usage } from '#shared'
import { MOST_DEVICES, ROOM, sendTo } from './alerts.ts'
import { audit } from './audit.ts'
import { checkDevice, pushKey, type Device } from './push.ts'

const MONTHS_SHOWN = 6
const LONGEST_KEPT = 365
const HIGHEST_LIMIT = 1_000_000

type Body = Record<string, unknown> | null

/** Everything on the settings page. Also makes the key for alerts, so that the browser can ask for them. */
export async function readSettings(deps: EngineDeps, ownerId: string): Promise<Settings> {
  const { db, connectors } = deps
  const { publicKey } = await pushKey(deps)
  const canSend = connectors.filter((connector) => connector.sendToMe).map((connector) => connector.key)
  const [users, devices, accounts] = await db.batch<Record<string, string | number | null>>([
    db.prepare('SELECT keep_days, alert_connection FROM users WHERE id = ?').bind(ownerId),
    db.prepare('SELECT id, name, created_at FROM devices WHERE owner_id = ? ORDER BY created_at').bind(ownerId),
    db.prepare('SELECT id, name FROM connections WHERE owner_id = ? AND connector IN (SELECT value FROM json_each(?)) ORDER BY created_at').bind(ownerId, JSON.stringify(canSend)),
  ])
  const own = users!.results[0]!
  return {
    keepDays: Number(own['keep_days']),
    pushKey: publicKey,
    devices: devices!.results.map((row): DeviceInfo => ({ id: String(row['id']), name: String(row['name']), createdAt: Number(row['created_at']) })),
    mail: own['alert_connection'] === null ? null : String(own['alert_connection']),
    mailChoices: accounts!.results.map((row) => ({ value: String(row['id']), label: String(row['name']) })),
  }
}

/** Changes only what is in the request. Returns what is wrong with it, or nothing. */
export async function changeSettings({ db, now, by }: EngineDeps, ownerId: string, body: Body): Promise<string[]> {
  const changes: D1PreparedStatement[] = []
  const change = (column: string, value: string | number | null, what: string) =>
    changes.push(db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).bind(value, ownerId), audit({ db, by }, ownerId, what, null, now()))

  if (body?.['keepDays'] !== undefined) {
    const days = Number(body['keepDays'])
    if (!Number.isInteger(days) || days < 1 || days > LONGEST_KEPT) return [`Choose between 1 and ${LONGEST_KEPT} days.`]
    change('keep_days', days, `keeps finished runs for ${days} days`)
  }
  if (body?.['monthLimit'] !== undefined) {
    const limit = body['monthLimit'] === null ? null : Number(body['monthLimit'])
    if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > HIGHEST_LIMIT)) return ['The limit has to be a whole number, from 1 on. To have no limit, take it away.']
    const allowance = await db.prepare('SELECT allowance FROM users WHERE id = ?').bind(ownerId).first<number>('allowance')
    if (limit !== null && allowance !== null && limit > allowance) return [`Your part is ${allowance.toLocaleString('en')} actions a month. Choose a smaller number, or ask the person who invited you for more.`]
    change('month_limit', limit, limit === null ? 'took the monthly limit away' : `set the monthly limit to ${limit}`)
  }
  if (body?.['mail'] !== undefined) {
    const id = body['mail'] === null ? null : String(body['mail'])
    const mine = id === null || (await db.prepare('SELECT 1 FROM connections WHERE id = ? AND owner_id = ?').bind(id, ownerId).first()) !== null
    if (!mine) return ['This account no longer exists. Choose another one.']
    change('alert_connection', id, id === null ? 'stopped alerts by email' : 'chose an account for alerts by email')
  }
  if (changes.length > 0) await db.batch(changes)
  return []
}

/** Adds the phone or computer that this request comes from. The same one twice is still one. */
export async function addDevice(deps: EngineDeps, ownerId: string, body: Body): Promise<{ id: string } | { problems: string[] }> {
  const { db, vault, now } = deps
  const part = (key: string) => (typeof body?.[key] === 'string' ? body[key].slice(0, 2000) : '')
  const device: Device = { endpoint: part('endpoint'), p256dh: part('p256dh'), auth: part('auth') }
  if (!checkDevice(device, await readOwnHost(db))) return { problems: ['This browser gave an address for alerts that Lintel can not use. Try another browser.'] }
  const id = await fingerprint(device.endpoint)
  const name = part('name').trim().slice(0, 60) || 'A device'
  const saved = await db
    .prepare(
      `INSERT INTO devices (id, owner_id, name, secrets, created_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM devices WHERE owner_id = ?2 AND id <> ?1) < ${MOST_DEVICES}
       ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id, name = excluded.name, secrets = excluded.secrets RETURNING id`,
    )
    .bind(id, ownerId, name, await vault.seal(id, { ...device }), now())
    .first()
  if (saved === null) return { problems: [`Alerts can go to ${MOST_DEVICES} devices at most. Remove one first.`] }
  await audit(deps, ownerId, `sends alerts to “${name}”`, null, now()).run()
  return { id }
}

export async function removeDevice({ db, now, by }: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  const gone = await db.prepare('DELETE FROM devices WHERE id = ? AND owner_id = ? RETURNING name').bind(id, ownerId).first<string>('name')
  if (gone !== null) await audit({ db, by }, ownerId, `stopped alerts to “${gone}”`, null, now()).run()
  return gone !== null
}

/** For a lost phone. Every device has to sign in again, and none of them gets alerts until then. */
export async function signOutEverywhere({ db, now, by }: EngineDeps, ownerId: string): Promise<void> {
  await db.batch([
    // One more, so that a session of this very moment is over too.
    db.prepare('UPDATE users SET sessions_from = ? WHERE id = ?').bind(now() + 1, ownerId),
    db.prepare('DELETE FROM devices WHERE owner_id = ?').bind(ownerId),
    db.prepare('DELETE FROM helpers WHERE owner_id = ?').bind(ownerId),
    audit({ db, by }, ownerId, 'signed out on every device', null, now()),
  ])
}

/** The "Send me a test" button. */
export async function testAlerts(deps: EngineDeps, ownerId: string): Promise<{ sent: number } | { problems: string[] }> {
  const { sent, failed, mailProblem } = await sendTo(deps, ownerId, [{ key: 'test', title: 'This is a test', detail: 'Alerts from Lintel arrive here.', href: '/settings' }])
  if (failed === 0 && sent > 0) return { sent }
  if (failed === 0) return { problems: ['There is nowhere to send it yet. Switch alerts on for this device first.'] }
  return { problems: [mailProblem ? `The email was not sent. ${mailProblem}` : 'One device did not take the message. Open Lintel there, and switch alerts off and on again.'] }
}

/** The browser makes the same fingerprint, to find out whether it is already in the list. */
async function fingerprint(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function readUsage(deps: EngineDeps, ownerId: string): Promise<Usage> {
  const { db, now } = deps
  const month = monthOf(now())
  const [workflows, months, limit] = await db.batch<Record<string, string | number | null>>([
    db
      .prepare(
        `SELECT w.id, w.name, SUM(u.actions) AS actions FROM usage u LEFT JOIN workflows w ON w.id = u.workflow_id
         WHERE u.owner_id = ? AND u.month = ? GROUP BY w.id ORDER BY w.id IS NULL, actions DESC`,
      )
      .bind(ownerId, month),
    db.prepare(`SELECT month, SUM(actions) AS actions FROM usage WHERE owner_id = ? AND month <= ? GROUP BY month ORDER BY month DESC LIMIT ${MONTHS_SHOWN}`).bind(ownerId, month),
    readLimit(deps, ownerId),
  ])
  const { most, allowance, used } = limit!.results[0] as unknown as Limit
  const isOwner = ownerId === OWNER
  return {
    month,
    used,
    limit: most,
    allowance,
    workflows: workflows!.results.map((row) => ({ id: row['id'] as string | null, name: row['name'] as string | null, actions: Number(row['actions']) })),
    months: months!.results.map((row) => ({ month: String(row['month']), actions: Number(row['actions']) })).reverse(),
    ai: await readAiUse(deps, ownerId),
    queue: await (isOwner ? readQueueUse(deps) : readStepUse(deps, ownerId)),
    room: isOwner ? { used: limit!.meta.size_after, all: ROOM } : null,
  }
}
