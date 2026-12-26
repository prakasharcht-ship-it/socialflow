import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { StepError } from '#connector-kit'
import { advance, decide, settleHold, stopRun, testStep } from '#engine'
import type { StepDefinition } from '#shared'
import { listRuns } from '../../apps/api/history.ts'
import { changeSettings, readUsage } from '../../apps/api/settings.ts'
import { deleteWorkflow } from '../../apps/api/workflows.ts'
import { filter, http, MINUTE, World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
})

const usage = () => readUsage(world.deps, 'owner')
const change = (step: Partial<StepDefinition> = {}): StepDefinition => ({ key: 'step2', connector: 'formatter', action: 'text', input: { text: 'a', change: 'upper' }, ...step })

describe('What counts', () => {
  it('each successful step in another app, and nothing else', async () => {
    const id = await world.workflow([http('step1'), change(), http('step3'), filter('step4', 'a', 'is', 'b'), http('step5')])
    await world.start(id)
    await world.work()
    expect(await usage()).toMatchObject({ month: '2027-01', used: 2, limit: null, workflows: [{ id, name: 'Test', actions: 2 }], months: [{ month: '2027-01', actions: 2 }] })
  })

  it('not a step that failed, and one that worked at the third try only once', async () => {
    let tries = 0
    world.app = () => new Response('', { status: ++tries < 3 ? 503 : 200 })
    await world.start(await world.workflow([http('step1')]))
    await world.work()
    await world.pass(10)
    expect(tries).toBe(3)
    expect((await usage()).used).toBe(1)
    world.app = () => new Response('', { status: 404 })
    await world.start(await world.workflow([http('step1')]))
    await world.work()
    expect((await usage()).used).toBe(1)
  })

  it('only once, even if the database does not answer when the step is saved', async () => {
    const id = await world.start(await world.workflow([http('step1'), http('step2')]))
    const { db } = world.deps
    let lost = 0
    // The change arrives, but the answer gets lost. So Lintel saves again.
    world.deps.db = new Proxy(db, {
      get: (target, name) =>
        name === 'batch'
          ? async (list: D1PreparedStatement[]) => {
              const done = await target.batch(list)
              if (world.calls.length > 0 && lost++ === 0) throw new Error('Network connection lost')
              return done
            }
          : (Reflect.get(target, name) as Function).bind(target),
    })
    await world.work()
    expect(lost).toBeGreaterThan(0)
    expect((await usage()).used).toBe(await world.run(id).then((run) => run.steps.filter((step) => step.status === 'success').length))
  })

  it('once, when you say that it worked', async () => {
    world.app = () => {
      throw new Error('cut')
    }
    const id = await world.start(await world.workflow([http('step1', { method: 'POST' })]))
    await world.work()
    expect((await usage()).used).toBe(0)
    await Promise.all([settleHold(world.deps, 'owner', id, 'it worked'), settleHold(world.deps, 'owner', id, 'it worked')])
    await world.work()
    expect((await usage()).used).toBe(1)
  })

  it('not a test, and not your tap', async () => {
    const step = http('step1', { method: 'POST' })
    const id = await world.workflow([step, { key: 'step2', connector: 'approval', action: 'ask', input: { text: 'Ok?' } }])
    expect(await testStep(world.deps, 'owner', id, { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [step] }, 'step1', 'a-one-time-code-1')).toMatchObject({ result: 'worked' })
    expect((await usage()).used).toBe(0)
    const run = await world.start(id)
    await world.work()
    await decide(world.deps, 'owner', run, { text: 'Yes' })
    await world.work()
    expect((await usage()).used).toBe(1)
  })

  it('also what was already on its way when you stopped the run', async () => {
    const id = await world.start(await world.workflow([http('step1'), http('step2')]))
    world.app = async () => {
      await stopRun(world.deps, 'owner', id)
      return Response.json({ ok: true })
    }
    await world.work()
    expect((await usage()).used).toBe(1)
  })

  it('by month, and the numbers stay when a workflow is deleted', async () => {
    const id = await world.workflow([http('step1')])
    await world.start(id)
    await world.work()
    world.time = Date.parse('2027-02-01T00:00:00Z')
    await world.start(id)
    await world.start(id)
    await world.work()
    await deleteWorkflow(world.deps, 'owner', id)
    expect(await usage()).toMatchObject({ month: '2027-02', used: 2, workflows: [{ id: null, name: null, actions: 2 }], months: [{ month: '2027-01', actions: 1 }, { month: '2027-02', actions: 2 }] })
    expect((await readUsage(world.deps, 'owner')).queue.used).toBeGreaterThan(0)
  })
})

