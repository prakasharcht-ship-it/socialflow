import { StepError } from '#connector-kit'
import { decideHeld, findTrigger, keepExample, listen, previewTrigger, ShareUsedUp } from '#engine'
import type { Json, JsonObject, RunStatus, StepDefinition, TriggerDefinition, WorkflowDefinition } from '#shared'
import { controls, readOnce, runNow, tryStep } from '../../acts.ts'
import { audit } from '../../audit.ts'
import { createFolder, listFolders } from '../../folders.ts'
import { getRun } from '../../history.ts'
import { checkDefinition, createWorkflow, deleteWorkflow, describeWorkflow, dropDraft, openVersion, publish, readName, saveDraft, switchWorkflow } from '../../workflows.ts'
import { STEPS, toDefinition, TRIGGER } from './definition.ts'
import { FROM_OUTSIDE, GONE, inShort, MOVED_ON, object, oneOf, Refused, REVISION, RUN, text, WORKFLOW, type Room, type Tool } from './kit.ts'
import { readWorkflow } from './look.ts'

const NAME = text('A short name in the language of the person.', { maxLength: 100 })
const FOLLOW_FOR = 20_000
const ONCE_MORE = 700

export const CHANGING: Tool[] = [
  {
    name: 'lintel_create_workflow',
    title: 'Build a new workflow, as a draft',
    description: 'Saves a new workflow as a draft and says what is still missing in it. It does nothing until it is published and switched on. Read lintel_read_guide first.',
    input: object({ name: NAME, trigger: TRIGGER, steps: STEPS }, ['name', 'trigger', 'steps']),
    does: 'changes',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const name = readName(given['name'])
      if (name === '') throw new Refused('Give the workflow a name.')
      const definition = toDefinition(given['trigger']!, given['steps']!)
      const id = await createWorkflow(deps, ownerId, name, definition, { publish: false })
      return afterChange(room, id, definition, (await readWorkflow(room, id)).revision)
    },
  },
  {
    name: 'lintel_change_workflow',
    title: 'Change a workflow, as a draft',
    description:
      'Changes the draft of a workflow. What runs stays as it is until you publish. For small changes, use "set": it changes only the boxes that you name. "trigger" and "steps" replace the whole trigger or the whole list of steps. Everything that you leave out stays.',
    input: object(
      {
        id: WORKFLOW,
        revision: REVISION,
        trigger: TRIGGER,
        steps: STEPS,
        set: {
          type: 'array',
          description: 'Changes to single boxes, done after "trigger" and "steps".',
          maxItems: 50,
          items: object(
            {
              at: text('The key of the step, or "trigger".', { maxLength: 10 }),
              input: { type: 'object', description: 'New contents by the key of the box. null empties a box.' },
              connection: text('The id of another account.', { maxLength: 60 }),
              every: { type: 'integer', description: 'For a timed check: minutes between two looks.' },
            },
            ['at'],
          ),
        },
      },
      ['id', 'revision'],
    ),
    does: 'changes',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const workflow = await readWorkflow(room, given['id'])
      if (workflow.revision !== given['revision']) throw MOVED_ON
      const before = (workflow.draft ?? workflow.live)!
      const after = { trigger: (given['trigger'] ?? before.trigger) as unknown as TriggerDefinition, steps: (given['steps'] ?? before.steps) as unknown as StepDefinition[] }
      const definition = withBoxes(after, (given['set'] ?? []) as JsonObject[])
      const saved = await saveDraft(deps, ownerId, workflow.id, workflow.revision, definition)
      if (saved === null) throw MOVED_ON
      await noteOnce(room, 'changed the draft', workflow.id)
      return { ...(await afterChange(room, workflow.id, definition, saved.revision)), ...(saved.changed ? {} : { same_as_live: true }) }
    },
  },
  {
    name: 'lintel_set_example',
    title: 'Get example data for a test',
    description:
      'Gives the trigger of a workflow real data, so that its steps can be tested. Without "data": for a timed check, takes the newest item that is there now; for a webhook, waits 10 minutes for the next data at its web address and keeps it. With "data": uses exactly that, for example for a workflow that is started by hand. Starts nothing.',
    input: object({ id: WORKFLOW, data: { type: 'object', description: 'What the trigger would give, in the same form as its sample.' } }, ['id']),
    does: 'changes',
    run: async (room, given) => {
      const { deps, ownerId, origin } = room
      const workflow = await readWorkflow(room, given['id'])
      const { trigger } = (workflow.draft ?? workflow.live)!
      const kind = findTrigger(deps.connectors, trigger.connector, trigger.trigger)?.kind
      if (kind === undefined) throw new Refused('Choose what starts the workflow first.')
      if (given['data'] === undefined && kind === 'webhook') {
        await listen(deps, workflow.id)
        return { waiting: 'For 10 minutes, Lintel keeps the next data that arrives as the example.', web_address: `Only the person can see it, at ${origin}/workflows/${workflow.id}` }
      }
      if (given['data'] === undefined && kind === 'clock') return { ready: 'A schedule always has real data: the time of the test.' }
      if (given['data'] === undefined && kind !== 'check') throw new Refused('Nothing gives data to this trigger by itself. Send the example under "data".')
      let data = given['data']
      if (data === undefined) {
        const missing = workflow.problems.filter((problem) => problem.at === 'trigger')
        if (missing.length > 0) throw new Refused(missing.map((problem) => problem.text))
        const preview = await previewTrigger(deps, ownerId, trigger)
        data = preview?.kind === 'items' ? preview.items[0] : undefined
        if (data === undefined) throw new Refused('There is no item yet that could be the example.')
      }
      await keepExample(deps, workflow.id, 'trigger', trigger.connector, trigger.trigger, data)
      return { example: inShort(data), note: FROM_OUTSIDE }
    },
  },
  {
    name: 'lintel_test_step',
    title: 'Test one step',
    description:
      'Does one step of the draft with example data and shows what came out. Test from top to bottom, because each step uses the results of the ones above. A step that would really send, post or change something in another app does not do it yet: it answers "asks" with a "confirm" code. Tell the person what would really happen, and only after their yes, call it again with that code.',
    input: object({ id: WORKFLOW, revision: REVISION, step: text('The key of the step, such as step1.', { maxLength: 10 }), confirm: text('The code from an answer that asked. Works once.', { maxLength: 64 }) }, ['id', 'revision', 'step']),
    does: 'acts',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const workflow = await readWorkflow(room, given['id'])
      if (workflow.revision !== given['revision']) throw MOVED_ON
      const confirm = readOnce(given['confirm'])
      if (given['confirm'] !== undefined && confirm === undefined) throw new Refused('This is not a code from Lintel. Test without "confirm" first.')
      const work = tryStep(deps, ownerId, workflow, String(given['step']), confirm ?? null)
      room.finish(work)
      const answer = await work
      if (answer === null) throw new Refused(`There is no step “${String(given['step'])}”.`)
      if ('problems' in answer) throw new Refused(answer.problems)
      if (answer.result === 'asks') return { ...answer, confirm: crypto.randomUUID(), next: 'Nothing has happened yet. Tell the person what would really happen. Only after their yes, call this again with "confirm".' }
      return { ...(inShort(answer) as JsonObject), note: FROM_OUTSIDE }
    },
  },
  {
    name: 'lintel_publish_workflow',
    title: 'Publish a workflow',
    description: 'Makes the draft the version that runs. If the workflow is on, the new version works from now on. If something is missing, nothing is published and the answer says what. Older versions stay and can be brought back.',
    input: object({ id: WORKFLOW, revision: REVISION }, ['id', 'revision']),
    does: 'acts',
    run: async (room, given) => {
      const { deps, ownerId, origin } = room
      const { id } = await readWorkflow(room, given['id'])
      const done = await publish(deps, ownerId, id, Number(given['revision']))
      if (done === null) throw MOVED_ON
      if ('problems' in done) throw new Refused(['Nothing was published.', ...done.problems])
      const { isOn, revision } = await readWorkflow(room, id)
      return { published: `version ${done.version}`, on: isOn, revision, link: `${origin}/workflows/${id}`, ...(isOn ? {} : { next: 'It is still off. lintel_switch_workflow switches it on.' }) }
    },
  },
  {
    name: 'lintel_restore_version',
    title: 'Bring an older version back, as a draft',
    description: 'Puts a published version into the draft. It runs only after you publish it. With the number of the live version, all unpublished changes are thrown away.',
    input: object({ id: WORKFLOW, revision: REVISION, version: { type: 'integer', description: 'The number, from lintel_get_workflow with also: ["versions"].' } }, ['id', 'revision', 'version']),
    does: 'changes',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const { id, version, revision } = await readWorkflow(room, given['id'])
      if (revision !== given['revision']) throw MOVED_ON
      const wanted = Number(given['version'])
      const done = wanted === version ? await dropDraft(deps, ownerId, id, revision) : await openVersion(deps, ownerId, id, revision, wanted)
      if (!done) throw new Refused(`There is no published version ${wanted}. Nothing was changed.`)
      await audit(deps, ownerId, wanted === version ? 'threw the unpublished changes away' : `opened version ${wanted}`, id, deps.now()).run()
      const now = await readWorkflow(room, id)
      return afterChange(room, id, (now.draft ?? now.live)!, now.revision)
    },
  },
  {
    name: 'lintel_switch_workflow',
    title: 'Switch a workflow on or off',
    description: 'Switches a published workflow on or off. On means that it starts by itself from now on, with everything that it sends and posts. Runs that have already started go on after you switch it off.',
    input: object({ id: WORKFLOW, on: { type: 'boolean', description: 'true for on, false for off.' } }, ['id', 'on']),
    does: 'acts',
    run: async (room, given) => {
      const { deps, ownerId, origin } = room
      const { id, version, name } = await readWorkflow(room, given['id'])
      const on = given['on'] === true
      if (version === 0) throw new Refused('It was never published. Publish it first.')
      try {
        if (!(await switchWorkflow(deps, ownerId, id, on))) throw GONE
      } catch (error) {
        if (error instanceof ShareUsedUp) throw new Refused(error.message)
        if (error instanceof StepError) throw new Refused(`It stays off, because Lintel could not look. ${error.message}`)
        throw error
      }
      return { name, on, link: `${origin}/workflows/${id}` }
    },
  },
  {
    name: 'lintel_run_workflow',
    title: 'Run a workflow now',
    description:
      'Starts the live version once, right now, also if it is switched off. It really does everything in it, such as sending and posting. Waits up to 20 seconds and tells how it went. If you get no answer, look at lintel_list_runs before you try again, so that nothing is done twice.',
    input: object({ id: WORKFLOW, data: { type: 'object', description: 'What to start it with, in the same form as the sample of its trigger. A schedule needs none.' } }, ['id']),
    does: 'acts',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const workflow = await readWorkflow(room, given['id'])
      if (workflow.live === null) throw new Refused('It was never published. Publish it first.')
      const kind = findTrigger(deps.connectors, workflow.live.trigger.connector, workflow.live.trigger.trigger)?.kind
      if (given['data'] === undefined && kind !== 'clock' && kind !== 'manual') throw new Refused('Its steps need the data that normally starts it. Get one item with lintel_preview_trigger, or make one in the form of the sample, and send it under "data".')
      const runId = await runNow(deps, workflow, given['data'])
      if (runId === null) throw GONE
      await audit(deps, ownerId, 'started it by hand', workflow.id, deps.now()).run()
      return follow(room, runId)
    },
  },
  {
    name: 'lintel_control_run',
    title: 'Continue, repeat or stop a run',
    description:
      'What you can do with a run. continue: go on from the step where it failed or stopped. repeat: do the whole run again with the same data, on the version that is live now. stop: end it. go_on_now: end a delay early. skip: in a loop, leave out the round that failed. send_again or it_worked: only if nobody knows whether something arrived, after the person has looked in the other app.',
    input: object({ id: RUN, what: oneOf(['continue', 'repeat', 'stop', 'go_on_now', 'skip', 'send_again', 'it_worked'], 'What to do.') }, ['id', 'what']),
    does: 'acts',
    run: async (room, given) => {
      const what = String(given['what'])
      return controlRun(room, String(given['id']), what.replaceAll('_', '-'), {}, DONE[what]!)
    },
  },
  {
    name: 'lintel_answer_approval',
    title: 'Approve something, or say no',
    description: 'Answers a run that waits for the OK of the person. Show them the text first (lintel_get_run), and use this only with what they answered. After yes, the run goes on, which often means that something is posted. After no, nothing more happens.',
    input: object({ id: RUN, yes: { type: 'boolean', description: 'true: approve it. false: say no.' }, text: text('Only with yes: the text as the person wants it. Leave it out to keep it as it is.', { maxLength: 50_000 }) }, ['id', 'yes']),
    does: 'acts',
    run: async (room, given) => {
      const id = String(given['id'])
      if (given['yes'] !== true) return controlRun(room, id, 'refuse', {}, 'said no to a run')
      const run = await getRun(room.deps, room.ownerId, id)
      if (run === null) throw GONE
      const review = run.hold?.review
      if (!review) throw new Refused('This run does not wait for an OK.')
      return controlRun(room, id, 'approve', { text: given['text'] ?? review.text }, 'approved a run')
    },
  },
  {
    name: 'lintel_decide_waiting',
    title: 'Start or skip waiting items',
    description: 'For a workflow where very many new items came at once, so that Lintel waits instead of doing them all. Starts all of them, or skips all of them for good.',
    input: object({ id: WORKFLOW, start: { type: 'boolean', description: 'true: do them all. false: skip them all.' } }, ['id', 'start']),
    does: 'acts',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const { id } = await readWorkflow(room, given['id'])
      const start = given['start'] === true
      const count = await decideHeld(deps, ownerId, id, start)
      if (count > 0) await audit(deps, ownerId, `${start ? 'started' : 'skipped'} ${count} waiting items`, id, deps.now()).run()
      return { [start ? 'started' : 'skipped']: count }
    },
  },
  {
    name: 'lintel_organize_workflow',
    title: 'Rename a workflow or put it into a folder',
    description: 'Changes the name of a workflow or the folder that it is in. Nothing about what it does changes.',
    input: object({ id: WORKFLOW, name: NAME, folder: text('The name of the folder. It is made if there is none yet. An empty text takes the workflow out of its folder.', { maxLength: 100 }) }, ['id']),
    does: 'changes',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const { id } = await readWorkflow(room, given['id'])
      const name = given['name'] === undefined ? undefined : readName(given['name'])
      if (name === '') throw new Refused('Give the workflow a name.')
      const folder = given['folder'] === undefined ? undefined : readName(given['folder'])
      const folderId = folder === undefined ? undefined : folder === '' ? null : await folderCalled(room, folder)
      await describeWorkflow(deps, ownerId, id, { ...(name === undefined ? {} : { name }), ...(folderId === undefined ? {} : { folderId }) })
      return { done: true }
    },
  },
  {
    name: 'lintel_delete_workflow',
    title: 'Delete a workflow for good',
    description: 'Deletes a workflow with all its versions and its whole history. It can not be brought back. Only for a workflow that is switched off, and only if the person asked for exactly this.',
    input: object({ id: WORKFLOW, name: text('Its exact name, to make sure that it is the right one.', { maxLength: 100 }) }, ['id', 'name']),
    does: 'acts',
    run: async (room, given) => {
      const { deps, ownerId } = room
      const workflow = await readWorkflow(room, given['id'])
      if (workflow.name !== given['name']) throw new Refused(`Nothing was deleted. The workflow with this id is called “${workflow.name}”.`)
      if (workflow.isOn) throw new Refused('Nothing was deleted, because it is switched on. Switch it off first.')
      const gone = await deleteWorkflow(deps, ownerId, workflow.id)
      if (typeof gone === 'object') throw new Refused(['Nothing was deleted.', ...gone.problems])
      if (!gone) throw GONE
      return { deleted: workflow.name }
    },
  },
]

