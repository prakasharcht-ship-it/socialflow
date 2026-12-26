import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { advance, continueRun, decide, goOnNow, repeatWholeRun, settleHold, skipRound, stopRun } from '#engine'
import type { Json, JsonObject, StepDefinition } from '#shared'
import { getRound } from '../../apps/api/history.ts'
import { filter, http, MINUTE, World } from '../helpers.ts'

const DAY = 24 * 60 * MINUTE

let world: World
beforeEach(async () => {
  world = await World.create()
})

const at = (step: StepDefinition, holder: string, branch = 'each'): StepDefinition => ({ ...step, inside: { step: holder, branch } })
const loop = (key: string, list: Json, more: JsonObject = {}): StepDefinition => ({ key, connector: 'loop', action: 'each', input: { list, ...more } })
const rule = (value: string, test: string, compare: string) => [{ value, test, compare }]
const paths = (key: string, ...branches: { id: string; value: string; test: string; compare: string }[]): StepDefinition => ({
  key,
  connector: 'paths',
  action: 'choose',
  input: { branches: branches.map(({ id, value, test, compare }) => ({ id, name: `Branch ${id}`, match: 'all', rules: rule(value, test, compare) })) },
})
const delay = (key: string, amount: number, unit: string): StepDefinition => ({ key, connector: 'delay', action: 'for', input: { amount, unit } })
const count = (key: string, name = 'posts', by = 1): StepDefinition => ({ key, connector: 'storage', action: 'count', input: { name, by } })
const text = (key: string, value: string): StepDefinition => ({ key, connector: 'formatter', action: 'text', input: { text: value, how: 'tidy' } })
const approval = (key: string, value: string): StepDefinition => ({ key, connector: 'approval', action: 'ask', input: { text: value } })
const post = (key: string, say: string): StepDefinition => http(key, { method: 'POST', bodyKind: 'json', json: JSON.stringify({ say: `${say} ` }) })

const asText = (value: Json) => (typeof value === 'string' ? value : JSON.stringify(value))
const said = () => world.calls.map((call) => (call.body === '' ? call.url.split('/').at(-1) : asText(JSON.parse(call.body).say).trimEnd()))
const start = async (steps: StepDefinition[], body: Json = {}) => {
  const id = await world.start(await world.workflow(steps), { body })
  await world.work()
  return id
}
const round = async (run: string, name: string) => (await getRound(world.deps, 'owner', run, name))!
const stepOf = async (run: string, key: string) => (await world.run(run)).steps.find((step) => step.key === key)!
const stored = async () => Object.fromEntries((await env.DB.prepare('SELECT name, value FROM storage').all<{ name: string; value: string }>()).results.map((row) => [row.name, JSON.parse(row.value)]))

describe('Paths', () => {
  const steps = [
    paths('step1', { id: 'many', value: '{{trigger.body.pictures}}', test: 'more', compare: '3' }, { id: 'some', value: '{{trigger.body.pictures}}', test: 'more', compare: '1' }),
    at(http('step2'), 'step1', 'many'),
    at(http('step3'), 'step1', 'many'),
    at(http('step4'), 'step1', 'some'),
    at(http('step5'), 'step1', 'otherwise'),
    http('step6'),
  ]

  it.each([
    [5, ['step2', 'step3', 'step6'], 'Branch many'],
    [2, ['step4', 'step6'], 'Branch some'],
    [1, ['step5', 'step6'], 'Otherwise'],
  ])('with %i pictures it does only the first branch that matches, and then goes on', async (pictures, done, name) => {
    const id = await start(steps, { pictures })
    expect(said()).toEqual(done)
    const run = await world.run(id)
    expect(run.status).toBe('success')
    expect(run.steps[0]).toMatchObject({ output: { branch: name }, branches: expect.arrayContaining([expect.objectContaining({ name, taken: true })]) })
    expect(run.steps[0]!.branches!.filter((branch) => branch.taken)).toHaveLength(1)
    expect(run.steps.map((step) => step.status)).toEqual(['step1', 'step2', 'step3', 'step4', 'step5', 'step6'].map((key) => (key === 'step1' || done.includes(key) ? 'success' : 'not needed')))
  })

  it('goes on when the branch is empty', async () => {
    const id = await start(steps.filter((step) => step.key !== 'step5'), { pictures: 0 })
    expect(said()).toEqual(['step6'])
    expect(await world.status(id)).toBe('success')
  })

  it('data from a branch that was not taken is empty, without a warning', async () => {
    const id = await start([paths('step1', { id: 'a', value: '{{trigger.body.x}}', test: 'exists', compare: '' }), at(text('step2', 'Long'), 'step1', 'a'), at(text('step3', 'Short'), 'step1', 'otherwise'), post('step4', '{{step2.text}}{{step3.text}}')])
    expect(said()).toEqual(['Short'])
    expect((await stepOf(id, 'step4')).notes).toEqual([])
  })

  it('a filter in a branch stops the whole run, so nothing after it is sent', async () => {
    const id = await start([paths('step1', { id: 'a', value: 'x', test: 'is', compare: 'x' }), at(filter('step2', 'a', 'is', 'b'), 'step1', 'a'), at(http('step3'), 'step1', 'a'), http('step4')])
    expect(world.calls).toEqual([])
    expect(await world.status(id)).toBe('filtered')
  })

  it('branches can be in branches', async () => {
    const id = await start([
      paths('step1', { id: 'a', value: 'x', test: 'is', compare: 'x' }),
      at(paths('step2', { id: 'b', value: 'x', test: 'is', compare: 'y' }), 'step1', 'a'),
      at(http('step3'), 'step2', 'b'),
      at(http('step4'), 'step2', 'otherwise'),
      at(http('step5'), 'step1', 'a'),
      http('step6'),
    ])
    expect(said()).toEqual(['step4', 'step5', 'step6'])
    expect(await world.status(id)).toBe('success')
  })
})

