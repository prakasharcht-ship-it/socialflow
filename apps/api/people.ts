import { IS_ACTIVE, monthOf, OWNER, SHARE, type EngineDeps } from '#engine'
import type { InvitationInfo, People, PersonInfo } from '#shared'
import { audit } from './audit.ts'
import { codeFingerprint, fingerprint, newCode, newToken } from './token.ts'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const LASTS = 7 * DAY
/** The free plan has no room for many more. Open invitations count too. */
export const MOST_PEOPLE = 10
const HIGHEST_ALLOWANCE = 100_000

type Problems = { problems: string[] }

/** The secret stands after a #, so the browser never sends it anywhere by itself. */
const linkOf = (origin: string, token: string): string => `${origin}/join#${token}`

// ---- For the owner

export async function listPeople({ db, now }: EngineDeps): Promise<People> {
  const [people, invitations] = await db.batch([
    db
      .prepare(
        `SELECT u.id, u.name, u.created_at AS joinedAt, u.seen_at AS seenAt, u.paused_at AS pausedAt, u.allowance,
           (SELECT COALESCE(SUM(actions), 0) FROM usage WHERE owner_id = u.id AND month = ?) AS used,
           (SELECT COUNT(*) FROM workflows WHERE owner_id = u.id AND is_on = 1) AS switchedOn
         FROM users u WHERE u.id <> '${OWNER}' ORDER BY u.name COLLATE NOCASE, u.created_at`,
      )
      .bind(monthOf(now())),
    db.prepare('SELECT id, name, user_id IS NOT NULL AS isBack, ends_at AS endsAt FROM invitations WHERE ends_at > ? ORDER BY created_at DESC').bind(now()),
  ])
  return {
    people: people!.results as PersonInfo[],
    invitations: (invitations!.results as (Omit<InvitationInfo, 'isBack'> & { isBack: number })[]).map((row) => ({ ...row, isBack: row.isBack === 1 })),
    most: MOST_PEOPLE,
    share: { actions: SHARE.actions, switchedOn: SHARE.switchedOn },
  }
}

function readAllowance(given: unknown): number | null {
  const actions = Number(given)
  return Number.isInteger(actions) && actions >= 1 && actions <= HIGHEST_ALLOWANCE ? actions : null
}
const BAD_ALLOWANCE = `The most actions in a month have to be a whole number from 1 to ${HIGHEST_ALLOWANCE.toLocaleString('en')}.`

/** Makes a link that lets one person in, once. It is shown now and never again. */
export async function invite(deps: EngineDeps, origin: string, body: Record<string, unknown> | null): Promise<{ link: string } | Problems> {
  const { db, now } = deps
  const name = readPersonName(body?.['name'])
  if (name === '') return { problems: ['Write a name first, so that you know later who it is.'] }
  const allowance = readAllowance(body?.['allowance'] ?? SHARE.actions)
  if (allowance === null) return { problems: [BAD_ALLOWANCE] }
  const token = newToken()
  const [, made] = await db.batch([
    db.prepare('DELETE FROM invitations WHERE ends_at <= ?').bind(now()),
    db
      .prepare(
        `INSERT INTO invitations (id, token_hash, name, allowance, created_at, ends_at) SELECT ?, ?, ?, ?, ?, ?
         WHERE (SELECT COUNT(*) FROM users WHERE id <> '${OWNER}') + (SELECT COUNT(*) FROM invitations WHERE user_id IS NULL) < ${MOST_PEOPLE} RETURNING id`,
      )
      .bind(crypto.randomUUID(), await fingerprint(token), name, allowance, now(), now() + LASTS),
  ])
  if (made!.results.length === 0) return { problems: [`There is room for ${MOST_PEOPLE} people, with the open invitations. Remove somebody or take an invitation back first.`] }
  await audit(deps, OWNER, `invited “${name}”`, null, now()).run()
  return { link: linkOf(origin, token) }
}

