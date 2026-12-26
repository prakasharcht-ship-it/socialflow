import { CUT_OFF, CUT_OFF_AFTER, readLimit, type EngineDeps } from '#engine'
import type { Attention } from '#shared'

/** Everything that does not go on by itself. Shown on the first page, and sent as an alert. */
export async function listAttention(deps: EngineDeps, ownerId: string): Promise<Attention[]> {
  const { db, now } = deps
  const [approvals, connections, many, unclear, triggers, off, limited, limit] = await db.batch<Record<string, string | number>>([
    // One by one, because each of them is something to look at.
    db
      .prepare(
        `SELECT r.id, r.position, w.name, s.output ->> '$.text' AS text FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'decision'
         JOIN run_steps s ON s.run_id = r.id AND s.position = r.position WHERE w.owner_id = ? ORDER BY r.created_at LIMIT 20`,
      )
      .bind(ownerId),
    db.prepare(`SELECT id, name, problem FROM connections WHERE owner_id = ? AND state = 'needs reconnecting'`).bind(ownerId),
    db
      .prepare(`SELECT w.id, w.name, COUNT(*) AS held FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'many' WHERE w.owner_id = ? GROUP BY w.id`)
      .bind(ownerId),
    db
      .prepare(`SELECT r.id, w.name FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'unclear' WHERE w.owner_id = ? ORDER BY r.created_at LIMIT 20`)
      .bind(ownerId),
    db
      .prepare(
        `SELECT w.id, w.name, CASE WHEN t.looking_since < ?2 THEN ?3 ELSE t.problem END AS problem FROM workflows w JOIN trigger_state t ON t.workflow_id = w.id
         WHERE w.owner_id = ?1 AND w.is_on = 1 AND (t.needs_you = 1 OR t.looking_since < ?2)`,
      )
      .bind(ownerId, now() - CUT_OFF_AFTER, CUT_OFF),
    db.prepare('SELECT id, name, switched_off AS why FROM workflows WHERE owner_id = ? AND switched_off IS NOT NULL').bind(ownerId),
    db.prepare(`SELECT COUNT(*) AS held FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'limit' WHERE w.owner_id = ?`).bind(ownerId),
    readLimit(deps, ownerId),
  ])
  const held = Number(limited!.results[0]!['held'])
  return [
    ...approvals!.results.map((r) => ({
      key: `decision:${r['id']}:${r['position']}`,
      title: `${r['name']}: waiting for your OK`,
      detail: String(r['text'] ?? '').slice(0, 200) || 'It has no text yet.',
      href: `/history/${r['id']}`,
    })),
    ...connections!.results.map((c) => ({ key: `connection:${c['id']}`, title: `Reconnect “${c['name']}”`, detail: String(c['problem']), href: `/connections/${c['id']}` })),
    ...off!.results.map((w) => ({ key: `off:${w['id']}`, title: `${w['name']}: switched off`, detail: String(w['why']), href: `/workflows/${w['id']}` })),
    ...many!.results.map((w) => ({
      key: `many:${w['id']}`,
      title: `${w['name']}: ${w['held']} new items at once`,
      detail: 'Choose whether to start them or skip them.',
      href: `/workflows/${w['id']}`,
    })),
    ...unclear!.results.map((r) => ({
      key: `unclear:${r['id']}`,
      title: `${r['name']}: did it arrive?`,
      detail: 'Look in the other app, then tell Lintel what is true.',
      href: `/history/${r['id']}`,
    })),
    ...triggers!.results.map((w) => ({ key: `trigger:${w['id']}`, title: `${w['name']}: can not look for new items`, detail: String(w['problem']), href: `/workflows/${w['id']}` })),
    ...(held === 0
      ? []
      : [
          {
            key: 'limit',
            title: 'Your monthly limit is reached',
            detail: `${held === 1 ? 'One run waits' : `${held} runs wait`} for the next month. If you raise the limit of ${Number(limit!.results[0]!['month_limit']).toLocaleString('en')} actions, ${held === 1 ? 'it goes' : 'they go'} on now.`,
            href: '/usage',
          },
        ]),
  ]
}
