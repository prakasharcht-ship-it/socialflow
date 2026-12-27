/** Pretend versions of Instagram and Buffer. They answer in the form that the official documentation shows. */

export interface Call {
  method: string
  url: string
  headers: Headers | Record<string, string>
  body: string
}
export interface Answer {
  status?: number
  body?: unknown
  headers?: Record<string, string>
}

const PICTURE = 'https://scontent.example.net/v'

export class PretendInstagram {
  token = 'EAA-first-token'
  /** What you chose to share on the page of Meta. */
  accounts = [{ id: '1784', username: 'studio' }]
  /** Goes up each time, because Instagram gives new links again and again. */
  round = 0
  posts: { id: string; caption?: string; media: ('IMAGE' | 'VIDEO')[]; time: string; alt?: string; noLink?: boolean }[] = []
  /** Set to let Instagram answer with a problem. */
  problem: Answer | null = null

  answer(call: Call): Answer {
    const url = new URL(call.url)
    if (this.problem) return this.problem
    if (url.searchParams.get('access_token') !== this.token) {
      return { status: 400, body: { error: { message: 'Error validating access token: Session has expired', type: 'OAuthException', code: 190, fbtrace_id: 'x' } } }
    }
    const [, version, id, edge] = url.pathname.split('/')
    if (version !== 'v27.0') return { status: 400, body: { error: { message: 'Unknown version', type: 'OAuthException', code: 2635 } } }
    if (id === 'me' && edge === 'assigned_instagram_accounts') return { body: { data: this.accounts, paging: {} } }
    if (id === 'me') return { status: 400, body: { error: { message: 'Tried accessing nonexisting field (media)', type: 'OAuthException', code: 100 } } }
    this.round++
    if (edge === 'media' && this.accounts.some((account) => account.id === id)) return { body: { data: [...this.posts].reverse().map((post) => this.show(post)), paging: {} } }
    const post = this.posts.find((p) => p.id === id)
    if (post) return { body: this.show(post) }
    return { status: 400, body: { error: { message: `Unsupported get request. Object with ID '${id}' does not exist`, type: 'GraphMethodException', code: 100, error_subcode: 33 } } }
  }

  private show(post: PretendInstagram['posts'][number]) {
    const media = post.media.map((media_type, i) => ({
      id: `${post.id}${i}`,
      media_type,
      ...(post.noLink ? {} : { media_url: `${PICTURE}/${post.id}-${i}.${media_type === 'IMAGE' ? 'jpg' : 'mp4'}?round=${this.round}` }),
      ...(post.alt ? { alt_text: post.alt } : {}),
    }))
    const about = { id: post.id, ...(post.caption === undefined ? {} : { caption: post.caption }), permalink: `https://www.instagram.com/p/${post.id}/`, timestamp: post.time }
    return media.length > 1 ? { ...about, media_type: 'CAROUSEL_ALBUM', media_url: `${PICTURE}/cover.jpg`, children: { data: media } } : { ...media[0], ...about }
  }
}

export interface PretendPost {
  id: string
  text: string
  status: string
  dueAt: string | null
  createdAt: string
  assets: { id: string }[]
  /** For the tests: how it was sent. */
  sent: any
}

export class PretendBuffer {
  key = 'buffer-key-1'
  posts: PretendPost[] = []
  assets = new Map<string, { id: string; status: string; url: string }>()
  channels: any[] = [
    { id: 'chan-x', name: 'me', displayName: null, service: 'twitter', descriptor: 'Twitter Profile', isDisconnected: false, isLocked: false, organizationId: 'org1' },
    { id: 'chan-ig', name: 'studio', displayName: 'Studio', service: 'instagram', descriptor: 'Instagram Business', isDisconnected: false, isLocked: false, organizationId: 'org1' },
    { id: 'chan-li', name: 'studio', displayName: 'Studio Page', service: 'linkedin', descriptor: 'LinkedIn Page', isDisconnected: false, isLocked: false, organizationId: 'org1' },
  ]
  /** What an upload by address gives at first. */
  uploads: (url: string) => Answer | 'later' | null = () => null
  /** Runs before a post is created. Return an answer to give that instead. */
  beforeCreate: () => Answer | null = () => null
  /** Runs after a post was created. Return an answer to lose the real one. */
  afterCreate: () => Answer | null = () => null
  now: () => number

