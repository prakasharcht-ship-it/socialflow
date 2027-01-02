import { StepError, type Fresh, type OutboundInit, type OutboundResponse, type Request, type SignIn } from '#connector-kit'
import type { ConnectionState, JsonObject } from '#shared'
import { findSignIn } from './find.ts'
import { checkAddress, request } from './outbound.ts'
import { wakeSome, type EngineDeps } from './start.ts'
import { persist } from './work.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** A sign-in that ends within this time is renewed before it is used. */
const ENDS_SOON = 5 * MINUTE
/** Longer than renewing can take. After this someone else may try. */
const RENEW_LOCK = 90_000
const SHORTEST_SECRET = 5
const HIDDEN = '(hidden)'
/** Some apps have their key inside the web address. Shorter parts of an address are only names. */
const SHORTEST_IN_ADDRESS = 20

/** Nothing goes on with this account until the person does something. */
export class ConnectionProblem extends StepError {
  readonly connectionId: string
  constructor(connectionId: string, message: string) {
    super('signIn', message)
    this.connectionId = connectionId
  }
}

export interface OpenConnection {
  request: Request
  /** Called after the app refused the sign-in. Marks it as broken, unless a test shows that it still works. */
  refused: (why: string) => Promise<ConnectionProblem | null>
}

export interface ConnectionRow {
  id: string
  owner_id: string
  name: string
  connector: string
  sign_in: string
  details: string
  secrets: string
  state: ConnectionState
  problem: string | null
  expires_at: number | null
}

const COLUMNS = 'id, owner_id, name, connector, sign_in, details, secrets, state, problem, expires_at'

export function readConnection(deps: EngineDeps, ownerId: string, id: string): Promise<ConnectionRow | null> {
  return deps.db.prepare(`SELECT ${COLUMNS} FROM connections WHERE id = ? AND owner_id = ?`).bind(id, ownerId).first<ConnectionRow>()
}

/** Opens an account for a step or a check. Renews it first if it is about to end. */
export async function openConnection(deps: EngineDeps, ownerId: string, id: string): Promise<OpenConnection> {
  const row = await readConnection(deps, ownerId, id)
  if (row === null) throw new StepError('permanent', 'The connection chosen here was deleted. Choose another one in the workflow.')
  if (row.state !== 'ready') throw new ConnectionProblem(id, needsYou(row))
  return useConnection(deps, row)
}

/** Uses an account outside of a run, and marks it as broken if the app does not accept it any more. */
export async function withAccount<T>(deps: EngineDeps, ownerId: string, id: string, use: (request: Request) => Promise<T>): Promise<T> {
  const account = await openConnection(deps, ownerId, id)
  try {
    return await use(account.request)
  } catch (error) {
    if (error instanceof StepError && error.kind === 'signIn' && !(error instanceof ConnectionProblem)) throw (await account.refused(error.message)) ?? error
    throw error
  }
}

export async function useConnection(deps: EngineDeps, first: ConnectionRow): Promise<OpenConnection> {
  const signIn = findSignIn(deps.connectors, first.connector, first.sign_in)
  if (!signIn) throw new StepError('permanent', `Lintel no longer knows how to sign in to “${first.connector}”.`)

  const ownHost = await readOwnHost(deps.db)
  let row = first
  let values = await unlock(deps, row)
  if (row.expires_at !== null && row.expires_at - ENDS_SOON <= deps.now()) {
    try {
      ;({ row, values } = await renew(deps, row, signIn, ownHost))
    } catch (error) {
      // The app can not renew it right now, but it still works for a few minutes.
      const worksForNow = error instanceof StepError && error.kind === 'temporary' && row.expires_at! - 30_000 > deps.now()
      if (!worksForNow) throw error
    }
  }

  const send: Request = async (url, init) => {
    const sendOnce = () => signedRequest(deps, ownHost, row.name, signIn, values, url, init)
    const response = await sendOnce()
    // The app ended the sign-in early. A refused request was not handled, so it
    // can be sent again with a fresh sign-in.
    if (response.status !== 401 || !signIn.renew) return response
    try {
      ;({ row, values } = await renew(deps, row, signIn, ownHost, { markBroken: false }))
    } catch {
      return response
    }
    return sendOnce()
  }

  return {
    request: send,
    refused: async (why) => {
      const works = await signIn.test(values, (url, init) => signedRequest(deps, ownHost, row.name, signIn, values, url, init)).catch(() => false)
      if (works) return null
      await markBroken(deps, row, why)
      return new ConnectionProblem(row.id, needsYou({ name: row.name, problem: why }))
    },
  }
}