describe('Loop', () => {
  it('does its steps for each item in order, and gives their results to the steps after it', async () => {
    world.app = (call) => Response.json({ got: JSON.parse(call.body).say.trimEnd() })
    const id = await start([loop('step1', '{{trigger.body.list}}'), at(post('step2', '{{step1.number}}/{{step1.count}} {{step1.item.name}}'), 'step1'), post('step3', '{{step1.count}}: {{step1.results[1].body.got}}')], { list: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] })
    expect(said()).toEqual(['1/3 a', '2/3 b', '3/3 c', '3: 2/3 b'])
    const run = await world.run(id)
    expect(run).toMatchObject({ status: 'success', round: '' })
    expect(run.steps.map((step) => step.key)).toEqual(['step1', 'step3'])
    expect(run.steps[0]!.rounds).toEqual([1, 2, 3].map((number) => ({ round: `step1:${number}`, number, about: 'abc'[number - 1], status: 'success' })))
    expect(await round(id, 'step1:2')).toMatchObject([{ key: 'step2', number: 2, status: 'success', output: { body: { got: '2/3 b' } } }])
  })

  it('an empty list is no problem', async () => {
    const id = await start([loop('step1', '{{trigger.body.list}}'), at(http('step2'), 'step1'), post('step3', '{{step1.count}}')], { list: [] })
    expect(said()).toEqual(['0'])
    expect((await world.run(id)).steps[0]).toMatchObject({ status: 'success', output: { count: 0, leftOut: 0, results: [] }, rounds: [] })
  })

  it('takes typed lines, and leaves out what is over the limit', async () => {
    const id = await start([loop('step1', 'a\n\n b \nc', { most: 2 }), at(post('step2', '{{step1.item}}'), 'step1')])
    expect(said()).toEqual(['a', 'b'])
    expect((await world.run(id)).steps[0]!.output).toMatchObject({ count: 2, leftOut: 1 })
  })

  it('a filter only ends the round, and that round is not in the results', async () => {
    const id = await start([loop('step1', 'a\nb\nc'), at(filter('step2', '{{step1.item}}', 'isNot', 'b'), 'step1'), at(text('step3', '{{step1.item}}!'), 'step1'), post('step4', '{{step1.results}}')])
    expect(said()).toEqual([JSON.stringify([{ text: 'a!', length: 2 }, { text: 'c!', length: 2 }])])
    expect((await world.run(id)).steps[0]!.rounds!.map((r) => r.status)).toEqual(['success', 'filtered', 'success'])
    expect((await round(id, 'step1:2')).map((step) => [step.status, step.notes])).toEqual([
      ['filtered', ['This rule did not match: “b” is not “b”.']],
      ['not reached', []],
    ])
  })

  it('a loop in a loop knows both items, and each round starts clean', async () => {
    const id = await start(
      [
        loop('step1', '{{trigger.body.posts}}'),
        at(loop('step2', '{{step1.item.tags}}'), 'step1'),
        at(post('step3', '{{step1.item.name}}{{step2.item}}'), 'step2'),
        at(post('step4', '{{step2.count}} {{step2.results[0].body.ok}}'), 'step1'),
        post('step5', 'end'),
      ],
      { posts: [{ name: 'a', tags: [1, 2] }, { name: 'b', tags: [] }, { name: 'c', tags: [3] }] },
    )
    expect(said()).toEqual(['a1', 'a2', '2 true', '0', 'c3', '1 true', 'end'])
    expect(await world.status(id)).toBe('success')
    expect((await round(id, 'step1:1')).map((step) => step.key)).toEqual(['step2', 'step4'])
    expect((await round(id, 'step1:1'))[0]!.rounds!.map((r) => r.round)).toEqual(['step1:1/step2:1', 'step1:1/step2:2'])
    expect((await round(id, 'step1:1/step2:2'))[0]).toMatchObject({ key: 'step3', output: { body: { ok: true } } })
  })

  it('branches work in every round anew', async () => {
    await start([
      loop('step1', 'a\nb\nc'),
      at(paths('step2', { id: 'b', value: '{{step1.item}}', test: 'is', compare: 'b' }), 'step1'),
      at(text('step3', 'only b'), 'step2', 'b'),
      at(post('step4', '{{step1.item}} {{step3.text}}'), 'step1'),
    ])
    expect(said()).toEqual(['a', 'b only b', 'c'])
  })

  it('goes on after an error in the round where it stopped, and sends nothing twice', async () => {
    let broken = true
    world.app = (call) => (broken && call.body.includes('b') ? new Response('no', { status: 400 }) : Response.json({}))
    const id = await start([loop('step1', 'a\nb\nc'), at(post('step2', '{{step1.item}}'), 'step1'), at(post('step3', '{{step1.item}} again'), 'step1'), post('step4', 'end')])
    expect(await world.run(id)).toMatchObject({ status: 'error', round: 'step1:2' })
    expect((await world.run(id)).steps[0]!.rounds!.map((r) => r.status)).toEqual(['success', 'error', 'not reached'])
    broken = false
    await continueRun(world.deps, 'owner', id)
    await world.work()
    expect(said()).toEqual(['a', 'a again', 'b', 'b', 'b again', 'c', 'c again', 'end'])
    expect(await world.status(id)).toBe('success')
  })

  it('can skip an item that does not work', async () => {
    world.app = (call) => (call.body.includes('b') ? new Response('no', { status: 400 }) : Response.json({}))
    const id = await start([loop('step1', 'a\nb\nc'), at(post('step2', '{{step1.item}}'), 'step1'), at(post('step3', '{{step1.item}} again'), 'step1'), post('step4', '{{step1.count}}')])
    expect(await skipRound(world.deps, 'owner', id)).toMatchObject({ ok: true })
    await world.work()
    expect(said()).toEqual(['a', 'a again', 'b', 'c', 'c again', '3'])
    const run = await world.run(id)
    expect(run.status).toBe('success')
    expect((run.steps[0]!.output as any).results).toHaveLength(2)
    expect((await round(id, 'step1:2'))[0]).toMatchObject({ status: 'filtered', error: expect.stringContaining('400') })
    // Outside of a loop there is nothing to skip to.
    const other = await start([post('step1', 'b')])
    expect(await skipRound(world.deps, 'owner', other)).toMatchObject({ ok: false })
    expect(await world.status(other)).toBe('error')
  })

  it('tries again by itself in the middle of a loop', async () => {
    let failures = 1
    world.app = (call) => (call.url.endsWith('b') && failures-- > 0 ? new Response('', { status: 503 }) : Response.json({}))
    const id = await start([loop('step1', 'a\nb\nc'), at(http('step2', { url: 'https://app.example.com/{{step1.item}}' }), 'step1')])
    expect(await world.status(id)).toBe('retrying')
    await world.pass(2)
    expect(said()).toEqual(['a', 'b', 'b', 'c'])
    expect(await world.status(id)).toBe('success')
  })

  it('each round has a request key of its own', async () => {
    const id = await start([loop('step1', 'a\nb'), at(post('step2', '{{step1.item}}'), 'step1'), post('step3', 'end')])
    const keys = world.calls.map((call) => call.headers.get('idempotency-key'))
    expect(new Set(keys).size).toBe(3)
    expect(keys[2]).toBe(`${id}-step3`)
  })

  it('an approval waits in every round, and no is only about that one', async () => {
    const id = await start([loop('step1', 'a\nb\nc'), at(approval('step2', 'Post {{step1.item}}?'), 'step1'), at(post('step3', '{{step2.text}}'), 'step1'), post('step4', 'end')])
    expect(await world.run(id)).toMatchObject({ status: 'on hold', round: 'step1:1', hold: { review: { text: 'Post a?' } } })
    await decide(world.deps, 'owner', id, { text: 'Changed a' })
    await world.work()
    expect((await world.run(id)).hold!.review!.text).toBe('Post b?')
    await decide(world.deps, 'owner', id, 'no')
    await world.work()
    expect((await world.run(id)).hold!.review!.text).toBe('Post c?')
    expect(said()).toEqual(['Changed a'])
    await decide(world.deps, 'owner', id, { text: 'Post c?' })
    await world.work()
    expect(said()).toEqual(['Changed a', 'Post c?', 'end'])
    expect((await round(id, 'step1:2'))[0]).toMatchObject({ status: 'filtered', notes: ['You said no, so nothing was sent.'] })
  })

  it('a no in a branch of the main line sends nothing any more', async () => {
    const id = await start([paths('step1', { id: 'a', value: 'x', test: 'is', compare: 'x' }), at(approval('step2', 'Post it?'), 'step1', 'a'), post('step3', 'posted')])
    await decide(world.deps, 'owner', id, 'no')
    await world.pass(5)
    expect(world.calls).toEqual([])
    expect(await world.status(id)).toBe('filtered')
  })

  it('after a crash in the middle of a request it asks, and goes on in that round', async () => {
    let crash = true
    world.app = (call) => {
      if (crash && call.body.includes('b')) throw Object.assign(new Error('The server stopped'), { crash: true })
      return Response.json({})
    }
    // The plug is pulled: nothing after the request is saved.
    const id = await world.start(await world.workflow([loop('step1', 'a\nb\nc'), at(post('step2', '{{step1.item}}'), 'step1')]))
    const real = world.deps.db
    const batch = real.batch.bind(real)
    while (world.queue.length > 0) {
      const next = world.queue.shift()!
      if (world.calls.length === 1) {
        let saves = 0
        world.deps = { ...world.deps, db: new Proxy(real, { get: (db, key) => (key === 'batch' ? (list: D1PreparedStatement[]) => (world.calls.length > 1 ? Promise.reject(new Error(`off ${saves++}`)) : batch(list)) : typeof (db as any)[key] === 'function' ? (db as any)[key].bind(db) : (db as any)[key]) }) }
        await advance(world.deps, next).catch(() => {})
        break
      }
      await advance(world.deps, next)
    }
    world.deps = { ...world.deps, db: real }
    crash = false
    expect(said()).toEqual(['a', 'b'])
    await world.pass(3)
    expect(await world.run(id)).toMatchObject({ status: 'on hold', hold: { why: 'unclear' }, round: 'step1:2' })
    await settleHold(world.deps, 'owner', id, 'it worked')
    await world.work()
    expect(said()).toEqual(['a', 'b', 'c'])
    expect(await world.status(id)).toBe('success')
  })

  it('stops after 1,000 steps in one run', async () => {
    const lines = Array.from({ length: 100 }, (_, i) => i).join('\n')
    const id = await start([loop('step1', lines, { most: 100 }), at(loop('step2', lines, { most: 100 }), 'step1'), at(text('step3', 'x'), 'step2')])
    expect(await world.run(id)).toMatchObject({ status: 'error', message: expect.stringContaining('1000 steps') })
  })

  it('cuts a long loop into small pieces of work, because one piece may only take 10 ms', async () => {
    const id = await world.start(await world.workflow([loop('step1', Array(30).fill('x').join('\n'), { most: 50 }), at(count('step2'), 'step1')]))
    let pieces = 0
    for (; world.queue.length > 0; pieces++) {
      const before = (await stored())['posts'] ?? 0
      await advance(world.deps, world.queue.shift()!)
      expect(((await stored())['posts'] as number) - (before as number)).toBeLessThanOrEqual(10)
    }
    expect(pieces).toBeGreaterThanOrEqual(4)
    expect(await world.status(id)).toBe('success')
    expect(await stored()).toEqual({ posts: 30 })
  })

  it('stopping a run in a loop stops all of it', async () => {
    const id = await world.start(await world.workflow([loop('step1', 'a\nb\nc'), at(post('step2', '{{step1.item}}'), 'step1')]))
    await advance(world.deps, world.queue.shift()!)
    await advance(world.deps, world.queue.shift()!)
    await stopRun(world.deps, 'owner', id)
    await world.work()
    await world.pass(5)
    expect(said()).toEqual(['a', 'b'])
    expect((await world.run(id)).steps[0]!.status).toBe('stopped')
  })

  it('runs of the same workflow do not mix', async () => {
    const workflow = await world.workflow([loop('step1', '{{trigger.body}}'), at(post('step2', '{{step1.item}}'), 'step1')])
    await world.start(workflow, { body: ['a1', 'a2'] })
    await world.start(workflow, { body: ['b1', 'b2'] })
    await world.work()
    await world.pass(1)
    expect(said().toSorted()).toEqual(['a1', 'a2', 'b1', 'b2'])
  })
})