  constructor(now: () => number) {
    this.now = now
  }

  answer(call: Call): Answer {
    const url = new URL(call.url)
    const key = new Headers(call.headers).get('authorization')
    const body = JSON.parse(call.body)
    if (url.host === 'uploads.buffer.com') {
      if (key !== `Bearer ${this.key}`) return { status: 401, body: { error: 'Unauthorized' } }
      const special = this.uploads(body.url)
      if (special !== null && special !== 'later') return special
      const asset = { id: `asset${this.assets.size + 1}`, status: special === 'later' ? 'processing' : 'ready', url: body.url }
      this.assets.set(asset.id, asset)
      return { status: special === 'later' ? 202 : 200, body: { id: asset.id, status: asset.status, type: 'image' } }
    }
    if (key !== `Bearer ${this.key}`) return this.no('UNAUTHORIZED', 'Not authorized')
    const { query, variables } = body
    const input = variables?.input
    if (query.includes('createPost(')) return this.create(input)
    if (query.includes('account {')) return { body: { data: { account: { organizations: [{ id: 'org1', name: 'My organization' }] } } } }
    if (query.includes('$channels')) return { body: { data: { channels: this.channels, posts: { edges: [] }, assets: { edges: [] } } } }
    if (query.includes('channels(')) return { body: { data: { channels: this.channels } } }
    if (query.includes('channel(')) {
      const channel = this.channels.find((c) => c.id === input.id)
      return channel ? { body: { data: { channel } } } : this.no('NOT_FOUND', 'Channel not found')
    }
    if (query.includes('assets(')) {
      const found = input.ids.flatMap((id: string) => this.assets.get(id) ?? [])
      const answer = { body: { data: { assets: { edges: found.map((node: object) => ({ node: { ...node } })) } } } }
      return answer
    }
    if (query.includes('posts(')) {
      const start = Date.parse(input.filter.createdAt.start)
      const found = this.posts.filter((post) => input.filter.channelIds.includes(post.sent.channelId) && Date.parse(post.createdAt) >= start)
      return { body: { data: { posts: { edges: found.map(({ sent: _, ...node }) => ({ node })), pageInfo: { hasNextPage: false } } } } }
    }
    throw new Error(`The pretend Buffer does not know this: ${query}`)
  }

  no(code: string, message: string): Answer {
    return { body: { data: null, errors: [{ message, extensions: { code } }] } }
  }

  private create(input: any): Answer {
    const instead = this.beforeCreate()
    if (instead) return instead
    for (const { image } of input.assets) {
      const asset = this.assets.get(image.id)
      if (asset?.status !== 'ready') return { body: { data: { createPost: { __typename: 'InvalidInputError', message: `Asset ${image.id} is still processing.` } } } }
    }
    const now = new Date(this.now()).toISOString()
    const post = { id: `post${this.posts.length + 1}`, text: input.text, status: input.saveToDraft ? 'draft' : input.mode === 'shareNow' ? 'sending' : 'scheduled', dueAt: now, createdAt: now, assets: input.assets.map((a: any) => ({ id: a.image.id })), sent: input }
    this.posts.push(post)
    const { sent: _, ...node } = post
    return this.afterCreate() ?? { body: { data: { createPost: { __typename: 'PostActionSuccess', post: node } } } }
  }
}

/** Lets each address reach its own pretend app. */
export function route(call: Call, instagram: PretendInstagram, buffer: PretendBuffer): Answer {
  const { host } = new URL(call.url)
  if (host === 'graph.facebook.com') return instagram.answer(call)
  if (host === 'api.buffer.com' || host === 'uploads.buffer.com') return buffer.answer(call)
  throw new Error(`Nobody lives at ${host}`)
}