/** Sends a request with the sign-in, and only to the sites the sign-in belongs to. */
export async function signedRequest(
  deps: EngineDeps,
  ownHost: string | null,
  name: string,
  signIn: SignIn,
  values: JsonObject,
  address: string,
  init?: OutboundInit,
): Promise<OutboundResponse> {
  const sites = signIn.sites(values).map((site) => site.toLowerCase())
  const mayHaveIt = (url: URL) => url.protocol === 'https:' && sites.includes(url.host)
  const url = checkAddress(address, ownHost)
  if (!sites.includes(url.host)) {
    throw new StepError('badData', `The connection “${name}” belongs to ${sites.join(' and ')}. Lintel never sends its keys to another site such as ${url.host}.`)
  }
  if (url.protocol !== 'https:') {
    throw new StepError('badData', 'With a connection the web address has to start with https://, so nobody can read the key on the way.')
  }

  const hide = makeHider(signIn, values)
  try {
    const sign = (to: URL, headers: Headers) => {
      if (mayHaveIt(to)) signIn.attach(values, { url: to, headers })
      else if (hide(to.href) !== to.href) {
        throw new StepError('permanent', `${url.host} wants to send your key on to ${to.host}. Lintel stopped that.`)
      }
    }
    const response = await request({ fetch: deps.fetch, ownHost, sign }, address, init)
    // Some apps repeat the key in their answer. It must not end up in history.
    return { ...response, text: hide(response.text) }
  } catch (error) {
    if (error instanceof StepError) throw new StepError(error.kind, hide(error.message), { received: error.received, ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }) })
    throw new Error(hide(String(error)))
  }
}

/** For a request without any sign-in. */
export async function openRequest(deps: EngineDeps): Promise<Request> {
  const ownHost = await readOwnHost(deps.db)
  return (url, init) => request({ fetch: deps.fetch, ownHost }, url, init)
}

/** For the request that carries a password or client secret to get a token. */
export function secretRequest(deps: EngineDeps, ownHost: string | null): Request {
  return (url, init) => request({ fetch: deps.fetch, ownHost, staysOnSite: true }, url, init)
}

/** Removes every secret, also in the forms it can take inside a request. */
export function makeHider(signIn: SignIn, values: JsonObject): (text: string) => string {
  const open = new Set(signIn.fields.filter((field) => field.type !== 'secret').map((field) => field.key))
  const secrets = Object.entries(values).flatMap(([key, value]) => (!open.has(key) && typeof value === 'string' && value.length >= SHORTEST_SECRET ? [value] : []))

  // What the sign-in really adds to a request, such as a name and password together.
  const url = new URL('https://x.invalid/')
  const headers = new Headers()
  try {
    signIn.attach(values, { url, headers })
  } catch {
    // Then there is nothing more to hide.
  }
  for (const value of [...headers.values(), ...url.searchParams.values()]) secrets.push(value, ...value.split(' ').slice(1))
  secrets.push(...url.pathname.split('/').filter((part) => part.length >= SHORTEST_IN_ADDRESS))

  const forms = secrets.flatMap((secret) => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)])
  const unique = [...new Set(forms)].filter((form) => form.length >= SHORTEST_SECRET).sort((a, b) => b.length - a.length)
  return (text) => unique.reduce((result, form) => (result.includes(form) ? result.replaceAll(form, HIDDEN) : result), text)
}

