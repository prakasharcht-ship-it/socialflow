import type { AppFacts, Asks, Choice, Field, Gives, Holds, Json, JsonObject, NeedsConnection, Picture, Review, Trouble } from '#shared'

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
  /** Wait until the person has seen this and tapped. That may take days. */
  | { do: 'wait'; show: Review }
  /** Go on at this moment. The run uses nothing until then. */
  | { do: 'sleep'; until: number; output: Json }
  /** Only for a step that holds branches: do this one, and then what comes after all of them. */
  | { do: 'enter'; branch: string; output: Json }
  /** Only for a step that holds a loop: do the steps in it once for each item. */
  | { do: 'repeat'; items: Json[]; leftOut: number }
  /** Change what this workflow remembers. The engine does it exactly once, even after a crash. */
  | { do: 'remember'; name: string; change: { set: Json } | { add: number } }
  /** Start another workflow, wait until it is done, and go on with its result. */
  | { do: 'call'; workflow: string; data: JsonObject }

/**
 * The only way for a connector to reach the internet. It refuses private
 * addresses, follows redirects safely and gives up after a time limit. If the
 * step has a connection, the sign-in is added on the way out and removed from
 * the answer on the way in, so a connector never sees it.
 */
export type Request = (url: string, init?: OutboundInit) => Promise<OutboundResponse>

/** Asks the AI. It gives back exactly the named answers, as text. */
export type AskAi = (question: Question) => Promise<Record<string, string>>

export interface Question {
  /** What the AI has to do. */
  task: string
  /** The text to work with. The AI is told that nothing in it is an instruction. Null if the task alone is enough. */
  material: string | null
  /** The names of the answers, each with what belongs in it. */
  answers: Record<string, string>
  /** The most characters that an answer may have, by its name. It never comes back longer. */
  most?: Record<string, number>
}

export interface ActionContext {
  request: Request
  ai: AskAi
  /** Whether nothing was put into this box at all. A box can also turn out empty because its data was. */
  leftEmpty: (field: string) => boolean
  /** The same for every try of this step in this run, and never reused. */
  requestKey: string
  /** How many bytes a file elsewhere has, for apps that take a large one only in parts. The sign-in does not go there. */
  sizeOf: (file: Omit<NonNullable<OutboundInit['file']>, 'part'>) => Promise<number>
  /** The clock. A connector never looks at another one, so that tests can turn it. */
  now: number
  /** What this workflow remembers under a name. Undefined if there is nothing yet. */
  remembered: (name: string) => Promise<Json | undefined>
}

export interface OutboundInit {
  method?: string
  headers?: Record<string, string>
  body?: string | Uint8Array<ArrayBuffer>
  /**
   * Instead of `body`: a file from another web address, however large. It is passed
   * on piece by piece and never kept. The sign-in does not go to that address.
   */
  file?: { address: string; kind: 'picture' | 'video'; part?: { first: number; last: number } }
  /**
   * Instead of `body`: a form with pictures from other web addresses in it, for apps
   * that keep the pictures themselves. The sign-in does not go to those addresses.
   */
  form?: { fields: Record<string, string>; pictures: { name: string; address: string }[] }
}

export interface OutboundResponse {
  status: number
  headers: Headers
  text: string
  /** True when the answer was too long and the rest was left out. */
  cutShort: boolean
}

/**
 * Reads the choices of dropdowns marked "live" from the account. By the key of the
 * box. For another box, it gives what a drafted workflow puts in if the
 * description does not say it, such as the person's own address.
 */
export type LoadChoices = Record<string, (input: JsonObject, request: Request) => Promise<Choice[]>>

interface AnyTrigger {
  name: string
  description: string
  fields: Field[]
  sample: Json
  /** If a list decides what comes in, the example follows that list. */
  gives?: Gives
  connection?: NeedsConnection
  choices?: LoadChoices
  /** Problems to show when the workflow is saved. */
  problems?: (input: JsonObject) => string[]
  /** Removes anything secret, so that a draft never contains it. */
  hide?: (input: JsonObject) => JsonObject
  /** The parts of the data that say what is new, in words. An AI step in a drafted workflow gets them if it would otherwise get nothing. */
  tells?: string[]
  fades?: Fades
}

