import { connectors } from '#connectors'
import { loadChoices, previewTrigger, readExamples } from '#engine'
import type { Field, Json, JsonObject, RunStepDetail, TriggerDefinition, WorkflowDetail } from '#shared'
import { listAttention, watchClock } from '../../attention.ts'
import { checkAccounts, listConnections } from '../../connections.ts'
import { listFolders } from '../../folders.ts'
import { getRound, getRun, listRuns } from '../../history.ts'
import { readUsage } from '../../settings.ts'
import { listRemembered } from '../../storage.ts'
import { checkTrigger, getWorkflow, listVersions, listWorkflows, readTrigger } from '../../workflows.ts'
import { checkTrigger as checkNames, TRIGGER } from './definition.ts'
import { GUIDE } from './guide.ts'
import { FROM_OUTSIDE, GONE, inShort, object, oneOf, Refused, RUN, text, time, WORKFLOW, type Room, type Tool } from './kit.ts'

const STATUSES = ['waiting', 'running', 'delayed', 'success', 'filtered', 'error', 'retrying', 'on hold', 'stopped']

export async function readWorkflow({ deps, ownerId }: Room, id: unknown): Promise<WorkflowDetail> {
  const workflow = await getWorkflow(deps, ownerId, String(id), '')
  if (workflow === null) throw GONE
  return workflow
}

