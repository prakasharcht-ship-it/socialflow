import { StepError } from '#connector-kit'
import type { Json, JsonObject, RunStatus } from '#shared'
import { continueRun } from './control.ts'
import { findTrigger } from './find.ts'
import { enqueue, startRun, wakeCallers, type EngineDeps } from './start.ts'
import type { RunRow } from './work.ts'

/** Workflows that call each other in a circle would never end. */
const MOST_CALLS_DEEP = 5

/** One step of one run can only ever start one run, because this key exists only once. */
export function callKey(runId: string, position: number): string {
  return `call:${runId}:${position}`
}

type Answer =
  | { do: 'next'; output: Json }
  /** It ended on purpose without a result, so nothing that needs the result may happen. */
  | { do: 'stop'; output: Json; because: string }
  | { do: 'stopped'; because: string }
  | { do: 'fail'; error: StepError }
  /** `saved` has to be called as soon as the caller has saved that it waits. */
  | { do: 'wait'; runId: string; message: string; saved: () => Promise<void> }

/**
 * Uses another workflow as a step. The first time it starts a run of it. Every
 * other time it finds that same run again and looks how it is going, so one step
 * never starts two.
 */
export async function callWorkflow(
  deps: EngineDeps,
  caller: RunRow,
  position: number,
  { workflow, data }: { workflow: string; data: JsonObject },
  /** You asked for another try, so a run that failed has to go on. */
  tryAgain: boolean,
): Promise<Answer> {
  const key = callKey(caller.id, position)
  const [workflows, runs] = await deps.db.batch<Record<string, unknown>>([
    deps.db
      .prepare(
        `SELECT w.name, v.definition ->> '$.trigger.connector' AS connector, v.definition ->> '$.trigger.trigger' AS part
         FROM workflows w LEFT JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version WHERE w.id = ? AND w.owner_id = ?`,
      )
      .bind(workflow, caller.owner_id),
    deps.db.prepare('SELECT id, status, message FROM runs WHERE workflow_id = ? AND trigger_key = ?').bind(workflow, key),
  ])
  const found = workflows!.results[0] as { name: string; connector: string | null; part: string | null } | undefined
  if (!found) return failed('The workflow that this step uses was deleted.')
  const name = `“${found.name}”`
  const wait = (runId: string, saved: () => Promise<void>): Answer => ({ do: 'wait', runId, message: `Waiting for the result of ${name}.`, saved })
  /** The other run may have ended in the very moment before this one saved that it waits. */
  const lookOnce = () => wakeCallers(deps, caller.id)

  const called = runs!.results[0] as { id: string; status: RunStatus; message: string | null } | undefined
  if (!called) {
    if (findTrigger(deps.connectors, found.connector ?? '', found.part ?? '')?.kind !== 'call') return failed(`${name} can not be used as a step any more, because something else starts it now.`)
    if (caller.depth + 1 > MOST_CALLS_DEEP) return failed('Too many workflows call each other. Check that none of them comes back to where it began.')
    const started = await startRun(deps, { workflowId: workflow, key, data, evenIfOff: true, caller: { runId: caller.id, ownerId: caller.owner_id, depth: caller.depth + 1 } })
    if (!started) return failed(`${name} was never published.`)
    return wait(started.runId, () => enqueue(deps, started.runId))
  }

  const { id, status, message } = called
  if (status === 'success') return { do: 'next', output: await resultOf(deps, id) }
  if (status === 'filtered') return { do: 'stop', output: null, because: `${name} stopped as planned. ${message ?? ''}`.trim() }
  if (status === 'error' || status === 'stopped') {
    if (tryAgain && (await continueRun(deps, caller.owner_id, id)).ok) return wait(id, lookOnce)
    return status === 'stopped' ? { do: 'stopped', because: `${name} was stopped, so this run stopped too.` } : failed(`${name} did not work. ${message ?? ''}`.trim())
  }
  return wait(id, lookOnce)
}

/** The result of a run is what its last step gave. After a loop, that is what the loop gave. */
export async function resultOf({ db }: EngineDeps, runId: string): Promise<Json> {
  const output = await db
    .prepare(`SELECT output FROM run_steps WHERE run_id = ? AND round = '' AND status = 'success' ORDER BY position DESC LIMIT 1`)
    .bind(runId)
    .first<string>('output')
  return output === null ? null : (JSON.parse(output) as Json)
}

function failed(why: string): Answer {
  return { do: 'fail', error: new StepError('permanent', why) }
}
