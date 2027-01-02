import type { Answer, Call } from './pretend.ts'

/** Pretend versions of Telegram, Discord, Slack and Notion. They answer in the form that the official documentation shows. */

interface Sent {
  method: string
  given: any
}

export class PretendTelegram {
  token = '123456789:AAF-pretend-token_that_is_long_enough'
  updates: any[] = []
  sent: Sent[] = []
  /** Runs before anything is sent. Return an answer to give that instead. */
  says: (method: string, given: any) => Answer | null = () => null
  /** How many messages arrive while their answer gets lost. */
  loses = 0

  write(text: string, chat: object = { id: 77, type: 'private', first_name: 'Asha', last_name: 'Rao' }, kind = 'message') {
    this.updates.push({ update_id: 1000 + this.updates.length, [kind]: { message_id: 1, date: 1_798_000_000, chat, ...(kind === 'message' ? { from: { id: 77, is_bot: false, first_name: 'Asha', last_name: 'Rao' } } : {}), ...(text === '' ? {} : { text }) } })
  }

  answer({ url, body }: Call): Answer {
    const [, bot, method] = new URL(url).pathname.split('/') as [string, string, string]
    if (bot !== `bot${this.token}`) return this.no(401, 'Unauthorized')
    if (method === 'getMe') return { body: { ok: true, result: { id: 1, is_bot: true, first_name: 'Lintel', username: 'lintel_bot' } } }
    const given = JSON.parse(body)
    const instead = this.says(method, given)
    if (instead) return instead
    if (method === 'getUpdates') {
      if (given.offset >= 0) throw new Error('This would use up the messages for every other workflow')
      return { body: { ok: true, result: this.updates.slice(given.offset) } }
    }
    if ((given.text ?? '').length > 4096 || (given.caption ?? '').length > 1024) return this.no(400, 'Bad Request: message is too long')
    if (method === 'sendMediaGroup' && (given.media.length < 2 || given.media.length > 10)) return this.no(400, 'Bad Request: wrong number of messages in the album')
    if (method === 'sendMessage' && !given.text) return this.no(400, 'Bad Request: message text is empty')
    this.sent.push({ method, given })
    const message = { message_id: this.sent.length, date: 1, chat: { id: given.chat_id, type: 'private', first_name: 'Asha', last_name: 'Rao' } }
    if (this.loses > 0) {
      this.loses--
      return this.no(502, 'Bad Gateway')
    }
    return { body: { ok: true, result: method === 'sendMediaGroup' ? given.media.map((_: unknown, i: number) => ({ ...message, message_id: message.message_id * 10 + i })) : message } }
  }

  no(status: number, description: string, parameters?: object): Answer {
    return { status, body: { ok: false, error_code: status, description, ...(parameters ? { parameters } : {}) } }
  }
}

export class PretendDiscord {
  secret = 'pretend-Discord_secret-that-is-very-long-0123456789abcdefghij'
  sent: { message: any; files: { name: string; type: string; size: number; field: string }[] }[] = []
  says: () => Answer | null = () => null
  loses = 0

  get address(): string {
    return `https://discord.com/api/webhooks/1190000000000000001/${this.secret}`
  }

  answer({ url: address, method, body, form }: Call): Answer {
    const url = new URL(address)
    if (url.pathname !== `/api/v10/webhooks/1190000000000000001/${this.secret}`) return { status: 404, body: { message: 'Unknown Webhook', code: 10015 } }
    if (method === 'GET') return { body: { type: 1, id: '1190000000000000001', name: 'Lintel', channel_id: '5', guild_id: '6', token: this.secret, url: this.address } }
    if (url.searchParams.get('wait') !== 'true') throw new Error('Then nobody hears whether it was saved')
    const instead = this.says()
    if (instead) return instead
    const message = JSON.parse(form ? (form.get('payload_json') as string) : body)
    if (message.allowed_mentions?.parse?.length !== 0) throw new Error('This could call everybody')
    if ([...(message.content ?? '')].length > 2000) return { status: 400, body: { message: 'Invalid Form Body', code: 50035 } }
    if (!message.content && !message.embeds && !form) return { status: 400, body: { message: 'Cannot send an empty message', code: 50006 } }
    const files = form ? [...form.entries()].filter((entry): entry is [string, File] => typeof entry[1] !== 'string').map(([field, { name, type, size }]) => ({ field, name, type, size })) : []
    this.sent.push({ message, files })
    if (this.loses > 0) {
      this.loses--
      return { status: 500, body: 'Internal' }
    }
    return { body: { id: `11900000000000000${10 + this.sent.length}`, content: message.content ?? '', channel_id: '5' } }
  }
}

export class PretendSlack {
  secret = 'pretendSecret0123456789ab'
  sent: any[] = []
  says: () => Answer | null = () => null

