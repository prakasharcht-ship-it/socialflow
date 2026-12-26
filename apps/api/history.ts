import { callKey, findAction, roundName, type EngineDeps, type Loop, type Place } from '#engine'
import {
  branchesOf,
  EACH,
  groupsAround,
  type Hold,
  type Holds,
  type Inside,
  type Json,
  type JsonObject,
  type Review,
  type RoundInfo,
  type RunDetail,
  type RunStatus,
  type RunStepDetail,
  type RunSummary,
  type StepDefinition,
  type StepStatus,
  type WorkflowDefinition,
} from '#shared'

const PAGE = 30
const LONGEST_SEARCH = 100

interface RunRow {
  id: string
  workflow_id: string
  workflow_name: string
  status: RunStatus
  message: string | null
  created_at: number
  finished_at: number | null
}

export async function listRuns(
  { db }: EngineDeps,
  ownerId: string,
  filter: { workflowId?: string | undefined; status?: string | undefined; before?: string | undefined; words?: string | undefined },
): Promise<{ runs: RunSummary[]; more: boolean }> {
  const where = ['r.owner_id = ?']
  const values: (string | number)[] = [ownerId]
  if (filter.workflowId) {
    where.push('r.workflow_id = ?')
    values.push(filter.workflowId)
  }
  if (filter.status) {
    where.push('r.status = ?')
    values.push(filter.status)
  }
  const words = (filter.words ?? '').trim().slice(0, LONGEST_SEARCH)
  if (words !== '') {
    // Data is saved as JSON, so quotes and line breaks look different there.
    where.push(
      `(instr(lower(w.name), ?) OR instr(lower(r.message), ?) OR instr(lower(r.trigger_data), ?)
        OR EXISTS (SELECT 1 FROM run_steps s WHERE s.run_id = r.id AND (instr(lower(s.input), ?) OR instr(lower(s.output), ?) OR instr(lower(s.error), ?))))`,
    )
    // The database only knows small letters for A to Z.
    const plain = words.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    const saved = JSON.stringify(plain).slice(1, -1)
    values.push(plain, plain, saved, saved, saved, plain)
  }
  // The last run on the page, so none is skipped when two start together.
  const [time, id] = (filter.before ?? '').split('_')
  if (time && id && Number.isFinite(Number(time))) {
    where.push('(r.created_at < ? OR (r.created_at = ? AND r.id < ?))')
    values.push(Number(time), Number(time), id)
  }
  const { results } = await db
    .prepare(
      `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.status, r.message, r.created_at, r.finished_at
       FROM runs r JOIN workflows w ON w.id = r.workflow_id
       WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC, r.id DESC LIMIT ${PAGE + 1}`,
    )
    .bind(...values)
    .all<RunRow>()
  return { runs: results.slice(0, PAGE).map(summary), more: results.length > PAGE }
}

interface FullRow extends RunRow {
  version: number
  live_version: number
  position: number
  place: string | null
  wake_at: number | null
  replay_of: string | null
  called_by: string | null
  caller_name: string | null
  trigger_data: string
  definition: string
  hold: Hold | null
  connection_id: string | null
  connection_name: string | null
}

/** A run with everything that happened outside of its loops. */
export async function getRun(deps: EngineDeps, ownerId: string, id: string): Promise<RunDetail | null> {
  const row = await readRun(deps, ownerId, id)
  if (row === null) return null
  const asks = row.hold !== 'decision' ? null : await deps.db.prepare('SELECT output FROM run_steps WHERE run_id = ? AND position = ?').bind(id, row.position).first<string>('output')
  return {
    ...summary(row),
    version: row.version,
    liveVersion: row.live_version,
    wakeAt: row.status === 'retrying' || row.status === 'delayed' ? row.wake_at : null,
    replayOf: row.replay_of,
    calledBy: row.called_by === null ? null : { runId: row.called_by, workflowName: row.caller_name ?? '' },
    round: roundName(loopsOf(row)),
    hold:
      row.hold === null
        ? null
        : {
            why: row.hold,
            connection: row.connection_id === null ? null : { id: row.connection_id, name: row.connection_name! },
            review: asks === null ? null : (parse(asks) as unknown as Review),
          },
    triggerData: parse(row.trigger_data),
    steps: await describeSteps(deps, row, ''),
  }
}

/** What happened in one round of a loop, such as step3:2. */
export async function getRound(deps: EngineDeps, ownerId: string, id: string, round: string): Promise<RunStepDetail[] | null> {
  if (!/^step\d+:\d+(\/step\d+:\d+)*$/.test(round)) return null
  const row = await readRun(deps, ownerId, id)
  return row && describeSteps(deps, row, round)
}

