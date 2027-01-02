import { defineConnector, hasData, readAnswer, StepError, text, type Request } from '#connector-kit'
import type { JsonObject } from '#shared'
import { googleError, googleSignIn, PROFILE_SITE } from '../google/sign-in.ts'
import { makeMessage, readAddresses } from './message.ts'

// Gmail API. Official documentation:
// https://developers.google.com/workspace/gmail/api/guides/sending
const SITE = 'gmail.googleapis.com'
const SEND = `https://${SITE}/gmail/v1/users/me/messages/send`
const MOST_ADDRESSES = 20

const service = { api: 'Gmail API', library: 'gmail.googleapis.com' }

export default defineConnector({
  key: 'gmail',
  name: 'Email with Gmail',
  icon: '✉',
  version: '1.0.0',
  description: 'Sends emails from your own Gmail address. It can not read your mail.',
  reaches: ['Gmail', 'email'],
  facts: {
    kind: 'messages',
    cost: 'Free.',
    approval: 'A free Google Cloud project that only you can use. Google does not have to check it.',
    limits: 'A personal Gmail account can send up to 500 emails a day. Lintel sends one email to at most 20 addresses.',
  },
  signIns: {
    google: googleSignIn({
      ...service,
      sites: [SITE],
      scopes: { 'https://www.googleapis.com/auth/gmail.send': 'Send email on your behalf' },
      withAddress: true,
      test: async (request) => {
        // There is no message in it, so nothing can be sent. Google refuses it only after it checked the sign-in.
        const response = await request(SEND, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
        if (response.status !== 400) throw googleError(service, response)
      },
    }),
  },
  sendToMe: async ({ title, text: words }, request) => {
    const me = await readOwnAddress(request)
    await send(request, me, [me], title, words)
  },
  triggers: {},
  actions: {
    send: {
      name: 'Send an email',
      description: 'Goes out from your own Gmail address, as plain text.',
      connection: 'required',
      fields: [
        { key: 'to', label: 'To', type: 'text', required: true, placeholder: 'name@example.com', help: `One email address, or up to ${MOST_ADDRESSES} with commas between them. Everyone sees the other addresses.` },
        { key: 'subject', label: 'Subject', type: 'text', required: true },
        { key: 'text', label: 'Text', type: 'longText', required: true },
      ],
      choices: {
        to: async (_input, request) => {
          const me = await readOwnAddress(request)
          return [{ value: me, label: me }]
        },
      },
      sample: { id: '18c0a1b2c3d4e5f6', from: 'you@example.com', to: ['name@example.com'], subject: 'A new post is online' },
      // Lintel may not read your mail, so it can not look whether an email went out.
      repeat: () => 'ask',
      really: (input) => `This really sends an email to ${readAddresses(input['to'] ?? null).join(', ')}.`,
      // An address that you typed is your own choice. One from inserted data can be anyone's.
      shows: (input) => (hasData(input['to']) ? { text: 'text' } : null),
      problems: (input) => (hasData(input['to']) || text(input, 'to').trim() === '' ? [] : checkAddresses(readAddresses(input['to'] ?? null))),
      run: async (input, { request }) => {
        const to = readAddresses(input['to'] ?? null)
        const [problem] = checkAddresses(to)
        if (problem) throw new StepError('badData', problem)
        const from = await readOwnAddress(request)
        const id = await send(request, from, to, text(input, 'subject'), text(input, 'text'))
        return { do: 'next', output: { id, from, to, subject: text(input, 'subject') } }
      },
    },
  },
})

function checkAddresses(list: string[]): string[] {
  const wrong = list.find((address) => !/^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d-]+(\.[a-z\d-]+)+$/i.test(address))
  if (wrong !== undefined) return [`“${wrong.slice(0, 80)}” is not an email address.`]
  if (list.length === 0) return ['There is no email address to send to.']
  return list.length > MOST_ADDRESSES ? [`There are ${list.length} email addresses. Lintel sends one email to at most ${MOST_ADDRESSES}, so that it never looks like advertising.`] : []
}

async function readOwnAddress(request: Request): Promise<string> {
  const response = await request(`https://${PROFILE_SITE}/v1/userinfo`)
  if (response.status !== 200) throw googleError(service, response)
  const address = text(readAnswer(response.text) as JsonObject, 'email')
  if (address === '') throw new StepError('signIn', 'Google did not say which email address this account has. Approve again.')
  return address
}

async function send(request: Request, from: string, to: string[], subject: string, words: string): Promise<string> {
  const response = await request(SEND, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ raw: makeMessage(from, to, subject, words) }),
  })
  if (response.status !== 200) throw googleError(service, response)
  return text(readAnswer(response.text) as JsonObject, 'id')
}
