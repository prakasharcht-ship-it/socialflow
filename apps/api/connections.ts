import { StepError, type Fresh, type SignIn } from '#connector-kit'
import { connectors } from '#connectors'
import {
  checkAddress,
  checkSaved,
  connectionWorksAgain,
  findAction,
  findSignIn,
  findTrigger,
  lifetime,
  readConnection,
  readOwnHost,
  readValues,
  sealed,
  secretRequest,
  signedRequest,
  useConnection,
  type ConnectionRow,
  type EngineDeps,
} from '#engine'
import { isShown, type ConnectionInfo, type ConnectionState, type Flaw, type JsonObject, type NeedsConnection, type WorkflowDefinition } from '#shared'
import { audit } from './audit.ts'
import { newToken } from './token.ts'

const APPROVAL_TIME = 15 * 60_000

export type Saved = { id: string; state: ConnectionState } | { problems: string[] }

/** Where the app sends you back after you approved. Has to be registered in the app. */
export function returnAddress(origin: string): string {
  return `${origin}/connect/back`
}

export async function listConnections({ db }: EngineDeps, ownerId: string): Promise<ConnectionInfo[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.name, c.connector, c.sign_in, c.state, c.problem, c.proven, c.details, CASE WHEN c.renew_at = c.expires_at THEN c.expires_at END AS ends_at,
         (SELECT json_group_array(w.name) FROM workflows w JOIN workflow_versions v ON v.workflow_id = w.id AND v.version = w.live_version
          WHERE w.owner_id = c.owner_id AND instr(v.definition, c.id) > 0) AS used_by
       FROM connections c WHERE c.owner_id = ? ORDER BY c.created_at`,
    )
    .bind(ownerId)
    .all<{ id: string; name: string; connector: string; sign_in: string; state: ConnectionState; problem: string | null; proven: number; details: string; ends_at: number | null; used_by: string }>()
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    connector: row.connector,
    signIn: row.sign_in,
    state: row.state,
    problem: row.problem,
    proven: row.proven === 1,
    endsAt: row.ends_at,
    details: JSON.parse(row.details) as JsonObject,
    usedBy: JSON.parse(row.used_by) as string[],
  }))
}

export async function createConnection(deps: EngineDeps, ownerId: string, body: Record<string, unknown> | null): Promise<Saved> {
  const connector = String(body?.['connector'])
  const way = String(body?.['signIn'])
  const signIn = findSignIn(connectors, connector, way)
  if (!signIn) return { problems: ['Choose how to sign in.'] }
  const values = onlyKnown(signIn, body?.['values'])
  const name = readName(body)
  const problems = check(signIn, name, values)
  if (problems.length > 0) return { problems }

  const id = crypto.randomUUID()
  const tried = await tryOut(deps, name, signIn, values)
  if ('problems' in tried) return tried
  const { details, secrets } = await sealed(deps, id, signIn, tried.values)
  const at = deps.now()
  await deps.db.batch([
    deps.db
      .prepare(
        `INSERT INTO connections (id, owner_id, name, connector, sign_in, details, secrets, state, problem, proven, expires_at, renew_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .bind(id, ownerId, name, connector, way, details, secrets, tried.state, tried.proven ? 1 : 0, tried.expiresAt, tried.renewAt, at, at),
    audit(deps, ownerId, `added the connection “${name}”`, null, at),
  ])
  return { id, state: tried.state }
}