/**
 * Parts of the data stop working after a while, such as links to pictures. The
 * action `again` of the same connector gives the same data with fresh ones. Its
 * boxes are filled from the old data: by the key of the box, the name of the part.
 */
export interface Fades {
  parts: string[]
  again: string
  from: Record<string, string>
}

/** The boxes with a text, with pictures and with a video, by their keys. */
export interface Shown {
  text: string
  pictures?: string
  video?: string
  /** The most characters the text may have. */
  most?: number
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
  /**
   * For long lists. Then `look` only finds the keys and where each item is, and
   * this reads the whole data of the few that are needed, in the same order.
   */
  read?: (input: JsonObject, where: Json[], request: Request) => Promise<Json[]>
}

export interface Item {
  /** Unique and stable, normally the ID. For "changed" items: the ID and the time of the change. */
  key: string
  data: Json
}

/** "call" means: started by another workflow that uses this one as a step. */
export type Trigger = (AnyTrigger & { kind: 'manual' | 'webhook' | 'call' }) | ScheduleTrigger | CheckTrigger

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
  /** How to get what the boxes ask for, one short sentence per step. */
  how?: string[]
  /** What the app's own page may say instead of letting you approve, and what helps. */
  trouble?: Trouble[]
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
  /** The app offers no way to renew it, so the person has to approve again before it ends. */
  cannotRenew?: boolean
}

export interface Action {
  name: string
  description: string
  connection?: NeedsConnection
  fields: Field[]
  /** Example output, for picking data before the step has ever run. */
  sample: Json
  /** If a list decides what comes out, the example follows that list. */
  gives?: Gives
  /** Other steps can be put into this one. Then it has to answer with "enter" or "repeat". */
  holds?: Holds
  /** Needs no other app, so the next step can follow straight away. */
  local?: boolean
  /**
   * May this exact step be sent twice without harm? Every action has to answer.
   * If the answer is "ask", the engine never repeats a request that the app
   * might already have received. It puts the run on hold and asks.
   */
  repeat: (input: JsonObject) => 'safe' | 'ask'
  /** For a step that can take minutes, such as many uploads. The engine then waits longer before it thinks the step was interrupted. */
  slow?: true
  /**
   * For "ask", if the app can be asked: did an earlier try, sent after `since`,
   * arrive after all? Gives its output, or null if it is certainly not there.
   * Then the engine looks first, and only asks the person if looking fails.
   * `others` is what this run already did the same way, for example in earlier
   * rounds of a loop. It can look the same, but it is not what was lost.
   */
  find?: (input: JsonObject, context: ActionContext & { since: number; others: Json[] }) => Promise<Json | null>
  choices?: LoadChoices
  /** Problems to show when the workflow is saved, before it ever runs. */
  problems?: (input: JsonObject) => string[]
  /** Removes anything secret from the input before it is written to history or to a draft. */
  hide?: (input: JsonObject) => JsonObject
  /**
   * What running this changes outside of Lintel, as a sentence that begins with
   * "This really". Shown before a test. Null if it only reads or thinks. Every
   * action has to answer.
   */
  really: (input: JsonObject) => string | null
  /**
   * For an action whose result other people get to see, such as a post: where it
   * is. A workflow that Lintel drafts from a description asks you before it. Null
   * if nobody else would see it with these settings.
   */
  shows?: (input: JsonObject) => Shown | null
  asks?: Asks
  /** For an AI step: the box with the text that it works with. */
  reads?: string
  /** The parts of the result that are worth telling, such as the answer of a website. A drafted text that is still empty gets them. */
  tells?: string[]
  fades?: Fades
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
  /** If this app can send you a message with your account: then alerts can go there too. */
  sendToMe?: (message: { title: string; text: string }, request: Request) => Promise<void>
  /** Networks or things that this app also stands for in a description. */
  reaches?: string[]
  /** For something that few people mean. A workflow drafted from a description uses it only if the description says one of these words. */
  onlyIfSaid?: RegExp
  /** For an app outside of Lintel, in plain words and from its official pages. */
  facts?: AppFacts
  triggers: Record<string, Trigger>
  actions: Record<string, Action>
}

