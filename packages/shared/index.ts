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

export type StepStatus = 'running' | 'success' | 'filtered' | 'error' | 'retrying' | 'on hold'

/** One step of a workflow, as saved in a version. */
export interface StepDefinition {
  /** Never changes, so data from this step keeps working when steps move. */
  key: string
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

/** Everything a version freezes: the trigger and its steps. */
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

/** One box to fill in. The screens draw themselves from this. */
export interface Field {
  key: string
  label: string
  type: FieldType
  required?: boolean
  help?: string
  placeholder?: string
  default?: Json
  options?: Choice[]
  /** For a dropdown: the choices are read from the account while you look at it. */
  live?: true
  /** Shown only when another field has one of these values. */
  showIf?: { field: string; is: string[] }
  /** For a list: the boxes in each row. */
  fields?: Field[]
}

export interface Choice {
  value: string
  label: string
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
  /** The most characters the text may have. */
  most: number | null
}

/** What a waiting run goes on with, after the person tapped. */
export interface Approved {
  approved: true
  text: string
  pictures: Picture[]
  /** True when the person changed the text. */
  changed: boolean
}

/** How much of the free AI was used today. */
export interface AiUse {
  used: number
  free: number
  /** When counting starts anew. */
  resetsAt: number
}

/** What the screens may know about a connector. Never any code or secrets. */
export interface ConnectorInfo {
  key: string
  name: string
  icon: string
  description: string
  triggers: { key: string; name: string; description: string; kind: TriggerKind; connection: NeedsConnection | null; fields: Field[]; sample: Json }[]
  actions: { key: string; name: string; description: string; connection: NeedsConnection | null; fields: Field[]; sample: Json }[]
  signIns: { key: string; name: string; description: string; fields: Field[]; how: string[]; needsApproval: boolean }[]
}

export type TriggerKind = 'manual' | 'webhook' | 'clock' | 'check'
export type NeedsConnection = 'required' | 'optional'

export type ConnectionState = 'ready' | 'needs approval' | 'needs reconnecting'

export interface ConnectionInfo {
  id: string
  name: string
  connector: string
  signIn: string
  state: ConnectionState
  /** Why it needs you, in plain words. */
  problem: string | null
  /** True when a test call proved that the app accepts it. */
  proven: boolean
  /** The boxes that are not secret. */
  details: JsonObject
  /** Names of the workflows that use it now. */
  usedBy: string[]
}

/**
 * Why a run is on hold: nobody knows if a post arrived, too many items came at
 * once, an account needs you, or it waits for your tap.
 */
export type Hold = 'unclear' | 'many' | 'connection' | 'decision'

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
  title: string
  detail: string
  href: string
}

export interface WorkflowSummary {
  id: string
  name: string
  isOn: boolean
  trigger: { connector: string; trigger: string }
  steps: number
  nextAt: number | null
  lastRun: { id: string; status: RunStatus; createdAt: number } | null
}

export interface WorkflowDetail {
  id: string
  name: string
  isOn: boolean
  version: number
  definition: WorkflowDefinition
  webhookUrl: string
  status: TriggerStatus
}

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
  position: number
  key: string
  connector: string
  action: string
  status: StepStatus | 'not reached' | 'stopped'
  attempts: number
  input: Json
  output: Json
  notes: string[]
  error: string | null
  startedAt: number | null
  finishedAt: number | null
}

export interface RunDetail extends RunSummary {
  version: number
  liveVersion: number
  wakeAt: number | null
  replayOf: string | null
  hold: { why: Hold; connection: { id: string; name: string } | null; review: Review | null } | null
  triggerData: Json
  steps: RunStepDetail[]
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