describe('A monthly limit', () => {
  const limit = (monthLimit: number | null) => changeSettings(world.deps, 'owner', { monthLimit })

  it('lets runs wait instead of failing, and they go on when you raise it', async () => {
    await limit(2)
    const id = await world.workflow([http('step1'), change(), http('step3')])
    const [first, second] = [await world.start(id), await world.start(id)]
    await world.work()
    const runs = [await world.run(first), await world.run(second)]
    expect(world.calls).toHaveLength(2)
    expect(runs.map((run) => run.status)).toEqual(['on hold', 'on hold'])
    expect(runs[0]).toMatchObject({ hold: { why: 'limit' }, message: expect.stringContaining('limit of 2 actions a month'), steps: [{ status: 'success' }, { status: 'success' }, { status: 'not reached' }] })
    await world.pass(5)
    expect(world.calls).toHaveLength(2)
    await limit(3)
    await world.pass(2)
    expect(world.calls).toHaveLength(3)
    await limit(null)
    await world.pass(2)
    expect([await world.status(first), await world.status(second)]).toEqual(['success', 'success'])
    expect(world.calls.map((call) => call.url.at(-1)).sort()).toEqual(['1', '1', '3', '3'])
  })

  it('starts anew with the next month', async () => {
    await limit(1)
    world.time = Date.parse('2027-01-31T23:50:00Z')
    const id = await world.workflow([http('step1')])
    await world.start(id)
    const waits = await world.start(id)
    await world.work()
    expect(await world.status(waits)).toBe('on hold')
    await world.pass(9)
    expect(await world.status(waits)).toBe('on hold')
    await world.pass(3)
    expect(await world.status(waits)).toBe('success')
  })

  it('does not keep built-in steps from working, and does not stop a run from being stopped', async () => {
    await limit(1)
    await world.start(await world.workflow([http('step1')]))
    await world.work()
    const free = await world.start(await world.workflow([change()]))
    const held = await world.start(await world.workflow([http('step1')]))
    await world.work()
    expect(await world.status(free)).toBe('success')
    expect(await stopRun(world.deps, 'owner', held)).toMatchObject({ ok: true })
    await limit(null)
    await world.pass(3)
    expect(await world.status(held)).toBe('stopped')
  })

  it('still looks first for something that may have arrived before', async () => {
    let posted = 0
    const app = {
      key: 'shop', name: 'Shop', icon: 'S', version: '1', description: '', triggers: {},
      actions: {
        order: {
          name: 'Order', description: '', fields: [], sample: null, repeat: () => 'ask' as const, really: () => 'This really orders.',
          find: async () => (posted > 0 ? { id: 1 } : null),
          run: async (_: unknown, { request }: any) => {
            posted++
            await request('https://shop.example.com/order', { method: 'POST' })
            throw new StepError('temporary', 'No answer.', { received: 'unknown' })
          },
        },
      },
    }
    world = new World([app as never])
    world.app = () => new Response('', { status: 502 })
    await limit(1)
    const id = await world.start(await world.workflow([]).then(async (workflow) => {
      await env.DB.prepare('UPDATE workflow_versions SET definition = ? WHERE workflow_id = ?').bind(JSON.stringify({ trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: [{ key: 'step1', connector: 'shop', action: 'order', input: {} }] }), workflow).run()
      return workflow
    }))
    await advance(world.deps, id)
    expect(await world.status(id)).toBe('retrying')
    await env.DB.prepare(`INSERT INTO usage VALUES ('owner', '2027-01', 'other', 1)`).run()
    await world.pass(2)
    expect(await world.status(id)).toBe('success')
    expect(posted).toBe(1)
  })
})

describe('The history', () => {
  it('finds runs by the words in them', async () => {
    const id = await world.workflow([http('step1', { url: 'https://app.example.com/a', method: 'POST', bodyType: 'text', text: '{{trigger.body.text}}' })])
    const start = async (text: string) => {
      world.time += MINUTE
      const run = await world.start(id, { body: { text } })
      await world.work()
      return run
    }
    const house = await start('A calm HOUSE\nwith "windows"')
    const garden = await start('Ein Garten für Äpfel 100%')
    world.app = () => new Response('The kitchen is closed', { status: 404 })
    const broken = await start('x')
    const find = async (words: string, more = {}) => (await listRuns(world.deps, 'owner', { words, ...more })).runs.map((run) => run.id)
    expect(await find('house')).toEqual([house])
    expect(await find('HOUSE\nwith')).toEqual([house])
    expect(await find('"Windows"')).toEqual([house])
    expect(await find('für Äpfel 100%')).toEqual([garden])
    expect(await find('_')).toEqual([])
    expect(await find('kitchen is')).toEqual([broken])
    expect(await find('test')).toEqual([broken, garden, house])
    expect(await find('test', { status: 'error' })).toEqual([broken])
    expect(await find("'); DROP TABLE runs; --")).toEqual([])
    expect((await listRuns(world.deps, 'someone else', { words: 'house' })).runs).toEqual([])
  })
})

describe('The free amount of the database', () => {
  /** Adds up the rows that Cloudflare would count. */
  function counting(db: D1Database) {
    const seen = { rows: 0 }
    const count = <T extends { meta: Record<string, unknown> }>(result: T): T => {
      seen.rows += Number(result.meta['rows_read'])
      return result
    }
    const wrap = (own: D1PreparedStatement): any => ({
      own,
      bind: (...values: unknown[]) => wrap(own.bind(...values)),
      all: async () => count(await own.all()),
      run: async () => count(await own.run()),
      first: async (column?: string) => {
        const row = count(await own.all<any>()).results[0] ?? null
        return row && column ? row[column] : row
      },
    })
    const batch = async (list: any[]) => (await db.batch(list.map((one) => one.own))).map(count)
    return { seen, db: { prepare: (text: string) => wrap(db.prepare(text)), batch } as unknown as D1Database }
  }

  it('is not used up by looking every minute, however long the history is', async () => {
    const id = await world.workflow([http('step1')])
    const old = world.time - 5 * 24 * 60 * MINUTE
    await env.DB.prepare(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
       INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, created_at, finished_at) SELECT 'old' || i, 'owner', ?, 1, 'old' || i, '{}', 'success', ?, ? FROM n`,
    )
      .bind(id, old, old)
      .run()
    const { db, seen } = counting(env.DB)
    world.deps = { ...world.deps, db }
    // Some work is only done once an hour.
    await world.pass(60)
    expect(seen.rows).toBeGreaterThan(0)
    // Five million a day are free, which is about 200,000 for each hour.
    expect(seen.rows).toBeLessThan(10_000)
  })
})
