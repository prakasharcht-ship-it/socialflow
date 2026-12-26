import type { EngineDeps } from '#engine'
import type { Hold, Json, Review, RunDetail, RunStatus, RunStepDetail, RunSummary, StepStatus, WorkflowDefinition } from '#shared'

const PAGE = 30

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
  filter: { workflowId: string | undefined; status: string | undefined; before: string | undefined },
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

export async function getRun({ db }: EngineDeps, ownerId: string, id: string): Promise<RunDetail | null> {
  const row = await db
    .prepare(
      `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.status, r.message, r.created_at, r.finished_at,
              r.version, w.live_version, r.wake_at, r.replay_of, r.trigger_data, v.definition, r.hold, c.id AS connection_id, c.name AS connection_name
       FROM runs r JOIN workflows w ON w.id = r.workflow_id
       LEFT JOIN connections c ON c.id = r.hold_connection
       JOIN workflow_versions v ON v.workflow_id = r.workflow_id AND v.version = r.version
       WHERE r.id = ? AND r.owner_id = ?`,
    )
    .bind(id, ownerId)
    .first<RunRow & { version: number; live_version: number; wake_at: number | null; replay_of: string | null; trigger_data: string; definition: string; hold: Hold | null; connection_id: string | null; connection_name: string | null }>()
  if (row === null) return null

  const { results } = await db
    .prepare('SELECT position, status, attempts, input, output, notes, error, started_at, finished_at FROM run_steps WHERE run_id = ?')
    .bind(id)
    .all<{
      position: number
      status: StepStatus
      attempts: number
      input: string | null
      output: string | null
      notes: string | null
      error: string | null
      started_at: number
      finished_at: number | null
    }>()

  const definition = JSON.parse(row.definition) as WorkflowDefinition
  // While a step waits for your tap, its output is what there is to look at.
  const asks = results.find((r) => r.status === 'on hold' && row.hold === 'decision')
  const steps = definition.steps.map((step, position): RunStepDetail => {
    const saved = results.find((r) => r.position === position)
    // You stopped the run while this step was busy or waiting.
    const cut = row.status === 'stopped' && saved !== undefined && !['success', 'filtered', 'error'].includes(saved.status)
    return {
      position,
      key: step.key,
      connector: step.connector,
      action: step.action,
      status: cut ? 'stopped' : (saved?.status ?? 'not reached'),
      attempts: saved?.attempts ?? 0,
      input: parse(saved?.input),
      output: saved === asks || cut ? null : parse(saved?.output),
      notes: (parse(saved?.notes) as string[] | null) ?? [],
      error: saved?.error ?? null,
      startedAt: saved?.started_at ?? null,
      finishedAt: saved?.finished_at ?? null,
    }
  })
  return {
    ...summary(row),
    version: row.version,
    liveVersion: row.live_version,
    wakeAt: row.status === 'retrying' || row.status === 'delayed' ? row.wake_at : null,
    replayOf: row.replay_of,
    hold:
      row.hold === null
        ? null
        : {
            why: row.hold,
            connection: row.connection_id === null ? null : { id: row.connection_id, name: row.connection_name! },
            review: asks ? (parse(asks.output) as unknown as Review) : null,
          },
    triggerData: parse(row.trigger_data),
    steps,
  }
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