function readRun({ db }: EngineDeps, ownerId: string, id: string): Promise<FullRow | null> {
  return db
    .prepare(
      `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.status, r.message, r.created_at, r.finished_at,
              r.version, w.live_version, r.position, r.place, r.wake_at, r.replay_of, r.trigger_data, v.definition, r.hold, c.id AS connection_id, c.name AS connection_name,
              caller.id AS called_by, (SELECT name FROM workflows WHERE id = caller.workflow_id) AS caller_name
       FROM runs r JOIN workflows w ON w.id = r.workflow_id
       LEFT JOIN connections c ON c.id = r.hold_connection
       LEFT JOIN runs caller ON caller.id = r.called_by
       JOIN workflow_versions v ON v.workflow_id = r.workflow_id AND v.version = r.version
       WHERE r.id = ? AND r.owner_id = ?`,
    )
    .bind(id, ownerId)
    .first<FullRow>()
}

/** The loops that a run is in now, or was in when it stopped. */
function loopsOf(row: FullRow): Loop[] {
  return row.place === null || row.status === 'success' ? [] : (JSON.parse(row.place) as Place).loops
}

interface StepRow {
  position: number
  step_key: string
  status: StepStatus
  attempts: number
  input: string | null
  output: string | null
  notes: string | null
  error: string | null
  items: string | null
  started_at: number
  finished_at: number | null
}

/** All steps that belong to the main line, or to one round of a loop, and how each of them went. */
async function describeSteps({ db, connectors }: EngineDeps, run: FullRow, round: string): Promise<RunStepDetail[]> {
  const { steps } = JSON.parse(run.definition) as WorkflowDefinition
  const loops = round === '' ? '' : round.split('/').map((part) => part.split(':')[0]).join('/')
  const here = steps.filter((step) => loopsAround(steps, step.inside) === loops)
  const actionOf = (step: StepDefinition) => findAction(connectors, step.connector, step.action)
  const loopsHere = here.filter((step) => isLoop(actionOf(step)?.holds))
  const into = (key: string) => `${round === '' ? '' : `${round}/`}${key}:`

  const [saved, ...perLoop] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT position, step_key, status, attempts, input, output, notes, error, items, started_at, finished_at FROM run_steps INDEXED BY run_steps_by_round WHERE run_id = ? AND round = ?').bind(run.id, round),
    // How far each round came. The rows of loops in it count too, because their name begins the same way.
    ...loopsHere.map(({ key }) =>
      db
        .prepare(
          `SELECT CAST(substr(round, ?4) AS INTEGER) AS number, MAX(status = 'filtered' AND instr(substr(round, ?4), '/') = 0) AS cut
           FROM run_steps WHERE run_id = ?1 AND round >= ?2 AND round < ?3 GROUP BY number`,
        )
        .bind(run.id, into(key), into(key).replace(/:$/, ';'), into(key).length + 1),
    ),
  ])
  const rows = saved!.results as unknown as StepRow[]
  const rowOf = (key: string) => rows.find((row) => row.step_key === key)
  const called = await readCalled(db, run, here.flatMap((step) => {
    const row = rowOf(step.key)
    const field = actionOf(step)?.fields.find((f) => f.type === 'workflow')
    return row && field ? [{ position: row.position, workflow: String((parse(row.input) as JsonObject)[field.key]) }] : []
  }))

  const current = loopsOf(run)
  const takenIn = (step: StepDefinition): string | null => {
    const output = parse(rowOf(step.key)?.output) as { branch?: string } | null
    return branchesOf(actionOf(step)?.holds, step.input).find((branch) => branch.name === output?.branch)?.key ?? null
  }

  return here.map((step): RunStepDetail => {
    const action = actionOf(step)
    const row = rowOf(step.key)
    const isHere = row !== undefined && row.position === run.position && run.status !== 'success'
    const ended = row !== undefined && ['success', 'filtered', 'error'].includes(row.status)
    const loop = isLoop(action?.holds)
    // The step of a loop is saved when it begins. It is done when the run has left it.
    const now = loop ? current.findIndex((l, i) => l.step === step.key && roundName(current.slice(0, i)) === round) : -1
    const goesRound = now >= 0

    let status: RunStepDetail['status']
    if (!row) status = isInOtherBranch(steps, step, (holder) => (rowOf(holder.key)?.status === 'success' ? takenIn(holder) : null)) ? 'not needed' : 'not reached'
    else if (goesRound) status = roundStatus(run)
    // You stopped the run while this step was busy or waiting.
    else if (run.status === 'stopped' && !ended) status = 'stopped'
    else if (run.status === 'delayed' && isHere) status = 'delayed'
    else status = row.status

    const calledRun = row && called.find((c) => c.position === row.position)
    const workflowField = action?.fields.find((f) => f.type === 'workflow')
    const input = parse(row?.input)
    return {
      key: step.key,
      number: steps.indexOf(step) + 1,
      inside: step.inside ?? null,
      connector: step.connector,
      action: step.action,
      status,
      attempts: row?.attempts ?? 0,
      input: calledRun && workflowField ? { ...(input as JsonObject), [workflowField.key]: calledRun.workflowName } : input,
      // While a step waits for your tap, its output is what there is to look at.
      output: goesRound || (isHere && !ended) ? null : parse(row?.output),
      notes: (parse(row?.notes) as string[] | null) ?? [],
      error: row?.error ?? null,
      startedAt: row?.started_at ?? null,
      finishedAt: goesRound ? null : (row?.finished_at ?? null),
      branches: action?.holds && !loop ? branchesOf(action.holds, step.input).map((branch) => ({ ...branch, taken: row?.status === 'success' && takenIn(step) === branch.key })) : null,
      rounds: loop
        ? listRounds(run, parse(row?.items) as Json[] | null, into(step.key), perLoop[loopsHere.indexOf(step)]!.results as unknown as { number: number; cut: number }[], goesRound ? current[now]!.round : null)
        : null,
      called: calledRun ? { runId: calledRun.id, workflowName: calledRun.workflowName } : null,
    }
  })
}

