import type { EngineDeps } from '#engine'
import type { Json, Remembered } from '#shared'

const LONGEST_SHOWN = 500

/** What a workflow remembers from one run to the next. */
export async function listRemembered({ db }: EngineDeps, ownerId: string, workflowId: string): Promise<Remembered[]> {
  const { results } = await db
    .prepare('SELECT s.name, s.value, s.updated_at FROM storage s JOIN workflows w ON w.id = s.workflow_id WHERE s.workflow_id = ? AND w.owner_id = ? ORDER BY s.name LIMIT 200')
    .bind(workflowId, ownerId)
    .all<{ name: string; value: string; updated_at: number }>()
  return results.map((row) => ({ name: row.name, value: row.value.length > LONGEST_SHOWN ? `${row.value.slice(0, LONGEST_SHOWN)}…` : (JSON.parse(row.value) as Json), updatedAt: row.updated_at }))
}

export async function forget({ db }: EngineDeps, ownerId: string, workflowId: string, name: string): Promise<boolean> {
  const gone = await db
    .prepare('DELETE FROM storage WHERE workflow_id = (SELECT id FROM workflows WHERE id = ? AND owner_id = ?) AND name = ? RETURNING name')
    .bind(workflowId, ownerId, name)
    .first()
  return gone !== null
}