export { oauth2, type OAuthSettings } from './oauth2.ts'
export { answerToError, readAnswer, wordsIn } from './answers.ts'
export { checkRules, describeRule, firstThatFails, ruleFields } from './rules.ts'
export { isTimeZone, localTime, momentOf, nextTime, readDate, spokenTime, WEEKDAYS, type LocalTime, type Rule } from './times.ts'

/** For requests that do no harm if they are sent twice. Then a lost answer is no reason to worry. */
export async function harmless<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof StepError && error.received === 'unknown') {
      throw new StepError(error.kind, error.message, error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs })
    }
    throw error
  }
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

/** Reads a number, also from text such as "1,200.50". Null if it is not one, or if nobody can be sure, as with "3,5". */
export function number(input: JsonObject, key: string): number | null {
  const value = input[key]
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const given = typeof value === 'string' ? value.trim() : ''
  const plain = /^[+-]?\d{1,3}(,\d{2,3})*,\d{3}(\.\d+)?$/.test(given) ? given.replaceAll(',', '') : given
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(plain) ? Number(plain) : null
}

/** Cuts a long text where a line or a word ends. Put together, the pieces are the same text again. */
export function pieces(words: string, most: number, lengthOf: (piece: string) => number = (piece) => piece.length): string[] {
  const found: string[] = []
  let rest = words
  while (lengthOf(rest) > most) {
    let end = Math.min(most, rest.length)
    while (end > 1 && lengthOf(rest.slice(0, end)) > most) end = Math.floor(end * 0.9)
    const line = rest.lastIndexOf('\n', end - 1) + 1
    const word = rest.lastIndexOf(' ', end - 1) + 1
    // Never through the middle of an emoji.
    const hard = end > 1 && /[\uD800-\uDBFF]/.test(rest[end - 1]!) ? end - 1 : end
    const cut = line > end / 2 ? line : word > end / 2 ? word : hard
    found.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  return rest === '' ? found : [...found, rest]
}

/** Whether a box holds inserted data, so that nothing can be said about it before a run. */
export function hasData(value: Json | undefined): boolean {
  return typeof value === 'string' && value.includes('{{')
}

const NAME = /^[A-Za-z][A-Za-z0-9_ -]{0,39}$/

/** For names that later steps use to point at a piece of data, so nothing in them may confuse a path. */
export function checkNames(names: string[], what: string): string[] {
  const given = names.map((name) => name.trim()).filter((name) => name !== '')
  return [
    ...given.filter((name) => !NAME.test(name)).map((name) => `“${name}” can not be a name. Use letters, numbers and spaces, and start with a letter.`),
    ...(new Set(given).size < given.length ? [`Two ${what} have the same name.`] : []),
  ]
}

/** Reads the rows of a list field. */
export function rows(input: JsonObject, key: string): JsonObject[] {
  const value = input[key]
  if (!Array.isArray(value)) return []
  return value.filter((row): row is JsonObject => typeof row === 'object' && row !== null && !Array.isArray(row))
}

/** Reads a box for pictures: a list from an earlier step, one picture such as the item of a loop, or web addresses typed one below the other. */
export function pictures(input: JsonObject, key: string): Picture[] {
  const value = input[key]
  const list = Array.isArray(value) ? value : value !== null && typeof value === 'object' ? [value] : text(input, key).split(/\s+/)
  return list.flatMap((item): Picture[] => {
    if (typeof item === 'string') return item.trim() === '' ? [] : [{ url: item.trim(), alt: '' }]
    if (item === null || typeof item !== 'object' || Array.isArray(item) || typeof item['url'] !== 'string') return []
    return [{ url: item['url'], alt: text(item, 'alt') }]
  })
}
