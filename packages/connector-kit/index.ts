import type { Field, Json, JsonObject, TriggerKind } from '#shared'

/**
 * Why a step failed. The engine decides what to do from this alone:
 * only "temporary" is tried again by itself.
 */
export type ErrorKind = 'temporary' | 'signIn' | 'badData' | 'permanent'

/**
 * Whether the other app received the request.
 * - no:      it certainly did nothing, so sending again is safe
 * - unknown: it may have done the work, so sending again could do it twice
 */
export type Received = 'no' | 'unknown'

export class StepError extends Error {
  readonly kind: ErrorKind
  readonly received: Received
  readonly retryAfterMs: number | undefined

  /** `message` is shown to the person, so write it in plain words. */
  constructor(kind: ErrorKind, message: string, more: { received?: Received; retryAfterMs?: number } = {}) {
    super(message)
    this.kind = kind
    this.received = more.received ?? 'no'
    this.retryAfterMs = more.retryAfterMs
  }
}

export type ActionResult =
  | { do: 'next'; output: Json }
  /** End the run here on purpose, for example when a filter says no. */
  | { do: 'stop'; output: Json; because: string }

export interface ActionContext {
  /**
   * The only way for a connector to reach the internet. It refuses private
   * addresses, follows redirects safely and gives up after a time limit.
   */
  request: (url: string, init?: OutboundInit) => Promise<OutboundResponse>
  /** The same for every try of this step in this run, and never reused. */
  requestKey: string
}

export interface OutboundInit {
  method?: string
  headers?: Record<string, string>
  body?: string
}

export interface OutboundResponse {
  status: number
  headers: Headers
  text: string
  /** True when the answer was too long and the rest was left out. */
  cutShort: boolean
}

export interface Trigger {
  name: string
  description: string
  kind: TriggerKind
  fields: Field[]
  sample: Json
}

export interface Action {
  name: string
  description: string
  fields: Field[]
  /** Example output, for picking data before the step has ever run. */
  sample: Json
  /** Needs no other app, so the next step can follow straight away. */
  local?: boolean
  /**
   * May this exact step be sent twice without harm? Every action has to answer.
   * If the answer is "ask", the engine never repeats a request that the app
   * might already have received. It puts the run on hold and asks.
   */
  repeat: (input: JsonObject) => 'safe' | 'ask'
  /** Problems to show when the workflow is saved, before it ever runs. */
  problems?: (input: JsonObject) => string[]
  /** Removes anything secret from the input before it is written to history. */
  hide?: (input: JsonObject) => JsonObject
  run: (input: JsonObject, context: ActionContext) => Promise<ActionResult>
}

/** Everything Lintel knows about one app. */
export interface Connector {
  key: string
  name: string
  /** A single letter or symbol shown next to the name. */
  icon: string
  version: string
  description: string
  triggers: Record<string, Trigger>
  actions: Record<string, Action>
}

export function defineConnector(connector: Connector): Connector {
  return connector
}

/** Reads a text field that the engine has already filled in. */
export function text(input: JsonObject, key: string): string {
  const value = input[key]
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** Reads the rows of a list field. */
export function rows(input: JsonObject, key: string): JsonObject[] {
  const value = input[key]
  if (!Array.isArray(value)) return []
  return value.filter((row): row is JsonObject => typeof row === 'object' && row !== null && !Array.isArray(row))
}
