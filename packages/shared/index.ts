import { inReach, isInLoop, type Branch, type Holds, type Inside, type Placed } from './structure.ts'

export * from './structure.ts'

/** Anything that can be saved and shown in history. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

export type RunStatus =
  | 'waiting'
  | 'running'
  | 'delayed'
  | 'success'
  | 'filtered'
  | 'error'
  | 'retrying'
  | 'on hold'
  | 'stopped'

export type StepStatus = 'running' | 'delayed' | 'success' | 'filtered' | 'error' | 'retrying' | 'on hold'

/** One step of a workflow, as saved in a version. */
export interface StepDefinition {
  /** Never changes, so data from this step keeps working when steps move. */
  key: string
  /** The branch or loop that this step is in. Missing on the main line. */
  inside?: Inside
  connector: string
  action: string
  /** The account to use, for steps that need or allow one. */
  connection?: string
  input: JsonObject
}

export interface TriggerDefinition {
  connector: string
  trigger: string
  connection?: string
  /** For a timed check: how many minutes between two looks. */
  every?: number
  input: JsonObject
}

/** Everything a version freezes: the trigger and its steps. In a draft, parts of it can still be empty. */
export interface WorkflowDefinition {
  trigger: TriggerDefinition
  steps: StepDefinition[]
}

/** The choices for a timed check, in minutes. */
export const EVERY = [5, 15, 30, 60, 360, 1440]
export const USUAL_EVERY = 15

export type FieldType =
  | 'text'
  | 'longText'
  | 'url'
  | 'number'
  | 'yesNo'
  | 'dropdown'
  | 'json'
  | 'list'
  /** A time of day, such as 09:00. */
  | 'time'
  /** A name such as Asia/Kolkata. */
  | 'timeZone'
  /** Encrypted when saved, and never shown again. Only for connections. */
  | 'secret'
  /** Pictures from an earlier step, or their web addresses. */
  | 'pictures'
  /** One of your own workflows that can be used as a step. */
  | 'workflow'
  /** One box for each thing that the chosen workflow is given. */
  | 'handOver'
  /** Never shown. It tells rows of a list apart, whatever their order or name. */
  | 'id'

/** One box to fill in. The screens draw themselves from this. */
export interface Field {
  key: string
  label: string
  type: FieldType
  required?: boolean
  /** The box has to be filled in, but in a run the data in it may turn out to be empty. A single space counts as filled in. */
  mayTurnOutEmpty?: boolean
  /** Words alone make no sense here, only inserted data. */
  needsData?: true
  help?: string
  placeholder?: string
  default?: Json
  options?: Choice[]
  /** For a dropdown: the choices are read from the account while you look at it. */
  live?: true
  /** Shown only when another field has one of these values. */
  showIf?: { field: string; is: string[] }
  /** Takes only typed words, because later steps or people refer to exactly this. */
  typed?: true
  /** For a list: the boxes in each row. */
  fields?: Field[]
  /** For a list: what one row is called, such as "rule". */
  one?: string
}

export interface Choice {
  value: string
  label: string
  /** What kind of thing it is, if a list has several, such as "LinkedIn" for a page there. */
  group?: string
}

export interface Picture {
  url: string
  /** What the picture shows, in words, for people who can not see it. */
  alt: string
}

/** What a person looks at before a run may go on. */
export interface Review {
  text: string
  pictures: Picture[]
  /** The address of a video that belongs to it. */
  video?: string
  /** The most characters the text may have. */
  most: number | null
}

/** What a waiting run goes on with, after the person tapped. */
export interface Approved {
  approved: true
  text: string
  pictures: Picture[]
  video: string
  /** True when the person changed the text. */
  changed: boolean
}

/** How much was used today of something that Cloudflare gives for free. */
export interface FreeUse {
  used: number
  free: number
  /** When counting starts anew. */
  resetsAt: number
}

/** For a step that gives one piece of data for each row of a list, under a name that you typed there. */
export interface Gives {
  /** The keys of the list, and of the boxes with the name and with an example. */
  list: string
  name: string
  example?: string
}

/** For the action that asks you: its boxes for what it shows you. What you approve comes out under the same names. */
export interface Asks {
  text: string
  pictures: string
  video: string
  /** The box with the most characters. */
  most: string
}

/** What the screens may know about a connector. Never any code or secrets. */
/** What people look for an app for: networks, messages, places for lists and notes, or the web in general. */
export type AppKind = 'social' | 'messages' | 'lists' | 'web'
export interface AppFacts {
  kind: AppKind
  cost: string
  approval: string
  limits: string
}

