import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { decide } from '#engine'
import { readUsage } from '../../apps/api/settings.ts'
import { http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the fifth version is upgraded while runs are in loops, wait and are cut off', async () => {
  await migrate(env.DB, 5)
  const world = new World()
  const now = world.time
  const inLoop = { inside: { step: 'step1', branch: 'each' } }
  const definition = JSON.stringify({
    trigger: { connector: 'manual', trigger: 'button', input: {} },
    steps: [
      { key: 'step1', connector: 'loop', action: 'each', input: { list: '{{trigger.words}}' } },
      { ...http('step2', { url: 'https://app.example.com/{{step1.item}}' }), ...inLoop },
      { key: 'step3', connector: 'delay', action: 'for', input: { amount: 5, unit: 'minutes' }, ...inLoop },
      { key: 'step4', connector: 'approval', action: 'ask', input: { text: '{{step1.count}} are done' } },
      http('step5', { url: 'https://app.example.com/end/{{step4.text}}' }),
    ],
  })
  const run = (id: string, status: string, position: number, place: string, more = 'NULL, NULL, NULL') =>
    `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, place, hold, lease, wake_at) VALUES ('${id}', 'owner', 'w5', 1, '${id}', '{"words":"a\\nb"}', '${status}', ${position}, ${now - MINUTE}, '${place}', ${more})`
  const step = (id: string, position: number, key: string, status: string, round: string, output: string | null, more = 'NULL, NULL') =>
    `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, round, output, started_at, items, wait_until) VALUES ('${id}', ${position}, '${key}', 'x', 'x', '${status}', '${round}', ${output === null ? 'NULL' : `'${output}'`}, ${now - MINUTE}, ${more})`
  const loop = (id: string) => step(id, 0, 'step1', 'success', '', '{"count":2,"leftOut":0,"results":[]}', `'["a","b"]', NULL`)
  const sent = '{"status":200}'
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at, draft, draft_at) VALUES ('w5', 'owner', 'Fifth', 1, 1, 0, 0, '${definition}', 7)`,
      `INSERT INTO workflow_versions VALUES ('w5', 1, '${definition}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token) VALUES ('w5', 'token-5')`,
      `INSERT INTO storage VALUES ('w5', 'posts', '12', 0)`,
      `INSERT INTO ai_use VALUES ('owner', '${new Date(now).toISOString().slice(0, 10)}', 500)`,
      // In the second round, in the middle of a wait of five minutes.
      run('waits', 'delayed', 4, '{"at":"step3","loops":[{"step":"step1","round":2,"of":2}]}', `NULL, NULL, ${now + 2 * MINUTE}`),
      loop('waits'),
      step('waits', 1, 'step2', 'success', 'step1:1', sent),
      step('waits', 2, 'step3', 'success', 'step1:1', '{}'),
      step('waits', 3, 'step2', 'success', 'step1:2', sent),
      step('waits', 4, 'step3', 'on hold', 'step1:2', '{}', `NULL, ${now + 2 * MINUTE}`),
      // Switched off by the update, right before it would send something in the second round.
      run('cut', 'running', 3, '{"at":"step2","loops":[{"step":"step1","round":2,"of":2}]}', `NULL, 'old', ${now}`),
      loop('cut'),
      step('cut', 1, 'step2', 'success', 'step1:1', sent),
      step('cut', 2, 'step3', 'success', 'step1:1', '{}'),
      // A post that waits for the tap.
      run('asks', 'on hold', 5, '{"at":"step4","loops":[]}', `'decision', NULL, NULL`),
      loop('asks'),
      step('asks', 5, 'step4', 'on hold', '', '{"text":"2 are done","pictures":[],"most":null}'),
      // Older than 30 days.
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, finished_at) VALUES ('old', 'owner', 'w5', 1, 'old', '{}', 'error', 0, ${now - 31 * 24 * 60 * MINUTE}, ${now - 31 * 24 * 60 * MINUTE})`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  expect(await env.DB.prepare('SELECT keep_days, month_limit, alert_connection FROM users').first()).toEqual({ keep_days: 30, month_limit: null, alert_connection: null })
  const workflow = await world.workflowNow('w5')
  expect(workflow).toMatchObject({ isOn: true, version: 1, draft: JSON.parse(definition), switchedOff: null, problems: [] })
  expect(await env.DB.prepare('SELECT value FROM storage').first('value')).toBe('12')
  expect(await readUsage(world.deps, 'owner')).toMatchObject({ used: 0, limit: null, ai: { used: 500 } })

  await world.tick()
  const paths = () => world.calls.map((call) => new URL(call.url).pathname).splice(0)
  expect(paths()).toEqual(['/b'])
  expect(await world.run('waits')).toMatchObject({ status: 'delayed' })
  expect(await world.run('asks')).toMatchObject({ hold: { why: 'decision', review: { text: '2 are done' } } })

  await world.pass(6)
  expect(await world.run('waits')).toMatchObject({ status: 'on hold', hold: { why: 'decision', review: { text: '2 are done' } } })
  expect(await world.run('cut')).toMatchObject({ status: 'on hold', hold: { why: 'decision' } })
  await decide(world.deps, 'owner', 'asks', { text: 'yes' })
  await world.work()
  expect(await world.status('asks')).toBe('success')
  expect(paths()).toEqual(['/b', '/end/yes'])
  expect(await readUsage(world.deps, 'owner')).toMatchObject({ used: 2, workflows: [{ id: 'w5', actions: 2 }] })

  await world.pass(60)
  expect(await env.DB.prepare(`SELECT id FROM runs WHERE id = 'old'`).first()).toBeNull()
  expect((await world.workflowNow('w5')).isOn).toBe(true)
})
