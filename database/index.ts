import engine from './migrations/0001_engine.sql'
import triggersAndConnections from './migrations/0002_triggers_and_connections.sql'
import approvalAndAi from './migrations/0003_approval_and_ai.sql'
import editor from './migrations/0004_editor.sql'
import branchesAndWaits from './migrations/0005_branches_and_waits.sql'
import alertsAndUsage from './migrations/0006_alerts_and_usage.sql'
import described from './migrations/0007_described.sql'
import sessionsAndLog from './migrations/0008_sessions_and_log.sql'
import helpers from './migrations/0009_helpers.sql'
import people from './migrations/0010_people.sql'
import favorites from './migrations/0011_favorites.sql'

/** Add new files at the end. Never change one that has been deployed. */
const migrations: { id: number; sql: string }[] = [
  { id: 1, sql: engine },
  { id: 2, sql: triggersAndConnections },
  { id: 3, sql: approvalAndAi },
  { id: 4, sql: editor },
  { id: 5, sql: branchesAndWaits },
  { id: 6, sql: alertsAndUsage },
  { id: 7, sql: described },
  { id: 8, sql: sessionsAndLog },
  { id: 9, sql: helpers },
  { id: 10, sql: people },
  { id: 11, sql: favorites },
]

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

/** `upTo` is only for tests that start from an older version. */
export async function migrate(db: D1Database, upTo = Infinity): Promise<void> {
  await db.prepare('CREATE TABLE IF NOT EXISTS migrations (id INTEGER PRIMARY KEY) STRICT').run()
  const { results } = await db.prepare('SELECT id FROM migrations').all<{ id: number }>()
  for (const migration of migrations) {
    if (migration.id > upTo || results.some((done) => done.id === migration.id)) continue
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