/** Something that may go wrong on the page of another app. */
export interface Trouble {
  /** What the person sees there. */
  sees: string
  helps: string
}

export interface ConnectorInfo {
  key: string
  name: string
  icon: string
  description: string
  triggers: { key: string; name: string; description: string; kind: TriggerKind; connection: NeedsConnection | null; fields: Field[]; sample: Json; gives: Gives | null }[]
  actions: { key: string; name: string; description: string; connection: NeedsConnection | null; fields: Field[]; sample: Json; gives: Gives | null; holds: Holds | null; asks: Asks | null }[]
  signIns: { key: string; name: string; description: string; fields: Field[]; how: string[]; trouble: Trouble[]; needsApproval: boolean }[]
  /** For an app outside of Lintel. */
  facts: AppFacts | null
}

export type TriggerKind = 'manual' | 'webhook' | 'clock' | 'check' | 'call'
/** The others wait for you or for another workflow, so there is nothing to switch on or off. */
export const startsByItself = (kind: TriggerKind | undefined): boolean => kind !== 'manual' && kind !== 'call'
export type NeedsConnection = 'required' | 'optional'

export type ConnectionState = 'ready' | 'needs approval' | 'needs reconnecting'

export interface ConnectionInfo {
  id: string
  name: string
  connector: string
  signIn: string
  state: ConnectionState
  /** Why it needs you, in plain words. If it is ready: what was still missing when it was last tested. */
  problem: string | null
  /** True when a test call proved that the app accepts it. */
  proven: boolean
  /** When you have to approve it again, because the app offers no other way. Null if Lintel renews it by itself, or if it does not end. */
  endsAt: number | null
  /** The boxes that are not secret. */
  details: JsonObject
  /** Names of the workflows that use it now. */
  usedBy: string[]
}

/**
 * Why a run is on hold: nobody knows if a post arrived, too many items came at
 * once, an account needs you, it waits for your tap, or your monthly limit is
 * reached.
 */
export type Hold = 'unclear' | 'many' | 'connection' | 'decision' | 'limit'

/** What a workflow is waiting for, and how its last look went. */
export interface TriggerStatus {
  nextAt: number | null
  checkedAt: number | null
  /** How many items were in the list at the last look. */
  found: number | null
  problem: string | null
  /** Runs that wait because too many items came at once. */
  held: number
}

/** The answer to "what would this trigger do?", without starting anything. */
export type TriggerPreview = { kind: 'times'; times: number[]; timeZone: string } | { kind: 'items'; count: number; items: Json[] }

/** Something that does not go on until the person does something. */
export interface Attention {
  /** What it is about. The same as long as it is still the same thing. */
  key: string
  title: string
  detail: string
  href: string
}

/** What a person chose for all of their workflows. */
export interface Settings {
  /** How long finished runs are kept. */
  keepDays: number
  /** The browser needs it to take messages from this Lintel, and from nobody else. */
  pushKey: string
  /** Where alerts go. */
  devices: DeviceInfo[]
  /** The account that also sends them as an email to yourself. */
  mail: string | null
  mailChoices: Choice[]
}

/** Something that you changed, or a sign-in. */
export interface LogEntry {
  id: number
  /** Such as "switched on". */
  what: string
  /** The name of the workflow it was done to. */
  workflow: string | null
  createdAt: number
}

/** Whether somebody is signed in, and who. */
export interface SessionInfo {
  signInCode: 'ready' | 'missing' | 'too short'
  signedIn: boolean
  /** Null if nobody is signed in. The owner is the one whose Cloudflare account this is. */
  person: { name: string; isOwner: boolean } | null
}

/** Somebody who was invited, as the owner sees them. */
export interface PersonInfo {
  id: string
  name: string
  joinedAt: number
  seenAt: number | null
  pausedAt: number | null
  /** The most actions in a month. */
  allowance: number
  /** Actions in this month. */
  used: number
  switchedOn: number
}

/** A link that nobody has used yet. */
export interface InvitationInfo {
  id: string
  name: string
  /** True if this person is here already, and gets a new sign-in code. */
  isBack: boolean
  endsAt: number
}

export interface People {
  people: PersonInfo[]
  invitations: InvitationInfo[]
  /** How many people there can be at most, with the open invitations. */
  most: number
  share: { actions: number; switchedOn: number }
}

/** An app outside of Lintel that may work in it for you, such as Claude or Codex. */
export interface HelperInfo {
  id: string
  name: string
  /** False if it may only look. */
  mayChange: boolean
  createdAt: number
  usedAt: number | null
}

