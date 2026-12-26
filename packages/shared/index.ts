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
  input: JsonObject
}

/** Everything a version freezes: the trigger and its steps. */
export interface WorkflowDefinition {
  trigger: { connector: string; trigger: string; input: JsonObject }
  steps: StepDefinition[]
}

export type FieldType = 'text' | 'longText' | 'url' | 'number' | 'yesNo' | 'dropdown' | 'json' | 'list'

/** One box to fill in. The screens draw themselves from this. */
export interface Field {
  key: string
  label: string
  type: FieldType
  required?: boolean
  help?: string
  placeholder?: string
  default?: Json
  options?: { value: string; label: string }[]
  /** Shown only when another field has one of these values. */
  showIf?: { field: string; is: string[] }
  /** For a list: the boxes in each row. */
  fields?: Field[]
}

/** What the screens may know about a connector. Never any code or secrets. */
export interface ConnectorInfo {
  key: string
  name: string
  icon: string
  description: string
  triggers: { key: string; name: string; description: string; kind: TriggerKind; fields: Field[]; sample: Json }[]
  actions: { key: string; name: string; description: string; fields: Field[]; sample: Json }[]
}

export type TriggerKind = 'manual' | 'webhook'

export interface WorkflowSummary {
  id: string
  name: string
  isOn: boolean
  trigger: { connector: string; trigger: string }
  steps: number
  lastRun: { id: string; status: RunStatus; createdAt: number } | null
}

export interface WorkflowDetail {
  id: string
  name: string
  isOn: boolean
  version: number
  definition: WorkflowDefinition
  webhookUrl: string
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
  status: StepStatus | 'not reached'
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
  triggerData: Json
  steps: RunStepDetail[]
}

/** Some boxes only appear after a certain choice in another box. */
export function isShown(field: Field, list: Field[], values: JsonObject): boolean {
  if (!field.showIf) return true
  const other = list.find((f) => f.key === field.showIf!.field)
  if (!other || !isShown(other, list, values)) return false
  return field.showIf.is.includes(String(values[other.key] ?? other.default ?? ''))
}