/** A secret box that is left empty keeps what was saved before. */
export async function changeConnection(deps: EngineDeps, ownerId: string, id: string, body: Record<string, unknown> | null): Promise<Saved | null> {
  const row = await readConnection(deps, ownerId, id)
  const signIn = row && findSignIn(connectors, row.connector, row.sign_in)
  if (!row || !signIn) return null

  const name = readName(body)
  const before = await readValues(deps, row)
  const given = onlyKnown(signIn, body?.['values'])
  const values: JsonObject = { ...given }
  for (const field of signIn.fields) {
    const kept = before?.[field.key]
    if (field.type === 'secret' && isEmpty(given[field.key]) && kept !== undefined) values[field.key] = kept
  }
  const problems = check(signIn, name, values)
  if (problems.length > 0) return { problems }

  const changed = signIn.fields.map((field) => field.key).filter((key) => JSON.stringify(values[key] ?? null) !== JSON.stringify(before?.[key] ?? null))
  const works = before !== null && row.state === 'ready'
  if (works && changed.length === 0) {
    await deps.db.prepare('UPDATE connections SET name = ?, updated_at = ? WHERE id = ?').bind(name, deps.now(), id).run()
    return { id, state: row.state }
  }
  if (works && signIn.approval && changed.every((key) => signIn.approval!.keeps?.includes(key))) {
    return keepApproval(deps, row, signIn, { ...before, ...values }, name)
  }
  const tried = await tryOut(deps, name, signIn, values)
  if ('problems' in tried) return tried
  await store(deps, row, signIn, tried, name)
  return { id, state: tried.state }
}

async function keepApproval(deps: EngineDeps, row: ConnectionRow, signIn: SignIn, values: JsonObject, name: string): Promise<Saved> {
  try {
    const { proven } = await prove(deps, name, signIn, values)
    const { details, secrets } = await sealed(deps, row.id, signIn, values)
    // If the sign-in was renewed at this very moment, the new keys must win.
    const saved = await deps.db
      .prepare('UPDATE connections SET name = ?, details = ?, secrets = ?, problem = NULL, proven = ?, updated_at = ? WHERE id = ? AND secrets = ? RETURNING id')
      .bind(name, details, secrets, proven ? 1 : 0, deps.now(), row.id, row.secrets)
      .first()
    return saved ? { id: row.id, state: 'ready' } : { problems: ['Lintel was renewing this sign-in at the same moment. Save again.'] }
  } catch (error) {
    if (error instanceof StepError) return { problems: [error.message] }
    throw error
  }
}

interface Tried {
  values: JsonObject
  state: ConnectionState
  proven: boolean
  /** Why the test failed, if the sign-in itself is good. */
  missing?: string | null
  expiresAt: number | null
  renewAt: number | null
}

/** Signs in and makes the test call, so a wrong key is found now and not at night. */
async function tryOut(deps: EngineDeps, name: string, signIn: SignIn, values: JsonObject): Promise<Tried | { problems: string[] }> {
  if (signIn.approval) return { values, state: 'needs approval', proven: false, expiresAt: null, renewAt: null }
  try {
    return await prove(deps, name, signIn, values, await signIn.renew?.(values, secretRequest(deps, await readOwnHost(deps.db))))
  } catch (error) {
    if (error instanceof StepError) return { problems: [error.message] }
    throw error
  }
}

/** `onlySignIn`: a wrong test address is no reason to throw a good approval away. */
async function prove(deps: EngineDeps, name: string, signIn: SignIn, values: JsonObject, fresh?: Fresh, { onlySignIn = false } = {}): Promise<Tried> {
  const all = { ...values, ...fresh?.secrets }
  const ownHost = await readOwnHost(deps.db)
  let proven = false
  let missing: string | null = null
  try {
    proven = await signIn.test(all, (url, init) => signedRequest(deps, ownHost, name, signIn, all, url, init))
  } catch (error) {
    if (!onlySignIn || !(error instanceof StepError) || error.kind === 'signIn') throw error
    // What passes by itself is not worth keeping.
    if (error.kind !== 'temporary') missing = error.message
  }
  return { values: all, state: 'ready', proven, missing, ...lifetime(deps.now(), fresh) }
}

async function store(deps: EngineDeps, row: ConnectionRow, signIn: SignIn, tried: Tried, name = row.name): Promise<void> {
  const { details, secrets } = await sealed(deps, row.id, signIn, tried.values)
  await deps.db
    .prepare(
      `UPDATE connections SET name = ?, details = ?, secrets = ?, state = ?, problem = ?, proven = ?, expires_at = ?, renew_at = ?, renewing_until = NULL, updated_at = ?
       WHERE id = ? AND owner_id = ?`,
    )
    .bind(name, details, secrets, tried.state, tried.missing ?? null, tried.proven ? 1 : 0, tried.expiresAt, tried.renewAt, deps.now(), row.id, row.owner_id)
    .run()
  if (tried.state === 'ready') await connectionWorksAgain(deps, row.id)
}

