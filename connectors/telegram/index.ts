import { defineConnector, harmless, pictures, StepError, text, type ActionContext, type ActionResult, type Item } from '#connector-kit'
import type { Field, JsonObject } from '#shared'
import { ask, readChats, readMessages, SITE } from './api.ts'

const MOST = { characters: 4096, underPictures: 1024, pictures: 10, videoBytes: 20 * 1024 * 1024 }
const EVERY_CHAT = 'all'
/** Telegram takes about one message a second for each chat. Waiting this long is better than half a message. */
const LONGEST_PAUSE_MS = 60_000

const TOKEN = /^\d+:[\w-]{30,}$/

const words: Field = { key: 'text', label: 'Text', type: 'longText', help: `Telegram takes up to ${MOST.characters.toLocaleString('en')} characters.` }

export default defineConnector({
  key: 'telegram',
  name: 'Telegram',
  icon: '➤',
  version: '1.0.0',
  description: 'Writes to you, to a group or to a channel, and starts when somebody writes to your bot.',
  onlyIfSaid: /\btelegram\b/i,
  facts: {
    kind: 'messages',
    cost: 'Free.',
    approval: 'A bot of your own, which you make in Telegram in a minute. Nobody has to check it.',
    limits: 'One message a second for each chat, and 20 a minute for a group. A message has up to 4,096 characters, and 10 pictures or one video of up to 20 MB.',
  },
  signIns: {
    bot: {
      name: 'Your own bot',
      description: 'A bot is a small account in Telegram that Lintel writes with.',
      how: [
        'Open https://t.me/BotFather in Telegram, press “Start”, and send /newbot.',
        'Send a name for your bot, and then a user name that ends with “bot”.',
        'BotFather answers with a long token. Copy it, and paste it below.',
        'Open your new bot, press “Start” and write “Hello” to it. A bot can not write to you first.',
        'For a group or a channel, add the bot there. In a channel it has to be an administrator that may post. Then write something there, so that Lintel finds it.',
      ],
      fields: [{ key: 'token', label: 'Token of the bot', type: 'secret', required: true, help: 'It looks like 123456:ABC, only longer.' }],
      problems: (values) => (TOKEN.test(text(values, 'token').trim()) ? [] : ['This is not a whole token. It begins with numbers and a colon, and has no spaces in it. Copy it again from BotFather.']),
      sites: () => [SITE],
      // Telegram wants the token inside the address, and knows no other way.
      attach: (values, { url }) => {
        url.pathname = `/bot${text(values, 'token').trim()}${url.pathname}`
      },
      test: async (_values, request) => {
        await ask(request, 'getMe')
        return true
      },
    },
  },
  triggers: {
    newMessage: {
      name: 'When somebody writes to your bot',
      description: 'Starts for each new message with text, also from a group or a channel that the bot is in.',
      kind: 'check',
      connection: 'required',
      fields: [
        {
          key: 'chat',
          label: 'From which chat',
          type: 'dropdown',
          live: true,
          required: true,
          default: EVERY_CHAT,
          help: 'Everybody who finds your bot can write to it. If only your own messages should count, choose your chat. It is in this list when you wrote to the bot within the last day.',
        },
      ],
      choices: {
        chat: async (_input, request) => [{ value: EVERY_CHAT, label: 'Every chat' }, ...(await readChats(request))],
      },
      sample: { id: '1001', text: 'An idea for the next post: the stairs in the morning light.', from: 'Asha Rao', chat: '123456789', chatName: 'Asha Rao', time: '2026-12-26T10:00:00.000Z' },
      tells: ['text'],
      look: async (input, request) => {
        const chat = text(input, 'chat')
        return (await readMessages(request)).filter((message) => chat === EVERY_CHAT || message.chat === chat).map((message): Item => ({ key: message.id, data: { ...message } }))
      },
    },
  },
  actions: {
    send: {
      name: 'Send a message',
      description: 'Sends text with pictures or a video to you, a group or a channel.',
      connection: 'required',
      fields: [
        { key: 'chat', label: 'Where to', type: 'dropdown', live: true, required: true, help: 'If the chat is missing, write something to your bot, or in the group or channel that it is in. Then load the list again.' },
        words,
        { key: 'pictures', label: 'Pictures', type: 'pictures', help: `Up to ${MOST.pictures}. If there are more, the first ones go out.` },
        { key: 'video', label: 'Video', type: 'text', placeholder: 'https://', help: 'The web address of one video. One with more than 20 MB is left out, so put a link to it into the text.' },
      ],
      choices: {
        chat: async (_input, request) => {
          const chats = await readChats(request)
          if (chats.length === 0) throw new StepError('permanent', 'Nobody wrote to your bot within the last day, so Lintel does not know any chat. Open your bot in Telegram, write “Hello” to it, and then load this list again.')
          return chats
        },
      },
      sample: { id: '42', chat: 'Asha Rao', pictures: 2, picturesLeftOut: 0, videos: 0, videosLeftOut: 0 },
      shows: () => ({ text: 'text', pictures: 'pictures', video: 'video', most: MOST.characters }),
      // A bot can not read what it wrote, so nobody can look whether a message arrived.
      repeat: () => 'ask',
      really: () => 'This really sends a message in Telegram, right away.',
      slow: true,
      run: (input, context) => send(input, context),
    },
    answer: {
      name: 'Answer a message',
      description: 'Writes back into the chat that a message to your bot came from.',
      connection: 'required',
      fields: [{ key: 'chat', label: 'Chat', type: 'text', required: true, needsData: true, default: '{{trigger.chat}}', help: 'Pick “chat” from the message that you want to answer.' }, { ...words, required: true }],
      sample: { id: '43', chat: 'Asha Rao', pictures: 0, picturesLeftOut: 0, videos: 0, videosLeftOut: 0 },
      shows: () => ({ text: 'text', most: MOST.characters }),
      repeat: () => 'ask',
      really: () => 'This really sends an answer in Telegram, right away.',
      run: (input, context) => send(input, context),
    },
  },
})