export const LOOKING: Tool[] = [
  {
    name: 'lintel_read_guide',
    title: 'Read how workflows are built',
    description: 'Explains how a workflow in Lintel is written: its shape, how data gets from one step to the next, branches, loops and the way from a draft to a running workflow. Read it once before you build or change one.',
    input: object({}),
    does: 'looks',
    run: async () => GUIDE,
  },
  {
    name: 'lintel_list_apps',
    title: 'See which apps Lintel knows',
    description:
      'Without arguments: every app of Lintel in short, with its triggers and actions. With "connectors": everything about those apps, with the exact boxes to fill in, their choices and a sample of the data that they give. Look the boxes up before you use a part.',
    input: object({ connectors: { type: 'array', description: 'Keys of the apps, such as ["rss", "buffer"].', maxItems: 8, items: text('The key of an app.') } }),
    does: 'looks',
    run: async (_, given) => {
      const wanted = given['connectors'] as string[] | undefined
      if (!wanted || wanted.length === 0) return connectors.map(inBrief)
      const unknown = wanted.filter((key) => !connectors.some((c) => c.key === key))
      if (unknown.length > 0) throw new Refused(`There is no app ${unknown.map((key) => `“${key}”`).join(', ')}. There are: ${connectors.map((c) => c.key).join(', ')}.`)
      return connectors.filter((c) => wanted.includes(c.key)).map(inFull)
    },
  },
  {
    name: 'lintel_list_connections',
    title: 'See your connected accounts',
    description: 'The accounts of other apps that are connected to Lintel, with the id that a step needs under "connection". Never contains passwords or keys. Only the person can connect a new account, at the link in the answer.',
    input: object({}),
    does: 'looks',
    run: async ({ deps, ownerId, origin }) => ({
      connections: (await listConnections(deps, ownerId)).map(({ id, name, connector, state, problem, usedBy }) => ({ id, name, connector, state, problem, used_by: usedBy })),
      connect_a_new_one: `${origin}/connections`,
    }),
  },
  {
    name: 'lintel_list_choices',
    title: 'See the choices from an account',
    description: 'The choices of a box that is marked "live", read from the account at this moment, such as the channels in Buffer or the sheets of a spreadsheet. Put the "value" into the box.',
    input: object(
      {
        connector: text('Such as buffer.'),
        trigger: text('The key of the trigger with this box. Leave it out for an action.'),
        action: text('The key of the action with this box. Leave it out for a trigger.'),
        field: text('The key of the box, such as channel.'),
        connection: text('The id of the account.'),
        input: { type: 'object', description: 'Other boxes that are already filled in. The sheets, for example, depend on the spreadsheet.' },
      },
      ['connector', 'field', 'connection'],
    ),
    does: 'looks',
    run: async ({ deps, ownerId }, given) => {
      const word = (key: string) => String(given[key] ?? '')
      const kind = given['trigger'] === undefined ? 'action' : 'trigger'
      const choices = await loadChoices(deps, ownerId, { connector: word('connector'), kind, part: word(kind), field: word('field'), connection: word('connection'), input: (given['input'] ?? {}) as JsonObject })
      if (choices === null) throw new Refused('This part has no live box with this key. Look it up with lintel_list_apps.')
      return { choices, note: FROM_OUTSIDE }
    },
  },
  {
    name: 'lintel_list_workflows',
    title: 'See your workflows',
    description: 'All workflows in Lintel with their id, whether they are on, which apps they use, when they look or start next, and how the last run went.',
    input: object({}),
    does: 'looks',
    run: async ({ deps, ownerId, origin }) => {
      const folders = await listFolders(deps, ownerId)
      return (await listWorkflows(deps, ownerId)).map((w) => ({
        id: w.id,
        name: w.name,
        folder: folders.find((folder) => folder.id === w.folderId)?.name ?? null,
        on: w.isOn,
        published: w.published,
        unpublished_changes: w.hasDraft,
        starts_with: `${w.trigger.connector}.${w.trigger.trigger}`,
        steps: w.steps,
        next_at: time(w.nextAt),
        last_run: w.lastRun && { id: w.lastRun.id, status: w.lastRun.status, at: time(w.lastRun.createdAt) },
        link: `${origin}/workflows/${w.id}`,
      }))
    },
  },
  {
    name: 'lintel_get_workflow',
    title: 'Look at one workflow',
    description:
      'One workflow with its trigger, all steps and what is in their boxes, what is still missing, and the revision that every change needs. If there are unpublished changes, it shows those. "also" adds the version that runs, the list of older versions, example data of each step, or what the workflow remembers.',
    input: object({ id: WORKFLOW, also: { type: 'array', description: 'What else to show.', items: oneOf(['live', 'versions', 'examples', 'storage'], 'What else to show.') } }, ['id']),
    does: 'looks',
    run: async (room, given) => {
      const { deps, ownerId, origin } = room
      const workflow = await readWorkflow(room, given['id'])
      const also = (given['also'] ?? []) as string[]
      const { live, draft, status } = workflow
      const definition = (draft ?? live)!
      return {
        id: workflow.id,
        name: workflow.name,
        on: workflow.isOn,
        revision: workflow.revision,
        shows: draft === null ? `version ${workflow.version}, which is live` : workflow.version === 0 ? 'a draft that was never published' : `unpublished changes. Version ${workflow.version} is live`,
        ...definition,
        problems: workflow.problems,
        switched_off_because: workflow.switchedOff,
        start: { next_at: time(status.nextAt), looked_at: time(status.checkedAt), items_seen: status.found, problem: status.problem, waiting_because_many: status.held },
        ...(definition.trigger.connector === 'webhook' ? { web_address: 'It is secret, so only the person can see it, at the link.' } : {}),
        link: `${origin}/workflows/${workflow.id}`,
        ...(also.includes('live') ? { live } : {}),
        ...(also.includes('versions') ? { versions: (await listVersions(deps, ownerId, workflow.id)).map((v) => ({ version: v.version, published_at: time(v.createdAt), steps: v.steps })) } : {}),
        ...(also.includes('examples') ? { examples: inShort((await readExamples(deps, workflow.id, definition)).found), note: FROM_OUTSIDE } : {}),
        ...(also.includes('storage') ? { storage: inShort(await listRemembered(deps, ownerId, workflow.id)) } : {}),
      }
    },
  },
  {
    name: 'lintel_preview_trigger',
    title: 'See what would start a workflow',
    description: 'Shows what a trigger finds right now, without starting anything: the newest items of a timed check, or the next times of a schedule. Give the id of a workflow, or a trigger that you want to try.',
    input: object({ id: WORKFLOW, trigger: TRIGGER }),
    does: 'looks',
    run: async (room, given) => {
      const { deps, ownerId } = room
      if (given['id'] === undefined && given['trigger'] === undefined) throw new Refused('Give the id of a workflow, or a trigger.')
      let trigger: TriggerDefinition
      if (given['trigger'] === undefined) {
        const { draft, live } = await readWorkflow(room, given['id'])
        trigger = (draft ?? live)!.trigger
      } else {
        const wrong = checkNames(given['trigger'] as unknown as TriggerDefinition)
        if (wrong.length > 0) throw new Refused(wrong)
        trigger = readTrigger(given['trigger'])
      }
      const problems = [...checkTrigger(trigger), ...(await checkAccounts(deps, ownerId, { trigger, steps: [] }))]
      if (problems.length > 0) throw new Refused(problems.map((problem) => problem.text))
      const preview = await previewTrigger(deps, ownerId, trigger)
      if (preview === null) return { nothing_to_look_at: 'This kind of trigger waits for something, so there is nothing to see before it happens.' }
      if (preview.kind === 'times') return { next_times: preview.times.map(time), time_zone: preview.timeZone }
      return { found: preview.count, newest: inShort(preview.items), note: FROM_OUTSIDE }
    },
  },
  {
    name: 'lintel_list_runs',
    title: 'See the history',
    description: 'What the workflows did, the newest first, 30 at a time. Can be narrowed down to one workflow, one status, or runs with certain words in their data.',
    input: object({
      workflow: WORKFLOW,
      status: oneOf(STATUSES, 'Only runs with this status. "filtered" means that a filter ended it on purpose, "on hold" that it waits for the person.'),
      words: text('Only runs with these words in their data or messages.', { maxLength: 100 }),
      before: text('For the next page: "next_page" from the last answer.', { maxLength: 100 }),
    }),
    does: 'looks',
    run: async ({ deps, ownerId, origin }, given) => {
      const word = (key: string) => given[key] as string | undefined
      const { runs, more } = await listRuns(deps, ownerId, { workflowId: word('workflow'), status: word('status'), words: word('words'), before: word('before') })
      const last = runs.at(-1)
      return {
        runs: runs.map((run) => ({ id: run.id, workflow: run.workflowName, workflow_id: run.workflowId, status: run.status, message: run.message, started_at: time(run.createdAt), finished_at: time(run.finishedAt) })),
        next_page: more && last ? `${last.createdAt}_${last.id}` : null,
        link: `${origin}/history`,
      }
    },
  },
  {
    name: 'lintel_get_run',
    title: 'Look at one run',
    description: 'One run with what started it, and for each step what went in, what came out and what went wrong. If it waits for the person, it says why. The rounds of a loop are listed with a name; give it as "round" to see the steps of that round.',
    input: object({ id: RUN, round: text('The name of a round, such as step3:2.', { maxLength: 100 }) }, ['id']),
    does: 'looks',
    run: async ({ deps, ownerId, origin }, given) => {
      const id = String(given['id'])
      if (given['round'] !== undefined) {
        const steps = await getRound(deps, ownerId, id, String(given['round']))
        if (steps === null) throw GONE
        return { steps: inShort(steps.map(describeStep)), note: FROM_OUTSIDE }
      }
      const run = await getRun(deps, ownerId, id)
      if (run === null) throw GONE
      return {
        id: run.id,
        workflow: run.workflowName,
        workflow_id: run.workflowId,
        version: run.version,
        status: run.status,
        message: run.message,
        started_at: time(run.createdAt),
        finished_at: time(run.finishedAt),
        goes_on_at: time(run.wakeAt),
        ...(run.hold ? { waits_for_the_person: { why: WHY[run.hold.why], connection: run.hold.connection, to_approve: inShort(run.hold.review) } } : {}),
        ...(run.round === '' ? {} : { in_round: run.round }),
        ...inShort({ started_with: run.triggerData, steps: run.steps.map(describeStep) }) as JsonObject,
        note: FROM_OUTSIDE,
        link: `${origin}/history/${run.id}`,
      }
    },
  },
  {
    name: 'lintel_get_status',
    title: 'See whether everything is well',
    description: 'What waits for the person or does not work at the moment, such as texts to approve, accounts to connect again or workflows that were switched off. Also how much of the free amounts is used.',
    input: object({}),
    does: 'looks',
    run: async ({ deps, ownerId, origin }) => {
      const usage = await readUsage(deps, ownerId)
      return {
        needs_attention: [...(await watchClock(deps, ownerId)), ...(await listAttention(deps, ownerId))].map(({ title, detail, href }) => ({ title, detail, link: origin + href })),
        this_month: { actions: usage.used, limit: usage.limit },
        today: { ai: { used: Math.round(usage.ai.used), free: usage.ai.free }, steps: { used: usage.queue.used, free: usage.queue.free } },
      }
    },
  },
]

