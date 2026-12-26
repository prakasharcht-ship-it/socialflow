import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { minuteTick } from '#engine'
import type { TriggerDefinition } from '#shared'
import { switchWorkflow } from '../../apps/api/workflows.ts'
import { nextTime, type Rule } from '../../connectors/schedule/times.ts'
import { http, MINUTE, World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
})

const DAY = 1440 * MINUTE
const daily = (input = {}): TriggerDefinition => ({ connector: 'schedule', trigger: 'time', input: { often: 'day', time: '09:00', timeZone: 'Asia/Kolkata', ...input } })
const list = (input = {}, every = 5): TriggerDefinition => ({ connector: 'http-request', trigger: 'newItems', every, input: { url: 'https://app.example.com/list', ...input } })

/** The pretend app answers every address with `items`, newest first. */
function posts(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => ({ id: to - i, title: `Post ${to - i}` }))
}
let items: unknown = []
const showItems = () => (world.app = () => Response.json(items))

describe('A schedule at 9:00 India time', () => {
  it('runs once a day, not twice, even if the clock rings double', async () => {
    world.time = Date.parse('2027-01-10T03:20:00Z')
    const id = await world.workflow([http('step1')], { trigger: daily() })
    // 8:50 to 9:20 in India, with two clocks at once.
    for (let i = 0; i < 30; i++) {
      world.time += MINUTE
      await Promise.all([minuteTick(world.deps, { keepHistoryDays: 30 }), minuteTick(world.deps, { keepHistoryDays: 30 })])
      await world.work()
    }
    expect(await world.started(id)).toMatchObject([{ date: '2027-01-10', time: '09:00', weekday: 'Sunday', at: '2027-01-10T03:30:00.000Z', status: 'success' }])
    expect(world.calls).toHaveLength(1)

    // The rest of the day nothing, and once again the next morning.
    for (let hour = 0; hour < 23; hour++) {
      world.time += 60 * MINUTE
      await world.tick()
    }
    expect(await world.started(id)).toHaveLength(1)
    await world.pass(120)
    expect((await world.started(id)).map((run) => run.date)).toEqual(['2027-01-10', '2027-01-11'])
  })

  it('starts one run after a long stop, not one for every missed day', async () => {
    const id = await world.workflow([http('step1')], { trigger: daily() })
    world.time += 5 * DAY
    await world.pass(5)
    expect(await world.started(id)).toHaveLength(1)
    expect((await world.trigger(id)).nextAt).toBeGreaterThan(world.time)
  })

  it('does nothing while it is off, and does not catch up when switched on', async () => {
    const id = await world.workflow([http('step1')], { trigger: daily(), on: false })
    world.time += 2 * DAY
    await world.pass(3)
    await switchWorkflow(world.deps, 'owner', id, true)
    await world.pass(3)
    await switchWorkflow(world.deps, 'owner', id, false)
    expect((await world.trigger(id)).nextAt).toBeNull()
    world.time += 2 * DAY
    await world.pass(3)
    expect(await world.started(id)).toHaveLength(0)
  })

  it('moves to the new time when you change it while it is on', async () => {
    const id = await world.workflow([http('step1')], { trigger: daily() })
    await world.publish(id, [http('step1')], daily({ time: '18:30' }))
    expect(new Date((await world.trigger(id)).nextAt!).toISOString()).toBe('2027-01-10T13:00:00.000Z')
  })
})

describe('The next time', () => {
  const next = (rule: Partial<Rule>, after: string) =>
    new Date(nextTime({ often: 'day', hour: 9, minute: 0, weekday: 1, monthDay: 1, timeZone: 'Asia/Kolkata', ...rule }, Date.parse(after))).toISOString().slice(0, 16)

  it.each([
    ['every hour at :15 in India', { often: 'hour', minute: 15 }, '2027-01-10T04:00:00Z', '2027-01-10T04:45'],
    ['every hour, exactly on the minute', { often: 'hour', minute: 30 }, '2027-01-10T04:00:00Z', '2027-01-10T05:00'],
    ['every day, just after it ran', {}, '2027-01-10T03:30:00Z', '2027-01-11T03:30'],
    ['Monday to Friday, on a Friday evening', { often: 'weekdays' }, '2027-01-08T12:00:00Z', '2027-01-11T03:30'],
    ['every week', { often: 'week', weekday: 3 }, '2027-01-10T00:00:00Z', '2027-01-13T03:30'],
    ['every month on the 31st, in February', { often: 'month', monthDay: 31 }, '2027-02-01T00:00:00Z', '2027-02-28T03:30'],
    ['every month on the 31st, after January', { often: 'month', monthDay: 31 }, '2027-01-31T03:30:00Z', '2027-02-28T03:30'],
    ['at the change of the year', {}, '2026-12-31T20:00:00Z', '2027-01-01T03:30'],
    ['when the clock goes forward and 2:30 does not exist', { hour: 2, minute: 30, timeZone: 'America/New_York' }, '2027-03-14T05:00:00Z', '2027-03-14T07:30'],
    ['when the clock goes back and 1:30 comes twice', { hour: 1, minute: 30, timeZone: 'America/New_York' }, '2027-11-07T04:00:00Z', '2027-11-07T05:30'],
    ['and then not a second time that night', { hour: 1, minute: 30, timeZone: 'America/New_York' }, '2027-11-07T05:30:00Z', '2027-11-08T06:30'],
  ] as const)('%s', (_, rule, after, expected) => expect(next(rule as Partial<Rule>, after)).toBe(expected))
})

