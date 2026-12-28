import { StepError, type Action, type ActionResult } from '#connector-kit'
import {
  examplesAt,
  sampleOf,
  typedExample,
  type Approved,
  type Review,
  type Example,
  type Examples,
  type Json,
  type JsonObject,
  type RunStatus,
  type StepDefinition,
  type StepTest,
  type Then,
  type TriggerDefinition,
  type WorkflowDefinition,
} from '#shared'
import { resultOf } from './calls.ts'
import { ConnectionProblem, readOwnHost, type OpenConnection } from './connections.ts'
import { fill, usedPaths } from './fill.ts'
import { findAction, findTrigger } from './find.ts'
import { equip } from './runs.ts'
import { startRun, type EngineDeps } from './start.ts'
import { dataForNow } from './triggers.ts'
import { toSave } from './work.ts'

const DAY = 24 * 60 * 60_000
const LISTEN_FOR = 10 * 60_000
/** How long a test waits for the result of another workflow. */
const WAIT_FOR_RESULT = 25_000

interface Found {
  step: string
  connector: string
  part: string
  data: string
  at: number
}

/**
 * Data to pick from while editing: from a test, or from the last run if that is
 * newer. Data of another app or another kind of step never counts.
 */
export async function readExamples(deps: EngineDeps, workflowId: string, { trigger, steps }: WorkflowDefinition): Promise<Examples> {
  const { db } = deps
  // The newest run that went well shows more than one that broke halfway.
  const lastRun = `COALESCE(
    (SELECT id FROM runs WHERE workflow_id = ?1 AND status = 'success' ORDER BY created_at DESC LIMIT 1),
    (SELECT id FROM runs WHERE workflow_id = ?1 ORDER BY created_at DESC LIMIT 1))`
  const [tests, starts, outputs, state] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT step, connector, part, data, created_at AS at FROM examples WHERE workflow_id = ?1').bind(workflowId),
    db
      .prepare(
        `SELECT 'trigger' AS step, v.definition ->> '$.trigger.connector' AS connector, v.definition ->> '$.trigger.trigger' AS part, r.trigger_data AS data, r.created_at AS at
         FROM runs r JOIN workflow_versions v ON v.workflow_id = r.workflow_id AND v.version = r.version WHERE r.id = ${lastRun}`,
      )
      .bind(workflowId),
    db
      .prepare(
        `SELECT s.step_key AS step, s.connector, s.action AS part, s.output AS data, r.created_at AS at
         FROM run_steps s JOIN runs r ON r.id = s.run_id
         -- A step in a loop was done many times. The first time is enough.
         WHERE s.run_id = ${lastRun} AND s.position IN (SELECT MIN(position) FROM run_steps WHERE run_id = ${lastRun} AND status = 'success' AND output IS NOT NULL GROUP BY step_key)`,
      )
      .bind(workflowId),
    db.prepare('SELECT listen_until FROM trigger_state WHERE workflow_id = ?1').bind(workflowId),
  ])
  const results = await readSampleResults(deps, workflowId, steps)
  const fromTests = tests!.results as unknown as Found[]
  const fromRun = [...starts!.results, ...outputs!.results] as unknown as Found[]

  const pick = (step: string, connector: string, part: string, madeUp: Json): Example => {
    const same = (row: Found) => row.step === step && row.connector === connector && row.part === part
    const test = fromTests.find(same)
    const run = fromRun.find(same)
    if (test && (!run || test.at >= run.at)) return { data: JSON.parse(test.data) as Json, from: 'test', at: test.at }
    if (run) return { data: JSON.parse(run.data) as Json, from: 'run', at: run.at }
    return { data: madeUp, from: 'made up', at: null }
  }

  const found: Record<string, Example> = {}
  const start = findTrigger(deps.connectors, trigger.connector, trigger.trigger)
  if (start) {
    found['trigger'] = typedExample(start, trigger.input) ?? pick('trigger', trigger.connector, trigger.trigger, start.sample)
    // A clock always knows what it would say right now.
    if (found['trigger'].from === 'made up' && start.kind === 'clock') found['trigger'] = { data: nowOrSample(deps, trigger, start.sample), from: 'clock', at: deps.now() }
  }
  for (const step of steps) {
    const action = findAction(deps.connectors, step.connector, step.action)
    if (!action) continue
    const example = pick(step.key, step.connector, step.action, results.get(calledBy(action, step) ?? '') ?? sampleOf(action, step.input))
    // The steps in a loop are above nothing that is not already found here.
    const round = action.holds && 'each' in action.holds ? await firstRound(deps, action, step, examplesAt(steps, step.inside, step.key, found)) : null
    found[step.key] = round ? { ...example, round } : example
  }
  return { found, listening: Number(state!.results[0]?.['listen_until'] ?? 0) > deps.now() }
}

function calledBy(action: Action, step: StepDefinition): string | undefined {
  const field = action.fields.find((f) => f.type === 'workflow')
  return field && String(step.input[field.key] ?? '')
}

