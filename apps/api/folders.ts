import type { EngineDeps } from '#engine'
import type { Folder } from '#shared'
import { audit } from './audit.ts'

export async function listFolders({ db }: EngineDeps, ownerId: string): Promise<Folder[]> {
  const { results } = await db.prepare('SELECT id, name FROM folders WHERE owner_id = ? ORDER BY name COLLATE NOCASE, created_at').bind(ownerId).all<Folder>()
  return results
}

export async function createFolder({ db, now, by }: EngineDeps, ownerId: string, name: string): Promise<string> {
  const id = crypto.randomUUID()
  await db.batch([
    db.prepare('INSERT INTO folders (id, owner_id, name, created_at) VALUES (?, ?, ?, ?)').bind(id, ownerId, name, now()),
    audit({ db, by }, ownerId, `made the folder “${name}”`, null, now()),
  ])
  return id
}

export async function renameFolder({ db }: EngineDeps, ownerId: string, id: string, name: string): Promise<boolean> {
  return (await db.prepare('UPDATE folders SET name = ? WHERE id = ? AND owner_id = ? RETURNING id').bind(name, id, ownerId).first()) !== null
}

/** The workflows in it stay, and are then in no folder. */
export async function deleteFolder({ db, now, by }: EngineDeps, ownerId: string, id: string): Promise<boolean> {
  const gone = await db.prepare('DELETE FROM folders WHERE id = ? AND owner_id = ? RETURNING name').bind(id, ownerId).first<string>('name')
  if (gone !== null) await audit({ db, by }, ownerId, `deleted the folder “${gone}”`, null, now()).run()
  return gone !== null
}
