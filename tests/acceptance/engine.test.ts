import { beforeEach, describe, expect, it } from 'vitest'
import { defineConnector } from '#connector-kit'
import { advance, continueRun, minuteTick, repeatWholeRun, settleHold, startRun, stopRun } from '#engine'
import { env } from 'cloudflare:workers'
import { filter, http, MINUTE, World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
})

describe('Webhook data, then Filter, then HTTP Request', () => {
  const steps = [
    filter('step1', '{{trigger.body.city}}', 'is', 'Chennai'),
    http('step2', { method: 'POST', bodyKind: 'json', json: '{"hello": "{{trigger.body.name}}", "amount": "{{trigger.body.amount}}"}' }),
  ]

  it('runs every step when the filter says yes', async () => {
    const id = await world.start(await world.workflow(steps), { body: { city: 'chennai', name: 'A "quoted" name', amount: 12 } })
    await world.work()
    const run = await world.run(id)
    expect(run.status).toBe('success')
    expect(run.steps.map((s) => s.status)).toEqual(['success', 'success'])
    // Quotes in the data do not break the JSON, and a number stays a number.
    expect(JSON.parse(world.calls[0]!.body)).toEqual({ hello: 'A "quoted" name', amount: 12 })
  })

  it('stops when the filter says no', async () => {
    const id = await world.start(await world.workflow(steps), { body: { city: 'Mumbai' } })
    await world.work()
    const run = await world.run(id)
    expect(run.status).toBe('filtered')
    expect(run.message).toContain('Mumbai')
    expect(world.calls).toHaveLength(0)
    expect(run.steps[1]!.status).toBe('not reached')
  })
})

describe('A workflow that is deleted in the moment its run starts', () => {
  it('ends quietly, and nothing is sent', async () => {
    const workflow = await world.workflow([http('step1', { method: 'POST' })])
    const id = await world.start(workflow)
    const db = {
      prepare: (sql: string) => world.deps.db.prepare(sql),
      batch: async (all: D1PreparedStatement[]) => {
        await world.deps.db.prepare('DELETE FROM workflows WHERE id = ?').bind(workflow).run()
        return world.deps.db.batch(all)
      },
    } as unknown as D1Database
    await advance({ ...world.deps, db }, id)
    expect(world.calls).toHaveLength(0)
  })
})

describe('An app that is down', () => {
  it('causes retries for 10 minutes, then success', async () => {
    const start = world.time
    world.app = () => (world.time - start < 10 * MINUTE ? new Response('down', { status: 503 }) : Response.json({ ok: true }))
    const id = await world.start(await world.workflow([http('step1', { method: 'POST' }), http('step2')]))
    await world.work()
    expect(await world.status(id)).toBe('retrying')
    await world.pass(10)
    expect(await world.status(id)).toBe('retrying')
    expect(world.calls).toHaveLength(3)
    await world.pass(30)
    const run = await world.run(id)
    expect(run.status).toBe('success')
    expect(run.steps[0]!.attempts).toBe(4)
    expect(world.calls.filter((c) => c.url.endsWith('step2'))).toHaveLength(1)
  })

  it('is given up after 1, 5, 30 and 120 minutes', async () => {
    world.app = () => new Response('', { status: 503 })
    const start = world.time
    const times: number[] = []
    const app = world.app
    world.app = (call) => (times.push((world.time - start) / MINUTE), app(call))
    const id = await world.start(await world.workflow([http('step1')]))
    await world.work()
    await world.pass(200)
    expect(times).toEqual([0, 1, 6, 36, 156])
    const run = await world.run(id)
    expect(run.status).toBe('error')
    expect(run.message).toContain('tried 5 times')
  })

  it('is left alone for as long as it asks', async () => {
    world.app = () => (world.calls.length === 1 ? new Response('', { status: 429, headers: { 'retry-after': '1200' } }) : Response.json({}))
    const id = await world.start(await world.workflow([http('step1')]))
    await world.work()
    await world.pass(19)
    expect(world.calls).toHaveLength(1)
    await world.pass(1)
    expect(await world.status(id)).toBe('success')
  })
})