/** What the workflows that are used as a step would give back, by their id. */
async function readSampleResults(deps: EngineDeps, workflowId: string, steps: StepDefinition[]): Promise<Map<string, Json>> {
  const used = steps.flatMap((step) => {
    const action = findAction(deps.connectors, step.connector, step.action)
    return (action && calledBy(action, step)) || []
  })
  if (used.length === 0) return new Map()
  const { results } = await deps.db
    .prepare(
      `SELECT w.id, v.definition FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
       WHERE w.id IN (SELECT value FROM json_each(?)) AND w.owner_id = (SELECT owner_id FROM workflows WHERE id = ?)`,
    )
    .bind(JSON.stringify(used), workflowId)
    .all<{ id: string; definition: string }>()
  return new Map(
    results.flatMap(({ id, definition }): [string, Json][] => {
      const last = (JSON.parse(definition) as WorkflowDefinition).steps.findLast((step) => !step.inside)
      const action = last && findAction(deps.connectors, last.connector, last.action)
      return action ? [[id, sampleOf(action, last.input)]] : []
    }),
  )
}

/** Goes through the example list, to see what the first round would get. */
export async function firstRound(deps: EngineDeps, action: Action, step: StepDefinition, known: Record<string, Example>): Promise<Example> {
  const { input } = fill(action.fields, step.input, dataOf(known))
  try {
    const result = await action.run(input, {
      request: () => Promise.reject(new Error('A loop needs no other app')),
      ai: () => Promise.reject(new Error('A loop needs no AI')),
      leftEmpty: () => false,
      requestKey: '',
      sizeOf: () => Promise.reject(new Error('A loop needs no file')),
      now: deps.now(),
      remembered: async () => undefined,
    })
    if (result.do === 'repeat' && result.items.length > 0) {
      const from = usedNames(step).flatMap((name) => known[name] ?? [])
      const source = from.find((example) => example.from === 'made up') ?? from[0]
      return { data: { item: result.items[0]!, number: 1, count: result.items.length }, from: source?.from ?? 'test', at: source?.at ?? null }
    }
  } catch {
    // The list is not filled in yet.
  }
  return { data: { item: 'One item of the list', number: 1, count: 3 }, from: 'made up', at: null }
}

