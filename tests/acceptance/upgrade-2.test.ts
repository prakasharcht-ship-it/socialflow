import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { http, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the second version is upgraded in the middle of its work', async () => {
  await migrate(env.DB, 2)
  const definition = JSON.stringify({ trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [http('step1', { method: 'POST', again: 'ask' }), http('step2')] })
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w2', 'owner', 'Second', 1, 1, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w2', 1, '${definition}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token) VALUES ('w2', 'token-2')`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, tries, wake_at, created_at) VALUES ('later', 'owner', 'w2', 1, 'a', '{"body":{}}', 'retrying', 1, 5, 1)`,
      `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, started_at) VALUES ('later', 0, 'step1', 'http-request', 'send', 'retrying', 3)`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])
  const world = new World()
  await world.tick()
  expect(await world.run('later')).toMatchObject({ status: 'success', steps: [{ attempts: 2 }, { attempts: 1 }] })
  expect(world.calls).toHaveLength(2)
})