/** A person who lost their code gets a link too. The old code works until the link is used. */
export async function inviteBack(deps: EngineDeps, origin: string, id: string): Promise<{ link: string } | null> {
  const { db, now } = deps
  const token = newToken()
  const name = await db
    .prepare(
      `INSERT INTO invitations (id, token_hash, name, allowance, user_id, created_at, ends_at)
       SELECT ?, ?, name, COALESCE(allowance, ${SHARE.actions}), id, ?, ? FROM users WHERE id = ? AND id <> '${OWNER}' AND paused_at IS NULL
       ON CONFLICT (user_id) DO UPDATE SET id = excluded.id, token_hash = excluded.token_hash, created_at = excluded.created_at, ends_at = excluded.ends_at RETURNING name`,
    )
    .bind(crypto.randomUUID(), await fingerprint(token), now(), now() + LASTS, id)
    .first<string>('name')
  if (name === null) return null
  await audit(deps, OWNER, `made a new link for “${name}”`, null, now()).run()
  return { link: linkOf(origin, token) }
}

export async function takeBack(deps: EngineDeps, id: string): Promise<boolean> {
  const { db, now } = deps
  const name = await db.prepare('DELETE FROM invitations WHERE id = ? RETURNING name').bind(id).first<string>('name')
  if (name !== null) await audit(deps, OWNER, `took back the link for “${name}”`, null, now()).run()
  return name !== null
}

/** Pauses somebody or lets them go on, and changes their part. Only what is in the request. */
export async function changePerson(deps: EngineDeps, id: string, body: Record<string, unknown> | null): Promise<{ ok: true } | Problems | null> {
  const { db, now } = deps
  const person = await db.prepare(`SELECT name, paused_at FROM users WHERE id = ? AND id <> '${OWNER}'`).bind(id).first<{ name: string; paused_at: number | null }>()
  if (person === null) return null
  const changes: D1PreparedStatement[] = []
  const note = (what: string) => audit(deps, OWNER, what, null, now())
  if (body?.['allowance'] !== undefined) {
    const allowance = readAllowance(body['allowance'])
    if (allowance === null) return { problems: [BAD_ALLOWANCE] }
    changes.push(db.prepare('UPDATE users SET allowance = ? WHERE id = ?').bind(allowance, id), note(`gives “${person.name}” ${allowance} actions a month`))
  }
  if (body?.['paused'] === true && person.paused_at === null) {
    changes.push(db.prepare('UPDATE users SET paused_at = ? WHERE id = ?').bind(now(), id), note(`paused “${person.name}”`))
  }
  if (body?.['paused'] === false && person.paused_at !== null) {
    changes.push(
      db.prepare('UPDATE users SET paused_at = NULL WHERE id = ?').bind(id),
      // What came in the meantime counts as old, as if they had switched it on now.
      db.prepare('UPDATE trigger_state SET primed = 0 WHERE every IS NOT NULL AND workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)').bind(id),
      note(`let “${person.name}” go on`),
    )
  }
  if (changes.length > 0) await db.batch(changes)
  return { ok: true }
}

export async function removePerson(deps: EngineDeps, id: string): Promise<boolean> {
  const name = await erase(deps, id)
  if (name !== null) await audit(deps, OWNER, `removed “${name}”`, null, deps.now()).run()
  return name !== null
}

/** Deletes somebody with everything that is theirs, or nothing at all. Never the owner. */
async function erase({ db }: EngineDeps, id: string): Promise<string | null> {
  if (id === OWNER) return null
  // Workflows take their versions, runs and history along.
  const tables = ['workflows', 'folders', 'connections', 'devices', 'helpers', 'alerts', 'usage', 'ai_use', 'step_use', 'audit_log']
  const results = await db.batch<{ name: string }>([...tables.map((table) => db.prepare(`DELETE FROM ${table} WHERE owner_id = ?`).bind(id)), db.prepare('DELETE FROM users WHERE id = ? RETURNING name').bind(id)])
  return results.at(-1)!.results[0]?.name ?? null
}

// ---- For somebody with a link

/** Finds the link, if it is still good. ?1 is its fingerprint, and ?2 is the time. */
const GOOD = `FROM invitations WHERE token_hash = ?1 AND ends_at > ?2 AND (user_id IS NULL OR user_id ${IS_ACTIVE})`

/** Who a link is for. Null if it was used, taken back, or is too old. */
export async function readInvitation({ db, now }: EngineDeps, token: unknown): Promise<{ name: string; isBack: boolean } | null> {
  if (!isToken(token)) return null
  const row = await db
    .prepare(`SELECT name, user_id IS NOT NULL AS isBack ${GOOD}`)
    .bind(await fingerprint(token), now())
    .first<{ name: string; isBack: number }>()
  return row && { name: row.name, isBack: row.isBack === 1 }
}