/** A cell that shows something else than it holds, such as a date. */
type Cell = string | number | boolean | null | { holds: number; shows: string }

interface PretendSheet {
  id: number
  title: string
  cells: Cell[][]
  /** How many rows there are, also empty ones. */
  rows: number
}

const letterOf = (at: number) => (at < 26 ? String.fromCharCode(65 + at) : `A${String.fromCharCode(65 + at - 26)}`)
const holds = (cell: Cell | undefined) => (cell !== null && typeof cell === 'object' ? cell.holds : (cell ?? ''))
const shows = (cell: Cell | undefined) => (cell !== null && typeof cell === 'object' ? cell.shows : String(cell ?? ''))

/** The parts of Google that Lintel uses, as its documentation describes them. */
export class PretendGoogle {
  clientId = '1234-abc.apps.googleusercontent.com'
  clientSecret = 'GOCSPX-pretend-secret'
  address = 'studio@example.com'
  access = ''
  refresh = '1//pretend-refresh-token'
  /** What you leave ticked on the page of Google. */
  gives = (asked: string) => asked
  testing = false
  switchedOn = ['gmail.googleapis.com', 'sheets.googleapis.com']
  sent: { from: string; to: string; subject: string; text: string }[] = []
  sheets: PretendSheet[] = [{ id: 0, title: 'My posts', cells: [], rows: 1000 }]
  spreadsheet = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd'
  /** Set it to let the next change arrive, while the answer gets lost. */
  loses = 0
  private asked = ''
  private made = 0

  get link(): string {
    return `https://docs.google.com/spreadsheets/d/${this.spreadsheet}/edit?gid=0#gid=0`
  }

  /** What you do on the page of Google. Gives the address that it sends you back to. */
  approve(page: string): string {
    const { searchParams: q, origin, pathname } = new URL(page)
    if (origin + pathname !== 'https://accounts.google.com/o/oauth2/v2/auth' || q.get('client_id') !== this.clientId || q.get('access_type') !== 'offline') throw new Error(`Google shows an error page for ${page}`)
    this.asked = q.get('scope')!
    return `${q.get('redirect_uri')}?${new URLSearchParams({ state: q.get('state')!, code: '4/pretend-code' })}`
  }

