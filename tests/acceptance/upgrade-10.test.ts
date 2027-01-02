import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { describeWorkflow, listWorkflows } from '../../apps/api/workflows.ts'
import { http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the tenth version is upgraded while a workflow is on, and it can get a star', async () => {
  await migrate(env.DB, 10)
  const world = new World()
  const now = world.time
  const live = { trigger: { connector: 'rss', trigger: 'newItem', every: 15, input: { url: 'https://news.example.com/feed' } }, steps: [http('step1')] }
  await env.DB.batch(
    [
      `INSERT INTO folders (id, owner_id, name, created_at) VALUES ('f', 'owner', 'News', 0)`,
      `INSERT INTO workflows (id, owner_id, folder_id, name, is_on, live_version, created_at, updated_at) VALUES ('w10', 'owner', 'f', 'Tenth', 1, 3, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w10', 3, '${JSON.stringify(live)}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token, next_at, every, primed) VALUES ('w10', 'token-10', ${now + MINUTE}, 15, 1)`,
      `INSERT INTO seen_items (workflow_id, key, last_seen) VALUES ('w10', 'old', ${now})`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ id: 'w10', folderId: 'f', isOn: true, isFavorite: false }])
  expect(await describeWorkflow(world.deps, 'owner', 'w10', { isFavorite: true })).toBe(true)
  // It goes on where it was: only what is new starts it.
  const item = (guid: string) => `<item><title>${guid}</title><guid>${guid}</guid></item>`
  world.app = (call) => (call.url.includes('news') ? new Response(`<rss version="2.0"><channel><title>News</title>${item('new')}${item('old')}</channel></rss>`, { headers: { 'content-type': 'application/rss+xml' } }) : Response.json({}))
  await world.pass(2)
  expect((await world.started('w10')).map((run) => run.status)).toEqual(['success'])
  expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ id: 'w10', isOn: true, isFavorite: true }])
})
