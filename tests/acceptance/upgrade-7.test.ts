import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { decide } from '#engine'
import { readLog } from '../../apps/api/audit.ts'
import { whoIs } from '../../apps/api/session.ts'
import { http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the seventh version is upgraded while a post waits for a tap, and nobody has to sign in again', async () => {
  await migrate(env.DB, 7)
  const world = new World()
  const now = world.time
  const live = { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [{ key: 'step1', connector: 'approval', action: 'ask', input: { text: 'Hello' } }, http('step2', { url: 'https://app.example.com/{{step1.text}}' })] }
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w7', 'owner', 'Seventh', 1, 2, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w7', 2, '${JSON.stringify(live)}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token) VALUES ('w7', 'token-7')`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, place, hold) VALUES ('asks', 'owner', 'w7', 2, 'a', '{"body":{}}', 'on hold', 0, ${now - MINUTE}, '{"at":"step1","loops":[]}', 'decision')`,
      `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, round, output, started_at) VALUES ('asks', 0, 'step1', 'approval', 'ask', 'on hold', '', '{"text":"Hello","pictures":[],"most":null}', ${now - MINUTE})`,
      `INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES ('owner', 'switched on', 'w7', 5), ('owner', 'deleted', 'gone', 6)`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  expect(await whoIs(env.DB, { userId: 'owner', began: 1 })).toEqual({ id: 'owner', name: 'Owner' })
  expect(await readLog(env.DB, 'owner')).toMatchObject([
    { what: 'deleted', workflow: 'A deleted workflow' },
    { what: 'switched on', workflow: 'Seventh' },
  ])
  expect((await decide(world.deps, 'owner', 'asks', { text: 'Yes' })).ok).toBe(true)
  await world.work()
  expect(await world.status('asks')).toBe('success')
  expect(world.calls.map(({ url }) => url)).toEqual(['https://app.example.com/Yes'])
})
