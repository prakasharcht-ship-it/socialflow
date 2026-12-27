import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { decide } from '#engine'
import { listWorkflows } from '../../apps/api/workflows.ts'
import { http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the sixth version is upgraded while a post waits for a tap and a draft is open', async () => {
  await migrate(env.DB, 6)
  const world = new World()
  const now = world.time
  const live = { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [{ key: 'step1', connector: 'approval', action: 'ask', input: { text: 'Hello' } }, http('step2', { url: 'https://app.example.com/{{step1.text}}' })] }
  const draft = { ...live, steps: live.steps.slice(0, 1) }
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at, draft, draft_at) VALUES ('w6', 'owner', 'Sixth', 1, 3, 0, 0, '${JSON.stringify(draft)}', 7)`,
      `INSERT INTO workflow_versions VALUES ('w6', 3, '${JSON.stringify(live)}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token) VALUES ('w6', 'token-6')`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, place, hold) VALUES ('asks', 'owner', 'w6', 3, 'a', '{"body":{}}', 'on hold', 0, ${now - MINUTE}, '{"at":"step1","loops":[]}', 'decision')`,
      `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, round, output, started_at) VALUES ('asks', 0, 'step1', 'approval', 'ask', 'on hold', '', '{"text":"Hello","pictures":[],"most":null}', ${now - MINUTE})`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ name: 'Sixth', isOn: true }])
  const workflow = await world.workflowNow('w6')
  expect(workflow).toMatchObject({ version: 3, draft, live, described: null })
  expect((await decide(world.deps, 'owner', 'asks', { text: 'Yes' })).ok).toBe(true)
  await world.work()
  expect(await world.status('asks')).toBe('success')
  expect(world.calls.map(({ url }) => url)).toEqual(['https://app.example.com/Yes'])
})