/** An app that asks to be let in. */
export interface HelperWish {
  name: string
  /** The web site that it comes from. Empty if only the program itself says who it is. */
  site: string
  /** It is a program on the computer in front of you, so anybody could call themselves that. */
  isLocal: boolean
}

export interface DeviceInfo {
  /** A fingerprint of its address, so a browser can find itself in the list. */
  id: string
  name: string
  createdAt: number
}

/** What was used, and what is free. */
export interface Usage {
  /** Such as 2026-12. */
  month: string
  /** Successful actions in other apps in this month. */
  used: number
  /** What holds: the smaller one of your own limit and your part. */
  limit: number | null
  /** For somebody who was invited: the most that the owner gives them. */
  allowance: number | null
  /** The most used first. Without a name: workflows that were deleted. */
  workflows: { id: string | null; name: string | null; actions: number }[]
  /** The last months in which something was done, oldest first. */
  months: { month: string; actions: number }[]
  ai: FreeUse
  queue: FreeUse
  /** Bytes in the database. Only the owner can do something about it. */
  room: { used: number; all: number } | null
}

export interface WorkflowSummary {
  id: string
  name: string
  folderId: string | null
  /** It has a star. */
  isFavorite: boolean
  isOn: boolean
  /** False until it was published for the first time. */
  published: boolean
  /** There are changes that are not published yet. */
  hasDraft: boolean
  trigger: { connector: string; trigger: string }
  /** The connector of each step, in order. */
  steps: string[]
  nextAt: number | null
  lastRun: { id: string; status: RunStatus; createdAt: number } | null
}

export interface WorkflowDetail {
  id: string
  name: string
  folderId: string | null
  isOn: boolean
  /** The version that runs. 0 if it was never published. */
  version: number
  /** What runs now. */
  live: WorkflowDefinition | null
  /** What you are working on, if it differs from what runs. */
  draft: WorkflowDefinition | null
  /** Has to be sent back with every change, so that two tabs notice each other. */
  revision: number
  /** What is missing before the draft can be published. */
  problems: Flaw[]
  /** Why Lintel switched it off by itself, until you have dealt with it. */
  switchedOff: string | null
  described: Described | null
  webhookUrl: string
  status: TriggerStatus
}

/** Something to put right before a workflow can be published. */
export interface Flaw {
  /** The key of the step, "trigger" for what starts it, or null for the workflow as a whole. */
  at: string | null
  text: string
  /** The step works by itself. Something is missing around it, so it can be tested already. */
  isAround?: boolean
}

/** What became of a description in your own words. It stays with the draft until you hide it or publish. */
export interface Described {
  wish: string
  /** What Lintel can not do. */
  leftOut: string[]
  notes: Note[]
}

/** Something to look at in a draft that was made from a description. */
export interface Note {
  /** The key of the step, "trigger" for what starts it, or null for all of it. */
  at: string | null
  text: string
}

export interface VersionInfo {
  version: number
  createdAt: number
  trigger: { connector: string; trigger: string }
  steps: string[]
}

export interface Folder {
  id: string
  name: string
}

/** Data to pick from while editing. */
export interface Example {
  data: Json
  /** Real data from a test, from the last run or from the clock, typed by you on purpose, or only made up by the connector. */
  from: 'test' | 'run' | 'clock' | 'typed' | 'made up'
  at: number | null
  /** For a loop: what the steps in it get in the first round. */
  round?: Example
}

export interface Examples {
  /** By step, with "trigger" for what starts the workflow. */
  found: Record<string, Example>
  /** Lintel keeps the next data that arrives at the secret address as an example. */
  listening: boolean
}

/** How the test of one step went. */
export type StepTest =
  /** Nothing has happened yet. It would really do this, so it needs a yes. */
  | { result: 'asks'; really: string }
  | { result: 'worked'; input: Json; output: Json; notes: string[]; then: Then | null }
  | { result: 'stops'; input: Json; output: Json; notes: string[]; because: string }
  | { result: 'failed'; input: Json; notes: string[]; message: string; /** Nobody knows whether it arrived. */ unclear: boolean }

/** What a real run would do after this step, if it does not simply go on. */
export type Then =
  | { does: 'wait for you' }
  | { does: 'wait'; until: number }
  | { does: 'go into'; branch: string }
  | { does: 'repeat'; items: Json[]; leftOut: number }
  /** A test never changes what is remembered. */
  | { does: 'remember' }

export interface RunSummary {
  id: string
  workflowId: string
  workflowName: string
  status: RunStatus
  message: string | null
  createdAt: number
  finishedAt: number | null
}

