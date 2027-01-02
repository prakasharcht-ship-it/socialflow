/** Pretend versions of Instagram and Buffer. They answer in the form that the official documentation shows. */

export interface Call {
  method: string
  url: string
  headers: Headers | Record<string, string>
  body: string
  bytes?: Uint8Array
  form?: FormData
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
  assets = new Map<string, { id: string; status: string; url: string; video?: { width: number; height: number; durationMs: number } }>()
  /** How large and long each video is. */
  film = { width: 1080, height: 1920, durationMs: 32_000 }
  /** How many pictures X takes. */
  mostOnX = 20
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
      const isVideo = body.metadata.filename.endsWith('.mp4')
      const asset = { id: `asset${this.assets.size + 1}`, status: special === 'later' ? 'processing' : 'ready', url: body.url, ...(isVideo ? { video: this.film } : {}) }
      this.assets.set(asset.id, asset)
      return { status: special === 'later' ? 202 : 200, body: { id: asset.id, status: asset.status, type: isVideo ? 'video' : 'image', ...(isVideo && special !== 'later' ? { video: this.film } : {}) } }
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
    const no = (message: string) => ({ body: { data: { createPost: { __typename: 'InvalidInputError', message } } } })
    const { service } = this.channels.find((channel) => channel.id === input.channelId)
    for (const { image, video } of input.assets) {
      const asset = this.assets.get((image ?? video).id)
      if (asset?.status !== 'ready') return no(`Asset ${(image ?? video).id} is still processing.`)
      if (Boolean(video) !== Boolean(asset.video)) return no('The kind of the asset is wrong.')
    }
    if (service === 'twitter' && input.text.length > 280) return no('Text is too long. The maximum length is 280 characters.')
    if (service === 'twitter' && input.assets.length > this.mostOnX) return no(`You can attach at most ${this.mostOnX} images.`)
    if (service === 'youtube') {
      const about = input.metadata?.youtube
      if (input.assets.length !== 1 || !input.assets[0].video) return no('YouTube posts require exactly one video.')
      if (!about?.title || about.title.length > 100 || !about.categoryId || /[<>]/.test(about.title + input.text)) return no('Title and category are required.')
    }
    const now = new Date(this.now()).toISOString()
    const post = { id: `post${this.posts.length + 1}`, text: input.text, status: input.saveToDraft ? 'draft' : input.mode === 'shareNow' ? 'sending' : 'scheduled', dueAt: now, createdAt: now, assets: input.assets.map((a: any) => ({ id: (a.image ?? a.video).id })), sent: input }
    this.posts.push(post)
    const { sent: _, ...node } = post
    return this.afterCreate() ?? { body: { data: { createPost: { __typename: 'PostActionSuccess', post: node } } } }
  }
}

/** Threads, as Meta's documentation describes it. */
export class PretendThreads {
  appId = '1234567890123456'
  appSecret = 'threads-app-secret-1'
  code = 'AQB-pretend-code'
  token = ''
  private made = 0
  private containers = new Map<string, { status: string; fields: Record<string, string>; asked: number; post?: string }>()
  posts: { id: string; text: string; time: string; media: string[]; permalink: string }[] = []
  /** Posts of others that were passed on. */
  reposts: string[] = []
  /** How often it says that a thing is still being fetched. */
  slow = 0
  /** How often it does not know a finished thing yet when it is to be published. */
  unknown = 0
  /** What it says about a file that it can not use. */
  broken = ''
  problem: Answer | null = null
  /** Set it to let the next post appear, while the answer gets lost. */
  loses = 0
  now: () => number

  constructor(now: () => number) {
    this.now = now
  }

  /** What you do on the page of Threads. Gives the address that it sends you back to. */
  approve(page: string): string {
    const { searchParams: q, origin, pathname } = new URL(page)
    if (origin + pathname !== 'https://threads.com/oauth/authorize' || q.get('client_id') !== this.appId || q.get('response_type') !== 'code' || q.get('scope') !== 'threads_basic,threads_content_publish') throw new Error(`Threads shows an error page for ${page}`)
    return `${q.get('redirect_uri')}?${new URLSearchParams({ code: this.code, state: q.get('state')! })}#_`
  }