async function unlock(deps: EngineDeps, row: ConnectionRow): Promise<JsonObject> {
  const values = await readValues(deps, row)
  if (values !== null) return values
  const why = 'Lintel can not read this sign-in any more. That happens when the sign-in code was changed in Cloudflare. Enter it again.'
  await markBroken(deps, row, why)
  throw new ConnectionProblem(row.id, needsYou({ name: row.name, problem: why }))
}

/** All boxes, also the secret ones. Null if they were locked with another sign-in code. */
export async function readValues(deps: EngineDeps, row: Pick<ConnectionRow, 'id' | 'details' | 'secrets'>): Promise<JsonObject | null> {
  try {
    return { ...(JSON.parse(row.details) as JsonObject), ...(await deps.vault.open(row.id, row.secrets)) }
  } catch {
    return null
  }
}

interface Renewed {
  row: ConnectionRow
  values: JsonObject
}

/** Gets a fresh sign-in. Only one at a time, because many renewal keys work only once. */
async function renew(deps: EngineDeps, row: ConnectionRow, signIn: SignIn, ownHost: string | null, { markBroken: mark = true } = {}): Promise<Renewed> {
  const { db } = deps
  const values = await unlock(deps, row)
  if (!signIn.renew) {
    const why = 'The time that the app gave for it is over. Approve it again.'
    if (mark) await markBroken(deps, row, why)
    throw new ConnectionProblem(row.id, needsYou({ name: row.name, problem: why }))
  }

  const mine = await db
    .prepare('UPDATE connections SET renewing_until = ?1 WHERE id = ?2 AND secrets = ?3 AND (renewing_until IS NULL OR renewing_until <= ?4) RETURNING id')
    .bind(deps.now() + RENEW_LOCK, row.id, row.secrets, deps.now())
    .first()
  if (mine === null) return waitForOther(deps, row)

  let fresh: Fresh
  try {
    fresh = await signIn.renew(values, secretRequest(deps, ownHost))
  } catch (thrown) {
    await db.prepare('UPDATE connections SET renewing_until = NULL WHERE id = ? AND secrets = ?').bind(row.id, row.secrets).run()
    const error = thrown instanceof StepError ? thrown : new StepError('temporary', 'Something inside Lintel broke while renewing the sign-in.')
    const why = makeHider(signIn, values)(error.message)
    if (error.kind === 'temporary') {
      // The step itself was not sent yet, so it is always safe to do it later.
      throw new StepError('temporary', `The sign-in of “${row.name}” could not be renewed. ${why}`, error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs })
    }
    if (mark) await markBroken(deps, row, why)
    throw new ConnectionProblem(row.id, needsYou({ name: row.name, problem: why }))
  }

  const next = { ...values, ...fresh.secrets }
  const saved = await sealed(deps, row.id, signIn, next)
  const times = lifetime(deps.now(), fresh)
  // The old renewal key may be used up now. Try hard to keep the new one.
  await persist(() =>
    db
      .prepare('UPDATE connections SET secrets = ?, expires_at = ?, renew_at = ?, renewing_until = NULL WHERE id = ? AND secrets = ?')
      .bind(saved.secrets, times.expiresAt, times.renewAt, row.id, row.secrets)
      .run(),
  )
  return { row: { ...row, secrets: saved.secrets, expires_at: times.expiresAt }, values: next }
}

async function waitForOther(deps: EngineDeps, before: ConnectionRow): Promise<Renewed> {
  for (let i = 0; i < 40; i++) {
    const row = await readConnection(deps, before.owner_id, before.id)
    if (row === null || row.state !== 'ready') throw new ConnectionProblem(before.id, needsYou(row ?? before))
    if (row.secrets !== before.secrets) return { row, values: await unlock(deps, row) }
    await scheduler.wait(500)
  }
  throw new StepError('temporary', `The sign-in of “${before.name}” is being renewed. That takes longer than usual.`)
}

/** Splits the boxes into what may be shown and what is locked. */
export async function sealed(deps: EngineDeps, id: string, signIn: SignIn, values: JsonObject): Promise<{ details: string; secrets: string }> {
  const open: JsonObject = {}
  const secret: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    const field = signIn.fields.find((f) => f.key === key)
    // Anything that is not a known open box, such as a token, counts as secret.
    if (field && field.type !== 'secret') open[key] = value
    else secret[key] = value
  }
  return { details: JSON.stringify(open), secrets: await deps.vault.seal(id, secret) }
}