  get address(): string {
    return `https://hooks.slack.com/services/T0PRETEND/B0PRETEND/${this.secret}`
  }

  answer({ url, body }: Call): Answer {
    if (url !== this.address) return { status: 404, body: 'no_service' }
    const instead = this.says()
    if (instead) return instead
    const message = JSON.parse(body)
    if (!message.text) return { status: 400, body: 'no_text' }
    for (const block of message.blocks ?? []) {
      if (block.type === 'section' && block.text.text.length > 3000) return { status: 400, body: 'invalid_blocks' }
      if (block.type === 'image' && !block.alt_text) return { status: 400, body: 'invalid_blocks' }
    }
    this.sent.push(message)
    return { body: 'ok' }
  }
}

const words = (text: string) => [{ type: 'text', plain_text: text, text: { content: text } }]
const HAS_OPTIONS = ['select', 'status', 'multi_select']

interface NotionPage {
  id: string
  created_time: string
  properties: Record<string, any>
  children: any[]
}

export class PretendNotion {
  token = 'ntn_pretend0123456789pretend0123456789'
  id = '0a1b2c3d-0000-4000-8000-00000000000a'
  columns: Record<string, { type: string; options?: string[] }> = { Text: { type: 'rich_text' }, Ready: { type: 'checkbox' }, Name: { type: 'title' }, Status: { type: 'status', options: ['Idea', 'Ready to go', 'Posted'] } }
  shared = true
  pages: NotionPage[] = []
  uploads = new Map<string, { sent?: { type: string; size: number } }>()
  loses = 0
  says: (method: string, path: string) => Answer | null = () => null
  constructor(private now: () => number) {}

  /** What somebody does in Notion. */
  add(properties: Record<string, any>, children: any[] = []): NotionPage {
    // Notion says only the minute.
    const page = { id: `1b2c3d4e-0000-4000-8000-${String(this.pages.length + 1).padStart(12, '0')}`, created_time: new Date(Math.floor(this.now() / 60_000) * 60_000).toISOString(), properties, children }
    this.pages.push(page)
    return page
  }

  private show(page: NotionPage, only?: string) {
    const value = (type: string, given: any) => {
      if (type === 'title' || type === 'rich_text') return given?.[type]?.flatMap((part: any) => words(part.text.content)) ?? []
      if (type === 'files') return (given?.files ?? []).map((file: any) => (file.type === 'file_upload' ? { name: file.name, type: 'file', file: { url: `https://files.example.net/${file.file_upload.id}?fresh=${this.now()}`, expiry_time: '' } } : file))
      return given?.[type] ?? (type === 'checkbox' ? false : type === 'multi_select' ? [] : null)
    }
    const all = Object.entries(this.columns).filter(([, { type }]) => only === undefined || type === only)
    return { object: 'page', id: page.id, created_time: page.created_time, in_trash: false, url: `https://www.notion.so/${page.id.replaceAll('-', '')}`, properties: Object.fromEntries(all.map(([name, { type }]) => [name, { id: type === 'title' ? 'title' : name, type, [type]: value(type, page.properties[name]) }])) }
  }

  no(status: number, code: string, message: string): Answer {
    return { status, body: { object: 'error', status, code, message, request_id: 'x' } }
  }

