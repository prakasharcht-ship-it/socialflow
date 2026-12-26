import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { decide, settleHold } from '#engine'
import { filter, http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the fourth version is upgraded while runs are in the middle of their steps', async () => {
  await migrate(env.DB, 4)
  const ask = { key: 'step7', connector: 'approval', action: 'ask', input: { text: '{{trigger.words}}' } }
  // Here the second step says yes or no. A run that waits there must not begin at the first one again.
  const definition = JSON.stringify({ trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [http('step3'), ask, filter('step1', '{{step7.approved}}', 'is', 'true'), http('step2', { url: 'https://app.example.com/{{step3.status}}/{{step7.text}}' })] })
  const run = (id: string, status: string, position: number, more = 'NULL, NULL, NULL') =>
    `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, hold, lease, wake_at) VALUES ('${id}', 'owner', 'w4', 1, '${id}', '{"words":"Hello"}', '${status}', ${position}, 1, ${more})`
  const step = (id: string, position: number, key: string, status: string, output: string | null) =>
    `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, output, started_at) VALUES ('${id}', ${position}, '${key}', 'http-request', 'send', '${status}', ${output === null ? 'NULL' : `'${output}'`}, 3)`
  const first = '{"status":200}'
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w4', 'owner', 'Fourth', 1, 1, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w4', 1, '${definition}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token) VALUES ('w4', 'token-4')`,
      run('waits', 'on hold', 1, `'decision', NULL, NULL`),
      step('waits', 0, 'step3', 'success', first),
      step('waits', 1, 'step7', 'on hold', '{"text":"Hello","pictures":[],"most":null}'),
      run('fresh', 'waiting', 0, 'NULL, NULL, 1'),
      // A post was on its way when the old version was switched off.
      run('cut', 'running', 3, `NULL, 'old', 1`),
      step('cut', 0, 'step3', 'success', first),
      step('cut', 1, 'step7', 'success', '{"approved":true,"text":"cut"}'),
      step('cut', 2, 'step1', 'success', '{"passed":true}'),
      run('unclear', 'on hold', 0, `'unclear', NULL, NULL`),
      step('unclear', 0, 'step3', 'on hold', null),
      run('retry', 'retrying', 3, 'NULL, NULL, 1'),
      step('retry', 0, 'step3', 'success', first),
      step('retry', 1, 'step7', 'success', '{"approved":true,"text":"retry"}'),
      step('retry', 2, 'step1', 'success', '{"passed":true}'),
      step('retry', 3, 'step2', 'retrying', null),
      run('done', 'success', 4),
      step('done', 0, 'step3', 'success', first),
      step('done', 3, 'step2', 'success', first),
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  const world = new World()
  world.time = 5 * MINUTE
  const paths = () => world.calls.map((call) => new URL(call.url).pathname).splice(0).toSorted()
  expect((await world.workflowNow('w4')).problems).toEqual([])
  expect(await world.run('done')).toMatchObject({ status: 'success', round: '', steps: [{ status: 'success' }, { status: 'not reached' }, {}, { status: 'success' }] })

  await world.tick()
  expect(await world.status('cut')).toBe('success')
  expect(await world.status('retry')).toBe('success')
  expect(paths()).toEqual(['/200/cut', '/200/retry', '/step3'])
  expect(await world.run('fresh')).toMatchObject({ status: 'on hold', hold: { review: { text: 'Hello' } } })

  world.calls = []
  expect(await world.run('waits')).toMatchObject({ hold: { why: 'decision', review: { text: 'Hello' } } })
  await decide(world.deps, 'owner', 'waits', { text: 'mine' })
  await settleHold(world.deps, 'owner', 'unclear', 'it worked')
  await world.work()
  expect(paths()).toEqual(['/200/mine'])
  expect(await world.status('waits')).toBe('success')
  expect(await world.run('unclear')).toMatchObject({ status: 'on hold', hold: { why: 'decision' } })
})
