import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { decide, readExamples } from '#engine'
import { listVersions } from '../../apps/api/workflows.ts'
import { http, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the third version is upgraded while a post waits for a tap', async () => {
  await migrate(env.DB, 3)
  const ask = { key: 'step1', connector: 'approval', action: 'ask', input: { text: '{{trigger.body.words}}' } }
  const definition = JSON.stringify({ trigger: { connector: 'http-request', trigger: 'newItems', every: 15, input: { url: 'https://app.example.com/list', idAt: 'id', startOn: 'new', order: 'newest' } }, steps: [ask, http('step2')] })
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w3', 'owner', 'Third', 1, 2, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w3', 1, '${definition}', 0), ('w3', 2, '${definition}', 5)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token, next_at, every, primed, tidied_at) VALUES ('w3', 'token-3', 60000, 15, 1, 9999999999999)`,
      `INSERT INTO seen_items VALUES ('w3', '1', 0)`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, hold, created_at) VALUES ('tap', 'owner', 'w3', 2, 'a', '{"body":{"words":"Hello"}}', 'on hold', 'decision', 1)`,
      `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, output, started_at) VALUES ('tap', 0, 'step1', 'approval', 'ask', 'on hold', '{"text":"Hello","pictures":[],"most":null}', 3)`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  const world = new World()
  world.app = (call) => Response.json(call.url.endsWith('/list') ? [{ id: 2 }, { id: 1 }] : { ok: true })
  expect(await world.workflowNow('w3')).toMatchObject({ isOn: true, version: 2, draft: null, revision: 1, folderId: null, problems: [], status: { nextAt: 60000 } })
  expect(await listVersions(world.deps, 'owner', 'w3')).toHaveLength(2)

  // The post that waited goes on, and only what is new since then starts.
  await decide(world.deps, 'owner', 'tap', { text: 'Hello again' })
  await world.work()
  expect(await world.run('tap')).toMatchObject({ status: 'success', version: 2, steps: [{ output: { text: 'Hello again' } }, { status: 'success' }] })
  await world.tick()
  expect((await world.started('w3')).map((run) => run.id)).toEqual([undefined, 2])

  const { found } = await readExamples(world.deps, 'w3', (await world.workflowNow('w3')).live!)
  expect(found['step1']).toMatchObject({ from: 'run', data: { text: 'Hello again' } })
  await world.publish('w3', [http('step2')])
  expect((await world.workflowNow('w3')).version).toBe(3)
})
