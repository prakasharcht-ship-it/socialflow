import { StepError, type Action, type ActionContext, type ActionResult } from '#connector-kit'
import type { Json, JsonObject, StepDefinition, WorkflowDefinition } from '#shared'
import { makeAi } from './ai.ts'
import { callWorkflow } from './calls.ts'
import { openConnection, type OpenConnection } from './connections.ts'
import { fill, isEmpty } from './fill.ts'
import { findAction } from './find.ts'
import { request, sizeOf } from './outbound.ts'
import { stopRun } from './control.ts'
import { intoBranch, intoLoop, nextRound, onward, readPlace, roundName, roundsAround, type Loop, type Move } from './route.ts'
import { holdBack, type EngineDeps } from './start.ts'
import { countStep, IS_ACTIVE, isStepShareUsedUp, OWNER, readSteps, type StepsUsed } from './shares.ts'
import { countMessage, readLimit, type Limit } from './usage.ts'
import { LEASE, MAX_SAVED, Work, type RunRow, type Turn } from './work.ts'

/** Steps that need no other app are done together, but only so many. More could use up the processing time of one turn. */
const STEPS_PER_TURN = 10

/** All rounds together. A loop in a loop could otherwise use up the free allowance of a whole day. */
export const MOST_DONE = 1000

interface StepRow {
  position: number
  step_key: string
  status: string
  output: string | null
  started_at: number
  unsure_since: number | null
  wait_until: number | null
}

/** What earlier steps gave, as far as it counts at this place. */
interface Known {
  rows: StepRow[]
  data: JsonObject
}

/**
 * Does the next step of a run. Steps that need no other app are done together
 * with the step after them. Safe to call twice for the same run: only one caller
 * gets the lease, the other does nothing.
 */