const WHY = {
  unclear: 'Nobody knows whether the last request arrived. The person has to look in the other app. Then answer with lintel_control_run: send_again or it_worked.',
  many: 'Very many items came at once. Answer with lintel_decide_waiting.',
  connection: 'An account has to be connected again by the person.',
  decision: 'It waits for a yes or a no. Answer with lintel_answer_approval, but only with what the person said.',
  limit: 'The monthly limit is reached.',
}

function describeStep(step: RunStepDetail): JsonObject {
  return {
    step: step.key,
    does: `${step.connector}.${step.action}`,
    status: step.status,
    ...(step.attempts > 1 ? { attempts: step.attempts } : {}),
    input: step.input,
    output: step.output,
    ...(step.error === null ? {} : { error: step.error }),
    ...(step.notes.length === 0 ? {} : { notes: step.notes }),
    ...(step.branches ? { branch_taken: step.branches.find((branch) => branch.taken)?.name ?? null } : {}),
    ...(step.rounds ? { rounds: step.rounds.map(({ round, about, status }) => ({ round, about, status })) } : {}),
    ...(step.called ? { started_run: step.called.runId } : {}),
  }
}

type App = (typeof connectors)[number]

function inBrief({ key, name, description, triggers, actions, signIns }: App) {
  const list = (parts: Record<string, { name: string; description: string }>) => Object.fromEntries(Object.entries(parts).map(([k, part]) => [k, part.name]))
  return { connector: key, name, about: description, needs_account: signIns !== undefined, triggers: list(triggers), actions: list(actions) }
}