describe('A timed check', () => {
  beforeEach(showItems)

  it('runs nothing for 50 old items, and once for one new item', async () => {
    items = posts(1, 50)
    const id = await world.workflow([http('step1')], { trigger: list() })
    await world.pass(11)
    expect(await world.started(id)).toHaveLength(0)
    expect(await world.trigger(id)).toMatchObject({ found: 50, problem: null, held: 0 })

    items = posts(1, 51)
    await world.pass(16)
    expect(await world.started(id)).toMatchObject([{ id: 51, item: { title: 'Post 51' }, status: 'success' }])
  })

  it('looks every 5 minutes, not every 6, although the clock is never exact', async () => {
    items = posts(1, 3)
    await world.workflow([http('step1')], { trigger: list() })
    world.calls = []
    world.time += 2000
    for (let i = 0; i < 30; i++) {
      world.time += MINUTE + (i % 2 === 0 ? 900 : -900)
      await world.tick()
    }
    expect(world.calls).toHaveLength(6)
  })

  it('starts the oldest first', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(4, 9)
    await world.pass(5)
    expect((await world.started(id)).map((run) => run.id)).toEqual([6, 7, 8, 9])
  })

  it('two looks at the same moment start one run', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(1, 6)
    world.time += 5 * MINUTE
    // Both read the list before either one saves.
    await Promise.all([1, 2].map(async () => {
      await env.DB.prepare('UPDATE trigger_state SET next_at = ? WHERE workflow_id = ?').bind(world.time, id).run()
      await minuteTick(world.deps, { keepHistoryDays: 30 })
    }))
    await world.work()
    expect(await world.started(id)).toHaveLength(1)
  })

  it('saves the key and the run together, or neither', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(1, 6)
    // The server dies while the new item is being saved.
    const batch = vi.spyOn(world.deps.db, 'batch')
    const real = batch.getMockImplementation() ?? Object.getPrototypeOf(env.DB).batch.bind(env.DB)
    batch.mockImplementation((statements: D1PreparedStatement[]) => real([...statements, ...(statements.length === 3 ? [env.DB.prepare('INSERT INTO nowhere VALUES (1)')] : [])]))
    await world.pass(5)
    batch.mockRestore()
    expect(await world.started(id)).toHaveLength(0)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM seen_items WHERE workflow_id = ?').bind(id).first('n')).toBe(5)
    await world.pass(5)
    expect(await world.started(id)).toHaveLength(1)
  })

  it('still knows an item after its run is deleted from history', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(1, 6)
    await world.pass(5)
    await env.DB.prepare('DELETE FROM runs').run()
    await world.pass(10)
    expect(await world.started(id)).toHaveLength(0)
  })

  it('can also run when an item was changed', async () => {
    const post = (at: string) => [{ id: 7, updated_at: at }]
    items = post('monday')
    const id = await world.workflow([http('step1')], { trigger: list({ startOn: 'changed', changedAt: 'updated_at' }) })
    await world.pass(5)
    items = post('tuesday')
    await world.pass(10)
    expect(await world.started(id)).toMatchObject([{ id: 7, item: { updated_at: 'tuesday' } }])
  })

  it('holds more than 100 new items, and starts them all when you say so', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(1, 125)
    await world.pass(10)
    expect((await world.trigger(id)).held).toBe(120)
    expect((await world.started(id)).every((run) => run.status === 'on hold')).toBe(true)
    world.calls = []

    const { decideHeld } = await import('#engine')
    expect(await decideHeld(world.deps, 'someone else', id, true)).toBe(0)
    expect(await decideHeld(world.deps, 'owner', id, true)).toBe(120)
    // The free queue is small, so only as many as may run together are queued.
    expect(world.queue).toHaveLength(5)
    await world.work()
    expect((await world.started(id)).every((run) => run.status === 'success')).toBe(true)
    expect(world.calls).toHaveLength(120)
  })

  it('skips held items when you say so, and never starts them later', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(1, 125)
    await world.pass(5)
    const { decideHeld } = await import('#engine')
    await decideHeld(world.deps, 'owner', id, false)
    items = posts(1, 126)
    await world.pass(5)
    expect((await world.started(id)).filter((run) => run.status === 'success').map((run) => run.id)).toEqual([126])
  })

  it('starts counting anew when you change the list while it is on', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    items = posts(1, 80)
    await world.publish(id, [http('step1')], list({ url: 'https://app.example.com/other-list' }))
    await world.pass(2)
    expect(await world.started(id)).toHaveLength(0)
    items = posts(1, 81)
    await world.pass(5)
    expect((await world.started(id)).map((run) => run.id)).toEqual([81])
  })

  it('keeps counting when you only change a step or how often it looks', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list({}, 1440) })
    items = posts(1, 6)
    await world.publish(id, [http('step1'), http('step2')], list({}, 5))
    await world.pass(6)
    expect((await world.started(id)).map((run) => run.id)).toEqual([6])
  })

  it('starts nothing for what came while it was off', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    await switchWorkflow(world.deps, 'owner', id, false)
    items = posts(1, 9)
    await world.pass(6)
    await switchWorkflow(world.deps, 'owner', id, true)
    await world.pass(6)
    expect(await world.started(id)).toHaveLength(0)
  })

  it('goes on by itself after the app was down, and loses nothing', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    world.app = () => new Response('maintenance', { status: 503 })
    await world.pass(10)
    expect((await world.trigger(id)).problem).toContain('not available')
    items = posts(1, 7)
    showItems()
    await world.pass(5)
    expect(await world.trigger(id)).toMatchObject({ problem: null })
    expect((await world.started(id)).map((run) => run.id)).toEqual([6, 7])
  })

  it('tells you when Cloudflare cut a look off halfway', async () => {
    const { listAttention } = await import('../../apps/api/attention.ts')
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    // As if the server stopped right after it set the next time.
    await env.DB.prepare('UPDATE trigger_state SET looking_since = ? WHERE workflow_id = ?').bind(world.time, id).run()
    expect((await world.trigger(id)).problem).toBeNull()
    world.time += 4 * MINUTE
    expect((await world.trigger(id)).problem).toContain('cut off')
    expect(await listAttention(world.deps, 'owner')).toHaveLength(1)
    await world.pass(1)
    expect((await world.trigger(id)).problem).toBeNull()
  })

  it('waits as long as the app asks', async () => {
    items = posts(1, 5)
    const id = await world.workflow([http('step1')], { trigger: list() })
    world.app = () => new Response('', { status: 429, headers: { 'retry-after': '3600' } })
    await world.pass(5)
    expect((await world.trigger(id)).nextAt).toBe(world.time + 60 * MINUTE)
  })

  it('stays off if it can not look, and says why', async () => {
    const mistakes: [unknown, object, RegExp][] = [
      [{ data: { posts: [] }, next: 'x' }, {}, /not a list.*data\.posts/],
      [{ posts: [] }, { listAt: 'items' }, /no list at “items”.*posts/],
      ['<html>', {}, /not JSON/],
      [[{ uid: 1 }], {}, /nothing at “id”.*uid/],
      [Array.from({ length: 1001 }, (_, id) => ({ id })), {}, /at most 1000/],
    ]
    for (const [answer, input, words] of mistakes) {
      world.app = () => (typeof answer === 'string' ? new Response(answer) : Response.json(answer))
      const id = await world.workflow([http('step1')], { trigger: list(input), on: false })
      await expect(switchWorkflow(world.deps, 'owner', id, true)).rejects.toThrow(words)
      expect((await world.trigger(id)).nextAt).toBeNull()
    }
  })

  it('reads a list of plain numbers, and a list inside the answer', async () => {
    items = { found: { stories: [3, 2, 1] } }
    const id = await world.workflow([http('step1')], { trigger: list({ listAt: 'found.stories', idAt: '' }) })
    items = { found: { stories: [4, 3, 2] } }
    await world.pass(5)
    expect(await world.started(id)).toMatchObject([{ id: 4, item: 4 }])
  })

  it('one that hangs does not make a schedule late', async () => {
    items = posts(1, 5)
    await world.workflow([http('step1')], { trigger: list() })
    world.time = Date.parse('2027-01-10T03:29:30Z')
    const id = await world.workflow([http('step1')], { trigger: daily() })
    let answer = () => {}
    world.app = () => new Promise((resolve) => (answer = () => resolve(Response.json(items))))
    world.time += 6 * MINUTE
    await env.DB.prepare('UPDATE trigger_state SET next_at = ? WHERE every IS NOT NULL').bind(world.time).run()
    const tick = minuteTick(world.deps, { keepHistoryDays: 30 })
    await expect.poll(() => world.started(id).then((runs) => runs.length)).toBe(1)
    await expect.poll(() => world.calls.length).toBeGreaterThan(0)
    answer()
    await tick
  })
})
