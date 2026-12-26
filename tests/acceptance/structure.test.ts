import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { advance, readExamples, startRun, testStep } from '#engine'
import { arrange, inReach, within, type Json, type JsonObject, type StepDefinition, type TriggerDefinition } from '#shared'
import { forget, listRemembered } from '../../apps/api/storage.ts'
import { checkDefinition, deleteWorkflow, listCallable, listWorkflows, readDefinition } from '../../apps/api/workflows.ts'
import { http, World } from '../helpers.ts'

const BY_HAND = { connector: 'manual', trigger: 'button', input: {} }
const CALLED = (...names: string[]): TriggerDefinition => ({ connector: 'another-workflow', trigger: 'called', input: { given: names.map((name) => ({ name, example: `An example of ${name}` })) } })

let world: World
beforeEach(async () => {
  world = await World.create()
})

const at = (step: StepDefinition, holder: string, branch = 'each'): StepDefinition => ({ ...step, inside: { step: holder, branch } })
const loop = (key: string, list: Json): StepDefinition => ({ key, connector: 'loop', action: 'each', input: { list, most: 20 } })
const paths = (key: string, ...ids: string[]): StepDefinition => ({
  key,
  connector: 'paths',
  action: 'choose',
  input: { branches: ids.map((id) => ({ id, name: `Branch ${id}`, match: 'all', rules: [{ value: '{{trigger.body.x}}', test: 'is', compare: id }] })) },
})
const text = (key: string, value: string): StepDefinition => ({ key, connector: 'formatter', action: 'text', input: { text: value, how: 'tidy' } })
const use = (key: string, workflow: string, give: JsonObject = {}): StepDefinition => ({ key, connector: 'another-workflow', action: 'use', input: { workflow, give } })
const give = (key: string, results: Record<string, string>): StepDefinition => ({ key, connector: 'another-workflow', action: 'give', input: { results: Object.entries(results).map(([name, value]) => ({ name, value })) } })

/** Step 1 to 9: a branch with a loop in it, another branch, and a last step. */
const STEPS = [
  http('step1'),
  paths('step2', 'a'),
  at(http('step3'), 'step2', 'a'),
  at(loop('step4', '{{step1.body}}'), 'step2', 'a'),
  at(http('step5'), 'step4'),
  at(http('step6'), 'step4'),
  at(http('step7'), 'step2', 'a'),
  at(http('step8'), 'step2', 'otherwise'),
  http('step9'),
]
const flaws = async (steps: StepDefinition[], id: string | null = null, trigger: TriggerDefinition = BY_HAND) => (await checkDefinition(world.deps, 'owner', id, { trigger, steps })).map(({ at, text }) => `${at}: ${text}`)

