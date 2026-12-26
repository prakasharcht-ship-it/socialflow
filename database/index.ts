import engine from './migrations/0001_engine.sql'

/** Add new files at the end. Never change one that has been deployed. */
const migrations: { id: number; sql: string }[] = [{ id: 1, sql: engine }]

let ready: Promise<void> | undefined

/**
 * Brings the tables up to date. Lintel does this itself when it wakes up, so
 * there is no database command to run by hand after an update.
 */
export function prepareDatabase(db: D1Database): Promise<void> {
  ready ??= migrate(db).catch((error) => {
    ready = undefined
    throw error
  })
  return ready
}

async function migrate(db: D1Database): Promise<void> {
  await db.prepare('CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY) STRICT').run()
  for (const migration of migrations) {
    if (await isDone(db, migration.id)) continue
    try {
      // One batch is one transaction. If another copy of Lintel got here first,
      // the INSERT fails and nothing else in the batch happens either.
      await db.batch([
        db.prepare('INSERT INTO migrations (id) VALUES (?)').bind(migration.id),
        ...statements(migration.sql).map((sql) => db.prepare(sql)),
      ])
    } catch (error) {
      if (!(await isDone(db, migration.id))) throw error
    }
  }
}

async function isDone(db: D1Database, id: number): Promise<boolean> {
  return (await db.prepare('SELECT 1 FROM migrations WHERE id = ?').bind(id).first()) !== null
}

/** Splits a migration file. Statements end with a semicolon at the end of a line. */
export function statements(sql: string): string[] {
  return sql
    .replace(/^\s*--.*$/gm, '')
    .split(/;\s*$/m)
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '')
}
