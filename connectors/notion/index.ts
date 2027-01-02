import { defineConnector, hasData, pictures, StepError, text, type Item, type Request } from '#connector-kit'
import type { Choice, Field, JsonObject, Picture } from '#shared'
import { call, readDatabases, readId, readList, SITE, wordsOf } from './api.ts'
import { readCells, readColumns, toFillIn, toProperties, type Column } from './columns.ts'
import { keepPictures, readContent, toBlocks } from './content.ts'

const NEWEST = 200
const MOST_PICTURES = 10
/** Each picture takes three requests, and a step has only fifty. */
const MOST_IN_COLUMNS = 3
/** With more new pages than this, reading them together takes fewer requests. */
const ONE_BY_ONE = 20
const MOST_OPTIONS = 30
const RIGHT_AWAY = 'right away'
const TOKEN = /^(ntn|secret)_\w{20,}$/
/** Notion says only in which minute a page was made. */
const MINUTE = 60_000

const database: Field = {
  key: 'database',
  label: 'Database',
  type: 'dropdown',
  live: true,
  required: true,
  help: 'If yours is missing, open it in Notion, choose “•••” and then “Connections”, and add your connection there.',
}
const cells: Field = { key: 'cells', label: 'What goes into each column', type: 'handOver', live: true, help: `A box that you leave empty is left alone. For files, up to ${MOST_IN_COLUMNS} pictures go in.` }

const choices = {
  database: (_input: JsonObject, request: Request) => readDatabases(request),
  cells: async (input: JsonObject, request: Request) => toFillIn(await readColumns(request, text(input, 'database'))),
}

const samplePage = {
  id: '1b2c3d4e-0000-4000-8000-000000000001',
  title: 'The stairs in the morning',
  link: 'https://www.notion.so/1b2c3d4e000040008000000000000001',
  time: '2026-12-26T10:00:00.000Z',
  cells: { Name: 'The stairs in the morning', Text: 'Light falls through the open stairs.', Ready: true },
}