describe('Branches and loops in a workflow', () => {
  it('knows which steps can be used at each place', () => {
    const reach = (key: string) => inReach(STEPS, STEPS.find((step) => step.key === key)!.inside, key).join(' ')
    expect(reach('step1')).toBe('')
    expect(reach('step3')).toBe('step1 step2')
    expect(reach('step5')).toBe('step1 step2 step3 step4')
    expect(reach('step6')).toBe('step1 step2 step3 step4 step5')
    // After the loop, the steps in it have no single result any more.
    expect(reach('step7')).toBe('step1 step2 step3 step4')
    expect(reach('step8')).toBe('step1 step2')
    // After the branches, all of them can be used. One of them was done.
    expect(reach('step9')).toBe('step1 step2 step3 step4 step7 step8')
    expect(inReach(STEPS, { step: 'step4', branch: 'each' }, null).at(-1)).toBe('step6')
    expect(within(STEPS, 'step2').map((step) => step.key)).toEqual(['step3', 'step4', 'step5', 'step6', 'step7', 'step8'])
  })

  it('puts the steps into the order in which you read them', () => {
    const mixed = [STEPS[8]!, STEPS[5]!, STEPS[0]!, STEPS[7]!, STEPS[1]!, STEPS[3]!, STEPS[4]!].map((step) => step)
    expect(arrange(mixed, (step) => (step.key === 'step2' ? ['a', 'otherwise'] : ['each'])).map((step) => step.key)).toEqual(['step9', 'step1', 'step2', 'step4', 'step6', 'step5', 'step8'])
    // What belongs to nothing any more is left out.
    expect(arrange([at(http('step5'), 'gone')], () => [])).toEqual([])
  })

  it('can not be published with something that would never work', async () => {
    expect(await flaws(STEPS)).toEqual([])
    expect(await flaws([loop('step1', 'a')])).toEqual(['step1: Put at least one step into it.'])
    expect(await flaws([paths('step1', 'a', 'b'), at(http('step2'), 'step1', 'gone')])).toEqual(['step2: The branch that this step was in is gone. Move the step or delete it.'])
    expect(await flaws([paths('step1', 'a', 'a'), at(http('step2'), 'step1', 'a')])).toEqual([expect.stringContaining('Two branches can not be told apart'), 'step1: Give every branch a name of its own.'])
    expect(await flaws([http('step1'), at(http('step2'), 'step1', 'each')])).toEqual([expect.stringContaining('is gone')])
    const deep = [loop('step1', 'a'), at(loop('step2', 'a'), 'step1'), at(loop('step3', 'a'), 'step2'), at(loop('step4', 'a'), 'step3'), at(http('step5'), 'step4')]
    expect(await flaws(deep)).toEqual(['step5: Branches and loops can be in each other 3 times at most.'])
  })

  it('explains why data from another branch or from a loop can not be used', async () => {
    const uses = (value: string) => at(text('step8', value), 'step2', 'otherwise')
    expect(await flaws([...STEPS.slice(0, 7), uses('{{step3.body}}'), STEPS[8]!])).toEqual([expect.stringContaining('{{step3.body}} is not available here, because that step is in another branch')])
    expect(await flaws([...STEPS.slice(0, 8), text('step9', '{{step5.body}} {{step3.body}} {{step4.results}}')])).toEqual([expect.stringContaining('step9: {{step5.body}}')])
    expect(await flaws([loop('step1', '{{step2.x}}'), at(http('step2'), 'step1')])).toEqual([expect.stringContaining('A step can only use data from the start or from steps above it.')])
  })

  it('refuses a step that is inside of itself', () => {
    const read = (steps: unknown[]) => readDefinition({ trigger: BY_HAND, steps })
    expect(read([{ ...loop('step1', 'a'), inside: { step: 'step1', branch: 'each' } }])).toBeNull()
    expect(read([at(loop('step1', 'a'), 'step2'), at(loop('step2', 'a'), 'step1')])).toBeNull()
    expect(read([loop('step1', 'a'), { ...http('step2'), inside: { step: 'step1', branch: 'each', more: 1 } }])!.steps[1]!.inside).toEqual({ step: 'step1', branch: 'each' })
    expect(read([{ ...http('step1'), inside: 'x' }])!.steps[0]).not.toHaveProperty('inside')
  })
})