const isToken = (given: unknown): given is string => typeof given === 'string' && /^[A-Za-z0-9_-]{43}$/.test(given)

/**
 * Uses a link. The code is in the answer and nowhere else. All of it happens
 * together, so two taps at the same moment let only one person in.
 */
export async function join(deps: EngineDeps, token: unknown): Promise<{ userId: string; code: string } | null> {
  if (!isToken(token)) return null
  const { db, now } = deps
  const [link, code, id, at] = [await fingerprint(token), newCode(), crypto.randomUUID(), now()]
  const codeHash = (await codeFingerprint(code))!
  const [, back, made] = await db.batch<{ id: string; name: string }>([
    // The old code of this person is worth nothing from now on, and neither is a device where it was used.
    db.prepare(`DELETE FROM helpers WHERE owner_id = (SELECT user_id ${GOOD})`).bind(link, at),
    db.prepare(`UPDATE users SET code_hash = ?3, sessions_from = ?2 WHERE id = (SELECT user_id ${GOOD}) RETURNING id, name`).bind(link, at, codeHash),
    db.prepare(`INSERT INTO users (id, name, created_at, code_hash, allowance) SELECT ?3, name, ?2, ?4, allowance ${GOOD} AND user_id IS NULL RETURNING id, name`).bind(link, at, id, codeHash),
    // So the owner notices if somebody else got hold of the link.
    db
      .prepare(`INSERT INTO alerts (owner_id, key, title, detail, href, is_over, told_at) SELECT '${OWNER}', 'joined:' || id, name || CASE WHEN user_id IS NULL THEN ' joined Lintel' ELSE ' has a new sign-in code' END, 'They used the link that you made. If that was not them, remove the account.', '/people', 1, ?2 ${GOOD}`)
      .bind(link, at),
    db.prepare(`DELETE ${GOOD}`).bind(link, at),
  ])
  const isBack = back!.results.length > 0
  const person = (isBack ? back : made)!.results[0]
  if (person === undefined) return null
  await db.batch([
    audit(deps, person.id, isBack ? 'got a new sign-in code from a link' : 'joined Lintel', null, at),
    audit(deps, OWNER, isBack ? `“${person.name}” got a new sign-in code` : `“${person.name}” joined`, null, at),
  ])
  return { userId: person.id, code }
}

// ---- For everybody who was invited

/** Finds the person that a code belongs to. */
export async function whoseCode({ db }: EngineDeps, given: string): Promise<{ id: string; isPaused: boolean } | null> {
  const hash = await codeFingerprint(given)
  if (hash === null) return null
  const row = await db.prepare('SELECT id, paused_at FROM users WHERE code_hash = ?').bind(hash).first<{ id: string; paused_at: number | null }>()
  return row && { id: row.id, isPaused: row.paused_at !== null }
}

/** Notes that this person was here, but only once an hour. */
export async function noteVisit({ db, now }: EngineDeps, id: string): Promise<void> {
  if (id !== OWNER) await db.prepare('UPDATE users SET seen_at = ?1 WHERE id = ?2 AND COALESCE(seen_at, 0) < ?1 - ?3').bind(now(), id, HOUR).run()
}

/** A new code for yourself. Every other device has to sign in with it. The code of the owner is in Cloudflare, so there is none here. */
export async function renewCode(deps: EngineDeps, id: string): Promise<{ code: string; began: number } | null> {
  if (id === OWNER) return null
  const { db, now } = deps
  const code = newCode()
  const began = now() + 1
  const [changed] = await db.batch([
    db.prepare('UPDATE users SET code_hash = ?, sessions_from = ? WHERE id = ? RETURNING id').bind(await codeFingerprint(code), began, id),
    audit(deps, id, 'made a new sign-in code', null, now()),
  ])
  return changed!.results.length > 0 ? { code, began } : null
}

/** Deletes your own account. The owner hears about it, because there is room for somebody else now. */
export async function leave(deps: EngineDeps, id: string): Promise<boolean> {
  const name = await erase(deps, id)
  if (name !== null) await audit(deps, OWNER, `“${name}” deleted their account`, null, deps.now()).run()
  return name !== null
}

/** Signs that nobody sees could make one name look like another. */
const readPersonName = (given: unknown): string => (typeof given === 'string' ? given.replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim().slice(0, 60).trim() : '')
