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
  token = 'IGAA-first-token'
  /** Goes up each time, because Instagram gives new links again and again. */
  round = 0
  renewals = 0
  posts: { id: string; caption?: string; media: ('IMAGE' | 'VIDEO')[]; time: string; alt?: string; noLink?: boolean }[] = []
  /** Set to let Instagram answer with a problem. */
  problem: Answer | null = null

  answer(call: Call): Answer {
    const url = new URL(call.url)
    if (this.problem) return this.problem
    if (url.searchParams.get('access_token') !== this.token) {
      return { status: 400, body: { error: { message: 'Error validating access token: Session has expired', type: 'OAuthException', code: 190, fbtrace_id: 'x' } } }
    }
    if (url.pathname === '/refresh_access_token') {
      this.token = `IGAA-token-${++this.renewals + 1}`
      return { body: { access_token: this.token, token_type: 'bearer', expires_in: 5_183_944 } }
    }
    const [, version, id, edge] = url.pathname.split('/')
    if (version !== 'v27.0') return { status: 400, body: { error: { message: 'Unknown version', type: 'OAuthException', code: 2635 } } }
    if (id === 'me' && edge === undefined) return { body: { data: [{ user_id: '1784', username: 'studio' }] } }
    this.round++
    if (id === 'me') return { body: { data: [...this.posts].reverse().map((post) => this.show(post)), paging: {} } }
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
  if (host === 'graph.instagram.com') return instagram.answer(call)
  if (host === 'api.buffer.com' || host === 'uploads.buffer.com') return buffer.answer(call)
  throw new Error(`Nobody lives at ${host}`)
}