describe('Delay', () => {
  it('waits without a program that sleeps, also while the workflow is off, and then goes on once', async () => {
    const workflow = await world.workflow([post('step1', 'Instagram'), delay('step2', 2, 'days'), post('step3', 'LinkedIn')])
    const id = await world.start(workflow)
    await world.work()
    expect(await world.run(id)).toMatchObject({ status: 'delayed', wakeAt: world.time + 2 * DAY, steps: [{}, { status: 'delayed' }, { status: 'not reached' }] })
    world.time += 2 * DAY - 2 * MINUTE
    await world.pass(1)
    expect(said()).toEqual(['Instagram'])
    await world.pass(3)
    expect(said()).toEqual(['Instagram', 'LinkedIn'])
    const run = await world.run(id)
    expect(run.status).toBe('success')
    expect(run.steps[1]!.finishedAt! - run.steps[1]!.startedAt!).toBeGreaterThan(DAY)
    // A long delay does not make its history too old.
    await world.pass(61)
    expect(await world.status(id)).toBe('success')
  })

  it('finishes on the version it started with, even if you change the workflow meanwhile', async () => {
    const workflow = await world.workflow([delay('step1', 1, 'hours'), post('step2', 'old')])
    await world.start(workflow)
    await world.work()
    await world.publish(workflow, [post('step1', 'new')])
    await world.pass(62)
    expect(said()).toEqual(['old'])
  })

  it('keeps its end when it is stopped and continued, and can end early', async () => {
    const id = await start([delay('step1', 3, 'hours'), post('step2', 'late')])
    const end = (await world.run(id)).wakeAt!
    await world.pass(30)
    await stopRun(world.deps, 'owner', id)
    expect((await world.run(id)).steps[0]!.status).toBe('stopped')
    await continueRun(world.deps, 'owner', id)
    await world.work()
    expect(await world.run(id)).toMatchObject({ status: 'delayed', wakeAt: end })
    expect(await goOnNow(world.deps, 'owner', id)).toMatchObject({ ok: true })
    await world.work()
    expect(said()).toEqual(['late'])
    expect(await goOnNow(world.deps, 'owner', id)).toMatchObject({ ok: false })
  })

  it('a date that has passed does not hold anything up', async () => {
    const id = await start([{ key: 'step1', connector: 'delay', action: 'untilDate', input: { date: '{{trigger.body.date}}', time: '09:00', timeZone: 'Asia/Kolkata' } }, http('step2')], { date: '2026-12-31' })
    expect(said()).toEqual(['step2'])
    expect(await stepOf(id, 'step1')).toMatchObject({ status: 'success', output: { date: '2026-12-31', time: '09:00' } })
  })

  it('waits until a date with its own time, and until the next Monday', async () => {
    // It is Sunday, 9:30 in India.
    const one = await start([{ key: 'step1', connector: 'delay', action: 'untilDate', input: { date: '2027-01-12T18:00:00+05:30', time: '09:00', timeZone: 'Asia/Kolkata' } }])
    expect((await world.run(one)).wakeAt).toBe(Date.parse('2027-01-12T12:30:00Z'))
    const two = await start([{ key: 'step1', connector: 'delay', action: 'untilNext', input: { day: '1', time: '09:00', timeZone: 'Asia/Kolkata' } }])
    expect((await world.run(two)).wakeAt).toBe(Date.parse('2027-01-11T03:30:00Z'))
    const never = await start([{ key: 'step1', connector: 'delay', action: 'untilDate', input: { date: '{{trigger.body.date}}', time: '09:00', timeZone: 'Asia/Kolkata' } }], { date: '03/04/2027' })
    expect((await world.run(never)).message).toContain('not a clear date')
  })

  it('works in a loop, once in each round', async () => {
    const id = await start([loop('step1', 'a\nb'), at(delay('step2', 10, 'minutes'), 'step1'), at(post('step3', '{{step1.item}}'), 'step1')])
    expect(said()).toEqual([])
    await world.pass(11)
    expect(said()).toEqual(['a'])
    expect(await world.status(id)).toBe('delayed')
    await world.pass(11)
    expect(said()).toEqual(['a', 'b'])
    expect(await world.status(id)).toBe('success')
  })

  it('frees its place, so other runs of the workflow go on', async () => {
    const workflow = await world.workflow([delay('step1', 1, 'days'), http('step2')])
    for (let i = 0; i < 12; i++) await world.start(workflow)
    await world.work()
    await world.pass(1)
    expect((await world.started(workflow)).every((run) => run.status === 'delayed')).toBe(true)
  })
})