/** The "Test again" button. Also brings a connection back that the app refused by mistake. */
export async function testConnection(deps: EngineDeps, ownerId: string, id: string): Promise<{ proven: boolean } | { problems: string[] } | null> {
  const row = await readConnection(deps, ownerId, id)
  const signIn = row && findSignIn(connectors, row.connector, row.sign_in)
  if (!row || !signIn) return null
  if (row.state === 'needs approval') return { problems: ['Approve it on the page of the app first.'] }
  const values = await readValues(deps, row)
  if (values === null) return { problems: ['Lintel can not read this sign-in any more, because the sign-in code was changed in Cloudflare. Enter it again.'] }
  try {
    // Renews the sign-in by itself if it has to.
    const account = await useConnection(deps, row)
    const proven = await signIn.test(values, account.request)
    await deps.db.prepare(`UPDATE connections SET state = 'ready', problem = NULL, proven = ? WHERE id = ?`).bind(proven ? 1 : 0, id).run()
    if (row.state !== 'ready') await connectionWorksAgain(deps, id)
    return { proven }
  } catch (error) {
    if (error instanceof StepError) return { problems: [error.message] }
    throw error
  }
}

/** Makes the address of the approval page. What comes back has to carry the same one-time code. */
export async function startApproval(deps: EngineDeps, ownerId: string, id: string, origin: string): Promise<{ address: string } | { problems: string[] } | null> {
  const row = await readConnection(deps, ownerId, id)
  const signIn = row && findSignIn(connectors, row.connector, row.sign_in)
  if (!row || !signIn?.approval) return null
  const values = await readValues(deps, row)
  if (values === null) return { problems: ['Enter the client secret again first, because the sign-in code was changed in Cloudflare.'] }

  const state = newToken()
  const verifier = newToken()
  try {
    const address = checkAddress(signIn.approval.address(values, { redirect: returnAddress(origin), state, challenge: await sha256(verifier) }), await readOwnHost(deps.db))
    await deps.db
      .prepare('UPDATE connections SET approval_state = ?, approval_proof = ?, approval_until = ? WHERE id = ? AND owner_id = ?')
      .bind(await sha256(state), await deps.vault.seal(id, { verifier }), deps.now() + APPROVAL_TIME, id, ownerId)
      .run()
    return { address: address.href }
  } catch (error) {
    if (error instanceof StepError) return { problems: [error.message] }
    throw error
  }
}

/** You came back from the approval page of the app. */
export async function finishApproval(deps: EngineDeps, ownerId: string, back: { state: string; code: string; error: string }, origin: string): Promise<{ name: string; missing?: { connection: string; why: string } } | { problems: string[] }> {
  const { db } = deps
  const state = await sha256(back.state)
  const found = await db
    .prepare('SELECT id, approval_proof FROM connections WHERE approval_state = ? AND owner_id = ? AND approval_until > ?')
    .bind(state, ownerId, deps.now())
    .first<{ id: string; approval_proof: string }>()
  // Works once. Pressing Back and coming here again does nothing.
  const used = await db.prepare('UPDATE connections SET approval_state = NULL, approval_proof = NULL, approval_until = NULL WHERE approval_state = ? AND owner_id = ? RETURNING id').bind(state, ownerId).first()
  const row = found && used && (await readConnection(deps, ownerId, found.id))
  const signIn = row && findSignIn(connectors, row.connector, row.sign_in)
  if (!row || !signIn?.approval) return { problems: ['This approval is too old or was used before. Open the connection and start again.'] }
  if (back.error !== '' || back.code === '') return { problems: [`The app did not give access${back.error === '' ? '' : `. It said: ${back.error.slice(0, 200)}`}. Open the connection to try again.`] }

  try {
    const values = await readValues(deps, row)
    if (values === null) return { problems: ['Enter the client secret again first, because the sign-in code was changed in Cloudflare.'] }
    const { verifier } = await deps.vault.open(row.id, found.approval_proof)
    const fresh = await signIn.approval.finish(values, { redirect: returnAddress(origin), code: back.code, verifier: String(verifier) }, secretRequest(deps, await readOwnHost(deps.db)))
    // An old renewal key belongs to the old approval.
    delete values['refreshToken']
    const tried = await prove(deps, row.name, signIn, values, fresh, { onlySignIn: true })
    await store(deps, row, signIn, tried)
    return { name: row.name, ...(tried.missing ? { missing: { connection: row.id, why: tried.missing } } : {}) }
  } catch (error) {
    if (error instanceof StepError) return { problems: [error.message] }
    throw error
  }
}

