import { CUT_OFF, CUT_OFF_AFTER, OWNER, readClock, readLimit, type EngineDeps, type Limit } from '#engine'
import type { Attention } from '#shared'

const MINUTE = 60_000
/** Cloudflare may skip a minute now and then. */
const TOO_QUIET = 10 * MINUTE
/** An account that only the person can renew is no surprise then. */
export const REMIND_BEFORE = 7 * 24 * 60 * MINUTE
/** Only the owner can look into Cloudflare. */
const TRY_THIS = 'Often something free of Cloudflare is used up for today, and it goes on by itself tomorrow. If not, open Workers & Pages in Cloudflare, then the project that Lintel runs in, and look at its logs.'

/** Whether the clock that starts everything still rings. Only the screens can tell, because without it there are no alerts. */
export async function watchClock(deps: EngineDeps, ownerId: string): Promise<Attention[]> {
  const clock = await readClock(deps)
  const silent = clock === null ? 0 : deps.now() - clock.at
  if (silent < TOO_QUIET) return []
  return [{ key: 'clock', title: `Nothing started by itself for ${lasting(silent)}`, detail: `Schedules, timed checks and waiting runs stand still. ${ownerId === OWNER ? TRY_THIS : 'The person who runs this Lintel sees that too.'}`, href: '/usage' }]
}

const count = (value: number | null) => (value ?? 0).toLocaleString('en')

function lasting(ms: number): string {
  const minutes = Math.round(ms / MINUTE)
  return minutes < 120 ? `${minutes} minutes` : minutes < 2880 ? `${Math.round(minutes / 60)} hours` : `${Math.round(minutes / 1440)} days`
}

/** Everything that does not go on by itself. Shown on the first page, and sent as an alert. */
export async function listAttention(deps: EngineDeps, ownerId: string): Promise<Attention[]> {
  const { db, now } = deps
  const [approvals, connections, ending, many, unclear, triggers, off, limited, limit] = await db.batch<Record<string, string | number>>([
    // One by one, because each of them is something to look at.
    db
      .prepare(
        `SELECT r.id, r.position, w.name, s.output ->> '$.text' AS text FROM workflows w JOIN runs r ON r.workflow_id = w.id AND r.hold = 'decision'
         JOIN run_steps s ON s.run_id = r.id AND s.position = r.position WHERE w.owner_id = ? ORDER BY r.created_at LIMIT 20`,
      )
      .bind(ownerId),
    db.prepare(`SELECT id, name, problem FROM connections WHERE owner_id = ? AND state = 'needs reconnecting'`).bind(ownerId),
    // The same time for both means that only the person can renew it.
    db.prepare(`SELECT id, name, expires_at AS ends FROM connections WHERE owner_id = ? AND state = 'ready' AND renew_at = expires_at AND expires_at < ?`).bind(ownerId, now() + REMIND_BEFORE),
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
  const { most, allowance } = limit!.results[0] as unknown as Limit
  const broken = Object.entries((ownerId === OWNER && (await readClock(deps))?.broken) || {}).filter(([, since]) => now() - since >= TOO_QUIET)
  return [
    ...broken.map(([part, since]) => ({
      key: `broken:${part}`,
      title: `Lintel has trouble with ${part}`,
      detail: `Every try failed for ${lasting(now() - since)}. Lintel goes on trying. ${TRY_THIS}`,
      href: '/usage',
    })),
    ...approvals!.results.map((r) => ({
      key: `decision:${r['id']}:${r['position']}`,
      title: `${r['name']}: waiting for your OK`,
      detail: String(r['text'] ?? '').slice(0, 200) || 'It has no text yet.',
      href: `/history/${r['id']}`,
    })),
    ...connections!.results.map((c) => ({ key: `connection:${c['id']}`, title: `Reconnect “${c['name']}”`, detail: String(c['problem']), href: `/connections/${c['id']}` })),
    ...ending!.results.map((c) => ({ key: `ending:${c['id']}:${c['ends']}`, title: `Approve “${c['name']}” again`, detail: `Its permission ends in ${lasting(Number(c['ends']) - now())}. Until then everything works.`, href: `/connections/${c['id']}` })),
    ...off!.results.map((w) => ({ key: `off:${w['id']}`, title: `${w['name']}: switched off`, detail: String(w['why']), href: `/workflows/${w['id']}` })),
    ...many!.results.map((w) => ({
      key: `many:${w['id']}`,
      title: `${w['name']}: ${w['held'] === 1 ? 'one new item waits' : `${w['held']} new items at once`}`,
      detail: `Very much came at once. Choose whether to start or skip ${w['held'] === 1 ? 'it' : 'them'}.`,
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
            detail: `${held === 1 ? 'One run waits' : `${held} runs wait`} for the next month. ${most === allowance ? `Your part is ${count(most)} actions a month. The person who invited you can give you more.` : `If you raise the limit of ${count(most)} actions, ${held === 1 ? 'it goes' : 'they go'} on now.`}`,
            href: '/usage',
          },
        ]),
  ]
}