  answer({ url: address, method, headers: given, body, form }: Call): Answer {
    const headers = new Headers(given)
    const url = new URL(address)
    const path = url.pathname.replace(/^\/v1\//, '')
    if (headers.get('authorization') !== `Bearer ${this.token}`) return this.no(401, 'unauthorized', 'API token is invalid.')
    if (headers.get('notion-version') !== '2025-09-03') return this.no(400, 'missing_version', 'Notion-Version header failed validation')
    const instead = this.says(method, path)
    if (instead) return instead
    if (path === 'users/me') return { body: { object: 'user', type: 'bot', bot: {} } }
    const asked = body === '' ? {} : JSON.parse(body)
    const listed = (all: any[], size: number, from: string | null) => {
      const start = Number(from ?? 0)
      return { body: { object: 'list', results: all.slice(start, start + size), has_more: start + size < all.length, next_cursor: start + size < all.length ? String(start + size) : null } }
    }
    const about = { object: 'data_source', id: this.id, title: words('Posts'), in_trash: false }
    if (path === 'search') return listed(this.shared ? [about] : [], asked.page_size, asked.start_cursor ?? null)
    if (path.startsWith('data_sources/') && (!this.shared || !path.startsWith(`data_sources/${this.id}`))) return this.no(404, 'object_not_found', 'Could not find data source.')
    if (path === `data_sources/${this.id}`) {
      return { body: { ...about, properties: Object.fromEntries(Object.entries(this.columns).map(([name, { type, options }]) => [name, { id: name, name, type, [type]: HAS_OPTIONS.includes(type) ? { options: (options ?? []).map((option) => ({ name: option })) } : {} }])) } }
    }
    if (path === `data_sources/${this.id}/query`) {
      if (asked.sorts?.[0]?.direction !== 'descending') throw new Error('The newest come first')
      const fits = (page: NotionPage) => {
        const { filter } = asked
        if (!filter) return true
        if (filter.timestamp) return page.created_time >= filter.created_time.on_or_after
        const column = this.columns[filter.property]
        if (!column) throw new Error(`There is no column ${filter.property}`)
        const { type } = column
        const is = (this.show(page).properties[filter.property] as any)[type]
        if (filter[type].equals !== undefined) return (type === 'checkbox' ? is : is?.name) === filter[type].equals
        return Array.isArray(is) ? is.length > 0 : is !== null
      }
      const all = [...this.pages].reverse().filter(fits)
      return listed(all.map((page) => this.show(page, url.searchParams.get('filter_properties') === 'title' ? 'title' : undefined)), asked.page_size, asked.start_cursor ?? null)
    }
    if (path === 'file_uploads') {
      const id = `f0000000-0000-4000-8000-${String(this.uploads.size + 1).padStart(12, '0')}`
      this.uploads.set(id, {})
      return { body: { object: 'file_upload', id, status: 'pending', filename: null, content_type: null } }
    }
    const [, upload] = /^file_uploads\/([\w-]+)\/send$/.exec(path) ?? []
    if (upload) {
      const file = form?.get('file')
      if (!(file instanceof File) || !this.uploads.has(upload)) return this.no(400, 'validation_error', 'body failed validation: body.file should be defined')
      this.uploads.set(upload, { sent: { type: file.type, size: file.size } })
      return { body: { object: 'file_upload', id: upload, status: 'uploaded', filename: file.name, content_type: file.type } }
    }
    const used = JSON.stringify(asked).match(/f0000000-[\w-]+/g) ?? []
    if (used.some((id) => !this.uploads.get(id)?.sent)) return this.no(400, 'validation_error', 'File upload is not uploaded.')
    const unknown = Object.keys(asked.properties ?? {}).find((name) => !this.columns[name])
    if (unknown) return this.no(400, 'validation_error', `${unknown} is not a property that exists.`)
    if (path === 'pages') {
      if (asked.parent?.data_source_id !== this.id || (asked.children ?? []).length > 100) return this.no(400, 'validation_error', 'body failed validation')
      const page = this.add(asked.properties, asked.children)
      if (this.loses > 0) {
        this.loses--
        return this.no(500, 'internal_server_error', 'Unexpected error occurred.')
      }
      return { body: this.show(page) }
    }
    const page = this.pages.find(({ id }) => path === `pages/${id}` || path === `blocks/${id}/children`)
    if (!page) return this.no(404, 'object_not_found', `Could not find page with ID: ${path}.`)
    if (path.startsWith('blocks/')) return listed(page.children.map((block) => this.showBlock(block)), Number(url.searchParams.get('page_size')), url.searchParams.get('start_cursor'))
    if (method === 'PATCH') Object.assign(page.properties, asked.properties)
    return { body: this.show(page) }
  }

  private showBlock(block: any) {
    const about = block[block.type]
    const file = about.file_upload ? { type: 'file', file: { url: `https://files.example.net/${about.file_upload.id}?fresh=${this.now()}` } } : {}
    const rich = (parts: any[]) => parts.flatMap((part) => words(part.text.content))
    return { object: 'block', type: block.type, [block.type]: { ...about, ...file, ...(about.rich_text ? { rich_text: rich(about.rich_text) } : {}), ...(about.caption ? { caption: rich(about.caption) } : {}) } }
  }
}

export interface Teams {
  telegram: PretendTelegram
  discord: PretendDiscord
  slack: PretendSlack
  notion: PretendNotion
}

/** Null if none of them lives there. */
export function routeTeams(call: Call, { telegram, discord, slack, notion }: Teams): Response | null {
  const { host } = new URL(call.url)
  if (host === 'scontent.example.net' && call.url.includes('.jpg')) return new Response(new Uint8Array(1200), { headers: { 'content-type': 'image/jpeg' } })
  if (host === 'files.example.net') return new Response(new Uint8Array(900), { headers: { 'content-type': 'image/png' } })
  const app = { 'api.telegram.org': telegram, 'discord.com': discord, 'hooks.slack.com': slack, 'api.notion.com': notion }[host]
  if (!app) return null
  const { status = 200, body, headers = {} } = app.answer(call)
  return typeof body === 'string' ? new Response(body, { status, headers }) : Response.json(body ?? null, { status, headers })
}