describe('Errors that waiting does not fix', () => {
  it.each([
    [400, 'did not accept'],
    [401, 'did not accept the sign-in'],
    [404, 'Nothing was found'],
  ])('status %i is not tried again', async (status, words) => {
    world.app = () => new Response('no', { status })
    const id = await world.start(await world.workflow([http('step1')]))
    await world.work()
    await world.pass(200)
    expect(world.calls).toHaveLength(1)
    const run = await world.run(id)
    expect(run.status).toBe('error')
    expect(run.message).toContain(words)
  })

  it('reports a required box that ended up empty, and sends nothing', async () => {
    const id = await world.start(await world.workflow([http('step1', { url: '{{trigger.body.address}}' })]))
    await world.work()
    const run = await world.run(id)
    expect(run.status).toBe('error')
    expect(run.message).toContain('Web address')
    expect(run.steps[0]!.notes[0]).toContain('trigger.body.address')
    expect(world.calls).toHaveLength(0)
  })
})

describe('When the server stops in the middle of a run', () => {
  /** Never answers, like a server that was switched off while waiting. */
  const forever = () => new Promise<Response>(() => {})
  const die = async (id: string) => {
    void advance(world.deps, id)
    await expect.poll(() => world.calls.length).toBeGreaterThan(0)
    await scheduler.wait(20)
    world.queue = []
  }

  it('does not repeat a finished step', async () => {
    const id = await world.start(await world.workflow([http('step1', { method: 'POST' }), http('step2')]))
    await advance(world.deps, id)
    expect(world.calls).toHaveLength(1)
    // The message for step 2 is lost together with the server.
    world.queue = []
    await world.pass(3)
    expect(await world.status(id)).toBe('success')
    expect(world.calls.map((c) => c.url)).toEqual(['https://app.example.com/step1', 'https://app.example.com/step2'])
  })

  it('does a step again by itself if repeating is harmless', async () => {
    const id = await world.start(await world.workflow([http('step1')]))
    world.app = forever
    await die(id)
    world.app = () => Response.json({})
    await world.pass(3)
    const run = await world.run(id)
    expect(run.status).toBe('success')
    expect(run.steps[0]!.attempts).toBe(2)
  })

  it('asks before repeating a step that posts something', async () => {
    const id = await world.start(await world.workflow([http('step1', { method: 'POST' })]))
    world.app = forever
    await die(id)
    world.app = () => Response.json({})
    await world.pass(30)
    expect(await world.status(id)).toBe('on hold')
    expect(world.calls).toHaveLength(1)
  })

  it('gives up on a step that stops the server every time', async () => {
    const id = await world.start(await world.workflow([http('step1')]))
    world.app = forever
    void advance(world.deps, id)
    for (let i = 0; i < 20; i++) {
      await scheduler.wait(20)
      world.time += MINUTE
      await minuteTick(world.deps)
      for (const next of world.queue.splice(0)) void advance(world.deps, next)
    }
    const run = await world.run(id)
    expect(run.status).toBe('error')
    expect(run.message).toContain('5 times')
    expect(world.calls).toHaveLength(5)
  })
})

