import { AuthorizationError, authorizationErrorRedirect, CimdFetchError, OAuthAuthorizationServer, OAuthError, OAuthResourceServer, type AuthRequest } from '@cloudflare/workers-oauth-provider'
import type { HelperWish } from '#shared'
import { makeDeps } from '../deps.ts'
import { codeState } from '../session.ts'
import { addHelper, FORGOTTEN_AFTER, useHelper, type Helper } from './list.ts'
import { serveTools } from './server.ts'

/** The address that you give to Claude. */
export const DOOR = '/mcp'
/** The page of Lintel where you say yes or no. */
const PAGE = '/allow'
const TOKENS = '/oauth/token'

/**
 * Only apps of these web sites can ask to be let in. An app proves that it is one
 * of theirs with a file on that site, so there is no list of apps that strangers
 * could fill up.
 */
const KNOWN_SITES = ['claude.ai', 'claude.com']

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
    clientIdMetadataDocumentEnabled: true,
    // If the site of Claude is down for a moment, the proof from a few days ago still counts.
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
  if (pathname === TOKENS) return handOut(request, (checked) => tokens.fetch(checked, env, ctx))
  if (pathname === DOOR || pathname === `/.well-known/oauth-protected-resource${DOOR}`) {
    const from = request.headers.get('origin')
    if (from !== null && from !== origin && !isKnown(from)) return refuse(403, 'Requests from this web site are not allowed.')
    return tools.fetch(request, env, ctx)
  }
  return refuse(404, 'There is nothing at this address.')
}

/** The library would look up every app that is named here, so a strange one is refused before that. */
async function handOut(request: Request, next: (request: Request) => Promise<Response>): Promise<Response> {
  if (request.method !== 'POST') return next(request)
  if (Number(request.headers.get('content-length') ?? Infinity) > LONGEST_FORM) return refuse(413, 'This is too long.')
  const form = await request.text()
  if (!isKnown(clientOf(new URLSearchParams(form)))) return Response.json({ error: 'invalid_client' }, { status: 401, headers: { 'cache-control': 'no-store' } })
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

function isKnown(address: unknown): boolean {
  if (typeof address !== 'string' || !URL.canParse(address)) return false
  const { protocol, host, username, password } = new URL(address)
  return protocol === 'https:' && KNOWN_SITES.includes(host) && username === '' && password === ''
}

function refuse(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

// ---- Your answer

type Wish = { request: AuthRequest; shown: HelperWish; client: string } | { problems: string[] }

/** Reads and checks what stands in the address of the page. Never trust that it was checked before. */
async function readWish(env: Env, origin: string, search: unknown): Promise<Wish> {
  if (typeof search !== 'string' || !search.startsWith('?') || search.length > LONGEST_WISH) return { problems: [INCOMPLETE] }
  if (!isKnown(new URLSearchParams(search).get('client_id'))) return { problems: ['Lintel does not know the app that asks. At the moment, only Claude can work in Lintel.'] }
  const api = doorwayAt(origin).tokens.getOAuthApi(env)
  try {
    const request = await api.parseAuthRequest(new Request(origin + PAGE + search))
    const about = await api.describeConsent(request)
    if (!isKnown(request.clientId) || !(about.redirectIsLoopback || isKnown(request.redirectUri))) return { problems: [INCOMPLETE] }
    const shown = { name: about.clientName.trim().slice(0, 60), site: new URL(request.clientId).hostname, back: about.redirectHost, isLocal: about.redirectIsLoopback }
    return { request, shown, client: request.clientId }
  } catch (error) {
    if (error instanceof CimdFetchError) {
      console.error(JSON.stringify({ message: 'An app could not be checked', reason: error.reason }))
      return { problems: ['Lintel could not check that this is really Claude, because its web site did not answer as expected. Try again in a few minutes.'] }
    }
    if (error instanceof AuthorizationError) return { problems: [INCOMPLETE] }
    throw error
  }
}

const INCOMPLETE = 'Something is missing in the address of this page. Go back to Claude and connect Lintel again from there.'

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
  const { redirectTo } = await doorwayAt(origin).tokens.getOAuthApi(env).completeAuthorization({ request: wish.request, userId: ownerId, metadata: {}, scope: [], props: ticket })
  await addHelper(await makeDeps(env), ownerId, { id, name: wish.shown.name, client: wish.client, mayChange })
  return { goTo: redirectTo }
}

export async function sayNo(env: Env, origin: string, search: unknown): Promise<{ goTo: string } | { problems: string[] }> {
  const wish = await readWish(env, origin, search)
  return 'problems' in wish ? wish : { goTo: authorizationErrorRedirect(wish.request, 'access_denied') }
}
