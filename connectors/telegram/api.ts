import { harmless, readAnswer, StepError, text, type Request } from '#connector-kit'
import type { Choice, Json, JsonObject } from '#shared'

// Telegram's official Bot API. Documentation: https://core.telegram.org/bots/api
export const SITE = 'api.telegram.org'
/** Telegram keeps what people write to a bot for one day, and gives at most this many at once. */
const NEWEST = 100
const KINDS: Record<string, string> = { private: 'person', group: 'group', supergroup: 'group', channel: 'channel' }

export interface Message {
  id: string
  text: string
  from: string
  chat: string
  chatName: string
  time: string
}

/** Sends one request. For a message, it gives its ID and the name of the chat. */
export async function ask(request: Request, method: string, given: JsonObject = {}): Promise<JsonObject> {
  let answer = await post(request, method, given)
  // A group that grew gets a new ID. Telegram did nothing yet, and says where the group is now.
  const moved = object(answer.data['parameters'])['migrate_to_chat_id']
  if (moved !== undefined) answer = await post(request, method, { ...given, chat_id: moved })
  const { status, data } = answer
  if (data['ok'] !== true) throw explain(status, data)
  const result = Array.isArray(data['result']) ? data['result'][0] : data['result']
  const message = object(result)
  return { id: String(message['message_id'] ?? ''), chat: nameOf(object(message['chat'])) }
}

async function post(request: Request, method: string, body: JsonObject): Promise<{ status: number; data: JsonObject }> {
  const { status, text: said, cutShort } = await request(`https://${SITE}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status, data: object(readAnswer(said, cutShort)) }
}

/** Telegram says what is wrong in one sentence, and with a number. */
function explain(status: number, answer: JsonObject): StepError {
  const said = text(answer, 'description').slice(0, 300)
  const code = Number(answer['error_code'] ?? status)
  if (code === 401 || code === 404) return new StepError('signIn', 'Telegram does not know this token any more. Send /mybots to BotFather, choose your bot, copy its token again and enter it here.')
  if (code === 429) {
    const seconds = Number(object(answer['parameters'])['retry_after'])
    return new StepError('temporary', 'Telegram says the bot is writing too much at once.', seconds > 0 ? { retryAfterMs: seconds * 1000 } : {})
  }
  if (code === 403) return new StepError('permanent', `The bot may not write there. Perhaps it was blocked or removed, or it is not an administrator of the channel. Telegram said: ${said}`)
  if (code === 409) return new StepError('permanent', 'Another program already reads the messages of this bot. Make a bot that only Lintel uses.')
  if (/chat not found/i.test(said)) return new StepError('permanent', 'The bot does not find this chat. Write something to the bot, or add it to the group or channel again, and then choose the chat again.')
  if (code >= 400 && code < 500) return new StepError('badData', `Telegram did not accept the message. It said: ${said || 'nothing'}`)
  return new StepError('temporary', `Telegram has a problem of its own right now (${status}). It said: ${said || 'nothing'}`, { received: 'unknown' })
}

/** What came in lately, the oldest first. Reading it does not use it up, so several workflows can share a bot. */
async function readUpdates(request: Request): Promise<JsonObject[]> {
  const { status, data } = await harmless(() => post(request, 'getUpdates', { offset: -NEWEST, limit: NEWEST, allowed_updates: ['message', 'channel_post', 'my_chat_member'] }))
  if (data['ok'] === true && Array.isArray(data['result'])) return data['result'].map(object)
  if (status === 200) throw new StepError('temporary', 'There is more new in Telegram than Lintel can read at once.')
  return harmless(() => Promise.reject(explain(status, data)))
}

export async function readMessages(request: Request): Promise<Message[]> {
  return (await readUpdates(request)).flatMap((update): Message[] => {
    const message = object(update['message'] ?? update['channel_post'])
    const said = (text(message, 'text') || text(message, 'caption')).trim()
    // Telegram sends this one by itself when somebody opens the bot.
    if (said === '' || said === '/start') return []
    const chat = object(message['chat'])
    return [
      {
        id: String(update['update_id']),
        text: said,
        from: nameOf(object(message['from'])) || nameOf(chat),
        chat: String(chat['id']),
        chatName: nameOf(chat),
        time: new Date(Number(message['date']) * 1000).toISOString(),
      },
    ]
  })
}

export async function readChats(request: Request): Promise<Choice[]> {
  const found = new Map<string, Choice>()
  for (const update of (await readUpdates(request)).reverse()) {
    const chat = object(object(update['message'] ?? update['channel_post'] ?? update['my_chat_member'])['chat'])
    const value = String(chat['id'] ?? '')
    const kind = KINDS[text(chat, 'type')]
    if (value !== '' && kind && !found.has(value)) found.set(value, { value, label: `${nameOf(chat)} (${kind})` })
  }
  return [...found.values()]
}

/** People have a first name, groups and channels a title. */
function nameOf(whom: JsonObject): string {
  return text(whom, 'title') || [text(whom, 'first_name'), text(whom, 'last_name')].filter(Boolean).join(' ') || text(whom, 'username')
}

const object = (value: Json | undefined): JsonObject => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