export default defineConnector({
  key: 'notion',
  name: 'Notion',
  icon: '▤',
  version: '1.0.0',
  description: 'Adds pages to a database, fills in their columns, and starts when a page is ready.',
  onlyIfSaid: /\bnotion\b/i,
  facts: {
    kind: 'lists',
    cost: 'Free.',
    approval: 'A connection of your own, which sees only the pages that you add it to. In most workspaces only an owner can make one. Nobody has to check it.',
    limits: 'About three requests a second. On a free workspace, a picture can have up to 5 MB.',
  },
  signIns: {
    token: {
      name: 'Your own connection',
      description: 'A key that opens only those pages of Notion that you choose.',
      how: [
        'Open https://app.notion.com/developers and sign in. Choose “New connection”.',
        'Give it a name such as Lintel, choose “API token”, and create it.',
        'On “Content access”, choose “Edit access” and tick the database that Lintel should use.',
        'On “Configuration”, copy the token, and paste it below.',
      ],
      fields: [{ key: 'token', label: 'API token', type: 'secret', required: true, help: 'It begins with ntn_' }],
      problems: (values) => (TOKEN.test(text(values, 'token').trim()) ? [] : ['This is not a whole token. It begins with ntn_ and has no spaces in it. Copy it again in Notion.']),
      sites: () => [SITE],
      attach: (values, { headers }) => headers.set('authorization', `Bearer ${text(values, 'token').trim()}`),
      test: async (_values, request) => {
        await call(request, 'GET', 'users/me')
        return true
      },
    },
  },
  triggers: {
    newPage: {
      name: 'When a page is ready in a database',
      description: 'Starts once for each page, as soon as it is there or as soon as you fill in or tick a column that you choose.',
      kind: 'check',
      connection: 'required',
      fields: [
        database,
        {
          key: 'ready',
          label: 'When does a page count',
          type: 'dropdown',
          live: true,
          required: true,
          default: RIGHT_AWAY,
          help: 'A page that you make in Notion is empty at first. So something that you do last works best, such as ticking a checkbox “Ready”.',
        },
      ],
      choices: {
        database: choices.database,
        ready: async (input, request) => [
          { value: RIGHT_AWAY, label: 'As soon as it is made, even if it is still empty' },
          ...(await readColumns(request, text(input, 'database'))).flatMap(signsOf).map(({ value, label }) => ({ value, label })),
        ],
      },
      sample: samplePage,
      tells: ['cells'],
      look: async (input, request) => (await readReady(request, input)).map((page): Item => ({ key: text(page, 'id'), data: { id: text(page, 'id') } })).reverse(),
      read: async (input, where, request) => {
        const ids = (where as { id: string }[]).map(({ id }) => id)
        const pages: JsonObject[] = []
        if (ids.length <= ONE_BY_ONE) {
          for (const id of ids) pages.push(await readPage(request, id))
          return pages
        }
        const all = new Map((await readReady(request, input, { whole: true })).map((page) => [text(page, 'id'), page]))
        if (ids.some((id) => !all.has(id))) throw new StepError('temporary', 'Lintel could not read all the new pages in Notion at once. It looks again soon.')
        return ids.map((id) => whole(all.get(id)!))
      },
    },
  },
  actions: {
    addPage: {
      name: 'Add a page to a database',
      description: 'Makes a new page, with its columns, a text and pictures.',
      connection: 'required',
      fields: [
        database,
        cells,
        { key: 'text', label: 'Text on the page', type: 'longText', help: 'It stands on the page itself, below the columns.' },
        { key: 'pictures', label: 'Pictures on the page', type: 'pictures', help: `Up to ${MOST_PICTURES}. If there are more, the first ones go in. Notion keeps them, so they stay when they are deleted elsewhere.` },
      ],
      choices,
      sample: { id: samplePage.id, title: samplePage.title, link: samplePage.link, pictures: 2, picturesLeftOut: 0 },
      repeat: () => 'ask',
      really: () => 'This really adds a page to your database in Notion.',
      slow: true,
      // Notion has no key for "the same request again". So Lintel looks for a new page with this name.
      find: async (input, { request, since, others }) => {
        const columns = await readColumns(request, text(input, 'database'))
        const title = text((input['cells'] ?? {}) as JsonObject, columns.find(({ type }) => type === 'title')?.name ?? '').trim()
        const found = await query(request, text(input, 'database'), { filter: { timestamp: 'created_time', created_time: { on_or_after: new Date(Math.floor(since / MINUTE) * MINUTE).toISOString() } } })
        const known = others.map((other) => text((other ?? {}) as JsonObject, 'id'))
        const same = found.filter((page) => titleOf(page) === title && !known.includes(text(page, 'id')))
        if (same.length > 1) throw new StepError('permanent', 'There are several new pages with this name in Notion, so Lintel can not tell if this one is among them.')
        return same.length === 1 ? { ...about(same[0]!), ...countPictures(input) } : null
      },
      run: async (input, { request }) => {
        const columns = await readColumns(request, text(input, 'database'))
        const some = pictures(input, 'pictures').slice(0, MOST_PICTURES)
        const said = text(input, 'text').trim()
        const properties = await toProperties(columns, (input['cells'] ?? {}) as JsonObject, keepSome(request))
        if (Object.keys(properties).length === 0 && said === '' && some.length === 0) throw new StepError('badData', 'There is nothing to add, because every box is empty.')
        const children = toBlocks(said, some, await keepPictures(request, some))
        const page = await call(request, 'POST', 'pages', { parent: { type: 'data_source_id', data_source_id: text(input, 'database') }, properties, ...(children.length > 0 ? { children } : {}) })
        return { do: 'next', output: { ...about(page), ...countPictures(input) } }
      },
    },
    changePage: {
      name: 'Fill in columns of a page',
      description: 'Changes the columns of a page that is already there, such as its status after a post is out.',
      connection: 'required',
      fields: [pageBox('{{trigger.id}}'), database, cells],
      choices,
      problems: checkPage,
      sample: { id: samplePage.id, title: samplePage.title, link: samplePage.link },
      // The same words in the same columns a second time change nothing.
      repeat: () => 'safe',
      really: () => 'This really changes the page in Notion.',
      slow: true,
      run: async (input, { request }) => {
        const properties = await toProperties(await readColumns(request, text(input, 'database')), (input['cells'] ?? {}) as JsonObject, keepSome(request))
        if (Object.keys(properties).length === 0) throw new StepError('badData', 'There is nothing to fill in, because every box is empty.')
        return { do: 'next', output: about(await call(request, 'PATCH', `pages/${needId(input)}`, { properties })) }
      },
    },
    readPage: {
      name: 'Read a page',
      description: 'Gets the columns, the text and the pictures of a page. Links to pictures in Notion work only for an hour, so put this right before the step that uses them.',
      connection: 'required',
      fields: [pageBox('{{trigger.id}}')],
      problems: checkPage,
      sample: { ...samplePage, text: 'Light falls through the open stairs.\n\nWe left the wall as it was.', pictures: [{ url: 'https://example.com/stairs.jpg', alt: 'Open stairs in morning light' }], video: '' },
      tells: ['text'],
      repeat: () => 'safe',
      really: () => null,
      run: async (input, { request }) => {
        const id = needId(input)
        return { do: 'next', output: { ...(await readPage(request, id)), ...(await readContent(request, id)) } as unknown as JsonObject }
      },
    },
  },
})