describe('Trying out steps in branches and loops', () => {
  const test = async (id: string, key: string, yes: string | null = null) => testStep(world.deps, 'owner', id, (await world.workflowNow(id)).live!, key, yes)
  const examples = async (id: string) => (await readExamples(world.deps, id, (await world.workflowNow(id)).live!)).found

  it('shows what a loop would do, and tests the steps in it with the first item', async () => {
    const id = await world.workflow([loop('step1', '{{trigger.body.list}}'), at(text('step2', '{{step1.number}} of {{step1.count}}: {{step1.item.name}}'), 'step1'), text('step3', '{{step1.results}}')])
    await env.DB.prepare(`INSERT INTO examples VALUES (?, 'trigger', 'manual', 'button', '{"body":{"list":[{"name":"a"},{"name":"b"}]}}', 1)`).bind(id).run()
    expect(await test(id, 'step1')).toMatchObject({ result: 'worked', output: { count: 2, leftOut: 0 }, then: { does: 'repeat', items: [{ name: 'a' }, { name: 'b' }] } })
    expect(await test(id, 'step2')).toMatchObject({ result: 'worked', output: { text: '1 of 2: a' } })
    expect((await examples(id))['step1']).toMatchObject({ from: 'made up', data: { count: 2, results: [expect.any(String), expect.any(String)] }, round: { from: 'test', data: { item: { name: 'a' }, number: 1, count: 2 } } })

    // After a real run, everything is known. The first round stands for all of them.
    world.time += 60_000
    await world.start(id, { body: { list: [{ name: 'x' }, { name: 'y' }, { name: 'z' }] } })
    await world.work()
    const found = await examples(id)
    expect(found['step1']).toMatchObject({ from: 'run', data: { count: 3 } })
    expect(found['step2']).toMatchObject({ from: 'run', data: { text: '1 of 3: x' } })
  })

  it('never really sends something for a made-up item', async () => {
    const send = http('step2', { method: 'POST', bodyKind: 'text', text: '{{step1.item}}' })
    const id = await world.workflow([loop('step1', '{{trigger.body.list}}'), at(send, 'step1')])
    expect(await test(id, 'step2', 'a-code-that-is-long-1')).toMatchObject({ result: 'failed', message: expect.stringContaining('step 1 is only made up') })
    const typed = await world.workflow([loop('step1', 'one\ntwo'), at(send, 'step1')])
    expect(await test(typed, 'step2', 'a-code-that-is-long-2')).toMatchObject({ result: 'worked' })
    expect(world.calls.map((call) => call.body)).toEqual(['one'])
  })

  it('shows the branch and the end of a delay, and changes nothing that is remembered', async () => {
    const id = await world.workflow([
      paths('step1', 'a'),
      at(text('step2', 'x'), 'step1', 'a'),
      { key: 'step3', connector: 'delay', action: 'for', input: { amount: 2, unit: 'hours' } },
      { key: 'step4', connector: 'storage', action: 'count', input: { name: 'posts', by: 5 } },
    ])
    expect(await test(id, 'step1')).toMatchObject({ result: 'worked', output: { branch: 'Otherwise' }, then: { does: 'go into', branch: 'otherwise' } })
    expect(await test(id, 'step3')).toMatchObject({ result: 'worked', then: { does: 'wait', until: world.time + 2 * 3_600_000 } })
    expect(await test(id, 'step4')).toMatchObject({ result: 'worked', output: { value: 5, before: 0 } })
    await env.DB.prepare(`INSERT INTO storage VALUES (?, 'Posts', '7', 1)`).bind(id).run()
    expect(await test(id, 'step4')).toMatchObject({ result: 'worked', output: { value: 12, before: 7 }, then: { does: 'remember' } })
    expect(await listRemembered(world.deps, 'owner', id)).toEqual([{ name: 'Posts', value: 7, updatedAt: 1 }])
  })

  it('tests a workflow that is used as a step with the examples that you typed', async () => {
    const given = (...rows: JsonObject[]) => ({ connector: 'another-workflow', trigger: 'called', input: { given: rows } })
    const send = http('step1', { method: 'POST', bodyKind: 'text', text: '{{trigger.caption}}' })
    const id = await world.workflow([send], { trigger: given({ name: 'caption', example: 'Our new library' }) })
    expect((await examples(id))['trigger']).toEqual({ from: 'typed', at: null, data: { caption: 'Our new library' } })
    expect(await test(id, 'step1', 'a-code-that-is-long-4')).toMatchObject({ result: 'worked' })
    expect(world.calls.map((call) => call.body)).toEqual(['Our new library'])
    // Without an example there is nothing that could really be sent.
    const empty = await world.workflow([send], { trigger: given({ name: 'caption' }) })
    expect((await examples(empty))['trigger']).toMatchObject({ from: 'made up', data: { caption: 'No example yet' } })
    expect(await test(empty, 'step1', 'a-code-that-is-long-5')).toMatchObject({ result: 'failed', message: expect.stringContaining('only made up') })
    expect(world.calls).toHaveLength(1)
  })

  it('what a workflow remembers belongs to its owner', async () => {
    const id = await world.workflow([text('step1', 'x')])
    await env.DB.prepare(`INSERT INTO storage VALUES (?, 'posts', '7', 1)`).bind(id).run()
    expect(await listRemembered(world.deps, 'someone else', id)).toEqual([])
    expect(await forget(world.deps, 'someone else', id, 'posts')).toBe(false)
    expect(await listRemembered(world.deps, 'owner', id)).toHaveLength(1)
    expect(await forget(world.deps, 'owner', id, 'posts')).toBe(true)
    expect(await listRemembered(world.deps, 'owner', id)).toEqual([])
  })

  it('a test of another workflow really starts it, once for each yes, and shows its result', async () => {
    const rules = await world.workflow([http('step1'), give('step2', { text: '{{trigger.caption}}!' })], { trigger: CALLED('caption') })
    const id = await world.workflow([use('step1', rules, { caption: 'Hi' })])
    expect(await test(id, 'step1')).toEqual({ result: 'asks', really: expect.stringContaining('really starts the other workflow') })
    expect((await examples(id))['step1']).toMatchObject({ from: 'made up', data: { text: expect.any(String) } })

    const code = 'a-code-that-is-long-3'
    const answer = test(id, 'step1', code)
    while (world.queue.length === 0) await scheduler.wait(5)
    await world.work()
    expect(await answer).toMatchObject({ result: 'worked', output: { text: 'Hi!' } })
    expect(await test(id, 'step1', code)).toMatchObject({ result: 'failed' })
    expect(world.calls).toHaveLength(1)
    expect((await examples(id))['step1']).toMatchObject({ from: 'test', data: { text: 'Hi!' } })
  })
})

