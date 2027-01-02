import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineConnector, StepError } from '#connector-kit'
import { listen, readExamples, startRun, testStep } from '#engine'
import type { StepDefinition, StepTest } from '#shared'
import { createConnection } from '../../apps/api/connections.ts'
import { createFolder, deleteFolder, listFolders, renameFolder } from '../../apps/api/folders.ts'
import { createWorkflow, describeWorkflow, dropDraft, listVersions, listWorkflows, openVersion, publish, readDefinition, saveDraft, switchWorkflow } from '../../apps/api/workflows.ts'
import { filter, http, MINUTE, World } from '../helpers.ts'

const BY_HAND = { connector: 'manual', trigger: 'button', input: {} }
const EVERY_DAY = { connector: 'schedule', trigger: 'time', input: { often: 'day', time: '09:00', timeZone: 'Asia/Kolkata' } }
const LIST = (url = 'https://app.example.com/list') => ({ connector: 'http-request', trigger: 'newItems', every: 5, input: { url, listAt: '', idAt: 'id', startOn: 'new', order: 'newest', headers: [] } })
let world: World
let bell: { rings: number; answer: () => Response }

/** An app that only this test knows. */
const BELL = defineConnector({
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
      fields: [
        { key: 'words', label: 'Words', type: 'text', required: true },
        { key: 'code', label: 'Code', type: 'text' },
      ],
      sample: { rung: 'a made-up answer' },
      repeat: () => 'ask',
      really: () => 'This really rings the bell.',
      hide: (input) => ({ ...input, ...(input['code'] ? { code: '(hidden)' } : {}) }),
      run: async (input, { request }) => {
        const response = await request('https://bell.example.com/ring', { method: 'POST', body: String(input['words']) })
        if (response.status >= 500) throw new StepError('temporary', 'The bell did not answer.', { received: 'unknown' })
        return { do: 'next', output: { rung: input['words'] ?? '' } }
      },
    },
  },
})
const ring = (key: string, words: string, more = {}): StepDefinition => ({ key, connector: 'bell', action: 'ring', input: { words, ...more } })

beforeEach(async () => {
  world = await World.create([BELL])
  await env.DB.prepare('DELETE FROM folders').run()
  bell = { rings: 0, answer: () => Response.json({ ok: true }) }
  world.app = (call) => {
    if (call.url.startsWith('https://bell.example.com')) return (bell.rings++, bell.answer())
    return Response.json({ from: call.url })
  }
})