  answer(call: Call): Answer {
    const url = new URL(call.url)
    const form = new URLSearchParams(call.method === 'POST' ? call.body : url.search)
    if (url.pathname === '/oauth/access_token') {
      const good = form.get('client_id') === this.appId && form.get('client_secret') === this.appSecret && form.get('code') === this.code && form.get('grant_type') === 'authorization_code'
      return good ? { body: { access_token: 'THQ-short', user_id: 17841400000000000 } } : { status: 400, body: { error_type: 'OAuthException', code: 400, error_message: 'Invalid platform app' } }
    }
    if (url.pathname === '/access_token' || url.pathname === '/refresh_access_token') {
      const good = url.pathname === '/access_token' ? form.get('access_token') === 'THQ-short' && form.get('client_secret') === this.appSecret : form.get('access_token') === this.token
      if (!good) return this.no(190, 'Error validating access token')
      this.token = `THQ-long-${++this.made}`
      return { body: { access_token: this.token, token_type: 'bearer', expires_in: 5_183_944 } }
    }
    if (new Headers(call.headers).get('authorization') !== `Bearer ${this.token}`) return this.no(190, 'Error validating access token: Session has expired')
    if (this.problem) return this.problem
    const [, version, id, edge] = url.pathname.split('/')
    if (version !== 'v1.0') return this.no(100, 'Unknown version')
    if (call.method === 'GET') {
      if (id === 'me' && edge === 'threads') {
        const kind = (media: string[]) => (media.length > 1 ? 'CAROUSEL_ALBUM' : media.length === 0 ? 'TEXT_POST' : media[0]!.endsWith('.mp4') ? 'VIDEO' : 'IMAGE')
        const mine = [...this.posts].reverse().map(({ id, text, time, permalink, media }) => ({ id, ...(text === '' ? {} : { text }), timestamp: time, permalink, media_type: kind(media) }))
        return { body: { data: [...this.reposts.map((id) => ({ id, media_type: 'REPOST_FACADE', timestamp: '2026-12-26T10:00:00+0000' })), ...mine].slice(0, Number(form.get('limit') ?? 25)) } }
      }
      if (id === 'me') return { body: { id: '99', username: 'studio' } }
      const container = this.containers.get(id!)
      if (container) {
        if (container.status === 'IN_PROGRESS' && ++container.asked > this.slow) container.status = this.broken ? 'ERROR' : 'FINISHED'
        return { body: { id, status: container.status, ...(container.status === 'ERROR' ? { error_message: this.broken } : {}) } }
      }
      const post = this.posts.find((one) => one.id === id)
      return post ? { body: { id, permalink: post.permalink } } : this.no(100, 'Unsupported get request')
    }
    if (id !== '99') return this.no(100, 'Unsupported post request')
    const fields = Object.fromEntries(form)
    if (edge === 'threads') {
      const children = fields['children']?.split(',') ?? []
      if (fields['media_type'] === 'CAROUSEL' && (children.length < 2 || children.length > 20 || children.some((child) => this.containers.get(child)?.fields['is_carousel_item'] !== 'true'))) return this.no(100, 'Param children is invalid')
      const loading = children.find((child) => this.containers.get(child)!.status !== 'FINISHED')
      if (loading) return this.no(100, `The children with IDs ${loading} are invalid, non-existent or expired.`)
      if (fields['media_type'] === 'TEXT' && !fields['text']) return this.no(100, 'Param text is required')
      if ((fields['text'] ?? '').length > 500) return this.no(100, 'Param text must be at most 500 characters long.')
      const made = `c${this.containers.size + 1}`
      this.containers.set(made, { status: 'IN_PROGRESS', fields, asked: 0 })
      return { body: { id: made } }
    }
    const container = this.containers.get(fields['creation_id'] ?? '')
    if (edge !== 'threads_publish' || !container) return this.no(24, 'The requested resource does not exist')
    if (container.post) return { body: { id: container.post } }
    if (container.status !== 'FINISHED') return this.no(24, 'The media is not ready')
    if (this.unknown-- > 0) return { status: 400, body: { error: { message: 'The requested resource does not exist', code: 24, error_user_msg: `The media with ID ${fields['creation_id']} cannot be found.` } } }
    const { media_type, image_url, video_url, children, text = '' } = container.fields
    const media = media_type === 'CAROUSEL' ? children!.split(',').map((child) => this.containers.get(child)!.fields['image_url']!) : [image_url ?? video_url ?? []].flat()
    container.post = `t${this.posts.length + 1}`
    this.posts.push({ id: container.post, text, time: new Date(this.now()).toISOString().replace('.000Z', '+0000'), media, permalink: `https://www.threads.com/@studio/post/${container.post}` })
    if (this.loses-- > 0) return { status: 500, body: { error: { message: 'An unknown error occurred', code: 1 } } }
    return { body: { id: container.post } }
  }