describe('Workflows that are a step of others', () => {
  it('are found with what they are given, and only if they can really be used', async () => {
    const rules = await world.workflow([give('step1', { text: 'x' })], { trigger: CALLED('caption', 'mood'), on: false })
    const other = await world.workflow([http('step1')])
    expect(await listCallable(world.deps, 'owner')).toEqual([{ id: rules, name: 'Test', given: [{ name: 'caption', example: 'An example of caption' }, { name: 'mood', example: 'An example of mood' }] }])
    expect(await listCallable(world.deps, 'someone else')).toEqual([])
    expect(await flaws([use('step1', rules)])).toEqual([])
    expect(await flaws([use('step1', other)])).toEqual([expect.stringContaining('was deleted, is not published, or does not start with')])
    expect(await flaws([use('step1', rules)], rules, CALLED())).toEqual(['step1: A workflow can not use itself, because it would never end.'])
    expect(await flaws([use('step1', '')])).toEqual(['step1: “Workflow” is empty.'])
  })

  it('can not be deleted while another one uses them', async () => {
    const rules = await world.workflow([give('step1', { text: 'x' })], { trigger: CALLED(), on: false })
    const id = await world.workflow([use('step1', rules)])
    expect(await deleteWorkflow(world.deps, 'owner', rules)).toEqual({ problems: ['Still used as a step in “Test”. Take it out there first.'] })
    expect(await deleteWorkflow(world.deps, 'owner', id)).toBe(true)
    expect(await deleteWorkflow(world.deps, 'owner', rules)).toBe(true)
    expect(await listWorkflows(world.deps, 'owner')).toEqual([])
  })

  it('never belong to someone else', async () => {
    const rules = await world.workflow([http('step1')], { trigger: CALLED() })
    const id = await world.workflow([use('step1', rules)])
    await env.DB.prepare(`INSERT OR IGNORE INTO users (id, name, created_at) VALUES ('someone else', 'Someone', 0)`).run()
    await env.DB.prepare(`UPDATE workflows SET owner_id = 'someone else' WHERE id = ?`).bind(rules).run()
    const started = await startRun(world.deps, { workflowId: id, key: 'x', data: {} })
    await advance(world.deps, started!.runId)
    expect(await world.run(started!.runId)).toMatchObject({ status: 'error', message: expect.stringContaining('was deleted') })
    expect(world.calls).toEqual([])
  })
})

describe('What a workflow remembers', () => {
  it('can be seen and forgotten, and goes away with the workflow', async () => {
    const id = await world.workflow([{ key: 'step1', connector: 'storage', action: 'remember', input: { name: 'last', value: 'Hello' } }])
    await world.start(id)
    await world.work()
    expect(await listRemembered(world.deps, 'owner', id)).toEqual([{ name: 'last', value: 'Hello', updatedAt: world.time }])
    expect(await listRemembered(world.deps, 'someone else', id)).toEqual([])
    expect(await forget(world.deps, 'someone else', id, 'last')).toBe(false)
    expect(await forget(world.deps, 'owner', id, 'LAST')).toBe(true)
    expect(await listRemembered(world.deps, 'owner', id)).toEqual([])
    await world.start(id)
    await world.work()
    await deleteWorkflow(world.deps, 'owner', id)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM storage').first('n')).toBe(0)
  })

  it('refuses what is not small', async () => {
    const id = await world.workflow([{ key: 'step1', connector: 'storage', action: 'remember', input: { name: 'last', value: '{{trigger.body}}' } }])
    const run = await world.start(id, { body: 'x'.repeat(30_000) })
    await world.work()
    expect((await world.run(run)).message).toContain('too long to remember')
  })
})
