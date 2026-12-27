import type { EngineDeps } from '#engine'
import type { LogEntry } from '#shared'

const SHOWN = 50

/** Notes what was changed, when, and through which app if the owner did not do it in person. */
export function audit({ db, by }: Pick<EngineDeps, 'db' | 'by'>, ownerId: string, what: string, workflowId: string | null, at: number): D1PreparedStatement {
  return db.prepare('INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES (?, ?, ?, ?)').bind(ownerId, by === undefined ? what : `${what}, through ${by}`, workflowId, at)
}

/** The newest first. */
export async function readLog(db: D1Database, ownerId: string): Promise<LogEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.what, a.created_at AS createdAt, CASE WHEN a.workflow_id IS NOT NULL THEN COALESCE(w.name, 'A deleted workflow') END AS workflow
       FROM audit_log a LEFT JOIN workflows w ON w.id = a.workflow_id AND w.owner_id = a.owner_id
       WHERE a.owner_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT ${SHOWN}`,
    )
    .bind(ownerId)
    .all<LogEntry>()
  return results
}
