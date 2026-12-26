import { CUT_OFF, CUT_OFF_AFTER, type EngineDeps } from '#engine'
import type { Attention } from '#shared'

/** Everything that does not go on by itself. There are no emails yet, so this is where you find out. */
export async function listAttention({ db, now }: EngineDeps, ownerId: string): Promise<Attention[]> {
  const [approvals, connections, many, unclear, triggers] = await db.batch<Record<string, string | number>>([
    // One by one, because each of them is something to look at.
    db
      .prepare(
        `SELECT r.id, w.name, s.output ->> '$.text' AS text FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'decision'
         JOIN run_steps s ON s.run_id = r.id AND s.position = r.position WHERE w.owner_id = ? ORDER BY r.created_at LIMIT 20`,
      )
      .bind(ownerId),
    db.prepare(`SELECT id, name, problem FROM connections WHERE owner_id = ? AND state = 'needs reconnecting'`).bind(ownerId),
    db
      .prepare(`SELECT w.id, w.name, COUNT(*) AS held FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'many' WHERE w.owner_id = ? GROUP BY w.id`)
      .bind(ownerId),
    db
      .prepare(`SELECT w.id, w.name, COUNT(*) AS held, MAX(r.id) AS run FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'unclear' WHERE w.owner_id = ? GROUP BY w.id`)
      .bind(ownerId),
    db
      .prepare(
        `SELECT w.id, w.name, CASE WHEN t.looking_since < ?2 THEN ?3 ELSE t.problem END AS problem FROM workflows w JOIN trigger_state t ON t.workflow_id = w.id
         WHERE w.owner_id = ?1 AND w.is_on = 1 AND (t.needs_you = 1 OR t.looking_since < ?2)`,
      )
      .bind(ownerId, now() - CUT_OFF_AFTER, CUT_OFF),
  ])
  return [
    ...approvals!.results.map((r) => ({ title: `${r['name']}: waiting for your OK`, detail: String(r['text'] ?? '').slice(0, 200) || 'It has no text yet.', href: `/history/${r['id']}` })),
    ...connections!.results.map((c) => ({ title: `Reconnect “${c['name']}”`, detail: String(c['problem']), href: `/connections/${c['id']}` })),
    ...many!.results.map((w) => ({ title: `${w['name']}: ${w['held']} new items at once`, detail: 'Choose whether to start them or skip them.', href: `/workflows/${w['id']}` })),
    ...unclear!.results.map((w) => ({
      title: `${w['name']}: did it arrive?`,
      detail: w['held'] === 1 ? 'One run waits for your answer.' : `${w['held']} runs wait for your answer.`,
      href: w['held'] === 1 ? `/history/${w['run']}` : `/history?workflow=${w['id']}&status=on+hold`,
    })),
    ...triggers!.results.map((w) => ({ title: `${w['name']}: can not look for new items`, detail: String(w['problem']), href: `/workflows/${w['id']}` })),
  ]
}
