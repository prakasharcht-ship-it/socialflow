import { defineConnector, rows, StepError, text } from '#connector-kit'
import type { Json, JsonObject } from '#shared'

const HAS_BODY = ['POST', 'PUT', 'PATCH']
const SECRET_NAME = /authori[sz]|authentic|x-auth|cookie|token|secret|passw|signature|credential|api[-_]?key|access[-_]?key|^key$|^sig$/i
const HIDDEN = '(hidden)'

/** The app answered that it did not handle the request, so it can be sent again. */
const NOT_HANDLED = [408, 425, 429, 503, 521, 522, 523, 525, 526, 530]

export default defineConnector({
  key: 'http-request',
  name: 'HTTP Request',
  icon: '⇄',
  version: '1.0.0',
  description: 'Sends a request to any web address. Use it for an app that has no connector yet.',
  triggers: {},
  actions: {
    send: {
      name: 'Send a request',
      description: 'Calls a web address and keeps the answer for later steps.',
      fields: [
        {
          key: 'method',
          label: 'What to do',
          type: 'dropdown',
          required: true,
          default: 'GET',
          options: [
            { value: 'GET', label: 'Read something (GET)' },
            { value: 'POST', label: 'Send or create something (POST)' },
            { value: 'PUT', label: 'Replace something (PUT)' },
            { value: 'PATCH', label: 'Change part of something (PATCH)' },
            { value: 'DELETE', label: 'Delete something (DELETE)' },
          ],
        },
        {
          key: 'url',
          label: 'Web address',
          type: 'url',
          required: true,
          placeholder: 'https://',
          help: 'Data that you insert here is made safe for a web address automatically.',
        },
        {
          key: 'bodyKind',
          label: 'Data to send',
          type: 'dropdown',
          default: 'json',
          showIf: { field: 'method', is: HAS_BODY },
          options: [
            { value: 'json', label: 'JSON' },
            { value: 'text', label: 'Plain text' },
            { value: 'none', label: 'Nothing' },
          ],
        },
        {
          key: 'json',
          label: 'JSON',
          type: 'json',
          showIf: { field: 'bodyKind', is: ['json'] },
          placeholder: '{ "name": "{{trigger.body.name}}" }',
          help: 'Keep inserted data inside quotes. Numbers and lists still arrive as numbers and lists.',
        },
        { key: 'text', label: 'Text', type: 'longText', showIf: { field: 'bodyKind', is: ['text'] } },
        {
          key: 'again',
          label: 'If it is not clear whether it arrived',
          type: 'dropdown',
          default: 'ask',
          showIf: { field: 'method', is: ['POST', 'PATCH'] },
          options: [
            { value: 'ask', label: 'Stop and ask me' },
            { value: 'send', label: 'Send it again (it might happen twice)' },
          ],
          help: 'This happens when the connection drops before the app answers. Lintel also sends an Idempotency-Key. Apps that support it ignore a repeat.',
        },
        {
          key: 'headers',
          label: 'Extra headers',
          type: 'list',
          help: 'Do not put keys or passwords here. Safe storage for them comes with Connections.',
          fields: [
            { key: 'name', label: 'Name', type: 'text' },
            { key: 'value', label: 'Value', type: 'text' },
          ],
        },
      ],
      sample: { status: 200, body: { id: 123, message: 'Saved' } },
      repeat: (input) =>
        ['POST', 'PATCH'].includes(text(input, 'method')) && text(input, 'again') !== 'send' ? 'ask' : 'safe',
      problems: (input) => {
        const problems = rows(input, 'headers')
          .filter((header) => SECRET_NAME.test(text(header, 'name')))
          .map(
            (header) =>
              `Remove the header “${text(header, 'name')}”. It looks like a key or password, and Lintel cannot store those safely until Connections are built.`,
          )
        if (secretsInAddress(text(input, 'url')).length > 0) {
          problems.push('The web address seems to contain a key or password. Lintel cannot store those safely until Connections are built.')
        }
        return problems
      },
      hide,
      run: async (input, { request, requestKey }) => {
        const method = text(input, 'method')
        const headers: Record<string, string> = {}
        for (const header of rows(input, 'headers')) {
          const name = text(header, 'name').trim()
          if (name !== '') headers[name.toLowerCase()] = text(header, 'value')
        }

        let body: string | undefined
        if (HAS_BODY.includes(method)) {
          if (text(input, 'bodyKind') === 'json') {
            body = JSON.stringify(input['json'] ?? {})
            headers['content-type'] ??= 'application/json'
          } else if (text(input, 'bodyKind') === 'text') {
            body = text(input, 'text')
            headers['content-type'] ??= 'text/plain; charset=utf-8'
          }
        }
        if (method === 'POST' || method === 'PATCH') headers['idempotency-key'] ??= requestKey

        const response = await request(text(input, 'url').trim(), {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
        })
        const answer = read(response.text, response.cutShort)
        if (response.status >= 200 && response.status < 300) {
          return { do: 'next', output: { status: response.status, body: answer, ...(response.cutShort ? { cutShort: true } : {}) } }
        }
        throw explain(response.status, answer, response.headers)
      },
    },
  },
})

function read(body: string, cutShort: boolean): Json {
  if (cutShort) return body
  try {
    return JSON.parse(body) as Json
  } catch {
    return body
  }
}

function explain(status: number, answer: Json, headers: Headers): StepError {
  const said = typeof answer === 'string' ? answer : JSON.stringify(answer)
  const detail = said.trim() === '' ? '' : ` It said: ${said.trim().slice(0, 300)}`

  if (NOT_HANDLED.includes(status)) {
    const why = status === 429 ? 'The app says you are sending too much' : 'The app is not available right now'
    const wait = retryAfter(headers)
    return new StepError('temporary', `${why} (${status}).${detail}`, wait === undefined ? {} : { retryAfterMs: wait })
  }
  if (status >= 500) {
    return new StepError('temporary', `The app had a problem of its own (${status}).${detail}`, { received: 'unknown' })
  }
  if (status === 401 || status === 403) {
    return new StepError('signIn', `The app refused access (${status}). It needs a sign-in or a permission.${detail}`)
  }
  if (status === 404 || status === 410) {
    return new StepError('permanent', `Nothing was found at this web address (${status}). Check the address.${detail}`)
  }
  return new StepError('badData', `The app did not accept the request (${status}). Check what you are sending.${detail}`)
}

function retryAfter(headers: Headers): number | undefined {
  const value = headers.get('retry-after')
  if (value === null) return undefined
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

function hide(input: JsonObject): JsonObject {
  return {
    ...input,
    ...(typeof input['url'] === 'string' ? { url: hideInAddress(input['url']) } : {}),
    ...(Array.isArray(input['headers'])
      ? {
          headers: rows(input, 'headers').map((header) =>
            SECRET_NAME.test(text(header, 'name')) ? { ...header, value: HIDDEN } : header,
          ),
        }
      : {}),
  }
}

function secretsInAddress(address: string): string[] {
  const query = address.split('?')[1] ?? ''
  return [...new URLSearchParams(query).entries()]
    .filter(([name, value]) => SECRET_NAME.test(name) && value !== '')
    .map(([name]) => name)
}

function hideInAddress(address: string): string {
  if (secretsInAddress(address).length === 0) return address
  const [start, query = ''] = address.split('?')
  const params = new URLSearchParams(query)
  for (const name of secretsInAddress(address)) params.set(name, HIDDEN)
  return `${start}?${params}`
}