describe('Storage', () => {
  it('remembers from one run to the next, for each workflow on its own', async () => {
    const steps = [count('step1'), post('step2', '{{step1.value}} after {{step1.before}}')]
    const workflow = await world.workflow(steps)
    for (let i = 0; i < 3; i++) await world.start(workflow)
    await world.start(await world.workflow(steps))
    await world.work()
    expect(said().toSorted()).toEqual(['1 after 0', '1 after 0', '2 after 1', '3 after 2'])
  })

  it('keeps a list a list, and names are the same with small and capital letters', async () => {
    await start([
      { key: 'step1', connector: 'storage', action: 'get', input: { name: 'Last', otherwise: 'nothing' } },
      { key: 'step2', connector: 'storage', action: 'remember', input: { name: 'last', value: '{{trigger.body.list}}' } },
      { key: 'step3', connector: 'storage', action: 'get', input: { name: ' LAST ' } },
      post('step4', '{{step1.value}} {{step1.found}} {{step3.value[1]}} {{step3.found}}'),
    ], { list: ['a', 'b'] })
    expect(said()).toEqual(['nothing false b true'])
    expect(await stored()).toEqual({ last: ['a', 'b'] })
  })

  it('counts up from 0 when something else was there', async () => {
    await start([{ key: 'step1', connector: 'storage', action: 'remember', input: { name: 'posts', value: 'a word' } }, count('step2'), count('step3', 'posts', 2.5), count('step4', 'posts', -1)])
    expect(await stored()).toEqual({ posts: 2.5 })
  })

  it('never counts twice, when the answer of the database is lost', async () => {
    const real = world.deps.db
    let lost = 0
    const db = new Proxy(real, {
      get: (target: any, key) =>
        key === 'batch'
          ? async (list: D1PreparedStatement[]) => {
              const results = await target.batch(list)
              // The save arrived, but Lintel never hears about it.
              if (list.length >= 5 && lost++ % 2 === 0) throw new Error('Network connection lost')
              return results
            }
          : typeof target[key] === 'function'
            ? target[key].bind(target)
            : target[key],
    })
    world.deps = { ...world.deps, db }
    const id = await start([loop('step1', 'a\nb\nc'), at(count('step2'), 'step1'), post('step3', '{{step1.results[2].value}}')])
    expect(lost).toBeGreaterThanOrEqual(6)
    expect(await stored()).toEqual({ posts: 3 })
    expect(said()).toEqual(['3'])
    expect(await world.status(id)).toBe('success')
  })

  it('never counts twice, when two workers take the same run', async () => {
    const id = await world.start(await world.workflow([count('step1'), count('step2'), http('step3')]))
    world.queue = []
    await Promise.all([advance(world.deps, id), advance(world.deps, id), advance(world.deps, id)])
    await world.work()
    expect(await stored()).toEqual({ posts: 2 })
  })
})

