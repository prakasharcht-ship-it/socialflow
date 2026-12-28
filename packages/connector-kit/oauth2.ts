import type { JsonObject } from '#shared'
import { answerToError, readAnswer } from './answers.ts'
import { StepError, type Fresh, type Request, type SignIn } from './index.ts'

export interface OAuthSettings {
  /** The page where the person approves. Extra parameters in it are kept. */
  approvePage: string
  /** The address that hands out and renews tokens. */
  tokenAddress: string
  clientId: string
  clientSecret: string
  scope: string
  /** Send the client ID and secret as a basic login instead of in the request. */
  asLogin?: boolean
  /** Looks at what the app gave right after you approved. Throws if that is not enough. */
  check?: (answer: JsonObject) => void
}

/**
 * The standard OAuth 2 steps with PKCE. Gives the values `accessToken` and
 * `refreshToken`, for the sign-in to attach.
 */
export function oauth2(settings: (values: JsonObject) => OAuthSettings): Required<Pick<SignIn, 'approval' | 'renew'>> {
  return {
    approval: {
      address: (values, { redirect, state, challenge }) => {
        const { approvePage, clientId, scope } = settings(values)
        const url = new URL(approvePage)
        const add = { response_type: 'code', client_id: clientId, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: 'S256' }
        for (const [name, value] of Object.entries(add)) url.searchParams.set(name, value)
        if (scope.trim() !== '') url.searchParams.set('scope', scope.trim())
        return url.href
      },
      finish: (values, { redirect, code, verifier }, request) => {
        const set = settings(values)
        return askForToken(set, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, request, set.check)
      },
    },
    renew: async (values, request) => {
      const refreshToken = values['refreshToken']
      if (typeof refreshToken !== 'string' || refreshToken === '') {
        throw new StepError('signIn', 'This sign-in has expired, and the app gave no way to renew it.')
      }
      return askForToken(settings(values), { grant_type: 'refresh_token', refresh_token: refreshToken }, request)
    },
  }
}

async function askForToken(settings: OAuthSettings, what: Record<string, string>, request: Request, check?: OAuthSettings['check']): Promise<Fresh> {
  const { clientId, clientSecret, asLogin } = settings
  const response = await request(settings.tokenAddress, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
      ...(asLogin ? { authorization: `Basic ${btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`)}` } : {}),
    },
    body: new URLSearchParams(asLogin ? what : { ...what, client_id: clientId, client_secret: clientSecret }).toString(),
  })
  const read = readAnswer(response.text, response.cutShort)
  const answer = (typeof read === 'object' && read !== null && !Array.isArray(read) ? read : {}) as JsonObject

  // Some apps report an error with the status 200, so look at the answer too.
  const error = answer['error']
  if (error !== undefined && error !== null) {
    const words = typeof answer['error_description'] === 'string' ? answer['error_description'] : typeof error === 'string' ? error : JSON.stringify(error)
    if (response.status >= 500 || response.status === 429) throw answerToError(response.status, read, response.headers)
    throw new StepError('signIn', `The app did not give access. It said: ${words.slice(0, 300)}`)
  }
  if (response.status < 200 || response.status >= 300) {
    const problem = answerToError(response.status, read, response.headers)
    // Any refusal here means the sign-in itself does not work.
    throw problem.kind === 'temporary' ? problem : new StepError('signIn', problem.message)
  }
  const token = answer['access_token']
  if (typeof token !== 'string' || token === '') {
    throw new StepError('signIn', 'The app answered without a token. Check the token address.')
  }
  check?.(answer)
  const seconds = Number(answer['expires_in'])
  const refresh = answer['refresh_token']
  return {
    // Without a new refresh token the old one stays valid.
    secrets: { accessToken: token, ...(typeof refresh === 'string' && refresh !== '' ? { refreshToken: refresh } : {}) },
    lastsSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
    cannotRenew: refresh === undefined && what['grant_type'] === 'authorization_code',
  }
}