/** For the list of changes. */
const DONE: Record<string, string> = {
  continue: 'let a run continue',
  repeat: 'repeated a run',
  stop: 'stopped a run',
  go_on_now: 'ended a delay early',
  skip: 'skipped a round',
  send_again: 'let a run send again',
  it_worked: 'said that something arrived',
}

async function afterChange({ deps, ownerId, origin }: Room, id: string, definition: WorkflowDefinition, revision: number) {
  const problems = await checkDefinition(deps, ownerId, id, definition)
  return {
    id,
    revision,
    problems,
    next: problems.length > 0 ? 'Put the problems right with lintel_change_workflow. If only the person can do it, give them the link.' : 'Nothing is missing. Test the steps, tell the person what it does, and publish it after their yes.',
    link: `${origin}/workflows/${id}`,
  }
}

/** Changes single boxes and leaves everything else as it is. */
function withBoxes({ trigger, steps }: WorkflowDefinition, changes: JsonObject[]): WorkflowDefinition {
  const all: Record<string, TriggerDefinition | StepDefinition> = Object.fromEntries([['trigger', trigger], ...steps.map((step) => [step.key, step] as const)])
  for (const change of changes) {
    const at = String(change['at'])
    const part = Object.hasOwn(all, at) ? all[at] : undefined
    if (!part) throw new Refused(`Nothing was saved. There is no step “${at}”. There are: ${Object.keys(all).join(', ')}.`)
    const input = Object.entries({ ...part.input, ...((change['input'] ?? {}) as JsonObject) }).filter(([, value]) => value !== null)
    all[at] = { ...part, input: Object.fromEntries(input), ...(change['connection'] === undefined ? {} : { connection: String(change['connection']) }), ...(at === 'trigger' && change['every'] !== undefined ? { every: Number(change['every']) } : {}) }
  }
  return toDefinition(all['trigger'] as unknown as Json, steps.map((step) => all[step.key]) as unknown as Json)
}

