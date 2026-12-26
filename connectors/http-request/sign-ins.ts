import { answerToError, oauth2, readAnswer, StepError, text, type Request, type SignIn } from '#connector-kit'
import { lookUp, type Field, type JsonObject } from '#shared'

const site: Field = {
  key: 'site',
  label: 'Site of the API',
  type: 'text',
  required: true,
  placeholder: 'api.example.com',
  help: 'The sign-in is only ever sent to this site. If you need more than one, put a comma between them.',
}
const testAddress: Field = {
  key: 'testAddress',
  label: 'Address for a test',
  type: 'url',
  placeholder: 'https://api.example.com/me',
  help: 'An address on that site that only reads something. Lintel calls it to prove that the sign-in works.',
}

const shared = {
  sites,
  test: async (values: JsonObject, request: Request): Promise<boolean> => {
    const address = text(values, 'testAddress').trim()
    if (address === '') return false
    const response = await request(address)
    if (response.status >= 200 && response.status < 300) return true
    throw answerToError(response.status, readAnswer(response.text, response.cutShort), response.headers)
  },
}

const approving = oauth2((values) => ({
  approvePage: text(values, 'approvePage').trim(),
  tokenAddress: text(values, 'tokenAddress').trim(),
  clientId: text(values, 'clientId').trim(),
  clientSecret: text(values, 'clientSecret').trim(),
  scope: text(values, 'scope'),
  asLogin: text(values, 'idGoes') === 'login',
}))