export async function advance(deps: EngineDeps, runId: string): Promise<void> {
  const { db } = deps
  const lease = crypto.randomUUID()

  const run = await db
    .prepare(
      `UPDATE runs SET status = 'running', lease = ?1, wake_at = ?2, blocked = 0, message = NULL
       WHERE id = ?3 AND lease IS NULL AND owner_id ${IS_ACTIVE} AND (
         status = 'running' OR (
           status = 'waiting' AND
           (SELECT COUNT(*) FROM runs AS other WHERE other.workflow_id = runs.workflow_id AND other.status = 'running')
             < (SELECT max_at_once FROM workflows WHERE workflows.id = runs.workflow_id)
         )
       )
       RETURNING id, owner_id, workflow_id, version, trigger_data, position, place, tries, called_by, depth`,
    )
    .bind(lease, deps.now() + LEASE, runId)
    .first<RunRow>()

  if (run === null) {
    await countMessage(deps).run()
    return holdBack(deps, runId)
  }

  const isInvited = run.owner_id !== OWNER
  const [versions, settings, limits, , , today] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT definition FROM workflow_versions WHERE workflow_id = ? AND version = ?').bind(run.workflow_id, run.version),
    db.prepare(`SELECT value FROM settings WHERE key = 'host'`),
    readLimit(deps, run.owner_id),
    countMessage(deps),
    ...(isInvited ? [countStep(deps, run.owner_id), readSteps(deps, run.owner_id)] : []),
  ])
  // The workflow was deleted in this very moment, and its runs with it.
  if (!versions!.results[0]) return
  const { steps } = JSON.parse(String(versions!.results[0]['definition'])) as WorkflowDefinition
  const ownHost = (settings!.results[0]?.['value'] as string | undefined) ?? null
  const trigger = JSON.parse(run.trigger_data) as Json
  // Runs that go on at the same moment can pass it by a few. Good enough for a limit that is yours.
  const { most, allowance, used } = limits!.results[0] as unknown as Limit

  const work = new Work(deps, run, lease)
  if (today && isStepShareUsedUp(today.results[0] as unknown as StepsUsed)) return work.waitForTomorrow()
  let { position, tries } = run
  let place = readPlace(steps, run.place, position)
  let known: Known | null = null

  /** Takes over a move that is saved. */
  const go = (move: Move, gave?: { key: string; output: Json }) => {
    // Another round has other data. Everywhere else, one more step is known.
    if (move.ended.length > 0 || roundName(move.place.loops) !== roundName(place.loops)) known = null
    else if (gave && known) known.data[gave.key] = gave.output
    place = move.place
    position++
    tries = 0
  }

  for (let left = STEPS_PER_TURN; ; left--) {
    if (place.at === null) return work.finishRun()
    if (left === 0) return work.letOthersGo()
    known ??= await readKnown(deps, run.id, place.loops, trigger)
    const before = known.rows.find((row) => row.position === position)

    // Finished outside of a turn: by your tap, or because you stopped the run
    // while the step was busy. A finished step is never done again.
    const passed = before?.status === 'success' ? onward(steps, place) : before?.status === 'filtered' ? nextRound(steps, place) : null
    if (passed) {
      if (!(await work.passBy(position, passed))) return
      go(passed)
      continue
    }

    const step = steps.find((s) => s.key === place.at)!
    const action = findAction(deps.connectors, step.connector, step.action)
    if (action === undefined) {
      return work.fail({ position, place, step, shown: {}, notes: [] }, new StepError('permanent', `Lintel no longer knows how to do “${step.connector}”.`))
    }

    if (position >= MOST_DONE) return work.fail({ position, place, step, shown: {}, notes: [] }, new StepError('permanent', `This run has already done ${MOST_DONE} steps, and that is the most. Go through a shorter list.`))

    const { input, missing, notes } = fill(action.fields, step.input, known.data)
    const turn: Turn = { position, place, step, action, input, shown: action.hide?.(input) ?? input, notes, tries, unsureSince: null }
    if (missing.length > 0) {
      const list = missing.map((label) => `“${label}”`).join(', ')
      return work.fail(turn, new StepError('badData', `Empty after filling in the data: ${list}.`))
    }

    let result: ActionResult
    if (before && before.wait_until !== null) {
      // A delay that already began. Its end stays where it was, however often the run wakes up.
      if (deps.now() < before.wait_until) return work.sleepOn(before.wait_until)
      result = { do: 'next', output: JSON.parse(before.output ?? 'null') as Json }
    } else {
      if (before && action.repeat(input) === 'ask') {
        // Two tries of the same step can never both be "running". If this one
        // still is, the server stopped in the middle of it.
        const interrupted = before.status === 'running'
        turn.unsureSince = before.unsure_since ?? (interrupted ? before.started_at : null)
        if (turn.unsureSince !== null && !action.find) return work.hold(turn, interrupted ? 'Lintel stopped in the middle of this step.' : 'An earlier try of this step got no answer.')
      }
      try {
        // In a loop, the same step sends something new in each round.
        const requestKey = [run.id, step.key, ...(place.loops.length > 0 ? [position] : [])].join('-')
        const { account, context } = await equip(deps, { ownerId: run.owner_id, workflowId: run.workflow_id }, step, action, ownHost, requestKey)
        if (account) turn.account = account
        const arrived = turn.unsureSince === null ? null : await action.find!(input, { ...context, since: turn.unsureSince, others: await readOthers(deps, run.id, steps, step) })
        turn.unsureSince = null
        if (arrived !== null) result = { do: 'next', output: arrived }
        else {
          if (!action.local) {
            if (most !== null && used >= most) return work.waitForRoom(most, most === allowance)
            if (!(await work.markStarted(turn))) return
          }
          result = await action.run(input, context)
        }
      } catch (error) {
        return work.handleError(turn, error)
      }
    }

    if (result.do === 'wait') return work.waitForTap(turn, result.show)
    if (result.do === 'sleep') {
      if (result.until > deps.now()) return work.sleep(turn, result.until, result.output)
      result = { do: 'next', output: result.output }
    }
    if (result.do === 'call') {
      const answer = await callWorkflow(deps, run, position, result, before?.status === 'retrying')
      if (answer.do === 'fail') return work.fail(turn, answer.error)
      if (answer.do === 'stopped') return work.stopToo(turn, answer.because)
      if (answer.do === 'wait') {
        if (await work.waitForRun(turn, answer.runId, answer.message)) await answer.saved()
        else await stopRun(deps, run.owner_id, answer.runId)
        return
      }
      result = answer
    }
    if (result.do === 'stop') {
      const move = nextRound(steps, place)
      if (move === null) return work.stopHere(turn, result.output, result.because)
      if (!(await work.finishRound(turn, result.output, result.because, move, true))) return
      go(move)
      continue
    }
    if (result.do === 'remember') {
      const move = onward(steps, place)
      const output = await work.finishRemembering(turn, result.name, result.change, move)
      if (output === null) return
      go(move, { key: step.key, output })
      continue
    }

    const { move, output, items } = whatNext(steps, place, result)
    if (items && JSON.stringify(items).length > MAX_SAVED) return work.fail(turn, new StepError('badData', 'The list holds too much data to go through it one by one.'))
    // Straight on only after a local step. One step that calls an app per turn
    // keeps every turn small, and gives other runs a chance.
    if (!(await work.finishStep(turn, output, move, action.local === true, items))) return
    go(move, { key: step.key, output })
  }
}