  no(code: number, message: string): Answer {
    return { status: 400, body: { error: { message, type: 'OAuthException', code } } }
  }
}

/** Lets each address reach its own pretend app. */
/** The parts of LinkedIn that Lintel uses, as its documentation describes them. */
export class PretendLinkedIn {
  clientId = '77abcdefghijkl'
  clientSecret = 'WPL_AP1.pretend-secret'
  code = 'AQT-pretend-code'
  token = ''
  private made = 0
  /** The versions that still work. */
  hasVersion = (_version: string) => true
  files = new Map<string, { kind: 'image' | 'video'; size: number; wanted: number; parts: number; done: boolean }>()
  posts: { id: string; author: string; commentary: string; content?: any }[] = []
  /** Runs before anything else. Return an answer to give that instead. */
  says: (method: string, url: URL) => Answer | null = () => null
  /** Set it to let the next post appear, while the answer gets lost. */
  loses = 0
  /** What it says about a video while it prepares it. */
  states = ['AVAILABLE']

  /** What you do on the page of LinkedIn. Gives the address that it sends you back to. */
  approve(page: string): string {
    const { searchParams: q, origin, pathname } = new URL(page)
    if (origin + pathname !== 'https://www.linkedin.com/oauth/v2/authorization' || q.get('client_id') !== this.clientId || q.get('response_type') !== 'code' || q.get('scope') !== 'openid profile w_member_social') throw new Error(`LinkedIn shows an error page for ${page}`)
    return `${q.get('redirect_uri')}?${new URLSearchParams({ code: this.code, state: q.get('state')! })}`
  }