describe('Drafts', () => {
  it('editing a draft does not change the live workflow', async () => {
    const id = await world.workflow([http('step1')], { trigger: EVERY_DAY })
    const before = await world.trigger(id)
    await world.draft(id, [http('step1', { url: 'https://app.example.com/changed' }), http('step2')], LIST())
    expect(await world.trigger(id)).toEqual(before)
    const run = await world.start(id)
    await world.work()
    expect(world.calls.map((c) => c.url)).toEqual(['https://app.example.com/step1'])
    expect(await world.run(run)).toMatchObject({ version: 1, status: 'success', steps: [{ key: 'step1' }] })

    // The schedule of the live version goes on too.
    world.time = before.nextAt! - MINUTE
    await world.pass(2)
    expect(await world.started(id)).toHaveLength(2)
    expect((await world.workflowNow(id)).draft?.steps).toHaveLength(2)
  })

  it('publishing makes the draft live, and a run that is under way keeps its version', async () => {
    const id = await world.workflow([http('step1'), http('step2')])
    const run = await world.start(id)
    await world.publish(id, [http('step9')])
    await world.work()
    expect(world.calls.map((c) => c.url)).toEqual(['https://app.example.com/step1', 'https://app.example.com/step2'])
    expect((await world.run(run)).version).toBe(1)
    await world.start(id)
    await world.work()
    expect(world.calls.at(-1)!.url).toBe('https://app.example.com/step9')
    expect(await world.workflowNow(id)).toMatchObject({ version: 2, draft: null, isOn: true })
  })

  it('a new workflow can wait as an unfinished draft, and nothing can start it', async () => {
    const id = await createWorkflow(world.deps, 'owner', 'New', { trigger: { connector: '', trigger: '', input: {} }, steps: [http('step1', { url: '' })] }, { publish: false })
    expect(await world.workflowNow(id)).toMatchObject({ version: 0, live: null, isOn: false, problems: [{ at: 'trigger' }, { at: 'step1', text: '“Web address” is empty.' }] })
    expect(await startRun(world.deps, { workflowId: id, key: 'a', data: {}, evenIfOff: true })).toBeNull()
    expect(await switchWorkflow(world.deps, 'owner', id, true)).toBe(false)
    expect(await publish(world.deps, 'owner', id, 1)).toEqual({ problems: ['Choose what starts the workflow.', 'Step 1: “Web address” is empty.'] })
    // There is nothing to go back to, so the draft can not be thrown away by accident.
    expect(await dropDraft(world.deps, 'owner', id, 1)).toBe(false)
    expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ id, published: false, hasDraft: true, steps: ['http-request'] }])
    await world.publish(id, [http('step1')])
    expect(await world.workflowNow(id)).toMatchObject({ version: 1, isOn: false, draft: null })
    expect(await switchWorkflow(world.deps, 'owner', id, true)).toBe(true)
  })

  it('a step can only use data from above it, also after moving steps around', async () => {
    const id = await world.workflow([])
    await world.draft(id, [filter('step2', '{{step1.status}}', 'is', '200'), http('step1', { url: 'https://app.example.com/{{step1.status}}' })])
    const { problems, revision } = await world.workflowNow(id)
    expect(problems.map((problem) => problem.at)).toEqual(['step2', 'step1'])
    expect(problems[0]!.text).toContain('{{step1.status}} is not available here')
    expect(await publish(world.deps, 'owner', id, revision)).toHaveProperty('problems')
  })

  it('two tabs can not overwrite each other', async () => {
    const id = await world.workflow([http('step1')])
    const save = (revision: number, key: string) => saveDraft(world.deps, 'owner', id, revision, { trigger: BY_HAND, steps: [http(key)] })
    expect(await save(1, 'step2')).toEqual({ revision: 2, changed: true })
    expect(await save(1, 'step3')).toBeNull()
    expect(await publish(world.deps, 'owner', id, 1)).toBeNull()
    // At the very same moment, only one of them counts.
    const both = await Promise.all([publish(world.deps, 'owner', id, 2), publish(world.deps, 'owner', id, 2)])
    expect(both.filter((done) => done !== null)).toEqual([{ version: 2 }])
    expect((await listVersions(world.deps, 'owner', id)).map((v) => v.version)).toEqual([2, 1])
  })

  it('undoing a change by hand, or throwing it away, leaves no draft', async () => {
    const id = await world.workflow([http('step1')])
    await world.draft(id, [http('step1'), http('step2')])
    expect(await saveDraft(world.deps, 'owner', id, 2, { trigger: BY_HAND, steps: [http('step1')] })).toEqual({ revision: 3, changed: false })
    expect((await world.workflowNow(id)).draft).toBeNull()
    await world.draft(id, [http('step2')])
    expect(await dropDraft(world.deps, 'owner', id, (await world.workflowNow(id)).revision)).toBe(true)
    expect(await world.workflowNow(id)).toMatchObject({ draft: null, version: 1, live: { steps: [{ key: 'step1' }] } })
  })

  it('a key that was typed into a draft is not saved there', async () => {
    const step = http('step1', { url: 'https://app.example.com/a?api_key=my-secret-1', headers: [{ name: 'Authorization', value: 'my-secret-2' }] })
    const list = { ...LIST('https://app.example.com/list?token=my-secret-3') }
    const definition = readDefinition({ trigger: list, steps: [step] })!
    const id = await createWorkflow(world.deps, 'owner', 'x', definition, { publish: false })
    const rows = await env.DB.prepare('SELECT draft FROM workflows WHERE id = ?').bind(id).all()
    expect(JSON.stringify(rows.results)).toContain('(hidden)')
    expect(JSON.stringify(rows.results)).not.toContain('my-secret')
    expect((await world.workflowNow(id)).problems.length).toBeGreaterThan(2)
  })

  it('nonsense is refused before it is saved', () => {
    const key = (key: unknown) => ({ trigger: {}, steps: [{ ...http('step1'), key }] })
    for (const wrong of [null, 'x', {}, { steps: 'x' }, key('trigger'), key('__proto__'), key(1), { steps: [http('step1'), http('step1')] }, { steps: Array.from({ length: 51 }, (_, i) => http(`step${i}`)) }]) {
      expect(readDefinition(wrong)).toBeNull()
    }
    expect(readDefinition({ steps: [] })).toEqual({ trigger: { connector: '', trigger: '', input: {} }, steps: [] })
  })
})

