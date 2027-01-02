import { answerToError, defineConnector, readAnswer, rows, text } from '#connector-kit'
import type { Field, JsonObject } from '#shared'
import { newItems } from './new-items.ts'
import { signIns } from './sign-ins.ts'

const HAS_BODY = ['POST', 'PUT', 'PATCH']
const SECRET_NAME = /authori[sz]|authentic|x-auth|cookie|token|secret|passw|signature|credential|api[-_]?key|access[-_]?key|^key$|^sig$/i
const HIDDEN = '(hidden)'

const headersField: Field = {
  key: 'headers',
  label: 'Extra headers',
  type: 'list',
  help: 'Do not put keys or passwords here. Choose an account for them above.',
  fields: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'value', label: 'Value', type: 'text' },
  ],
}

export default defineConnector({
  key: 'http-request',
  name: 'HTTP Request',
  icon: '⇄',
  version: '1.1.0',
  description: 'Sends a request to any web address. Use it for an app that has no connector yet.',
  onlyIfSaid: /https?:|\bapi\b|\bhttp\b|\brequest\b/i,
  facts: {
    kind: 'web',
    cost: 'Free in Lintel. The other app may ask for money.',
    approval: 'What the other app asks for, such as an API key.',
    limits: 'What the other app allows. Addresses inside a private network are blocked.',
  },
  signIns,
  triggers: {
    newItems: { ...newItems, fields: [...newItems.fields, headersField], problems: findSecrets, hide, look: (input, request) => newItems.look(input, (url, init) => request(url, { ...init, headers: readHeaders(input) })) },
  },
  actions: {
    send: {
      name: 'Send a request',
      description: 'Calls a web address and keeps the answer for later steps.',
      connection: 'optional',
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
        headersField,
      ],
      tells: ['body'],
      sample: { status: 200, body: { id: 123, message: 'Saved' } },
      repeat: (input) =>
        ['POST', 'PATCH'].includes(text(input, 'method')) && text(input, 'again') !== 'send' ? 'ask' : 'safe',
      really: (input) => (text(input, 'method') === 'GET' ? null : `This really sends the request (${text(input, 'method')}) to ${hideInAddress(text(input, 'url')).slice(0, 200)}.`),
      problems: findSecrets,
      hide,
      run: async (input, { request, requestKey }) => {
        const method = text(input, 'method')
        const headers = readHeaders(input)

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
        const answer = readAnswer(response.text, response.cutShort)
        if (response.status >= 200 && response.status < 300) {
          return { do: 'next', output: { status: response.status, body: answer, ...(response.cutShort ? { cutShort: true } : {}) } }
        }
        throw answerToError(response.status, answer, response.headers)
      },
    },
  },
})

function readHeaders(input: JsonObject): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const header of rows(input, 'headers')) {
    const name = text(header, 'name').trim()
    if (name !== '') headers[name.toLowerCase()] = text(header, 'value')
  }
  return headers
}

/** Keys belong in a connection, where they are encrypted. */
function findSecrets(input: JsonObject): string[] {
  const problems = rows(input, 'headers')
    .filter((header) => SECRET_NAME.test(text(header, 'name')))
    .map((header) => `Remove the header “${text(header, 'name')}”. It looks like a key or password. Save it under Connections, and choose that account here.`)
  if (secretsInAddress(text(input, 'url')).length > 0) {
    problems.push('The web address seems to contain a key or password. Save it under Connections, and choose that account here.')
  }
  return problems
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