function usedNames(step: StepDefinition): string[] {
  return [...new Set(usedPaths(step.input).map((path) => path.split(/[.[]/)[0]!.trim()))]
}

function dataOf(examples: Record<string, Example>): JsonObject {
  return Object.fromEntries(Object.entries(examples).map(([name, { data }]) => [name, data]))
}

function nowOrSample(deps: EngineDeps, trigger: TriggerDefinition, sample: Json): Json {
  try {
    return dataForNow(deps, trigger) ?? sample
  } catch {
    // The time is not filled in completely yet.
    return sample
  }
}

/** Keeps real data for the steps that come after. */
export async function keepExample({ db, now }: EngineDeps, workflowId: string, step: string, connector: string, part: string, data: Json): Promise<void> {
  await db
    .prepare(
      `INSERT INTO examples (workflow_id, step, connector, part, data, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workflow_id, step) DO UPDATE SET connector = excluded.connector, part = excluded.part, data = excluded.data, created_at = excluded.created_at`,
    )
    .bind(workflowId, step, connector, part, toSave(data), now())
    .run()
}

/** The next data that arrives at the secret address is also kept as an example. */
export async function listen({ db, now }: EngineDeps, workflowId: string): Promise<void> {
  await db
    .prepare('UPDATE trigger_state SET listen_until = ? WHERE workflow_id = ?')
    .bind(now() + LISTEN_FOR, workflowId)
    .run()
}

/**
 * Does one step with example data. It is not a run: nothing is tried again, and
 * nothing goes on to the next step. A step that really sends or posts first
 * asks, and `yes` is the one-time code of the answer.
 */
export async function testStep(deps: EngineDeps, ownerId: string, workflowId: string, definition: WorkflowDefinition, key: string, yes: string | null): Promise<StepTest | null> {
  const { steps } = definition
  const step = steps.find((s) => s.key === key)
  const action = step && findAction(deps.connectors, step.connector, step.action)
  if (!step || !action) return null

  const { found } = await readExamples(deps, workflowId, definition)
  const known = examplesAt(steps, step.inside, key, found)
  const { input, missing, notes } = fill(action.fields, step.input, dataOf(known))
  const shown = action.hide?.(input) ?? input
  const failed = (message: string, unclear = false): StepTest => ({ result: 'failed', input: shown, notes, message, unclear })
  if (missing.length > 0) return failed(`Empty after filling in the data: ${missing.map((label) => `“${label}”`).join(', ')}.`)

  const really = action.really(input)
  if (really !== null) {
    const madeUp = usedNames(step).filter((name) => known[name]?.from === 'made up')
    if (madeUp.length > 0) {
      const list = madeUp.map((name) => (name === 'trigger' ? 'what starts the workflow' : `step ${steps.findIndex((s) => s.key === name) + 1}`)).join(' and ')
      return failed(`This step would really send something, but the data from ${list} is only made up. Get real data there first.`)
    }
    if (yes === null) return { result: 'asks', really }
    if (!(await isFirstTime(deps, workflowId, yes))) return failed('This test was already started once, and it is never sent twice. Look in the app before you test again.', true)
  }

  let account: OpenConnection | undefined
  let result: ActionResult
  try {
    const tools = await equip(deps, { ownerId, workflowId }, step, action, await readOwnHost(deps.db), `test-${yes ?? crypto.randomUUID()}`)
    account = tools.account
    result = await action.run(input, tools.context)
  } catch (thrown) {
    if (!(thrown instanceof StepError)) {
      console.error(JSON.stringify({ message: 'A connector broke in a test', step: step.connector, error: String(thrown) }))
      return failed('Something inside Lintel broke while doing this step. This is a bug in Lintel, not in your workflow.', really !== null)
    }
    let error = thrown
    if (error.kind === 'signIn' && account && !(error instanceof ConnectionProblem)) error = (await account.refused(error.message)) ?? error
    return failed(error.message, really !== null && thrown.received === 'unknown')
  }

  if (result.do === 'stop') return { result: 'stops', input: shown, notes, output: result.output, because: result.because }
  if (result.do === 'call') {
    const called = await callOnce(deps, ownerId, result, yes!)
    if (typeof called === 'string') return failed(called)
    result = called
  }
  const { output, then } = await tellWhatFollows(deps, workflowId, result)
  // How often a loop goes round is no example of what the steps in it give.
  if (then?.does !== 'repeat') await keepExample(deps, workflowId, key, step.connector, step.action, output)
  return { result: 'worked', input: shown, notes, output, then }
}

async function tellWhatFollows({ db }: EngineDeps, workflowId: string, result: Exclude<ActionResult, { do: 'stop' | 'call' }>): Promise<{ output: Json; then: Then | null }> {
  switch (result.do) {
    case 'next':
      return { output: result.output, then: null }
    case 'wait':
      return { output: approvedAsItIs(result.show), then: { does: 'wait for you' } }
    case 'sleep':
      return { output: result.output, then: { does: 'wait', until: result.until } }
    case 'enter':
      return { output: result.output, then: { does: 'go into', branch: result.branch } }
    case 'repeat':
      return { output: { count: result.items.length, leftOut: result.leftOut }, then: { does: 'repeat', items: result.items, leftOut: result.leftOut } }
    case 'remember': {
      const { name, change } = result
      const saved = await db.prepare('SELECT value FROM storage WHERE workflow_id = ? AND name = ?').bind(workflowId, name).first<string>('value')
      const old = saved === null ? null : (JSON.parse(saved) as Json)
      if ('set' in change) return { output: { value: change.set, before: old }, then: { does: 'remember' } }
      const before = typeof old === 'number' ? old : 0
      return { output: { value: before + change.add, before }, then: { does: 'remember' } }
    }
  }
}

/** Starts a real run of the other workflow and waits for its result, or returns in words why there is none. */
async function callOnce(deps: EngineDeps, ownerId: string, { workflow, data }: Extract<ActionResult, { do: 'call' }>, yes: string): Promise<Extract<ActionResult, { do: 'next' }> | string> {
  const mine = await deps.db.prepare('SELECT name FROM workflows WHERE id = ? AND owner_id = ?').bind(workflow, ownerId).first<string>('name')
  const started = mine === null ? null : await startRun(deps, { workflowId: workflow, key: `test:${yes}`, data, evenIfOff: true })
  if (started === null) return 'The workflow that this step uses does not exist, or was never published.'
  for (let waited = 0; ; waited += 500) {
    const run = await deps.db.prepare('SELECT status, message FROM runs WHERE id = ?').bind(started.runId).first<{ status: RunStatus; message: string | null }>()
    if (run?.status === 'success') return { do: 'next', output: await resultOf(deps, started.runId) }
    if (!run || run.status === 'error' || run.status === 'filtered' || run.status === 'stopped') return `“${mine}” gave no result. ${run?.message ?? ''}`.trim()
    if (run.status === 'on hold') return `“${mine}” was started and now waits for you. You find it on the first page of Lintel.`
    if (waited >= WAIT_FOR_RESULT || run.status === 'delayed') return `“${mine}” was started and is still busy. You find it in the history.`
    await scheduler.wait(500)
  }
}

function approvedAsItIs({ text, pictures, video = '' }: Review): Json {
  const answer: Approved = { approved: true, text, pictures, video, changed: false }
  return answer as unknown as Json
}

/** A double tap or a repeated request brings the same code, and the database refuses it. */
async function isFirstTime({ db, now }: EngineDeps, workflowId: string, yes: string): Promise<boolean> {
  const [, first] = await db.batch([
    db.prepare('DELETE FROM real_tests WHERE workflow_id = ? AND created_at < ?').bind(workflowId, now() - DAY),
    db.prepare('INSERT INTO real_tests (id, workflow_id, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING id').bind(yes, workflowId, now()),
  ])
  return first!.results.length > 0
}