describe('Versions', () => {
  it('an old version can come back, and only runs after publishing', async () => {
    const id = await world.workflow([http('step1')])
    await world.publish(id, [http('step2')])
    expect(await listVersions(world.deps, 'owner', id)).toMatchObject([{ version: 2, steps: ['http-request'] }, { version: 1, trigger: { connector: 'manual', trigger: 'button' } }])
    const { revision } = await world.workflowNow(id)
    expect(await openVersion(world.deps, 'owner', id, revision, 1)).toBe(true)
    await world.start(id)
    await world.work()
    expect(world.calls.at(-1)!.url).toContain('step2')
    expect(await publish(world.deps, 'owner', id, revision + 1)).toEqual({ version: 3 })
    await world.start(id)
    await world.work()
    expect(world.calls.at(-1)!.url).toContain('step1')
    // Nothing is lost on the way.
    expect(await listVersions(world.deps, 'owner', id)).toHaveLength(3)
    expect(await openVersion(world.deps, 'owner', id, revision + 2, 9)).toBe(false)
    expect(await openVersion(world.deps, 'owner', id, revision + 2, 3)).toBe(false)
  })

  it('an account that was deleted in the meantime keeps an old version from being published', async () => {
    const saved = await createConnection(world.deps, 'owner', { connector: 'http-request', signIn: 'key', name: 'Shop', values: { site: 'app.example.com', key: 'k', place: 'bearer' } })
    if ('problems' in saved) throw new Error(saved.problems.join())
    const id = await world.workflow([{ ...http('step1'), connection: saved.id }])
    await world.publish(id, [http('step1')])
    await env.DB.prepare('DELETE FROM connections').run()
    await openVersion(world.deps, 'owner', id, (await world.workflowNow(id)).revision, 1)
    const now = await world.workflowNow(id)
    expect(now.problems).toEqual([{ at: 'step1', text: 'The chosen account no longer exists. Choose another one.' }])
    expect(await publish(world.deps, 'owner', id, now.revision)).toHaveProperty('problems')
  })

  it('going back to another list starts nothing for what is already in it', async () => {
    let ids = [1, 2]
    world.app = (call) => Response.json(call.url.endsWith('list') ? ids.map((n) => ({ id: n })) : { ok: true })
    const id = await world.workflow([http('step1')], { trigger: LIST() })
    await world.publish(id, [http('step1')], LIST('https://app.example.com/second-list'))
    ids = [1, 2, 3, 4]
    await openVersion(world.deps, 'owner', id, (await world.workflowNow(id)).revision, 1)
    await publish(world.deps, 'owner', id, (await world.workflowNow(id)).revision)
    await world.pass(11)
    expect(await world.started(id)).toEqual([])
    ids = [1, 2, 3, 4, 5]
    await world.pass(6)
    expect(await world.started(id)).toMatchObject([{ id: 5 }])
  })
})

