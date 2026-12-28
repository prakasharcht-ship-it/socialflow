import { IS_ACTIVE, type EngineDeps } from '#engine'
import type { HelperInfo } from '#shared'
import { audit } from '../audit.ts'

const DAY = 86_400_000
/** Whoever did not come by for so long has to ask again. */
export const FORGOTTEN_AFTER = 90 * DAY
const MOST = 10

/** An app that came in, and what it may do. */
export interface Helper {
  ownerId: string
  name: string
  mayChange: boolean
}

export async function listHelpers({ db }: EngineDeps, ownerId: string): Promise<HelperInfo[]> {
  const { results } = await db
    .prepare('SELECT id, name, may_change, created_at, used_at FROM helpers WHERE owner_id = ? ORDER BY created_at DESC')
    .bind(ownerId)
    .all<{ id: string; name: string; may_change: number; created_at: number; used_at: number | null }>()
  return results.map((row) => ({ id: row.id, name: row.name, mayChange: row.may_change === 1, createdAt: row.created_at, usedAt: row.used_at }))
}

export async function addHelper(deps: EngineDeps, ownerId: string, { id, name, client, mayChange }: { id: string; name: string; client: string; mayChange: boolean }): Promise<void> {
  const { db, now } = deps
  await db.batch([
    db
      .prepare(
        `DELETE FROM helpers WHERE owner_id = ?1 AND (COALESCE(used_at, created_at) < ?2
           OR id NOT IN (SELECT id FROM helpers WHERE owner_id = ?1 ORDER BY COALESCE(used_at, created_at) DESC LIMIT ${MOST - 1}))`,
      )
      .bind(ownerId, now() - FORGOTTEN_AFTER),
    db.prepare('INSERT INTO helpers (id, owner_id, name, client, may_change, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, ownerId, name, client, mayChange ? 1 : 0, now()),
    audit(deps, ownerId, mayChange ? `let “${name}” work in Lintel` : `let “${name}” look into Lintel`, null, now()),
  ])
}

export async function changeHelper(deps: EngineDeps, ownerId: string, id: string, mayChange: boolean): Promise<boolean> {
  const { db, now } = deps
  const name = await db.prepare('UPDATE helpers SET may_change = ? WHERE id = ? AND owner_id = ? RETURNING name').bind(mayChange ? 1 : 0, id, ownerId).first<string>('name')
  if (name !== null) await audit(deps, ownerId, mayChange ? `let “${name}” change everything` : `let “${name}” only look`, null, now()).run()
  return name !== null
}

/** It works at once, because every request of the app looks for its row first. */
export async function removeHelper(deps: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  const { db, now } = deps
  const name = await db.prepare('DELETE FROM helpers WHERE id = ? AND owner_id = ? RETURNING name').bind(id, ownerId).first<string>('name')
  if (name !== null) await audit(deps, ownerId, `no longer lets “${name}” in`, null, now()).run()
  return name !== null
}

/** True if you said yes to this app, and did not remove it since. */
export async function wasLetIn({ db }: EngineDeps, client: unknown): Promise<boolean> {
  return typeof client === 'string' && (await db.prepare('SELECT 1 FROM helpers WHERE client = ? LIMIT 1').bind(client).first()) !== null
}

/** Notes that it came by, and says who it is. Null if you removed it, or if your account is paused. */
export async function useHelper({ db, now }: EngineDeps, id: string): Promise<Helper | null> {
  const row = await db
    .prepare(`UPDATE helpers SET used_at = ?1 WHERE id = ?2 AND COALESCE(used_at, created_at) >= ?3 AND owner_id ${IS_ACTIVE} RETURNING owner_id, name, may_change`)
    .bind(now(), id, now() - FORGOTTEN_AFTER)
    .first<{ owner_id: string; name: string; may_change: number }>()
  return row && { ownerId: row.owner_id, name: row.name, mayChange: row.may_change === 1 }
}
