import { AuthorizationError, authorizationErrorRedirect, CimdFetchError, OAuthAuthorizationServer, OAuthError, OAuthResourceServer, type AuthRequest } from '@cloudflare/workers-oauth-provider'
import type { HelperWish } from '#shared'
import { makeDeps } from '../deps.ts'
import { codeState } from '../session.ts'
import { addHelper, FORGOTTEN_AFTER, useHelper, wasLetIn, type Helper } from './list.ts'
import { serveTools } from './server.ts'
import { introduce, isKnown, isOnThisDevice, mayAsk, programOf, tidyName } from './who.ts'

/** The address that you give to an app. */
export const DOOR = '/mcp'
/** The page of Lintel where you say yes or no. */
const PAGE = '/allow'
const TOKENS = '/oauth/token'
const INTRODUCE = '/oauth/register'

const HOUR = 60 * 60
const LONGEST_WISH = 4000
const LONGEST_FORM = 64 * 1024

/** What goes along with a token, encrypted. */
interface Ticket {
  helper: string
  /** Under which sign-in code you said yes. With a new code, everybody has to ask again. */
  under: string
}

interface Doorway {
  origin: string
  tokens: OAuthAuthorizationServer<Env>
  tools: OAuthResourceServer<Env, Helper>
}

let doorway: Doorway | undefined

function doorwayAt(origin: string): Doorway {
  if (doorway?.origin === origin) return doorway
  const tokens = new OAuthAuthorizationServer<Env>({
    issuer: origin,
    resources: [origin + DOOR],
    authorizeEndpoint: PAGE,
    tokenEndpoint: TOKENS,
    // Only its address is used. Lintel answers there itself.
    clientRegistrationEndpoint: INTRODUCE,
    allowPrivateUseRedirectUris: true,
    clientIdMetadataDocumentEnabled: true,
    // If the site of the maker is down for a moment, the proof from a few days ago still counts.
    clientIdMetadataDocumentFallback: { maxAgeSeconds: 7 * 24 * HOUR, eligible: isKnown },
    accessTokenTTL: HOUR,
    refreshTokenTTL: FORGOTTEN_AFTER / 1000,
    refreshTokenIdleTTL: FORGOTTEN_AFTER / 1000,
    // Runs each time that an app gets a fresh token. Without its row, there is none.
    tokenExchangeCallback: async ({ props, env }) => {
      if (!(await letIn(env, props as Ticket))) throw new OAuthError('invalid_grant', { description: 'Lintel no longer lets this app in. Connect it again.' })
    },
    onError: ({ code, status, internal }) => {
      console.warn(JSON.stringify({ message: 'An app was not let in', code, status, category: internal.category, reason: internal.reason }))
    },
  })
  const tools = new OAuthResourceServer<Env, Helper>({
    resourceMetadata: { resource: origin + DOOR, authorization_servers: [origin], resource_name: 'Lintel' },
    validateToken: (env) => async (resource, token) => {
      const known = await tokens.validateToken<Ticket>(resource, token, env)
      const helper = known && (await letIn(env, known.props))
      return known && helper ? { ...known, props: helper } : null
    },
    handler: { fetch: (request, env, ctx) => serveTools(request, env, ctx, ctx.props) },
  })
  doorway = { origin, tokens, tools }
  return doorway
}

/** Shows programs that introduced themselves to the library, as if they were stored. */
function withPrograms(env: Env): Env {
  const store = env.OAUTH_KV
  const get = async (key: string, options: unknown) => {
    const program = key.startsWith('client:') ? programOf(key.slice('client:'.length)) : null
    if (!program) return store.get(key, options as never)
    return { clientId: key.slice('client:'.length), clientName: program.name, redirectUris: program.back, grantTypes: ['authorization_code', 'refresh_token'], responseTypes: ['code'], tokenEndpointAuthMethod: 'none' }
  }
  const put = store.put.bind(store)
  return { ...env, OAUTH_KV: { get, put, delete: store.delete.bind(store), list: store.list.bind(store) } as unknown as KVNamespace }
}

async function letIn(env: Env, { helper, under }: Ticket): Promise<Helper | null> {
  return under === (await markOf(env)) ? useHelper(await makeDeps(env), helper) : null
}

