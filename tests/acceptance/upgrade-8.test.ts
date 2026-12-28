import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { migrate } from '#database'
import { decide } from '#engine'
import { readLog } from '../../apps/api/audit.ts'
import { addHelper, listHelpers, useHelper } from '../../apps/api/helpers/list.ts'
import { whoIs } from '../../apps/api/session.ts'
import { http, MINUTE, World } from '../helpers.ts'

// In a file of its own, because each file starts with an empty database.
it('a database of the eighth version is upgraded while a post waits for a tap, and Claude can be let in', async () => {
  await migrate(env.DB, 8)
  const world = new World()
  const now = world.time
  const live = { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [{ key: 'step1', connector: 'approval', action: 'ask', input: { text: 'Hello' } }, http('step2', { url: 'https://app.example.com/{{step1.text}}' })] }
  await env.DB.batch(
    [
      `INSERT INTO workflows (id, owner_id, name, is_on, live_version, created_at, updated_at) VALUES ('w8', 'owner', 'Eighth', 1, 3, 0, 0)`,
      `INSERT INTO workflow_versions VALUES ('w8', 3, '${JSON.stringify(live)}', 0)`,
      `INSERT INTO trigger_state (workflow_id, webhook_token) VALUES ('w8', 'token-8')`,
      `INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, position, created_at, place, hold) VALUES ('asks', 'owner', 'w8', 3, 'a', '{"body":{}}', 'on hold', 0, ${now - MINUTE}, '{"at":"step1","loops":[]}', 'decision')`,
      `INSERT INTO run_steps (run_id, position, step_key, connector, action, status, round, output, started_at) VALUES ('asks', 0, 'step1', 'approval', 'ask', 'on hold', '', '{"text":"Hello","pictures":[],"most":null}', ${now - MINUTE})`,
      `INSERT INTO audit_log (owner_id, what, workflow_id, created_at) VALUES ('owner', 'published version 3', 'w8', 5)`,
      `INSERT INTO devices (id, owner_id, name, secrets, created_at) VALUES ('phone', 'owner', 'Phone', 'x', 0)`,
    ].map((sql) => env.DB.prepare(sql)),
  )
  await Promise.all([migrate(env.DB), migrate(env.DB)])

  expect(await whoIs(env.DB, { userId: 'owner', began: 1 })).toEqual({ id: 'owner', name: 'Owner' })
  expect(await env.DB.prepare('SELECT name FROM devices').first('name')).toBe('Phone')
  expect(await world.workflowNow('w8')).toMatchObject({ name: 'Eighth', isOn: true })
  expect(await listHelpers(world.deps, 'owner')).toEqual([])
  await addHelper(world.deps, 'owner', { id: 'h', name: 'Claude', client: 'https://claude.ai/x', mayChange: true })
  expect(await useHelper(world.deps, 'h')).toEqual({ ownerId: 'owner', name: 'Claude', mayChange: true })
  expect((await readLog(env.DB, 'owner')).map(({ what }) => what)).toEqual(['let “Claude” work in Lintel', 'published version 3'])
  expect((await decide(world.deps, 'owner', 'asks', { text: 'Yes' })).ok).toBe(true)
  await world.work()
  expect(await world.status('asks')).toBe('success')
  expect(world.calls.map(({ url }) => url)).toEqual(['https://app.example.com/Yes'])
})
