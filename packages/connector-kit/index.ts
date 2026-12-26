import type { Field, Json, JsonObject, NeedsConnection } from '#shared'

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

/**
 * The only way for a connector to reach the internet. It refuses private
 * addresses, follows redirects safely and gives up after a time limit. If the
 * step has a connection, the sign-in is added on the way out and removed from
 * the answer on the way in, so a connector never sees it.
 */
export type Request = (url: string, init?: OutboundInit) => Promise<OutboundResponse>

export interface ActionContext {
  request: Request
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

interface AnyTrigger {
  name: string
  description: string
  fields: Field[]
  sample: Json
  connection?: NeedsConnection
  /** Problems to show when the workflow is saved. */
  problems?: (input: JsonObject) => string[]
}

/** Runs at set times. */
export interface ScheduleTrigger extends AnyTrigger {
  kind: 'clock'
  /** The first moment after `after`. */
  next: (input: JsonObject, after: number) => number
  data: (input: JsonObject, at: number) => Json
}

/** Asks the app for its newest items every few minutes. */
export interface CheckTrigger extends AnyTrigger {
  kind: 'check'
  /** Returns the items oldest first. The engine finds out which ones are new. */
  look: (input: JsonObject, request: Request) => Promise<Item[]>
}

export interface Item {
  /** Unique and stable, normally the ID. For "changed" items: the ID and the time of the change. */
  key: string
  data: Json
}

export type Trigger = (AnyTrigger & { kind: 'manual' | 'webhook' }) | ScheduleTrigger | CheckTrigger

/** One way to sign in to an app. */
export interface SignIn {
  name: string
  description: string
  /** Boxes with the type "secret" are encrypted and never shown again. */
  fields: Field[]
  problems?: (values: JsonObject) => string[]
  /** The only web sites this sign-in is ever sent to. */
  sites: (values: JsonObject) => string[]
  /** Adds the sign-in to a request. Called only for the sites above, and only over https. */
  attach: (values: JsonObject, to: { url: URL; headers: Headers }) => void
  /**
   * A small call that proves the sign-in works, and throws if it does not.
   * Returns false when there is nothing to test it with.
   */
  test: (values: JsonObject, request: Request) => Promise<boolean>
  /** For a sign-in that expires: gets a fresh one. */
  renew?: (values: JsonObject, request: Request) => Promise<Fresh>
  /** For apps where you approve on the app's own page (OAuth 2). */
  approval?: {
    /** Boxes that can change without approving again. */
    keeps?: string[]
    address: (values: JsonObject, with_: { redirect: string; state: string; challenge: string }) => string
    finish: (values: JsonObject, with_: { redirect: string; code: string; verifier: string }, request: Request) => Promise<Fresh>
  }
}

/** What an app gave after signing in or renewing. */
export interface Fresh {
  /** Encrypted, and offered as values from then on. */
  secrets: Record<string, string>
  /** How long it works. Null if the app did not say, or if it does not expire. */
  lastsSeconds: number | null
}

export interface Action {
  name: string
  description: string
  connection?: NeedsConnection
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
  /** The ways to sign in, if this app needs an account. */
  signIns?: Record<string, SignIn>
  triggers: Record<string, Trigger>
  actions: Record<string, Action>
}

export { oauth2, type OAuthSettings } from './oauth2.ts'
export { answerToError, readAnswer } from './answers.ts'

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
