import { StepError, type ActionResult } from '#connector-kit'
import { sampleOf, type Approved, type Example, type Examples, type Json, type JsonObject, type StepTest, type TriggerDefinition, type WorkflowDefinition } from '#shared'
import { ConnectionProblem, readOwnHost, type OpenConnection } from './connections.ts'
import { fill, usedPaths } from './fill.ts'
import { findAction, findTrigger } from './find.ts'
import { equip, toSave, type EngineDeps } from './runs.ts'
import { dataForNow } from './triggers.ts'

const DAY = 24 * 60 * 60_000
const LISTEN_FOR = 10 * 60_000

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
         FROM run_steps s JOIN runs r ON r.id = s.run_id WHERE s.run_id = ${lastRun} AND s.status = 'success' AND s.output IS NOT NULL`,
      )
      .bind(workflowId),
    db.prepare('SELECT listen_until FROM trigger_state WHERE workflow_id = ?1').bind(workflowId),
  ])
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
    found['trigger'] = pick('trigger', trigger.connector, trigger.trigger, start.sample)
    // A clock always knows what it would say right now.
    if (found['trigger'].from === 'made up' && start.kind === 'clock') found['trigger'] = { data: nowOrSample(deps, trigger, start.sample), from: 'clock', at: deps.now() }
  }
  for (const step of steps) {
    const action = findAction(deps.connectors, step.connector, step.action)
    if (action) found[step.key] = pick(step.key, step.connector, step.action, sampleOf(action, step.input))
  }
  return { found, listening: Number(state!.results[0]?.['listen_until'] ?? 0) > deps.now() }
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
  const position = definition.steps.findIndex((step) => step.key === key)
  const step = definition.steps[position]
  const action = step && findAction(deps.connectors, step.connector, step.action)
  if (!step || !action) return null

  const { found } = await readExamples(deps, workflowId, definition)
  const names = ['trigger', ...definition.steps.slice(0, position).map((s) => s.key)]
  const data: JsonObject = {}
  for (const name of names) if (found[name]) data[name] = found[name].data

  const { input, missing, notes } = fill(action.fields, step.input, data)
  const shown = action.hide?.(input) ?? input
  const failed = (message: string, unclear = false): StepTest => ({ result: 'failed', input: shown, notes, message, unclear })
  if (missing.length > 0) return failed(`Empty after filling in the data: ${missing.map((label) => `“${label}”`).join(', ')}.`)

  const really = action.really(input)
  if (really !== null) {
    const madeUp = [...new Set(usedPaths(step.input).map((path) => path.split(/[.[]/)[0]!.trim()))].filter((name) => found[name]?.from === 'made up' && names.includes(name))
    if (madeUp.length > 0) {
      const list = madeUp.map((name) => (name === 'trigger' ? 'what starts the workflow' : `step ${names.indexOf(name)}`)).join(' and ')
      return failed(`This step would really send something, but the data from ${list} is only made up. Get real data there first.`)
    }
    if (yes === null) return { result: 'asks', really }
    if (!(await isFirstTime(deps, workflowId, yes))) return failed('This test was already started once, and it is never sent twice. Look in the app before you test again.', true)
  }

  let account: OpenConnection | undefined
  let result: ActionResult
  try {
    const tools = await equip(deps, ownerId, step, action, await readOwnHost(deps.db), `test-${yes ?? crypto.randomUUID()}`)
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
  const output = result.do === 'wait' ? approvedAsItIs(result.show) : result.output
  await keepExample(deps, workflowId, key, step.connector, step.action, output)
  return { result: 'worked', input: shown, notes, output, waits: result.do === 'wait' }
}

function approvedAsItIs({ text, pictures }: { text: string; pictures: Approved['pictures'] }): Json {
  const answer: Approved = { approved: true, text, pictures, changed: false }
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
