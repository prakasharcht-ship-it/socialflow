import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate, prepareDatabase } from '#database'
import { settleHold } from '#engine'
import { http, World } from '../helpers.ts'
import { getWorkflow, listWorkflows } from '../../apps/api/workflows.ts'

it('a database of the first version is upgraded with everything in it', async () => {
  await migrate(env.DB, 1)
  const definition = JSON.stringify({ trigger: { connector: 'webhook', trigger: 'received', input: {} }, steps: [http('step1', { method: 'POST', again: 'ask' }), http('step2')] })
  await env.DB.batch(
    [
      `INSERT INTO settings VALUES ('host', 'lintel.example.workers.dev')`,
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w', 'owner', 'Old', 1, 1, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w', 1, '${definition}', 0)`,
      `INSERT INTO trigger_state VALUES ('w', 'the-old-token')`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, created_at, finished_at) VALUES ('done', 'owner', 'w', 1, 'a', '{"body":{}}', 'success', 1, 2)`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, created_at) VALUES ('held', 'owner', 'w', 1, 'b', '{"body":{}}', 'on hold', 3)`,
      `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, started_at) VALUES ('held', 0, 'step1', 'http-request', 'send', 'on hold', 3)`,
    ].map((sql) => env.DB.prepare(sql)),
  )

  // Two copies of the new version wake up at the same time.
  await Promise.all([migrate(env.DB), migrate(env.DB)])
  await prepareDatabase(env.DB)

  const world = new World()
  expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ name: 'Old', isOn: true, nextAt: null, lastRun: { id: 'held' } }])
  expect(await getWorkflow(world.deps, 'owner', 'w', 'https://x')).toMatchObject({ webhookUrl: 'https://x/hooks/the-old-token', status: { problem: null, held: 0 } })

  // A run that was on hold can still be answered.
  expect(await world.run('held')).toMatchObject({ status: 'on hold', hold: { why: 'unclear', connection: null } })
  expect((await settleHold(world.deps, 'owner', 'held', 'it worked')).ok).toBe(true)
  await world.work()
  expect(await world.status('held')).toBe('success')
  expect(world.calls.map((call) => call.url)).toEqual(['https://app.example.com/step2'])

  // The old workflow can become a schedule while it is on.
  await world.save('w', 1, [http('step1')], { connector: 'schedule', trigger: 'time', input: { often: 'day', time: '09:00', timeZone: 'Asia/Kolkata' } })
  expect(new Date((await world.trigger('w')).nextAt!).toISOString()).toBe('2027-01-11T03:30:00.000Z')
})
