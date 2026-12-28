import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { addHelper, useHelper } from '../../apps/api/helpers/list.ts'
import { invite, join, listPeople } from '../../apps/api/people.ts'
import { whoIs } from '../../apps/api/session.ts'
import { readUsage } from '../../apps/api/settings.ts'
import { http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the ninth version is upgraded while a workflow is on, and somebody can be invited', async () => {
  await migrate(env.DB, 9)
  const world = new World()
  const now = world.time
  const live = { trigger: { connector: 'rss', trigger: 'newItem', every: 15, input: { url: 'https://news.example.com/feed' } }, steps: [http('step1')] }
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w9', 'owner', 'Ninth', 1, 3, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w9', 3, '${JSON.stringify(live)}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token, next_at, every, primed) VALUES ('w9', 'token-9', ${now + MINUTE}, 15, 1)`,
      `INSERT INTO seen_items (workflow_id, key, last_seen) VALUES ('w9', 'old', ${now})`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, wake_at, place) VALUES ('waits', 'owner', 'w9', 3, 'item:older', '{"title":"Older"}', 'waiting', 0, ${now - MINUTE}, ${now}, '{"at":"step1","loops":[]}')`,
      `INSERT INTO ai_use VALUES ('owner', '2027-01-10', 120)`,
      `UPDATE users SET sessions_from = 5`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await addHelper(world.deps, 'owner', { id: 'h', name: 'Claude', client: 'https://claude.ai/x', mayChange: true })
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  // The session, the app that was let in and everything else of the owner go on as before.
  expect(await whoIs(env.DB, { userId: 'owner', began: 5 })).toEqual({ id: 'owner', name: 'Owner' })
  expect(await useHelper(world.deps, 'h')).toEqual({ ownerId: 'owner', name: 'Claude', mayChange: true })
  expect(await readUsage(world.deps, 'owner')).toMatchObject({ limit: null, allowance: null, ai: { used: 120, free: 10_000 }, room: { all: 500_000_000 } })
  const item = (guid: string) => `<item><title>${guid}</title><guid>${guid}</guid></item>`
  world.app = (call) => (call.url.includes('news') ? new Response(`<rss version="2.0"><channel><title>News</title>${item('new')}${item('old')}</channel></rss>`, { headers: { 'content-type': 'application/rss+xml' } }) : Response.json({}))
  await world.pass(2)
  expect(await world.status('waits')).toBe('success')
  expect((await world.started('w9')).map((run) => run.status)).toEqual(['success', 'success'])
  expect((await listPeople(world.deps)).people).toEqual([])
  const { link } = (await invite(world.deps, 'https://lintel.example', { name: 'Asha' })) as { link: string }
  expect(await join(world.deps, link.split('#')[1])).toMatchObject({ code: expect.any(String) })
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM workflows WHERE owner_id = ?').bind('owner').first('n')).toBe(1)
})