/** Tells one sign-in code from another, and says nothing about the code itself. */
async function markOf({ SIGN_IN_CODE: code }: Env): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`lintel helper v1:${code?.trim()}`))
  return [...new Uint8Array(hash, 0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Everything that apps ask for without you: who hands out tokens here, the tokens, and the tools. */
export async function receiveHelper(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { origin, pathname } = new URL(request.url)
  if (codeState(env.SIGN_IN_CODE) !== 'ready') return refuse(503, 'Lintel has no sign-in code yet.')
  const { tokens, tools } = doorwayAt(origin)
  if (pathname === '/.well-known/oauth-authorization-server') return tokens.fetch(request, env, ctx)
  if (pathname === INTRODUCE) return meet(request)
  if (pathname === TOKENS) return handOut(request, env, (checked) => tokens.fetch(checked, withPrograms(env), ctx))
  if (pathname === DOOR || pathname === `/.well-known/oauth-protected-resource${DOOR}`) {
    const from = request.headers.get('origin')
    if (from !== null && from !== origin && !isKnown(from)) return refuse(403, 'Requests from this web site are not allowed.')
    return tools.fetch(request, env, ctx)
  }
  return refuse(404, 'There is nothing at this address.')
}

/** A program introduces itself. It gets no secret, because it could not keep one. */
async function meet(request: Request): Promise<Response> {
  if (request.method !== 'POST') return refuse(405, 'Programs introduce themselves with POST.')
  if (Number(request.headers.get('content-length') ?? Infinity) > LONGEST_FORM) return refuse(413, 'This is too long.')
  const said: unknown = await request.json().catch(() => null)
  const met = introduce(said)
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  if (!met) return Response.json({ error: 'invalid_redirect_uri', error_description: 'Lintel lets in programs that wait for the answer on the same computer, and the web apps of Claude and ChatGPT.' }, { status: 400, headers })
  const { id, program } = met
  return Response.json(
    { client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: program.name, redirect_uris: program.back, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    { status: 201, headers },
  )
}

/** The library would look up every app that is named here, so a strange one is refused before that. */
async function handOut(request: Request, env: Env, next: (request: Request) => Promise<Response>): Promise<Response> {
  if (request.method !== 'POST') return next(request)
  if (Number(request.headers.get('content-length') ?? Infinity) > LONGEST_FORM) return refuse(413, 'This is too long.')
  const form = await request.text()
  const client = clientOf(new URLSearchParams(form))
  if (!isKnown(client) && !programOf(client) && !(await wasLetIn(await makeDeps(env), client))) return Response.json({ error: 'invalid_client' }, { status: 401, headers: { 'cache-control': 'no-store' } })
  return next(new Request(request.url, { method: 'POST', headers: { 'content-type': request.headers.get('content-type') ?? '' }, body: form }))
}

/** An app names itself, or signs its request. The library checks the signature. */
function clientOf(form: URLSearchParams): unknown {
  const named = form.get('client_id')
  if (named !== null) return named
  try {
    const claims = form.get('client_assertion')?.split('.')[1] ?? ''
    return (JSON.parse(atob(claims.replaceAll('-', '+').replaceAll('_', '/'))) as { iss?: unknown }).iss
  } catch {
    return null
  }
}

function refuse(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

// ---- Your answer

type Wish = { request: AuthRequest; shown: HelperWish; client: string } | { problems: string[] }

/** Reads and checks what stands in the address of the page. Never trust that it was checked before. */
async function readWish(env: Env, origin: string, search: unknown): Promise<Wish> {
  if (typeof search !== 'string' || !search.startsWith('?') || search.length > LONGEST_WISH) return { problems: [INCOMPLETE] }
  const named = new URLSearchParams(search)
  const client = named.get('client_id')
  if (!mayAsk(client, named.get('redirect_uri'))) return { problems: [isKnown(client) || programOf(client) ? INCOMPLETE : STRANGER] }
  const api = doorwayAt(origin).tokens.getOAuthApi(withPrograms(env))
  try {
    const request = await api.parseAuthRequest(new Request(origin + PAGE + search))
    const about = await api.describeConsent(request)
    if (!mayAsk(request.clientId, request.redirectUri)) return { problems: [INCOMPLETE] }
    const isLocal = isOnThisDevice(request.redirectUri)
    // A web app that only introduced itself is as good as the site that gets the answer.
    const site = !programOf(request.clientId) ? new URL(request.clientId).hostname : isLocal ? '' : about.redirectHost
    const shown = { name: tidyName(about.clientName) || 'An app', site, isLocal }
    return { request, shown, client: request.clientId }
  } catch (error) {
    if (error instanceof CimdFetchError) {
      console.error(JSON.stringify({ message: 'An app could not be checked', reason: error.reason }))
      return { problems: ['Lintel could not check who asks, because the web site of the app did not answer as expected. Try again in a few minutes.'] }
    }
    if (error instanceof AuthorizationError) return { problems: [INCOMPLETE] }
    throw error
  }
}

const STRANGER = 'Lintel does not know the app that asks. It lets in Claude, ChatGPT, and programs on your own computer.'
const INCOMPLETE = 'Something is missing in the address of this page. Go back to the app and connect Lintel again from there.'

export async function askAbout(env: Env, origin: string, search: unknown): Promise<HelperWish | { problems: string[] }> {
  const wish = await readWish(env, origin, search)
  return 'problems' in wish ? wish : wish.shown
}

/** You said yes. The answer is the address where the browser takes it to the app. */
export async function allow(env: Env, origin: string, ownerId: string, search: unknown, mayChange: boolean): Promise<{ goTo: string } | { problems: string[] }> {
  const wish = await readWish(env, origin, search)
  if ('problems' in wish) return wish
  const id = crypto.randomUUID()
  const ticket: Ticket = { helper: id, under: await markOf(env) }
  const { redirectTo } = await doorwayAt(origin).tokens.getOAuthApi(withPrograms(env)).completeAuthorization({ request: wish.request, userId: ownerId, metadata: {}, scope: [], props: ticket })
  await addHelper(await makeDeps(env), ownerId, { id, name: wish.shown.name, client: wish.client, mayChange })
  return { goTo: redirectTo }
}

export async function sayNo(env: Env, origin: string, search: unknown): Promise<{ goTo: string } | { problems: string[] }> {
  const wish = await readWish(env, origin, search)
  return 'problems' in wish ? wish : { goTo: authorizationErrorRedirect(wish.request, 'access_denied') }
}
