import { answerToError, defineConnector, pictures, pieces, StepError, text, type OutboundResponse } from '#connector-kit'
import type { JsonObject } from '#shared'

// Slack's official incoming webhooks. Documentation: https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
const SITE = 'hooks.slack.com'
const ADDRESS = /^https:\/\/hooks\.slack\.com(\/services\/\w+\/\w+\/\w+)\/?$/
const MOST = { characters: 4000, inOnePart: 3000, pictures: 10, alt: 2000 }

export default defineConnector({
  key: 'slack',
  name: 'Slack',
  icon: '⌗',
  version: '1.0.0',
  description: 'Writes into a channel of your Slack.',
  onlyIfSaid: /\bslack\b/i,
  facts: {
    kind: 'messages',
    cost: 'Free.',
    approval: 'A small Slack app of your own, which works only in your workspace. If somebody else manages the workspace, they may have to allow it.',
    limits: 'One message a second. A message has up to 4,000 characters and 10 pictures. Each connection writes into one channel, and can not read anything.',
  },
  signIns: {
    webhook: {
      name: 'A webhook of your channel',
      description: 'A secret web address that Lintel sends messages to. They appear in one channel.',
      how: [
        'Open https://api.slack.com/apps, press “Create New App”, and choose “From scratch”.',
        'Give it a name such as Lintel, choose your workspace, and create it.',
        'Open “Incoming Webhooks” on the left, and switch “Activate Incoming Webhooks” on.',
        'Press “Add New Webhook to Workspace” further down, choose the channel, and allow it. For a private channel, you have to be in it yourself.',
        'Copy the webhook URL, and paste it below. Whoever has this address can write into your channel, so show it to nobody.',
      ],
      fields: [{ key: 'address', label: 'Webhook URL', type: 'secret', required: true, help: `It begins with https://${SITE}/services/` }],
      problems: (values) => (ADDRESS.test(text(values, 'address').trim()) ? [] : [`This is not the address of an incoming webhook. It begins with https://${SITE}/services/ and ends with a long secret. Copy it again in Slack.`]),
      sites: () => [SITE],
      attach: (values, { url }) => {
        url.pathname = ADDRESS.exec(text(values, 'address').trim())![1]!
      },
      test: async (_values, request) => {
        // There is no text in it, so nothing can appear. Slack complains about that only if the webhook works.
        const response = await request(`https://${SITE}/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
        if (response.status !== 400 || GONE.test(response.text)) throw explain(response)
        return true
      },
    },
  },
  triggers: {},
  actions: {
    send: {
      name: 'Send a message',
      description: 'Sends text with pictures into the channel of the webhook.',
      connection: 'required',
      fields: [
        { key: 'text', label: 'Text', type: 'longText', help: `Up to ${MOST.characters.toLocaleString('en')} characters. A video does not go along, so put a link to it into the text.` },
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: `Up to ${MOST.pictures}. If there are more, the first ones go out. Slack shows them from where they are, so they can disappear when they are deleted there. Pictures from Instagram have such addresses, so put the link of the post into the text too.` },
      ],
      sample: { sent: true, pictures: 2, picturesLeftOut: 0 },
      shows: () => ({ text: 'text', pictures: 'pictures', most: MOST.characters }),
      // A webhook can not read the channel, so nobody can look whether a message arrived.
      repeat: () => 'ask',
      really: () => 'This really sends a message into your Slack channel, right away.',
      run: async (input, { request }) => {
        const said = text(input, 'text').trim()
        const all = pictures(input, 'pictures')
        const some = all.slice(0, MOST.pictures)
        if (said === '' && all.length === 0) throw new StepError('badData', 'There is nothing to send: no text and no picture.')
        if (said.length > MOST.characters) throw new StepError('badData', `The text has ${said.length} characters. Slack takes at most ${MOST.characters}.`)
        // Next to pictures, the words need parts of their own. The text is then what a notification shows.
        const blocks: JsonObject[] = [
          ...pieces(said, MOST.inOnePart, (piece) => plain(piece).length).map((piece) => ({ type: 'section', text: { type: 'mrkdwn', text: plain(piece) } })),
          ...some.map(({ url, alt }) => ({ type: 'image', image_url: url, alt_text: alt.slice(0, MOST.alt) || 'Picture' })),
        ]
        const response = await request(`https://${SITE}/`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: plain(said) || 'A new picture', ...(some.length > 0 ? { blocks } : {}) }),
        })
        if (response.status !== 200) throw explain(response)
        return { do: 'next', output: { sent: true, pictures: some.length, picturesLeftOut: all.length - some.length } }
      },
    },
  },
})

/** With these three signs, a text could call everybody in the channel. Slack wants them written like this. */
const plain = (words: string): string => words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const GONE = /no_service|no_team|no_active_hooks|invalid_token/

/** Slack answers with one word. */
function explain(response: OutboundResponse): StepError {
  const said = response.text.trim().slice(0, 100)
  if (GONE.test(said)) return new StepError('signIn', 'This webhook is no longer in Slack. Make a new one there and enter its address here.')
  if (/channel_is_archived/.test(said)) return new StepError('permanent', 'The channel of this webhook was archived. Make a webhook for another channel.')
  if (/channel_not_found|user_not_found/.test(said)) return new StepError('permanent', 'The channel of this webhook is gone. Make a webhook for another channel.')
  if (/action_prohibited|posting_to_general_channel_denied/.test(said)) return new StepError('permanent', 'Somebody who manages this Slack does not allow messages from apps in this channel.')
  if (/invalid_blocks|invalid_attachments/.test(said)) return new StepError('badData', 'Slack could not show one of the pictures. It needs a public web address that starts with https://')
  return answerToError(response.status, said, response.headers)
}