describe('When it is not clear whether a post arrived', () => {
  const lost = () => {
    throw new TypeError('Network connection lost')
  }
  const steps = [http('step1', { method: 'POST' }), http('step2')]

  it('holds the run and explains why', async () => {
    world.app = lost
    const id = await world.start(await world.workflow(steps))
    await world.work()
    await world.pass(200)
    const run = await world.run(id)
    expect(run.status).toBe('on hold')
    expect(run.message).toContain('not clear')
    expect(world.calls).toHaveLength(1)
  })

  it('sends again with the same key when asked to', async () => {
    world.app = lost
    const id = await world.start(await world.workflow(steps))
    await world.work()
    world.app = () => Response.json({})
    expect(await settleHold(world.deps, 'owner', id, 'send again')).toEqual({ ok: true, runId: id })
    await world.work()
    expect(await world.status(id)).toBe('success')
    expect(world.calls).toHaveLength(3)
    expect(world.calls[1]!.headers.get('idempotency-key')).toBe(world.calls[0]!.headers.get('idempotency-key'))
  })

  it('goes on without sending when told that it worked', async () => {
    world.app = lost
    const id = await world.start(await world.workflow(steps))
    await world.work()
    world.app = () => Response.json({})
    await settleHold(world.deps, 'owner', id, 'it worked')
    // Pressing the button twice must not skip another step.
    expect((await settleHold(world.deps, 'owner', id, 'it worked')).ok).toBe(false)
    await world.work()
    expect(await world.status(id)).toBe('success')
    expect(world.calls.map((c) => c.url)).toEqual(['https://app.example.com/step1', 'https://app.example.com/step2'])
  })

  it('retries by itself if you allowed that', async () => {
    world.app = () => (world.calls.length === 1 ? new Response('', { status: 502 }) : Response.json({}))
    const id = await world.start(await world.workflow([http('step1', { method: 'POST', again: 'send' })]))
    await world.work()
    await world.pass(1)
    expect(await world.status(id)).toBe('success')
  })
})

describe('Only once', () => {
  it('the same event starts one run', async () => {
    const workflow = await world.workflow([http('step1')])
    const [a, b] = await Promise.all([world.start(workflow, {}, 'event-1'), world.start(workflow, {}, 'event-1')])
    expect(a).toBe(b)
    await world.work()
    expect(world.calls).toHaveLength(1)
  })

  it('two workers can not do the same step', async () => {
    const id = await world.start(await world.workflow([http('step1')]))
    await Promise.all(Array.from({ length: 8 }, () => advance(world.deps, id)))
    expect(world.calls).toHaveLength(1)
    expect(await world.status(id)).toBe('success')
  })

  it('a workflow that is off starts nothing', async () => {
    const workflow = await world.workflow([http('step1')], { on: false })
    expect(await startRun(world.deps, { workflowId: workflow, key: 'x', data: {} })).toBeNull()
  })
})

describe('Versions', () => {
  it('a run finishes on the version it started with', async () => {
    const workflow = await world.workflow([http('step1'), http('step2')])
    const id = await world.start(workflow)
    await advance(world.deps, id)
    await world.publish(workflow, [http('step1'), http('step9')])
    await world.work()
    expect(world.calls.map((c) => c.url.split('/').at(-1))).toEqual(['step1', 'step2'])
    await world.start(workflow)
    await world.work()
    expect(world.calls.at(-1)!.url).toContain('step9')
  })
})

describe('Repeating and stopping', () => {
  it('continues from the failed step, without redoing the first', async () => {
    world.app = (call) => (call.url.endsWith('step2') ? new Response('', { status: 400 }) : Response.json({ id: 7 }))
    const id = await world.start(await world.workflow([http('step1', { method: 'POST' }), http('step2')]))
    await world.work()
    world.app = () => Response.json({})
    expect((await continueRun(world.deps, 'owner', id)).ok).toBe(true)
    await world.work()
    expect(await world.status(id)).toBe('success')
    expect(world.calls.map((c) => c.url.split('/').at(-1))).toEqual(['step1', 'step2', 'step2'])
  })

  it('repeats the whole run as a new run', async () => {
    const id = await world.start(await world.workflow([http('step1')]), { body: { n: 1 } })
    await world.work()
    const again = await repeatWholeRun(world.deps, 'owner', id)
    await world.work()
    if (!again.ok) throw new Error(again.why)
    const run = await world.run(again.runId)
    expect(run).toMatchObject({ status: 'success', replayOf: id, triggerData: { body: { n: 1 } } })
  })

  it('a step that finished after you pressed Stop is not done again', async () => {
    let answer!: (response: Response) => void
    world.app = (call) => (call.url.endsWith('step1') ? new Promise((resolve) => (answer = resolve)) : Response.json({}))
    const id = await world.start(await world.workflow([http('step1', { method: 'POST' }), http('step2')]))
    const working = advance(world.deps, id)
    await expect.poll(() => world.calls.length).toBe(1)
    await stopRun(world.deps, 'owner', id)
    answer(Response.json({ id: 1 }))
    await working
    await world.pass(5)
    expect(await world.status(id)).toBe('stopped')
    await continueRun(world.deps, 'owner', id)
    await world.work()
    expect(await world.status(id)).toBe('success')
    expect(world.calls.map((c) => c.url.split('/').at(-1))).toEqual(['step1', 'step2'])
  })

  it('nobody else can touch your runs', async () => {
    const id = await world.start(await world.workflow([http('step1')]))
    for (const control of [continueRun, repeatWholeRun, stopRun]) {
      expect((await control(world.deps, 'someone-else', id)).ok).toBe(false)
    }
    expect((await settleHold(world.deps, 'someone-else', id, 'send again')).ok).toBe(false)
  })
})