describe('Testing one step', () => {
  /** A one-time code, as the screen makes one for each yes. */
  const yes = () => crypto.randomUUID()
  const test = async (id: string, key: string, code: string | null = null): Promise<StepTest> => {
    const { draft, live } = await world.workflowNow(id)
    return (await testStep(world.deps, 'owner', id, (draft ?? live)!, key, code))!
  }
  const examples = async (id: string) => {
    const { draft, live } = await world.workflowNow(id)
    return (await readExamples(world.deps, id, (draft ?? live)!)).found
  }

  it('uses the answer of the step before, starts no run and changes nothing live', async () => {
    const id = await world.workflow([])
    await world.draft(id, [http('step1'), filter('step2', '{{step1.body.from}}', 'contains', 'step1'), http('step3', { url: 'https://app.example.com/{{step1.status}}' })])
    expect((await examples(id))['step1']!.from).toBe('made up')
    expect(await test(id, 'step1')).toMatchObject({ result: 'worked', output: { status: 200, body: { from: 'https://app.example.com/step1' } } })
    expect((await examples(id))['step1']).toMatchObject({ from: 'test', data: { status: 200 } })
    expect(await test(id, 'step2')).toMatchObject({ result: 'worked' })
    expect(await test(id, 'step3')).toMatchObject({ result: 'worked', input: { url: 'https://app.example.com/200' } })
    expect(await world.started(id)).toEqual([])
    expect((await world.workflowNow(id)).version).toBe(1)
  })

  it('offers the data of the last run, until a test is newer', async () => {
    const id = await world.workflow([http('step1')])
    await world.start(id, { body: { name: 'Asha' } })
    await world.work()
    expect(await examples(id)).toMatchObject({ trigger: { from: 'run', data: { body: { name: 'Asha' } } }, step1: { from: 'run', data: { status: 200 } } })
    world.app = () => Response.json({ fresh: true })
    world.time += MINUTE
    await test(id, 'step1')
    expect((await examples(id))['step1']).toMatchObject({ from: 'test', data: { body: { fresh: true } } })
    world.time += MINUTE
    world.app = () => Response.json({ newest: true })
    await world.start(id)
    await world.work()
    expect((await examples(id))['step1']).toMatchObject({ from: 'run', data: { body: { newest: true } } })
    // Another kind of step under the same key has other data.
    await world.draft(id, [filter('step1', 'a', 'is', 'a')])
    expect((await examples(id))['step1']!.from).toBe('made up')
  })

  it('offers every answer that the AI was asked for, also before the first test', async () => {
    const id = await world.workflow([])
    const answers = [{ name: 'headline', what: 'At most 8 words' }, { name: 'post', what: 'The whole post' }, { name: '', what: 'No name yet' }]
    await world.draft(id, [{ key: 'step1', connector: 'ai-text', action: 'write', input: { task: 'Shorten', text: 'A text', answers } }, filter('step2', '{{step1.headline}}', 'contains', '8 words')])
    expect((await examples(id))['step1']).toEqual({ from: 'made up', at: null, data: { headline: 'At most 8 words', post: 'The whole post' } })
    expect(await test(id, 'step2')).toMatchObject({ result: 'worked' })
  })

  it('the AI can work from the task alone, but never makes up what is missing', async () => {
    const ai = (text: string) => ({ key: 'step1', connector: 'ai-text', action: 'write', input: { task: 'Give me an idea', text, answers: [{ name: 'text', what: 'The idea' }] } })
    const id = await world.workflow([ai('')])
    expect(await test(id, 'step1')).toMatchObject({ result: 'worked', output: { text: 'From the AI' } })
    expect(JSON.stringify(world.asked[0].messages)).not.toContain('material')
    await world.draft(id, [ai('{{trigger.body.nothing}}')])
    expect(await test(id, 'step1')).toMatchObject({ result: 'worked', output: { text: '' }, notes: [expect.stringContaining('Nothing was found')] })
    expect(world.asked).toHaveLength(1)
  })

  it('warns before it really sends something, and sends only after a yes', async () => {
    const id = await world.workflow([ring('step1', 'Hello')])
    expect(await test(id, 'step1')).toEqual({ result: 'asks', really: 'This really rings the bell.' })
    expect(bell.rings).toBe(0)
    expect(await test(id, 'step1', yes())).toMatchObject({ result: 'worked', output: { rung: 'Hello' } })
    expect(bell.rings).toBe(1)
  })

  it('never sends the same yes twice, also not at the same moment', async () => {
    const id = await world.workflow([ring('step1', 'Hello')])
    const code = yes()
    const both = await Promise.all([test(id, 'step1', code), test(id, 'step1', code)])
    expect(both.map((t) => t.result).sort()).toEqual(['failed', 'worked'])
    expect(await test(id, 'step1', code)).toMatchObject({ result: 'failed', unclear: true })
    expect(bell.rings).toBe(1)
  })

  it('says so when nobody knows whether it arrived, and does not try again', async () => {
    bell.answer = () => new Response('', { status: 502 })
    const id = await world.workflow([ring('step1', 'Hello')])
    expect(await test(id, 'step1', yes())).toMatchObject({ result: 'failed', unclear: true, message: 'The bell did not answer.' })
    await world.pass(200)
    expect(bell.rings).toBe(1)
    expect((await examples(id))['step1']!.from).toBe('made up')
  })

  it('never really sends made-up data', async () => {
    const id = await world.workflow([http('step1'), ring('step2', '{{step1.body.message}}')])
    expect(await test(id, 'step2', yes())).toMatchObject({ result: 'failed', unclear: false, message: expect.stringContaining('step 1 is only made up') })
    expect(bell.rings).toBe(0)
  })

  it('shows what a filter would stop, and what an approval would show', async () => {
    const id = await world.workflow([filter('step1', 'a', 'is', 'b'), { key: 'step2', connector: 'approval', action: 'ask', input: { text: 'Look at this' } }])
    expect(await test(id, 'step1')).toMatchObject({ result: 'stops' })
    expect(await test(id, 'step2')).toMatchObject({ result: 'worked', then: { does: 'wait for you' }, output: { approved: true, text: 'Look at this', changed: false } })
    expect(await world.started(id)).toEqual([])
  })

  it('hides what is secret, and explains what is missing', async () => {
    const id = await world.workflow([ring('step1', 'Hello', { code: '1234' }), ring('step2', '{{trigger.body.nothing}}')])
    const done = await test(id, 'step1', yes())
    expect(done).toMatchObject({ input: { code: '(hidden)' } })
    await env.DB.prepare(`INSERT INTO examples VALUES (?, 'trigger', 'manual', 'button', '{"body":{}}', 1)`).bind(id).run()
    expect(await test(id, 'step2', yes())).toMatchObject({ result: 'failed', message: 'Empty after filling in the data: “Words”.', notes: [expect.stringContaining('Nothing was found')] })
    const saved = await env.DB.prepare('SELECT data FROM examples').all()
    expect(JSON.stringify(saved.results)).not.toContain('1234')
  })

  it('the examples of removed steps are forgotten when you publish', async () => {
    const id = await world.workflow([http('step1'), http('step2')])
    await test(id, 'step1')
    await test(id, 'step2')
    await world.publish(id, [http('step2')])
    expect((await env.DB.prepare('SELECT step FROM examples WHERE workflow_id = ?').bind(id).all()).results).toEqual([{ step: 'step2' }])
  })

  it('a clock always has an example, also while its time is not filled in yet', async () => {
    const id = await world.workflow([])
    await world.draft(id, [], EVERY_DAY)
    expect((await examples(id))['trigger']).toMatchObject({ from: 'clock', data: { weekday: 'Sunday' } })
    await world.draft(id, [], { ...EVERY_DAY, input: { often: 'day', time: '', timeZone: 'Nowhere/Land' } })
    expect((await examples(id))['trigger']!.data).toBeTruthy()
  })

  it('listening ends by itself', async () => {
    const id = await world.workflow([], { trigger: { connector: 'webhook', trigger: 'received', input: {} } })
    await listen(world.deps, id)
    const listening = async () => (await readExamples(world.deps, id, (await world.workflowNow(id)).live!)).listening
    expect(await listening()).toBe(true)
    world.time += 11 * MINUTE
    expect(await listening()).toBe(false)
  })
})