function listRounds(run: FullRow, items: Json[] | null, into: string, reached: { number: number; cut: number }[], current: number | null): RoundInfo[] {
  return (items ?? []).map((item, i): RoundInfo => {
    const number = i + 1
    const found = reached.find((r) => r.number === number)
    const status = !found ? 'not reached' : number === current ? roundStatus(run) : found.cut === 1 ? 'filtered' : 'success'
    return { round: `${into}${number}`, number, about: inShort(item), status }
  })
}

/** The round that a run is in goes just as the run itself does. */
function roundStatus(run: FullRow): StepStatus | 'stopped' {
  return run.status === 'waiting' ? 'running' : run.status
}

function isLoop(holds: Holds | undefined): boolean {
  return holds !== undefined && 'each' in holds
}

/** The loops around a place, from the outside in. */
function loopsAround(steps: StepDefinition[], inside: Inside | undefined): string {
  return groupsAround(steps, inside)
    .filter((group) => group.branch === EACH)
    .map((group) => group.step)
    .reverse()
    .join('/')
}

function isInOtherBranch(steps: StepDefinition[], step: StepDefinition, taken: (holder: StepDefinition) => string | null): boolean {
  return groupsAround(steps, step.inside).some((group) => {
    const branch = group.branch === EACH ? null : taken(steps.find((s) => s.key === group.step)!)
    return branch !== null && branch !== group.branch
  })
}

async function readCalled(db: D1Database, run: FullRow, calls: { position: number; workflow: string }[]): Promise<{ position: number; id: string; workflowName: string }[]> {
  if (calls.length === 0) return []
  const found = await db.batch<{ id: string; workflowName: string }>(
    calls.map(({ position, workflow }) =>
      db.prepare('SELECT r.id, w.name AS workflowName FROM runs r JOIN workflows w ON w.id = r.workflow_id WHERE r.workflow_id = ? AND r.trigger_key = ? AND r.called_by = ?').bind(workflow, callKey(run.id, position), run.id),
    ),
  )
  return calls.flatMap(({ position }, i) => found[i]!.results.map((r) => ({ position, ...r })))
}

/** An item of a list in a few words, to tell the rounds apart. */
function inShort(item: Json): string {
  if (item !== null && typeof item === 'object') {
    const words = Object.values(item).find((value) => typeof value === 'string' && value.trim() !== '')
    return inShort((words as string | undefined) ?? JSON.stringify(item))
  }
  const text = String(item ?? '(empty)').replace(/\s+/g, ' ').trim()
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

function summary(row: RunRow): RunSummary {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    workflowName: row.workflow_name,
    status: row.status,
    message: row.message,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  }
}

function parse(value: string | null | undefined): Json {
  return value ? (JSON.parse(value) as Json) : null
}