/**
 * A sign-in of hours is renewed when it is needed. One of days or weeks is
 * renewed every week even if nothing uses it, so it never runs out. If the app
 * offers no way to renew it, both times are the same: until then it works, and
 * then the person has to approve again.
 */
export function lifetime(now: number, fresh?: Fresh): { expiresAt: number | null; renewAt: number | null } {
  if (!fresh?.lastsSeconds) return { expiresAt: null, renewAt: null }
  const lasts = fresh.lastsSeconds * 1000
  const expiresAt = now + lasts
  return { expiresAt, renewAt: lasts <= DAY ? null : fresh.cannotRenew ? expiresAt : now + Math.min(lasts / 2, 7 * DAY) }
}

/** For the minute tick. Renews what lasts long, before it ends. */
export async function renewDue(deps: EngineDeps): Promise<void> {
  const { results } = await deps.db
    .prepare(`SELECT ${COLUMNS} FROM connections WHERE renew_at <= ? AND state = 'ready' ORDER BY renew_at LIMIT 2`)
    .bind(deps.now())
    .all<ConnectionRow>()
  for (const row of results) {
    const signIn = findSignIn(deps.connectors, row.connector, row.sign_in)
    if (!signIn) continue
    try {
      await renew(deps, row, signIn, await readOwnHost(deps.db))
    } catch (error) {
      if (error instanceof ConnectionProblem) continue
      // Weeks are left, so an hour more does not matter.
      await deps.db.prepare('UPDATE connections SET renew_at = ? WHERE id = ? AND secrets = ?').bind(deps.now() + 60 * MINUTE, row.id, row.secrets).run()
    }
  }
}

/** Does nothing if the person has entered something new in the meantime. */
async function markBroken(deps: EngineDeps, row: ConnectionRow, why: string): Promise<void> {
  await deps.db
    .prepare(`UPDATE connections SET state = 'needs reconnecting', problem = ?, proven = 0, renew_at = NULL, renewing_until = NULL WHERE id = ? AND secrets = ? AND state = 'ready'`)
    .bind(why, row.id, row.secrets)
    .run()
}

function needsYou({ name, problem }: { name: string; problem: string | null }): string {
  return `The connection “${name}” needs you. ${problem ?? 'It is not finished yet.'}`
}

/** The account works again, so everything that waited for it goes on. */
export async function connectionWorksAgain(deps: EngineDeps, connectionId: string): Promise<void> {
  const { db } = deps
  const waiting = `SELECT id FROM runs WHERE hold_connection = ? AND status = 'on hold'`
  const [, released] = await db.batch<{ workflow_id: string }>([
    db.prepare(`UPDATE run_steps SET status = 'retrying' WHERE status = 'on hold' AND run_id IN (${waiting})`).bind(connectionId),
    db
      .prepare(
        `UPDATE runs SET status = 'waiting', hold = NULL, hold_connection = NULL, message = NULL, tries = 0, crashes = 0, blocked = 1, wake_at = ?
         WHERE id IN (${waiting}) RETURNING workflow_id`,
      )
      .bind(deps.now() + 15 * MINUTE, connectionId),
    // Timed checks with this account look right away instead of at the next turn.
    db
      .prepare(
        `UPDATE trigger_state SET next_at = ?1, problem = NULL, needs_you = 0 WHERE every IS NOT NULL AND next_at IS NOT NULL AND workflow_id IN (
           SELECT w.id FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
           WHERE json_extract(v.definition, '$.trigger.connection') = ?2)`,
      )
      .bind(deps.now(), connectionId),
  ])
  for (const workflowId of new Set(released!.results.map((run) => run.workflow_id))) await wakeSome(deps, workflowId)
}

export async function readOwnHost(db: D1Database): Promise<string | null> {
  return (await db.prepare(`SELECT value FROM settings WHERE key = 'host'`).first<string>('value')) ?? null
}
