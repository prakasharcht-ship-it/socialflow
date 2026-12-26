/** Notes what the owner changed, and when. */
export function audit(db: D1Database, ownerId: string, what: string, workflowId: string | null, at: number): D1PreparedStatement {
  return db.prepare('INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES (?, ?, ?, ?)').bind(ownerId, what, workflowId, at)
}