  answer({ url: address, method, headers: given, body, bytes }: Call): Answer {
    const url = new URL(address)
    const headers = new Headers(given)
    if (url.pathname === '/oauth/v2/accessToken') {
      const form = new URLSearchParams(body)
      if (form.get('client_id') !== this.clientId || form.get('client_secret') !== this.clientSecret || form.get('code') !== this.code) return { status: 401, body: { error: 'invalid_client', error_description: 'Client authentication failed' } }
      this.token = `AQX-pretend-${++this.made}`
      return { body: { access_token: this.token, expires_in: 5_183_999, scope: 'openid,profile,w_member_social', token_type: 'Bearer' } }
    }
    if (headers.get('authorization') !== `Bearer ${this.token}`) return this.no(401, 'INVALID_ACCESS_TOKEN', 'Invalid access token')
    const said = this.says(method, url)
    if (said) return said
    if (url.pathname === '/v2/userinfo') return { body: { sub: 'me-1', name: 'A. Person' } }
    if (url.host === 'www.linkedin.com') {
      const file = this.files.get(decodeURIComponent(url.pathname.split('/')[2] ?? ''))
      if (method !== 'PUT' || !file || !bytes) throw new Error('This is not how a file gets to LinkedIn')
      file.size += bytes.length
      file.parts++
      file.done = file.kind === 'image'
      return { status: 201, headers: { etag: `"part-${file.parts}"` }, body: '' }
    }
    if (headers.get('x-restli-protocol-version') !== '2.0.0' || !/^20\d\d(0[1-9]|1[0-2])$/.test(headers.get('linkedin-version') ?? '')) throw new Error('LinkedIn needs a version')
    if (!this.hasVersion(headers.get('linkedin-version')!)) return this.no(426, 'NONEXISTENT_VERSION', 'Requested version is not active')
    const [, , what = '', urn = ''] = url.pathname.split('/')
    const action = url.searchParams.get('action')
    if (what === 'videos' && method === 'GET') return { body: { id: decodeURIComponent(urn), status: this.states.length > 1 ? this.states.shift() : this.states[0], processingFailureReason: 'UNSUPPORTED_CODEC' } }
    const sent = JSON.parse(body)
    if (action === 'initializeUpload') {
      const { owner, fileSizeBytes = 0 } = sent.initializeUploadRequest
      if (owner !== 'urn:li:person:me-1') return this.no(403, 'ACCESS_DENIED', 'Not your account')
      const kind = what === 'images' ? 'image' : 'video'
      const id = `urn:li:${kind}:f${this.files.size + 1}`
      this.files.set(id, { kind, size: 0, wanted: fileSizeBytes, parts: 0, done: false })
      const uploadUrl = `https://www.linkedin.com/dms-uploads/${encodeURIComponent(id)}/upload`
      if (kind === 'image') return { body: { value: { uploadUrl, image: id } } }
      const PART = 4_194_304
      return { body: { value: { video: id, uploadToken: 'token-1', uploadInstructions: Array.from({ length: Math.ceil(fileSizeBytes / PART) }, (_, i) => ({ uploadUrl: `${uploadUrl}?part=${i}`, firstByte: i * PART, lastByte: Math.min(fileSizeBytes, (i + 1) * PART) - 1 })) } } }
    }
    if (action === 'finalizeUpload') {
      const { video, uploadToken, uploadedPartIds } = sent.finalizeUploadRequest
      const file = this.files.get(video)!
      if (uploadToken !== 'token-1' || file.size !== file.wanted || uploadedPartIds.join() !== Array.from({ length: file.parts }, (_, i) => `part-${i + 1}`).join()) return this.no(400, 'BAD_REQUEST', 'The parts do not fit together')
      file.done = true
      return { body: '' }
    }
    if (what !== 'posts') throw new Error(`LinkedIn has nothing at ${url.pathname}`)
    const { author, commentary, visibility, lifecycleState, distribution, content } = sent
    if (author !== 'urn:li:person:me-1' || visibility !== 'PUBLIC' || lifecycleState !== 'PUBLISHED' || distribution.feedDistribution !== 'MAIN_FEED') return this.no(400, 'BAD_REQUEST', 'This is not a post')
    const used: string[] = content?.media ? [content.media.id] : (content?.multiImage?.images ?? []).map((one: any) => one.id)
    if (content?.multiImage && (used.length < 2 || used.length > 20)) return this.no(400, 'BAD_REQUEST', 'Between 2 and 20 images')
    if (used.some((id) => !this.files.get(id)?.done)) return this.no(400, 'BAD_REQUEST', 'A file is not there')
    if (this.posts.some((post) => post.commentary === commentary && this.posts.length > 0 && content === undefined)) return this.no(422, 'DUPLICATE_POST', 'Content is a duplicate of urn:li:share:7001')
    const id = `urn:li:share:${7001 + this.posts.length}`
    this.posts.push({ id, author, commentary, ...(content ? { content } : {}) })
    if (this.loses-- > 0) return this.no(500, 'INTERNAL_SERVER_ERROR', 'Something went wrong')
    return { status: 201, headers: { 'x-restli-id': id }, body: '' }
  }

  no(status: number, code: string, message: string): Answer {
    return { status, body: { status, code, message } }
  }
}