describe('Folders', () => {
  it('hold workflows, and give them back when they are deleted', async () => {
    const folder = await createFolder(world.deps, 'owner', 'Studio')
    const id = await world.workflow([http('step1')])
    await describeWorkflow(world.deps, 'owner', id, { folderId: folder })
    await describeWorkflow(world.deps, 'owner', id, { name: 'Renamed' })
    expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ id, name: 'Renamed', folderId: folder, isOn: true }])
    await describeWorkflow(world.deps, 'owner', id, { isFavorite: true })
    // A new name leaves the star and the folder where they are, and the other way round.
    await describeWorkflow(world.deps, 'owner', id, { name: (await listWorkflows(world.deps, 'owner'))[0]!.name })
    expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ folderId: folder, isFavorite: true }])
    await describeWorkflow(world.deps, 'owner', id, { isFavorite: false })
    expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ folderId: folder, isFavorite: false }])
    // None of these is something that runs.
    expect(await world.workflowNow(id)).toMatchObject({ version: 1, draft: null, revision: 1 })
    await renameFolder(world.deps, 'owner', folder, 'Office')
    expect(await listFolders(world.deps, 'owner')).toEqual([{ id: folder, name: 'Office' }])
    expect(await deleteFolder(world.deps, 'owner', folder)).toBe(true)
    expect(await listWorkflows(world.deps, 'owner')).toMatchObject([{ id, folderId: null }])
  })

  it('and everything else here belong to one owner only', async () => {
    await env.DB.prepare(`INSERT OR IGNORE INTO users (id, name, created_at) VALUES ('other', 'Other', 0)`).run()
    const folder = await createFolder(world.deps, 'other', 'Theirs')
    const id = await world.workflow([http('step1')])
    await world.publish(id, [http('step2')])
    const { revision, live } = await world.workflowNow(id)
    expect(await listFolders(world.deps, 'owner')).toEqual([])
    expect(await deleteFolder(world.deps, 'owner', folder)).toBe(false)
    expect(await renameFolder(world.deps, 'owner', folder, 'Mine')).toBe(false)
    await describeWorkflow(world.deps, 'owner', id, { folderId: folder })
    expect((await listWorkflows(world.deps, 'owner'))[0]!.folderId).toBeNull()

    expect(await describeWorkflow(world.deps, 'other', id, { name: 'Taken' })).toBe(false)
    expect(await describeWorkflow(world.deps, 'other', id, { isFavorite: true })).toBe(false)
    expect((await listWorkflows(world.deps, 'owner'))[0]!.isFavorite).toBe(false)
    expect(await saveDraft(world.deps, 'other', id, revision, live!)).toBeNull()
    expect(await openVersion(world.deps, 'other', id, revision, 1)).toBe(false)
    expect(await listVersions(world.deps, 'other', id)).toEqual([])
    await world.draft(id, [http('step3')])
    expect(await publish(world.deps, 'other', id, revision + 1)).toBeNull()
    expect(await dropDraft(world.deps, 'other', id, revision + 1)).toBe(false)
  })
})