export interface RunStepDetail {
  key: string
  /** The how-manieth step of the workflow it is, as the editor counts them. */
  number: number
  inside: Inside | null
  connector: string
  action: string
  /** "not needed" means: it is in a branch that this run did not take. */
  status: StepStatus | 'not reached' | 'not needed' | 'stopped'
  attempts: number
  input: Json
  output: Json
  notes: string[]
  error: string | null
  startedAt: number | null
  finishedAt: number | null
  /** For a step that holds branches: all of them, and the one that this run took. */
  branches: (Branch & { taken: boolean })[] | null
  /** For a step that holds a loop. What happened in a round is loaded when you open it. */
  rounds: RoundInfo[] | null
  /** For a step that uses another workflow: the run that it started. */
  called: { runId: string; workflowName: string } | null
}

/** One round of a loop. */
export interface RoundInfo {
  /** Its name for loading it, such as step3:2. */
  round: string
  number: number
  /** The item, in a few words. */
  about: string
  status: StepStatus | 'not reached' | 'stopped'
}

export interface RunDetail extends RunSummary {
  version: number
  liveVersion: number
  /** When it goes on by itself. Null while it waits for you or for another run. */
  wakeAt: number | null
  replayOf: string | null
  /** The run that uses this one as a step. */
  calledBy: { runId: string; workflowName: string } | null
  /** The round that it is in, or where it stopped. Empty outside of loops. */
  round: string
  hold: { why: Hold; connection: { id: string; name: string } | null; review: Review | null } | null
  triggerData: Json
  /** Everything outside of loops. */
  steps: RunStepDetail[]
}

/** One of your workflows that another one can use as a step. */
export interface CallableWorkflow {
  id: string
  name: string
  /** What it is given, with an example of each. */
  given: { name: string; example: string }[]
}

/** Something that a workflow remembers from one run to the next. */
export interface Remembered {
  name: string
  value: Json
  updatedAt: number
}

/** Follows a path such as trigger.body.items[0].name */
export function lookUp(data: Json, path: string): Json | undefined {
  let value: Json | undefined = data
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').map((p) => p.trim())) {
    if (value === null || typeof value !== 'object') return undefined
    if (Array.isArray(value)) value = /^\d+$/.test(part) ? value[Number(part)] : undefined
    else value = Object.hasOwn(value, part) ? value[part] : undefined
  }
  return value
}

/** Some boxes only appear after a certain choice in another box. */
export function isShown(field: Field, list: Field[], values: JsonObject): boolean {
  if (!field.showIf) return true
  const other = list.find((f) => f.key === field.showIf!.field)
  if (!other || !isShown(other, list, values)) return false
  return field.showIf.is.includes(String(values[other.key] ?? other.default ?? ''))
}

/** The values that new boxes start with. */
export function startValues(fields: Field[], timeZone: string): JsonObject {
  const values: JsonObject = {}
  for (const field of fields) {
    if (field.default !== undefined) values[field.key] = field.default
    else if (field.type === 'id') values[field.key] = crypto.randomUUID().slice(0, 8)
    else if (field.type === 'timeZone') values[field.key] = timeZone
    else if (field.type === 'list' && field.required) values[field.key] = [startValues(field.fields ?? [], timeZone)]
  }
  return values
}

/** What a step would give, before it ever ran. */
export function sampleOf({ sample, gives }: { sample: Json; gives?: Gives | null | undefined }, input: JsonObject): Json {
  const list = gives && input[gives.list]
  if (!Array.isArray(list)) return sample
  const named = list.flatMap((row): [string, Json][] => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return []
    const name = String(row[gives!.name] ?? '').trim()
    return name === '' ? [] : [[name, gives!.example === undefined ? 'Not known before the next test' : row[gives!.example] || NO_EXAMPLE]]
  })
  return Object.fromEntries(named)
}

const NO_EXAMPLE = 'No example yet'

/** For a start whose examples you type yourself, next to the names. Null for all others. */
export function typedExample(start: { sample: Json; gives?: Gives | null | undefined }, input: JsonObject): Example | null {
  if (start.gives?.example === undefined) return null
  const data = sampleOf(start, input) as JsonObject
  return { data, from: Object.values(data).includes(NO_EXAMPLE) ? 'made up' : 'typed', at: null }
}

/** The examples that count at a place in a workflow. In a loop, that is what the first round gets. */
export function examplesAt(steps: Placed[], inside: Inside | undefined, before: string | null, found: Record<string, Example>): Record<string, Example> {
  const here: Record<string, Example> = {}
  for (const key of ['trigger', ...inReach(steps, inside, before)]) {
    const example = found[key]
    if (!example) continue
    here[key] = (isInLoop(steps, inside, key) && example.round) || example
  }
  return here
}