export function route(call: Call, instagram: PretendInstagram, buffer: PretendBuffer, threads?: PretendThreads, google?: PretendGoogle, linkedin?: PretendLinkedIn): Answer {
  const { host } = new URL(call.url)
  if (linkedin && host.endsWith('linkedin.com')) return linkedin.answer(call)
  if (google && host.endsWith('googleapis.com')) return google.route(call)
  if (threads && host === 'graph.threads.com') return threads.answer(call)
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
  switchedOn = ['gmail.googleapis.com', 'sheets.googleapis.com', 'youtube.googleapis.com']
  /** Whether this account has a channel on YouTube. */
  hasChannel = true
  videos: { id: string; time: string; size: number; snippet: any; status: any }[] = []
  private uploads = new Map<string, { about: any; video?: string }>()
  /** Runs when a whole video has arrived. Return an answer to lose the real one. */
  afterVideo: () => Answer | null = () => null
  /** Runs before anything else on YouTube. Return an answer to give that instead. */
  youtubeSays: (method: string, url: URL) => Answer | null = () => null
  now: () => number = () => 0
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

  route({ url: address, method, headers, body, bytes }: Call): Answer {
    const url = new URL(address)
    if (url.host === 'oauth2.googleapis.com') return this.token(new URLSearchParams(body))
    if (new Headers(headers).get('authorization') !== `Bearer ${this.access}`) return this.no(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.')
    if (url.host === 'openidconnect.googleapis.com') return { body: { sub: '1', email: this.address, email_verified: true } }
    if (!this.switchedOn.includes(url.host)) {
      return { status: 403, body: { error: { code: 403, status: 'PERMISSION_DENIED', message: 'The API has not been used in project 1234 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED', metadata: { consumer: 'projects/1234', service: url.host } }] } } }
    }
    if (url.host === 'youtube.googleapis.com') return this.youtubeSays(method, url) ?? this.youtube(url, method, new Headers(headers), body, bytes)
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

  private youtube(url: URL, method: string, headers: Headers, body: string, bytes?: Uint8Array): Answer {
    const snippetOf = (snippet: object) => ({ ...snippet, channelTitle: 'Studio films' })
    if (url.pathname === '/youtube/v3/channels') {
      return { body: this.hasChannel ? { items: [{ id: 'UC1', snippet: { title: 'Studio films' }, contentDetails: { relatedPlaylists: { likes: 'LL', uploads: 'UU1' } } }] } : { pageInfo: { totalResults: 0 } } }
    }
    if (url.pathname === '/youtube/v3/playlistItems') {
      if (url.searchParams.get('playlistId') !== 'UU1' || this.videos.length === 0) return { status: 404, body: { error: { code: 404, message: 'The playlist cannot be found.', errors: [{ reason: 'playlistNotFound' }] } } }
      return { body: { items: [...this.videos].reverse().map(({ id, time, snippet }) => ({ snippet: { ...snippetOf(snippet), publishedAt: time, resourceId: { kind: 'youtube#video', videoId: id } } })) } }
    }
    if (url.pathname !== '/upload/youtube/v3/videos') throw new Error(`YouTube has nothing at ${url.pathname}`)
    if (method === 'POST') {
      const about = JSON.parse(body)
      const { title, description } = about.snippet
      if (url.searchParams.get('uploadType') !== 'resumable' || url.searchParams.get('part') !== 'snippet,status') throw new Error('This is not how a video gets to YouTube')
      if (title === '' || title.length > 100 || /[<>]/.test(title)) return { status: 400, body: { error: { code: 400, message: 'The request metadata specifies an invalid or empty video title.', errors: [{ reason: 'invalidTitle' }] } } }
      if (description.length > 5000 || /[<>]/.test(description)) return { status: 400, body: { error: { code: 400, message: 'The request metadata specifies an invalid video description.', errors: [{ reason: 'invalidDescription' }] } } }
      const id = `upload-${this.uploads.size + 1}`
      this.uploads.set(id, { about })
      return { headers: { location: `${url.href}&upload_id=${id}` }, body: '' }
    }
    const upload = this.uploads.get(url.searchParams.get('upload_id') ?? '')
    if (!upload) return this.no(404, 'NOT_FOUND', 'Requested entity was not found.')
    const read = () => {
      const { id, snippet, status } = this.videos.find((video) => video.id === upload.video)!
      return { status: 201, body: { kind: 'youtube#video', id, snippet: snippetOf(snippet), status } }
    }
    if (headers.get('content-range') === 'bytes */*') return upload.video ? read() : { status: 308, body: '' }
    if (!bytes || upload.video) throw new Error('There is no video in it, or it is there already')
    upload.video = `video-${this.videos.length + 1}`
    this.videos.push({ id: upload.video, time: new Date(this.now()).toISOString(), size: bytes.length, ...upload.about })
    return this.afterVideo() ?? read()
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