const NEWEST_FIRST = [{ timestamp: 'created_time', direction: 'descending' }]
const CAN_BE_EMPTY = ['title', 'rich_text', 'number', 'multi_select', 'date', 'url', 'email', 'phone_number', 'files', 'people']

/** What can say that a page is ready, each with the question that Notion understands. */
function signsOf({ name, real, type, options }: Column): (Choice & { filter: JsonObject })[] {
  if (type === 'checkbox') return [{ value: name, label: `When “${name}” is ticked`, filter: { property: real, checkbox: { equals: true } } }]
  if (type === 'select' || type === 'status') return options.slice(0, MOST_OPTIONS).map((option) => ({ value: `${name} = ${option}`, label: `When “${name}” is “${option}”`, filter: { property: real, [type]: { equals: option } } }))
  return CAN_BE_EMPTY.includes(type) ? [{ value: name, label: `When something is in “${name}”`, filter: { property: real, [type]: { is_not_empty: true } } }] : []
}

/** The pages that count, the newest first. */
async function readReady(request: Request, input: JsonObject, { whole = false } = {}): Promise<JsonObject[]> {
  const database = text(input, 'database')
  const ready = text(input, 'ready')
  if (ready === RIGHT_AWAY) return query(request, database, {}, { whole })
  const sign = (await readColumns(request, database)).flatMap(signsOf).find(({ value }) => value === ready)
  if (!sign) throw new StepError('permanent', `The database has no “${ready}” any more. Choose again when a page counts.`)
  return query(request, database, { filter: sign.filter }, { whole })
}

/** Normally only the names of the pages, so that a long list stays short enough to read. */
function query(request: Request, database: string, what: JsonObject, { whole = false } = {}): Promise<JsonObject[]> {
  return readList(request, { path: `data_sources/${encodeURIComponent(database)}/query${whole ? '' : '?filter_properties=title'}`, body: { ...what, sorts: NEWEST_FIRST } }, NEWEST)
}

/** For columns with files. All of them share the same few places. */
function keepSome(request: Request): (some: Picture[]) => Promise<string[]> {
  let room = MOST_IN_COLUMNS
  return (some) => {
    const fitting = some.slice(0, room)
    room -= fitting.length
    return keepPictures(request, fitting)
  }
}

function pageBox(usual: string): Field {
  return { key: 'page', label: 'Page', type: 'text', required: true, default: usual, help: 'The ID of a page from an earlier step, or the link of a page.' }
}

function checkPage(input: JsonObject): string[] {
  const given = text(input, 'page').trim()
  return given === '' || hasData(input['page']) || readId(given) ? [] : ['This is not the link of a page in Notion. Open the page there, and copy its link.']
}

function needId(input: JsonObject): string {
  const id = readId(text(input, 'page'))
  if (!id) throw new StepError('badData', 'This is not a page of Notion. The box “Page” needs the ID of a page, or its link.')
  return id
}

function titleOf(page: JsonObject): string {
  const properties = (page['properties'] ?? {}) as Record<string, JsonObject>
  return wordsOf(Object.values(properties).find((property) => property['type'] === 'title')?.['title']).trim()
}

const about = (page: JsonObject) => ({ id: text(page, 'id'), title: titleOf(page), link: text(page, 'url') })

function countPictures(input: JsonObject): { pictures: number; picturesLeftOut: number } {
  const all = pictures(input, 'pictures').length
  return { pictures: Math.min(all, MOST_PICTURES), picturesLeftOut: Math.max(0, all - MOST_PICTURES) }
}

const whole = (page: JsonObject): JsonObject => ({ ...about(page), time: text(page, 'created_time'), cells: readCells((page['properties'] ?? {}) as JsonObject) })

const readPage = async (request: Request, id: string): Promise<JsonObject> => whole(await call(request, 'GET', `pages/${encodeURIComponent(id)}`))