type Finished = Extract<ActionResult, { do: 'next' | 'enter' | 'repeat' }>

function whatNext(steps: StepDefinition[], place: Turn['place'], result: Finished): { move: Move; output: Json; items?: Json[] } {
  if (result.do === 'next') return { move: onward(steps, place), output: result.output }
  if (result.do === 'enter') return { move: intoBranch(steps, place, result.branch), output: result.output }
  const { items, leftOut } = result
  return { move: intoLoop(steps, place, items.length), output: { count: items.length, leftOut, results: [] }, items }
}

/** What this run already did with the same action. */
async function readOthers({ db }: EngineDeps, runId: string, steps: StepDefinition[], { connector, action }: StepDefinition): Promise<Json[]> {
  const same = steps.filter((step) => step.connector === connector && step.action === action).map((step) => step.key)
  const { results } = await db
    .prepare(`SELECT output FROM run_steps WHERE run_id = ? AND status = 'success' AND output IS NOT NULL AND step_key IN (SELECT value FROM json_each(?))`)
    .bind(runId, JSON.stringify(same))
    .all<{ output: string }>()
  return results.map((row) => JSON.parse(row.output) as Json)
}

/**
 * Reads what the steps gave whose data counts here: those on the way, and those
 * of the current rounds. The index is named, because the database would rather
 * read through all rounds of a long loop, each time.
 */
async function readKnown({ db }: EngineDeps, runId: string, loops: Loop[], trigger: Json): Promise<Known> {
  const [saved, ...current] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT position, step_key, status, output, started_at, unsure_since, wait_until FROM run_steps INDEXED BY run_steps_by_round
         WHERE run_id = ? AND round IN (SELECT value FROM json_each(?)) ORDER BY position`,
      )
      .bind(runId, JSON.stringify(roundsAround(loops))),
    ...loops.map(({ step, round }, i) =>
      db
        .prepare(`SELECT items -> ('$[' || ? || ']') AS item FROM run_steps INDEXED BY run_steps_by_round WHERE run_id = ? AND round = ? AND step_key = ?`)
        .bind(String(round - 1), runId, roundName(loops.slice(0, i)), step),
    ),
  ])
  const rows = saved!.results as unknown as StepRow[]
  const data: JsonObject = { trigger }
  for (const row of rows) if (row.status === 'success') data[row.step_key] = JSON.parse(row.output ?? 'null') as Json
  loops.forEach(({ step, round, of }, i) => {
    data[step] = { item: JSON.parse(String(current[i]!.results[0]?.['item'] ?? 'null')) as Json, number: round, count: of }
  })
  return { rows, data }
}

/** Gives a step what it needs to do its work: its account, the internet, the AI and what the workflow remembers. */
export async function equip(
  deps: EngineDeps,
  { ownerId, workflowId }: { ownerId: string; workflowId: string },
  step: StepDefinition,
  action: Action,
  ownHost: string | null,
  requestKey: string,
): Promise<{ account?: OpenConnection; context: ActionContext }> {
  if (!step.connection && action.connection === 'required') throw new StepError('badData', 'This step has no account yet. Choose one in the workflow.')
  const account = step.connection ? await openConnection(deps, ownerId, step.connection) : undefined
  return {
    ...(account ? { account } : {}),
    context: {
      request: account?.request ?? ((url, init) => request({ fetch: deps.fetch, ownHost }, url, init)),
      ai: makeAi(deps, ownerId),
      leftEmpty: (field) => isEmpty(step.input[field] ?? null),
      requestKey,
      sizeOf: (file) => sizeOf({ fetch: deps.fetch, ownHost }, file),
      now: deps.now(),
      remembered: async (name) => {
        const value = await deps.db.prepare('SELECT value FROM storage WHERE workflow_id = ? AND name = ?').bind(workflowId, name).first<string>('value')
        return value === null ? undefined : (JSON.parse(value) as Json)
      },
    },
  }
}
