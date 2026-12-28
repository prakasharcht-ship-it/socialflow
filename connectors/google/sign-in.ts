import { answerToError, oauth2, readAnswer, StepError, text, type OutboundResponse, type Request, type SignIn } from '#connector-kit'
import type { Json, JsonObject } from '#shared'

// Official documentation:
// https://developers.google.com/identity/protocols/oauth2/web-server
// https://developers.google.com/workspace/guides/configure-oauth-consent
const APPROVE_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&prompt=consent'
// Other projects end every sign-in after 7 days, until they are published. This kind never does that.
// https://developers.google.com/workspace/guides/configure-mcp-servers#quick-setup
const PERSONAL_PAGE = 'https://console.cloud.google.com/auth/overview/personal?clientType=web'
const TOKEN_ADDRESS = 'https://oauth2.googleapis.com/token'
export const PROFILE_SITE = 'openidconnect.googleapis.com'

interface Service {
  /** As Google writes it, such as "Gmail API". */
  api: string
  /** Its address in the library of Google Cloud. */
  library: string
  sites: string[]
  /** What Lintel asks for, each with what the box next to it says on Google's page. */
  scopes: Record<string, string>
  /** Whether Lintel also needs to know your own email address. */
  withAddress?: true
  /** A call that changes nothing. Throws if this account can not use the API. */
  test: (request: Request) => Promise<void>
}

/** Every Google app signs in the same way, with your own free Google Cloud project. */
export function googleSignIn({ api, library, sites, scopes, withAddress, test }: Service): SignIn {
  return {
    ...oauth2((values) => ({
      approvePage: APPROVE_PAGE,
      tokenAddress: TOKEN_ADDRESS,
      clientId: text(values, 'clientId').trim(),
      clientSecret: text(values, 'clientSecret').trim(),
      scope: [...(withAddress ? ['openid', 'email'] : []), ...Object.keys(scopes)].join(' '),
      check: (answer) => checkGiven(answer, scopes),
    })),
    name: 'Your own Google project',
    description: 'A sign-in from your own free Google Cloud project. Nobody else can use it.',
    how: [
      `Open ${PERSONAL_PAGE} with the Google account that Lintel should use. This page is for projects that only you use, so Google does not have to check anything.`,
      'Under “Select Project”, choose “Create a new project” and name it Lintel. If you made one for another Google app before, choose that one.',
      'As the name of the client, type Lintel. “Application type” is “Web application”. Under “Authorized redirect URIs”, click “Add URI” and paste the address that is shown below.',
      'Agree to the User Data Policy, and click “Continue”.',
      'Copy the client ID and the client secret, and paste them below. Google shows the secret only once.',
      `Open https://console.cloud.google.com/apis/library/${library}, check that the project Lintel is chosen at the top, and press “Enable”.`,
      'Press “Save, then approve” here, and approve with the same Google account. If Google shows boxes to tick, tick all of them.',
    ],
    fields: [
      { key: 'clientId', label: 'Client ID', type: 'text', required: true, placeholder: '….apps.googleusercontent.com' },
      { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
    ],
    problems: (values) =>
      text(values, 'clientId').trim().endsWith('.apps.googleusercontent.com') ? [] : ['The client ID ends with .apps.googleusercontent.com. Copy it again from the page “Clients” in Google Cloud.'],
    sites: () => [...sites, PROFILE_SITE],
    attach: (values, { headers }) => headers.set('authorization', `Bearer ${text(values, 'accessToken')}`),
    test: async (_values, request) => {
      await test(request)
      return true
    },
  }
}

function checkGiven(answer: JsonObject, scopes: Record<string, string>): void {
  const given = text(answer, 'scope').split(' ')
  const missing = Object.keys(scopes).find((scope) => !given.includes(scope))
  if (missing !== undefined) {
    throw new StepError('signIn', `Google did not give the permission “${scopes[missing]}”. Approve again, and tick the box next to it on Google’s page.`)
  }
  const days = Math.round(Number(answer['refresh_token_expires_in']) / 86_400)
  if (days > 0 && days < 30) {
    throw new StepError('signIn', `Google gave access for only ${days} days, because this project is set to “Testing”. Make a new one on ${PERSONAL_PAGE}, and paste its client ID and client secret here.`)
  }
  if (text(answer, 'refresh_token') === '') throw new StepError('signIn', 'Google gave access for only one hour. Approve again.')
}

const TOO_FAST = ['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED']
const NOT_SWITCHED_ON = ['accessNotConfigured', 'SERVICE_DISABLED']

/** Turns an answer of a Google API that is not a success into an error in plain words. */
export function googleError({ api, library }: Pick<Service, 'api' | 'library'>, response: OutboundResponse): StepError {
  const answer = readAnswer(response.text, response.cutShort)
  const { said, reasons } = readError(answer)
  const words = said === '' ? '' : ` Google said: ${said.slice(0, 300)}`
  if (reasons.some((reason) => NOT_SWITCHED_ON.includes(reason))) {
    return new StepError('permanent', `The ${api} is not switched on in your Google project. Open https://console.cloud.google.com/apis/library/${library}, press “Enable”, wait a few minutes, and try again.`)
  }
  if (response.status === 429 || (response.status === 403 && reasons.some((reason) => TOO_FAST.includes(reason)))) {
    const wait = /retry after (\d{4}-[\d-]+T[\d:.]+Z)/i.exec(said)
    const known = answerToError(429, answer, response.headers).retryAfterMs ?? (wait ? Date.parse(wait[1]!) - Date.now() : 0)
    return new StepError('temporary', `Google wants Lintel to slow down.${words}`, known > 0 ? { retryAfterMs: known } : {})
  }
  if (reasons.includes('domainPolicy')) {
    return new StepError('permanent', `The administrator of this Google account does not allow other apps to use it. Use a personal Google account.`)
  }
  if (response.status === 401) return new StepError('signIn', `Google did not accept the sign-in.${words}`)
  if (response.status === 403) return new StepError('permanent', `Google did not allow this.${words}`)
  if (response.status >= 500) return answerToError(response.status, said, response.headers)
  return new StepError('badData', `Google did not accept the request (${response.status}).${words}`)
}

/** Google writes the reason in one of three places, depending on the app. */
export function readError(answer: Json): { said: string; reasons: string[] } {
  const error = ((answer as JsonObject | null)?.['error'] ?? {}) as JsonObject
  const lists = [error['errors'], error['details']].flatMap((list) => (Array.isArray(list) ? (list as JsonObject[]) : []))
  return { said: text(error, 'message'), reasons: [text(error, 'status'), ...lists.map((one) => text(one ?? {}, 'reason'))] }
}