export const signIns: Record<string, SignIn> = {
  key: {
    ...shared,
    name: 'API key',
    description: 'One long key that you copy from the settings of the app.',
    fields: [
      site,
      { key: 'key', label: 'Key', type: 'secret', required: true },
      {
        key: 'place',
        label: 'Where the key goes',
        type: 'dropdown',
        required: true,
        default: 'bearer',
        options: [
          { value: 'bearer', label: 'Authorization: Bearer (most apps)' },
          { value: 'header', label: 'In another header' },
          { value: 'address', label: 'In the web address' },
        ],
        help: 'The documentation of the app says which one it uses.',
      },
      { key: 'header', label: 'Name of the header', type: 'text', required: true, showIf: { field: 'place', is: ['header'] }, placeholder: 'X-Api-Key', help: 'If a word has to stand before the key, type it together with the key.' },
      { key: 'parameter', label: 'Name in the web address', type: 'text', required: true, showIf: { field: 'place', is: ['address'] }, placeholder: 'api_key' },
      testAddress,
    ],
    problems: (values) => [
      ...siteProblems(values),
      ...(text(values, 'place') === 'header' && !/^[\w-]+$/.test(text(values, 'header').trim()) ? ['“Name of the header” can only have letters, numbers and dashes.'] : []),
    ],
    attach: (values, { url, headers }) => {
      const key = text(values, 'key').trim()
      const place = text(values, 'place')
      if (place === 'address') url.searchParams.set(text(values, 'parameter').trim(), key)
      else if (place === 'header') headers.set(text(values, 'header').trim(), key)
      else headers.set('authorization', `Bearer ${key}`)
    },
  },

  login: {
    ...shared,
    name: 'User name and password',
    description: 'For an API with a basic login. Never use this for the password of your own social media accounts.',
    fields: [site, { key: 'user', label: 'User name', type: 'text', required: true }, { key: 'password', label: 'Password', type: 'secret', required: true }, testAddress],
    problems: siteProblems,
    attach: (values, { headers }) => headers.set('authorization', `Basic ${toBase64(`${text(values, 'user')}:${text(values, 'password')}`)}`),
  },

  session: {
    ...shared,
    name: 'Session token',
    description: 'The API swaps a user name and password for a token that works for a while. Lintel gets a new one in time.',
    fields: [
      site,
      { key: 'loginAddress', label: 'Address that gives the token', type: 'url', required: true, placeholder: 'https://api.example.com/login' },
      { key: 'user', label: 'User name', type: 'text', required: true },
      { key: 'password', label: 'Password', type: 'secret', required: true },
      { key: 'userBox', label: 'What the API calls the user name', type: 'text', required: true, default: 'username' },
      { key: 'passwordBox', label: 'What the API calls the password', type: 'text', required: true, default: 'password' },
      { key: 'tokenAt', label: 'Where the token is in the answer', type: 'text', required: true, default: 'token' },
      { key: 'minutes', label: 'How many minutes the token works', type: 'number', required: true, default: 60 },
      testAddress,
    ],
    problems: (values) => [
      ...siteProblems(values),
      ...onlyHttps(values, { loginAddress: 'Address that gives the token' }),
      ...(Number(values['minutes'] ?? 60) >= 1 ? [] : ['“How many minutes the token works” has to be 1 or more.']),
    ],
    attach: (values, { headers }) => headers.set('authorization', `Bearer ${text(values, 'accessToken')}`),
    renew: async (values, request) => {
      const response = await request(text(values, 'loginAddress').trim(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ [text(values, 'userBox')]: text(values, 'user'), [text(values, 'passwordBox')]: text(values, 'password') }),
      })
      const answer = readAnswer(response.text, response.cutShort)
      if (response.status < 200 || response.status >= 300) {
        const problem = answerToError(response.status, answer, response.headers)
        throw problem.kind === 'temporary' ? problem : new StepError('signIn', problem.message)
      }
      const token = lookUp(answer, text(values, 'tokenAt').trim())
      if (typeof token !== 'string' || token === '') throw new StepError('signIn', `The app answered, but there is no token at “${text(values, 'tokenAt')}”.`)
      return { secrets: { accessToken: token }, lastsSeconds: Number(values['minutes']) * 60 }
    },
  },

  oauth: {
    ...shared,
    ...approving,
    approval: { ...approving.approval, keeps: ['site', 'testAddress'] },
    name: 'Approve on the app’s own page (OAuth 2)',
    description: 'You approve Lintel on the site of the app, so Lintel never sees your password. You first register Lintel in the developer settings of the app.',
    fields: [
      site,
      { key: 'approvePage', label: 'Address of the approval page', type: 'url', required: true, placeholder: 'https://example.com/oauth/authorize' },
      { key: 'tokenAddress', label: 'Token address', type: 'url', required: true, placeholder: 'https://example.com/oauth/token' },
      { key: 'clientId', label: 'Client ID', type: 'text', required: true },
      { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
      { key: 'scope', label: 'Permissions (scope)', type: 'text', help: 'What Lintel may do. Put a space between them.' },
      {
        key: 'idGoes',
        label: 'How the app wants the client secret',
        type: 'dropdown',
        required: true,
        default: 'request',
        options: [
          { value: 'request', label: 'Inside the request (most apps)' },
          { value: 'login', label: 'As a basic login' },
        ],
      },
      testAddress,
    ],
    problems: (values) => [...siteProblems(values), ...onlyHttps(values, { approvePage: 'Address of the approval page', tokenAddress: 'Token address' })],
    attach: (values, { headers }) => headers.set('authorization', `Bearer ${text(values, 'accessToken')}`),
  },
}

function sites(values: JsonObject): string[] {
  return text(values, 'site')
    .split(/[\s,]+/)
    .filter((part) => part !== '')
    .map((part) => {
      try {
        return new URL(part.includes('://') ? part : `https://${part}`).host
      } catch {
        return ''
      }
    })
}

function siteProblems(values: JsonObject): string[] {
  return sites(values).some((host) => !/^[^.]+\..+$/.test(host)) ? ['“Site of the API” has to look like api.example.com.'] : []
}

/** Passwords and secrets go to these addresses, so nobody may listen in. */
function onlyHttps(values: JsonObject, addresses: Record<string, string>): string[] {
  return Object.entries(addresses)
    .filter(([key]) => text(values, key) !== '' && !text(values, key).trim().startsWith('https://'))
    .map(([, label]) => `“${label}” has to start with https://`)
}

function toBase64(value: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(value)))
}