  route({ url: address, method, headers, body }: Call): Answer {
    const url = new URL(address)
    if (url.host === 'oauth2.googleapis.com') return this.token(new URLSearchParams(body))
    if (new Headers(headers).get('authorization') !== `Bearer ${this.access}`) return this.no(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.')
    if (url.host === 'openidconnect.googleapis.com') return { body: { sub: '1', email: this.address, email_verified: true } }
    if (!this.switchedOn.includes(url.host)) {
      return { status: 403, body: { error: { code: 403, status: 'PERMISSION_DENIED', message: 'The API has not been used in project 1234 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] } } }
    }
    const answer = url.host === 'gmail.googleapis.com' ? this.mail(JSON.parse(body)) : this.sheet(url, method, body)
    if (method === 'POST' && this.loses > 0 && !url.pathname.endsWith('ByDataFilter')) {
      this.loses--
      return this.no(500, 'INTERNAL', 'Internal error encountered.')
    }
    return answer
  }

  no(status: number, name: string, message: string): Answer {
    return { status, body: { error: { code: status, status: name, message } } }
  }

  private token(form: URLSearchParams): Answer {
    const good = form.get('client_id') === this.clientId && form.get('client_secret') === this.clientSecret
    if (!good) return { status: 401, body: { error: 'invalid_client', error_description: 'The provided client secret is invalid.' } }
    if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') !== this.refresh) return { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }
    this.access = `ya29.pretend-${++this.made}`
    const first = form.get('grant_type') === 'authorization_code'
    const scope = this.gives(this.asked).replace(/\bemail\b(?! )/, 'https://www.googleapis.com/auth/userinfo.email')
    return { body: { access_token: this.access, expires_in: 3599, scope, token_type: 'Bearer', ...(first ? { refresh_token: this.refresh } : {}), ...(this.testing ? { refresh_token_expires_in: 604_799 } : {}) } }
  }

  private mail({ raw }: { raw?: string }): Answer {
    if (!raw) return this.no(400, 'INVALID_ARGUMENT', "'raw' RFC822 payload message string or uploading message via /upload/* URL required")
    const [head, content] = atob(raw.replaceAll('-', '+').replaceAll('_', '/')).split('\r\n\r\n') as [string, string]
    const read = (base64: string) => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
    const lines = head.replace(/\r\n /g, ' ').split('\r\n').map((line) => line.split(/: (.*)/s) as [string, string])
    const of = (name: string) => lines.find(([key]) => key === name)![1]
    const subject = of('Subject').replace(/=\?UTF-8\?B\?([^?]*)\?= ?/g, (_, word: string) => read(word))
    this.sent.push({ from: of('From'), to: of('To'), subject, text: read(content.replaceAll('\r\n', '')) })
    return { body: { id: `mail-${this.sent.length}`, threadId: 't' } }
  }

  private sheet(url: URL, method: string, body: string): Answer {
    const [, id, what] = /^\/v4\/spreadsheets\/([\w-]+)(.*)$/.exec(url.pathname)!
    if (id !== this.spreadsheet) return this.no(404, 'NOT_FOUND', 'Requested entity was not found.')
    if (method === 'GET') return { body: { sheets: [...this.sheets.map((sheet) => ({ properties: { sheetId: sheet.id, title: sheet.title, sheetType: 'GRID' } })), { properties: { sheetId: 99, title: 'Chart', sheetType: 'OBJECT' } }] } }
    const given = JSON.parse(body)
    const find = (sheetId: number) => this.sheets.find((sheet) => sheet.id === sheetId)
    if (what === ':batchUpdate') {
      const { sheetId, rows, fields } = given.requests[0].appendCells
      const sheet = find(sheetId)
      if (!sheet) return this.no(400, 'INVALID_ARGUMENT', `Invalid requests[0].appendCells: No grid with id: ${sheetId}`)
      if (fields !== 'userEnteredValue') throw new Error('Google would change more than the values')
      for (const row of rows) sheet.cells.push(row.values.map(({ userEnteredValue: v }: any) => v?.numberValue ?? v?.stringValue ?? v?.boolValue ?? null))
      return { body: { spreadsheetId: id, replies: [{}] } }
    }
    const valueRanges = given.dataFilters.map(({ gridRange }: any) => {
      const { sheetId, startRowIndex = 0, endRowIndex, startColumnIndex = 0, endColumnIndex = 26 } = gridRange
      const sheet = find(sheetId)
      if (!sheet) return null
      const show = given.valueRenderOption === 'UNFORMATTED_VALUE' ? holds : shows
      const values = sheet.cells.slice(startRowIndex, endRowIndex ?? sheet.rows).map((row) => {
        const cells = row.slice(startColumnIndex, endColumnIndex).map(show)
        while (cells.at(-1) === '') cells.pop()
        return cells
      })
      while (values.length > 0 && values.at(-1)!.length === 0) values.pop()
      const range = `'${sheet.title}'!${letterOf(startColumnIndex)}${startRowIndex + 1}:${letterOf(endColumnIndex - 1)}${endRowIndex ?? sheet.rows}`
      return { valueRange: { range, majorDimension: 'ROWS', ...(values.length > 0 ? { values } : {}) }, dataFilters: [{ gridRange }] }
    })
    if (valueRanges.includes(null)) return this.no(400, 'INVALID_ARGUMENT', 'Invalid dataFilters[0]: No grid with id: 7')
    return { body: { spreadsheetId: id, valueRanges } }
  }
}