async function folderCalled({ deps, ownerId }: Room, name: string): Promise<string> {
  const found = (await listFolders(deps, ownerId)).find((folder) => folder.name.toLowerCase() === name.toLowerCase())
  return found?.id ?? createFolder(deps, ownerId, name)
}

async function controlRun(room: Room, id: string, control: string, body: JsonObject, words: string) {
  const { deps, ownerId } = room
  const workflowId = await deps.db.prepare('SELECT workflow_id FROM runs WHERE id = ? AND owner_id = ?').bind(id, ownerId).first<string>('workflow_id')
  if (workflowId === null) throw GONE
  const done = await controls[control]!(deps, ownerId, id, body)
  if (!done.ok) throw new Refused(done.why)
  await audit(deps, ownerId, words, workflowId, deps.now()).run()
  return follow(room, done.runId)
}

const STILL_BUSY: RunStatus[] = ['waiting', 'running', 'retrying']

/** Waits a little, because most runs are done within a few seconds. */
async function follow({ deps, ownerId, origin }: Room, runId: string) {
  let run: { status: RunStatus; message: string | null } | null = null
  for (let waited = 0; waited < FOLLOW_FOR; waited += ONCE_MORE) {
    run = await deps.db.prepare('SELECT status, message FROM runs WHERE id = ? AND owner_id = ?').bind(runId, ownerId).first()
    if (!run || !STILL_BUSY.includes(run.status)) break
    await scheduler.wait(ONCE_MORE)
  }
  return { run: runId, status: run?.status ?? 'deleted', message: run?.message ?? null, link: `${origin}/history/${runId}`, details: 'lintel_get_run shows what every step did.' }
}

/** Several small changes in a row are one line in the list of changes. */
async function noteOnce({ deps, ownerId }: Room, what: string, workflowId: string): Promise<void> {
  const { db, by, now } = deps
  const words = by === undefined ? what : `${what}, through ${by}`
  const last = await db.prepare('SELECT what, workflow_id FROM audit_log WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT 1').bind(ownerId).first<{ what: string; workflow_id: string | null }>()
  if (last?.what !== words || last.workflow_id !== workflowId) await audit(deps, ownerId, what, workflowId, now()).run()
}