describe('Another workflow as a step', () => {
  const called = (given: string[] = []) => ({ connector: 'another-workflow', trigger: 'called', input: { given: given.map((name) => ({ name, example: 'x' })) } })
  const use = (key: string, workflow: string, give: JsonObject = {}): StepDefinition => ({ key, connector: 'another-workflow', action: 'use', input: { workflow, give } })
  const give = (key: string, results: Record<string, string>): StepDefinition => ({ key, connector: 'another-workflow', action: 'give', input: { results: Object.entries(results).map(([name, value]) => ({ name, value })) } })
  const child = (steps: StepDefinition[], given: string[] = []) => world.workflow(steps, { trigger: called(given), on: false })
  const runsOf = async (workflow: string) => (await env.DB.prepare('SELECT id, status, called_by, depth FROM runs WHERE workflow_id = ?').bind(workflow).all<any>()).results

  it('gives it data, waits for it, and goes on with its result', async () => {
    const rules = await child([http('step1'), give('step2', { text: '{{trigger.caption}}!', kind: 'short' })], ['caption'])
    const id = await start([use('step1', rules, { caption: 'Hi {{trigger.body.name}}' }), post('step2', '{{step1.text}} {{step1.kind}}')], { name: 'Asha' })
    expect(said()).toEqual(['step1', 'Hi Asha! short'])
    const run = await world.run(id)
    expect(run).toMatchObject({ status: 'success', steps: [{ output: { text: 'Hi Asha!', kind: 'short' }, called: { workflowName: 'Test' }, input: { workflow: 'Test' } }, {}] })
    expect(await world.run(run.steps[0]!.called!.runId)).toMatchObject({ calledBy: { runId: id }, status: 'success', triggerData: { caption: 'Hi Asha' } })
  })

  it('in a loop it starts one run in each round', async () => {
    const rules = await child([give('step1', { text: '{{trigger.word}}{{trigger.word}}' })], ['word'])
    await start([loop('step1', 'a\nb'), at(use('step2', rules, { word: '{{step1.item}}' }), 'step1'), post('step3', '{{step1.results[0].text}} {{step1.results[1].text}}')])
    expect(said()).toEqual(['aa bb'])
    expect(await runsOf(rules)).toHaveLength(2)
  })

  it('waits while the other one waits for you, and stops as planned if you say no', async () => {
    const asks = await child([approval('step1', 'Really?')])
    const id = await start([use('step1', asks), post('step2', 'posted')])
    expect(await world.run(id)).toMatchObject({ status: 'delayed', wakeAt: null, message: 'Waiting for the result of “Test”.' })
    const inner = (await runsOf(asks))[0].id
    await decide(world.deps, 'owner', inner, 'no')
    await world.work()
    expect(await world.run(id)).toMatchObject({ status: 'filtered', message: '“Test” stopped as planned. You said no, so nothing was sent.' })
    expect(world.calls).toEqual([])
  })

  it('if it fails, this run fails too, and trying again continues the same run', async () => {
    let broken = true
    world.app = (call) => (broken && call.url.endsWith('step2') ? new Response('', { status: 400 }) : Response.json({}))
    const two = await child([http('step1'), http('step2')])
    const id = await start([use('step1', two), post('step2', 'end')])
    expect(await world.run(id)).toMatchObject({ status: 'error', message: expect.stringContaining('“Test” did not work.') })
    broken = false
    await continueRun(world.deps, 'owner', id)
    await world.work()
    expect(said()).toEqual(['step1', 'step2', 'step2', 'end'])
    expect(await runsOf(two)).toHaveLength(1)
    expect(await world.status(id)).toBe('success')
  })

  it('stopping one stops the other', async () => {
    const slow = await child([delay('step1', 1, 'days'), post('step2', 'late')])
    const one = await start([use('step1', slow), post('step2', 'end')])
    await stopRun(world.deps, 'owner', one)
    expect((await runsOf(slow))[0].status).toBe('stopped')
    const two = await start([use('step1', slow), post('step2', 'end')])
    await stopRun(world.deps, 'owner', (await runsOf(slow)).find((run) => run.status === 'delayed').id)
    await world.work()
    expect(await world.run(two)).toMatchObject({ status: 'stopped', message: expect.stringContaining('was stopped') })
    await world.pass(3)
    expect(world.calls).toEqual([])
    // Both can go on where they were.
    await continueRun(world.deps, 'owner', two)
    await world.work()
    expect(await world.status(two)).toBe('delayed')
    world.time += DAY
    await world.pass(2)
    expect(said()).toEqual(['late', 'end'])
  })

  it('waiting for the other one can not be ended early like a delay', async () => {
    const slow = await child([delay('step1', 1, 'days')])
    const id = await start([use('step1', slow), post('step2', 'end')])
    expect((await goOnNow(world.deps, 'owner', id)).ok).toBe(false)
    await world.pass(3)
    expect(await world.status(id)).toBe('delayed')
    expect(said()).toEqual([])
  })

  it('notices the end by itself, even if the message about it is lost', async () => {
    const slow = await child([delay('step1', 5, 'minutes')])
    const id = await start([use('step1', slow), post('step2', 'end')])
    await env.DB.prepare(`UPDATE runs SET status = 'success', finished_at = 1, wake_at = NULL WHERE workflow_id = ?`).bind(slow).run()
    await world.pass(1)
    expect(await world.status(id)).toBe('success')
  })

  it('never starts the other one twice, wherever the server stops', async () => {
    const other = await child([post('step1', 'inner'), give('step2', { text: 'done' })])
    const id = await world.start(await world.workflow([use('step1', other), post('step2', '{{step1.text}}')]))
    const real = world.deps.db
    // Nothing is saved after the other run was made.
    world.deps = { ...world.deps, db: new Proxy(real, { get: (db: any, key) => (key === 'batch' ? (list: D1PreparedStatement[]) => runsOf(other).then((runs) => (runs.length > 0 ? Promise.reject(new Error('off')) : db.batch(list))) : typeof db[key] === 'function' ? db[key].bind(db) : db[key]) }) }
    await advance(world.deps, world.queue.shift()!).catch(() => {})
    world.deps = { ...world.deps, db: real }
    expect(await runsOf(other)).toHaveLength(1)
    await world.pass(6)
    expect(await runsOf(other)).toHaveLength(1)
    expect(said()).toEqual(['inner', 'done'])
    expect(await world.status(id)).toBe('success')
  })

  it('stopping this one in the very moment in which it starts the other one stops both', async () => {
    const other = await child([post('step1', 'inner')])
    const id = await world.start(await world.workflow([use('step1', other), post('step2', 'end')]))
    const real = world.deps.db
    // The other run is made. Your tap on "Stop" comes before this one can save that it waits.
    let stopped = false
    const stopFirst = async (list: D1PreparedStatement[]) => {
      if (!stopped && (await runsOf(other)).length > 0) stopped = (await stopRun({ ...world.deps, db: real }, 'owner', id)).ok
      return real.batch(list)
    }
    world.deps = { ...world.deps, db: new Proxy(real, { get: (db: any, key) => (key === 'batch' ? stopFirst : typeof db[key] === 'function' ? db[key].bind(db) : db[key]) }) }
    await world.work()
    world.deps = { ...world.deps, db: real }
    await world.pass(20)
    expect(stopped).toBe(true)
    expect(await runsOf(other)).toMatchObject([{ status: 'stopped' }])
    expect(await world.status(id)).toBe('stopped')
    expect(said()).toEqual([])
  })

  it('workflows that call each other in a circle are stopped', async () => {
    const a = await child([http('step1')])
    const b = await child([use('step1', a)])
    await world.publish(a, [http('step1'), use('step2', b)], called())
    const id = await world.start(b, {}).catch(() => null)
    expect(id).toBeNull()
    const first = await repeatFirst(b)
    await world.work()
    await world.pass(10)
    expect(world.calls.length).toBeLessThanOrEqual(5)
    expect(await world.run(first)).toMatchObject({ status: 'error', message: expect.stringContaining('Too many workflows call each other') })
  })

  const repeatFirst = async (workflow: string) => {
    const id = crypto.randomUUID()
    await env.DB.prepare(`INSERT INTO runs (id, owner_id, workflow_id, version, trigger_key, trigger_data, status, wake_at, created_at) VALUES (?, 'owner', ?, 1, 'x', '{}', 'waiting', 0, 0)`).bind(id, workflow).run()
    world.queue.push(id)
    return id
  }

  it('says so when the other one was deleted or changed', async () => {
    const other = await child([http('step1')])
    const workflow = await world.workflow([use('step1', other)])
    await world.publish(other, [http('step1')])
    const id = await world.start(workflow)
    await world.work()
    expect((await world.run(id)).message).toContain('can not be used as a step any more')
    expect(world.calls).toEqual([])
  })

  it('running all of it again starts everything anew', async () => {
    const other = await child([post('step1', 'inner')])
    const id = await start([use('step1', other)])
    await repeatWholeRun(world.deps, 'owner', id)
    await world.work()
    expect(said()).toEqual(['inner', 'inner'])
    expect(await runsOf(other)).toHaveLength(2)
  })
})