/** Refuses while a workflow still uses it. */
export async function deleteConnection(deps: EngineDeps, ownerId: string, id: string): Promise<{ ok: true } | { problems: string[] } | null> {
  const connection = (await listConnections(deps, ownerId)).find((c) => c.id === id)
  if (!connection) return null
  if (connection.usedBy.length > 0) return { problems: [`Still used by ${connection.usedBy.map((name) => `“${name}”`).join(', ')}. Choose another account there first.`] }
  const { db, now } = deps
  const gone = 'The connection that this run waited for was deleted.'
  await db.batch([
    db
      .prepare(`UPDATE run_steps SET status = 'error', error = ? WHERE status = 'on hold' AND run_id IN (SELECT id FROM runs WHERE hold_connection = ?)`)
      .bind(gone, id),
    db.prepare(`UPDATE runs SET status = 'error', hold = NULL, hold_connection = NULL, message = ?, finished_at = ? WHERE hold_connection = ? AND status = 'on hold'`).bind(gone, now(), id),
    db.prepare('DELETE FROM connections WHERE id = ? AND owner_id = ?').bind(id, ownerId),
    audit(deps, ownerId, `deleted the connection “${connection.name}”`, null, now()),
  ])
  return { ok: true }
}

/** Every account that a workflow names has to exist, belong to you and fit the app. */
export async function checkAccounts({ db }: EngineDeps, ownerId: string, { trigger, steps }: WorkflowDefinition): Promise<Flaw[]> {
  const { results } = await db.prepare('SELECT id, connector FROM connections WHERE owner_id = ?').bind(ownerId).all<{ id: string; connector: string }>()
  const check = (at: string, connector: string, connection: string | undefined, part: { connection?: NeedsConnection } | undefined): Flaw[] => {
    // Without a choice of what to do, nobody can say yet whether it needs an account.
    if (!part) return []
    if (connection === undefined) return part.connection === 'required' ? [{ at, text: 'Choose an account.' }] : []
    if (part.connection === undefined) return [{ at, text: 'This does not use an account.' }]
    return results.some((row) => row.id === connection && row.connector === connector) ? [] : [{ at, text: 'The chosen account no longer exists. Choose another one.' }]
  }
  return [
    ...check('trigger', trigger.connector, trigger.connection, findTrigger(connectors, trigger.connector, trigger.trigger)),
    ...steps.flatMap((step) => check(step.key, step.connector, step.connection, findAction(connectors, step.connector, step.action))),
  ]
}

function check(signIn: SignIn, name: string, values: JsonObject): string[] {
  const problems = checkSaved(signIn.fields, values)
  if (name === '') problems.unshift('Give the connection a name.')
  // The finer checks only make sense when everything is filled in.
  return problems.length > 0 ? problems : (signIn.problems?.(values) ?? [])
}

function readName(body: Record<string, unknown> | null): string {
  return typeof body?.['name'] === 'string' ? body['name'].trim().slice(0, 60) : ''
}

/** Keeps only the boxes of this sign-in that are visible, with their usual values. */
function onlyKnown(signIn: SignIn, given: unknown): JsonObject {
  const from = typeof given === 'object' && given !== null && !Array.isArray(given) ? (given as JsonObject) : {}
  const values: JsonObject = {}
  for (const field of signIn.fields) {
    const value = Object.hasOwn(from, field.key) ? from[field.key] : undefined
    if (isShown(field, signIn.fields, from)) values[field.key] = isEmpty(value) ? (field.default ?? null) : value!
  }
  return values
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

/** In the form that OAuth 2 wants for its proof. */
async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