async function send(input: JsonObject, { request, sizeOf }: ActionContext): Promise<ActionResult> {
  const chat = text(input, 'chat').trim()
  const said = text(input, 'text').trim()
  const all = pictures(input, 'pictures')
  const video = text(input, 'video').trim()
  if (said === '' && all.length === 0 && video === '') throw new StepError('badData', 'There is nothing to send: no text, no picture and no video.')
  if (all.length > 0 && video !== '') throw new StepError('badData', 'There are pictures and a video. A message can only have one of them.')
  if (said.length > MOST.characters) throw new StepError('badData', `The text has ${said.length} characters. Telegram takes at most ${MOST.characters}.`)

  const tooLarge = video !== '' && (await harmless(() => sizeOf({ address: video, kind: 'video' })).catch(unknownSize)) > MOST.videoBytes
  if (tooLarge && said === '') throw new StepError('badData', 'The video has more than 20 MB. Telegram does not take it, and there is no text to send instead.')
  const some = all.slice(0, MOST.pictures)
  const under: JsonObject = said !== '' && said.length <= MOST.underPictures ? { caption: said } : {}

  let first: JsonObject | undefined
  if (video !== '' && !tooLarge) first = await ask(request, 'sendVideo', { chat_id: chat, video, supports_streaming: true, ...under })
  else if (some.length === 1) first = await ask(request, 'sendPhoto', { chat_id: chat, photo: some[0]!.url, ...under })
  else if (some.length > 1) first = await ask(request, 'sendMediaGroup', { chat_id: chat, media: some.map(({ url }, i) => ({ type: 'photo', media: url, ...(i === 0 ? under : {}) })) })

  const wordsAlone = first === undefined || (said !== '' && !('caption' in under))
  if (wordsAlone) {
    const message = () => ask(request, 'sendMessage', { chat_id: chat, text: said })
    first = first === undefined ? await message() : await afterFiles(message, first)
  }
  return {
    do: 'next',
    output: {
      id: text(first!, 'id'),
      chat: text(first!, 'chat'),
      pictures: some.length,
      picturesLeftOut: all.length - some.length,
      videos: video !== '' && !tooLarge ? 1 : 0,
      videosLeftOut: tooLarge ? 1 : 0,
    },
  }
}

/** Some places do not say how large a video is. Then Telegram decides. */
function unknownSize(error: unknown): number {
  if (error instanceof StepError && error.kind === 'badData') return 0
  throw error
}

/** A long text goes out as a message of its own, right after the pictures. They are already there, so nothing may start from the beginning. */
async function afterFiles(message: () => Promise<JsonObject>, first: JsonObject): Promise<JsonObject> {
  try {
    await message().catch(async (error: unknown) => {
      const pause = error instanceof StepError && error.received === 'no' ? error.retryAfterMs : undefined
      if (pause === undefined || pause > LONGEST_PAUSE_MS) throw error
      await new Promise((done) => setTimeout(done, pause))
      return message()
    })
    return first
  } catch (error) {
    const why = error instanceof StepError ? error.message : 'Something inside Lintel broke.'
    throw new StepError('permanent', `The pictures or the video are in Telegram, but the text that belongs to them may be missing. ${why}`, { received: 'unknown' })
  }
}