function inFull({ key, name, description, facts, triggers, actions }: App) {
  return {
    connector: key,
    name,
    about: description,
    ...(facts ? { facts } : {}),
    triggers: Object.entries(triggers).map(([k, t]) => ({ trigger: k, name: t.name, about: t.description, kind: t.kind, connection: t.connection ?? 'not needed', fields: t.fields.map(describeBox), sample: t.sample, ...(t.gives ? { gives: t.gives } : {}) })),
    actions: Object.entries(actions).map(([k, a]) => ({
      action: k,
      name: a.name,
      about: a.description,
      connection: a.connection ?? 'not needed',
      fields: a.fields.map(describeBox),
      sample: a.sample,
      ...(a.gives ? { gives: a.gives } : {}),
      ...(a.holds ? { holds_other_steps: true } : {}),
    })),
  }
}

/** Only what is needed to fill it in. */
function describeBox({ key, label, type, required, help, default: usual, options, live, showIf, typed, fields }: Field): JsonObject {
  return Object.fromEntries(
    Object.entries({
      key,
      label,
      type,
      required,
      help,
      default: usual,
      options: options && Object.fromEntries(options.map(({ value, label: words }) => [value, words])),
      live,
      only_if: showIf && { [showIf.field]: showIf.is },
      only_plain_words: typed,
      fields: fields?.map(describeBox),
    }).filter((entry): entry is [string, Json] => entry[1] !== undefined),
  )
}
