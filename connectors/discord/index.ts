import { answerToError, defineConnector, pictures, readAnswer, StepError, text, type OutboundResponse } from '#connector-kit'
import type { JsonObject } from '#shared'

// Discord's official webhooks. Documentation: https://docs.discord.com/developers/resources/webhook
const SITE = 'discord.com'
const ADDRESS = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)\/?$/
/** A longer text goes into a box of its own, which has room for more. */
const MOST = { characters: 2000, inBox: 4096, pictures: 10, alt: 1024 }

export default defineConnector({
  key: 'discord',
  name: 'Discord',
  icon: '◗',
  version: '1.0.0',
  description: 'Writes into a channel of your Discord server.',
  onlyIfSaid: /\bdiscord\b/i,
  facts: {
    kind: 'messages',
    cost: 'Free.',
    approval: 'A webhook, which you make in the settings of your own server. You need the permission “Manage Webhooks” there. Nobody has to check it.',
    limits: 'A message has up to 4,096 characters and 10 pictures. Each connection writes into one channel, and can not read anything.',
  },
  signIns: {
    webhook: {
      name: 'A webhook of your channel',
      description: 'A secret web address that Lintel sends messages to. They appear in one channel.',
      how: [
        'Open Discord on a computer. Open the settings of your server, and then “Integrations”.',
        'Press “Create Webhook”. If there are some already, open “Webhooks” and make a new one.',
        'Open the new webhook. Give it a name, and choose the channel that it writes into.',
        'Press “Copy Webhook URL”, and paste it below. Whoever has this address can write into your channel, so show it to nobody.',
      ],
      fields: [{ key: 'address', label: 'Webhook URL', type: 'secret', required: true, help: 'It begins with https://discord.com/api/webhooks/' }],
      problems: (values) => (ADDRESS.test(text(values, 'address').trim()) ? [] : ['This is not the address of a webhook. It begins with https://discord.com/api/webhooks/ and ends with a long secret. Copy it again in Discord.']),
      sites: () => [SITE],
      attach: (values, { url }) => {
        const [, id, secret] = ADDRESS.exec(text(values, 'address').trim())!
        url.pathname = `/api/v10/webhooks/${id}/${secret}`
      },
      test: async (_values, request) => {
        const response = await request(`https://${SITE}/`)
        if (response.status !== 200) throw explain(response)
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
        { key: 'text', label: 'Text', type: 'longText', help: `Up to ${MOST.inBox.toLocaleString('en')} characters. A video does not go along, so put a link to it into the text.` },
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: `Up to ${MOST.pictures}. If there are more, the first ones go out. Discord keeps them.` },
        { key: 'name', label: 'Name that it shows', type: 'text', help: 'If this is empty, Discord shows the name of the webhook.' },
      ],
      sample: { id: '1190000000000000000', pictures: 2, picturesLeftOut: 0 },
      shows: () => ({ text: 'text', pictures: 'pictures', most: MOST.inBox }),
      // A webhook can not read the channel, so nobody can look whether a message arrived.
      repeat: () => 'ask',
      really: () => 'This really sends a message into your Discord channel, right away.',
      slow: true,
      run: async (input, { request }) => {
        const said = text(input, 'text').trim()
        const all = pictures(input, 'pictures')
        const some = all.slice(0, MOST.pictures)
        const name = text(input, 'name').trim()
        // Discord counts an emoji as one.
        const length = [...said].length
        if (length === 0 && all.length === 0) throw new StepError('badData', 'There is nothing to send: no text and no picture.')
        if (length > MOST.inBox) throw new StepError('badData', `The text has ${length} characters. Discord takes at most ${MOST.inBox}.`)
        const message: JsonObject = {
          ...(length === 0 ? {} : length <= MOST.characters ? { content: said } : { embeds: [{ description: said }] }),
          ...(name === '' ? {} : { username: name }),
          // The text can come from anywhere, so “@everyone” in it wakes up nobody.
          allowed_mentions: { parse: [] },
          ...(some.length === 0 ? {} : { attachments: some.map(({ alt }, id) => ({ id, ...(alt === '' ? {} : { description: alt.slice(0, MOST.alt) }) })) }),
        }
        const body = JSON.stringify(message)
        const response = await request(`https://${SITE}/?wait=true`, {
          method: 'POST',
          ...(some.length === 0
            ? { headers: { 'content-type': 'application/json' }, body }
            : { form: { fields: { payload_json: body }, pictures: some.map(({ url }, i) => ({ name: `files[${i}]`, address: url })) } }),
        })
        if (response.status !== 200) throw explain(response)
        return { do: 'next', output: { id: text(object(response), 'id'), pictures: some.length, picturesLeftOut: all.length - some.length } }
      },
    },
  },
})

const GONE = [10015, 50027]
const TOO_LARGE = [40005, 50045]
const IS_A_FORUM = 220001

function explain(response: OutboundResponse): StepError {
  const answer = object(response)
  const code = Number(answer['code'])
  const { status } = response
  if (status === 401 || status === 404 || GONE.includes(code)) return new StepError('signIn', 'This webhook is no longer in Discord. Make a new one there and enter its address here.')
  if (code === IS_A_FORUM) return new StepError('permanent', 'This channel is a forum, where every message needs a title. Open the webhook in Discord and choose a normal text channel.')
  if (status === 413 || TOO_LARGE.includes(code)) return new StepError('badData', 'The pictures are too large for Discord.')
  const seconds = Number(answer['retry_after'])
  if (status === 429 && seconds > 0) return new StepError('temporary', 'Discord says there are too many messages at once.', { retryAfterMs: Math.ceil(seconds * 1000) })
  return answerToError(status, readAnswer(response.text, response.cutShort), response.headers)
}

function object({ text: said, cutShort }: OutboundResponse): JsonObject {
  const answer = readAnswer(said, cutShort)
  return typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? answer : {}
}