describe('Many runs at once', () => {
  it('never does more than the limit together, and finishes them all', async () => {
    let busy = 0
    let most = 0
    world.app = async () => {
      most = Math.max(most, ++busy)
      await scheduler.wait(5)
      busy--
      return Response.json({})
    }
    const workflow = await world.workflow([http('step1'), http('step2')])
    const ids = await Promise.all(Array.from({ length: 20 }, () => world.start(workflow)))
    while (world.queue.length > 0) await Promise.all(world.queue.splice(0).map((id) => advance(world.deps, id)))
    expect(most).toBeLessThanOrEqual(5)
    expect(await Promise.all(ids.map((id) => world.status(id)))).toEqual(ids.map(() => 'success'))
  })
})

describe('A new connector', () => {
  it('works without touching the engine', async () => {
    const bell = defineConnector({
      key: 'bell',
      name: 'Bell',
      icon: 'B',
      version: '1.0.0',
      description: 'A made-up app.',
      triggers: {},
      actions: {
        ring: {
          name: 'Ring',
          description: 'Rings.',
          fields: [{ key: 'times', label: 'Times', type: 'number', required: true }],
          sample: { rung: 1 },
          repeat: () => 'ask',
          really: () => 'This really rings the bell.',
          run: async (input, { request }) => {
            await request('https://bell.example.com/ring', { method: 'POST' })
            return { do: 'next', output: { rung: input['times'] ?? 0 } }
          },
        },
      },
    })
    world = await World.create([bell])
    const id = await world.start(await world.workflow([{ key: 'step1', connector: 'bell', action: 'ring', input: { times: '{{trigger.body.n}}' } }]), { body: { n: 3 } })
    await world.work()
    expect((await world.run(id)).steps[0]!.output).toEqual({ rung: 3 })
  })

  it('is never mentioned inside the engine', async () => {
    const files = import.meta.glob('../../packages/engine/*.ts', { query: '?raw', import: 'default', eager: true })
    // redirect: 'manual' is an option of fetch, not the connector.
    const code = Object.values(files).join('\n').replace("redirect: 'manual'", '')
    expect(code.length).toBeGreaterThan(1000)
    for (const { key } of world.deps.connectors) expect(code).not.toMatch(new RegExp(`['"\`]${key}['"\`]`))
  })

  it('is never mentioned where descriptions become drafts, except in the examples', async () => {
    const files = import.meta.glob('../../packages/drafting/*.ts', { query: '?raw', import: 'default', eager: true })
    const code = Object.entries(files).flatMap(([path, text]) => (path.endsWith('/examples.ts') ? [] : [text])).join('\n')
    expect(code.length).toBeGreaterThan(1000)
    for (const { key } of world.deps.connectors) expect(code).not.toMatch(new RegExp(`['"\`]${key}['"\`.]`))
  })
})

describe('History', () => {
  it('is deleted after 30 days', async () => {
    await world.start(await world.workflow([http('step1')]))
    await world.work()
    world.time += 31 * 24 * 60 * MINUTE
    await world.pass(61)
    const left = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM runs) AS runs, (SELECT COUNT(*) FROM run_steps) AS steps').first()
    expect(left).toEqual({ runs: 0, steps: 0 })
  })
})
