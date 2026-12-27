import {
  continueRun,
  dataForNow,
  decide,
  goOnNow,
  repeatWholeRun,
  settleHold,
  skipRound,
  startRun,
  stopRun,
  testStep,
  type ControlResult,
  type EngineDeps,
} from '#engine'
import type { Json, StepTest, WorkflowDetail } from '#shared'
import { audit } from './audit.ts'

type Body = Record<string, unknown> | null

/** Run now. Works while the workflow is off, so you can test before switching it on. Null if it was never published, or is gone. */
export async function runNow(deps: EngineDeps, { id, live }: WorkflowDetail, data: Json | undefined, once: string = crypto.randomUUID()): Promise<string | null> {
  if (live === null) return null
  const started = await startRun(deps, { workflowId: id, key: `manual:${once}`, data: data ?? dataForNow(deps, live.trigger) ?? { body: {} }, evenIfOff: true })
  return started?.runId ?? null
}

/** Tests one step, unless something in it is still missing. `yes` is the one-time code of a yes to something that really happens. */
export async function tryStep(deps: EngineDeps, ownerId: string, workflow: WorkflowDetail, key: string, yes: string | null): Promise<StepTest | { problems: string[] } | null> {
  const missing = workflow.problems.filter((problem) => problem.at === key && !problem.isAround)
  if (missing.length > 0) return { problems: missing.map((problem) => problem.text) }
  const answer = await testStep(deps, ownerId, workflow.id, (workflow.draft ?? workflow.live)!, key, yes)
  if (yes !== null) await audit(deps, ownerId, 'tested a step for real', workflow.id, deps.now()).run()
  return answer
}

/** What you can do with a run, by its name in the address. */
export const controls: Record<string, (deps: EngineDeps, ownerId: string, runId: string, body: Body) => Promise<ControlResult>> = {
  continue: continueRun,
  repeat: (deps, ownerId, runId, body) => repeatWholeRun(deps, ownerId, runId, readOnce(body?.['once'])),
  stop: stopRun,
  'go-on-now': goOnNow,
  skip: skipRound,
  'send-again': (deps, ownerId, runId) => settleHold(deps, ownerId, runId, 'send again'),
  'it-worked': (deps, ownerId, runId) => settleHold(deps, ownerId, runId, 'it worked'),
  approve: async (deps, ownerId, runId, body) =>
    typeof body?.['text'] === 'string' ? decide(deps, ownerId, runId, { text: body['text'] }) : { ok: false, why: 'The text did not arrive. Reload the page and try again.' },
  refuse: (deps, ownerId, runId) => decide(deps, ownerId, runId, 'no'),
}

/** A random word that names one wish. The same word twice is the same wish, sent again. */
export function readOnce(word: unknown): string | undefined {
  return typeof word === 'string' && /^[\w-]{16,64}$/.test(word) ? word : undefined
}
