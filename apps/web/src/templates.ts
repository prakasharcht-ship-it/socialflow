import type { StepDefinition, WorkflowDefinition } from '#shared'
import { fromInstagram, PLACES, TONES, type PlaceKey } from './recipes.ts'
import { ownTimeZone } from './times.ts'

/** What people want to get done. The order is the one on the screen. */
export const GROUPS = {
  posts: { name: 'Social posts', detail: 'Post once, plan ahead, or find something to post about.' },
  news: { name: 'News and reading', detail: 'Keep an eye on websites and blogs without opening them.' },
  mail: { name: 'Email and reminders', detail: 'Emails that go out at the right moment.' },
  messages: { name: 'Messages and teams', detail: 'In Telegram, Slack or Discord, to yourself, your team or everybody who follows you.' },
  website: { name: 'Your own website', detail: 'What happens after somebody writes to you there.' },
  learn: { name: 'First steps', detail: 'Small examples to press and look at. They need no account and post nothing.' },
} as const

export type Group = keyof typeof GROUPS

export interface Template {
  /** Its address. Links to it have to go on working, so this never changes. */
  key: string
  group: Group
  title: string
  detail: string
  /** What has to be there before, apart from the accounts. */
  need?: string
  definition: WorkflowDefinition
  /** The part that opens first, where there is something to write in it. */
  opens?: string
  /** A form with a few questions builds it, so nobody has to fill in single steps. */
  form?: string
}

const answer = (what: string) => [{ name: 'text', what }]

function fromForm(place: PlaceKey): Template {
  const { name, detail, path } = PLACES[place]
  const direct = place === 'x' ? 'buffer' : place
  const { trigger, steps } = fromInstagram({ place, instagram: '', which: 'all', tone: TONES[0]!.value, about: '', askFirst: true, through: { connector: direct, connection: '' }, target: {} })
  return { key: path.split('/').at(-1)!, group: 'posts', title: `From Instagram to ${name}`, detail, definition: { trigger, steps }, form: path }
}

const newPost = { connector: 'instagram', trigger: 'newPost', every: 15, input: { which: 'all' } }
const everyMonday = { connector: 'schedule', trigger: 'time', input: { often: 'week', weekday: '1', time: '09:00', timeZone: ownTimeZone() } }
const newArticle = { connector: 'rss', trigger: 'newItem', every: 60, input: {} }
const enquiry = { connector: 'webhook', trigger: 'received', input: {} }
const button = { connector: 'manual', trigger: 'button', input: {} }
const newRow = (mark: string) => ({ connector: 'google-sheets', trigger: 'newRow', every: 15, input: { mark } })

const ask = (key: string, text: string, most?: number): StepDefinition => ({ key, connector: 'approval', action: 'ask', input: { text, pictures: '', ...(most ? { most } : {}) } })
const mail = (key: string, subject: string, text: string, to?: string): StepDefinition => ({ key, connector: 'gmail', action: 'send', input: { ...(to ? { to } : {}), subject, text } })
const addRow = (key: string, cells: Record<string, string>): StepDefinition => ({ key, connector: 'google-sheets', action: 'addRow', input: { cells } })
const tell = (key: string, app: 'telegram' | 'slack' | 'discord', text: string, more: Record<string, string> = {}): StepDefinition => ({ key, connector: app, action: 'send', input: { text, ...more } })
const addPage = (key: string, cells: Record<string, string>, text = ''): StepDefinition => ({ key, connector: 'notion', action: 'addPage', input: { cells, text, pictures: '' } })
/** The day as a sheet can sort it. */
const day = (key: string, date: string): StepDefinition => ({ key, connector: 'formatter', action: 'date', input: { date, add: 0, unit: 'days', timeZone: ownTimeZone(), look: 'computer', withTime: false } })

const FORM_NEEDS = 'A form on your website that can send what was typed to a web address. Form builders call this a webhook. The template expects the names name, email and message, and you can change them.'

/** Whole workflows. Only what is different for each person is still empty. */
export const TEMPLATES: Template[] = [
  ...(Object.keys(PLACES) as PlaceKey[]).map(fromForm),
  {
    key: 'posts-from-a-sheet',
    group: 'posts',
    title: 'Posts that you plan in a sheet',
    detail: 'You write into a Google sheet. Each new row is shown to you, and goes to your page after your tap.',
    need: 'A Google sheet with a column named Text.',
    definition: {
      trigger: newRow('Text'),
      steps: [ask('step1', '{{trigger.cells.Text}}', PLACES.linkedin.most), { key: 'step2', connector: 'buffer', action: 'createPost', input: { text: '{{step1.text}}', pictures: '', when: 'next' } }],
    },
  },
  {
    key: 'posts-on-their-day',
    group: 'posts',
    title: 'Each post on its own day',
    detail: 'Next to every text you write a day. You approve the text right away, and Lintel posts it on that day at nine in the morning.',
    need: 'A Google sheet with the columns Text and Date. Write the date in words, such as 31 January 2027, and before you write the text.',
    definition: {
      trigger: newRow('Text'),
      steps: [
        ask('step1', '{{trigger.cells.Text}}', PLACES.linkedin.most),
        { key: 'step2', connector: 'delay', action: 'untilDate', input: { date: '{{trigger.cells.Date}}', time: '09:00', timeZone: ownTimeZone() } },
        { key: 'step3', connector: 'buffer', action: 'createPost', input: { text: '{{step1.text}}', pictures: '', when: 'now' } },
      ],
    },
  },
  {
    key: 'posts-from-notion',
    group: 'posts',
    title: 'Posts that you plan in Notion',
    detail: 'You write a post on a page in Notion, put pictures below it and tick “Ready”. Lintel shows it to you, posts it after your tap, and ticks “Posted”.',
    need: 'A database in Notion with two checkboxes, named Ready and Posted.',
    definition: {
      trigger: { connector: 'notion', trigger: 'newPage', every: 15, input: { ready: 'Ready' } },
      steps: [
        { key: 'step1', connector: 'notion', action: 'readPage', input: { page: '{{trigger.id}}' } },
        { key: 'step2', connector: 'approval', action: 'ask', input: { text: '{{step1.text}}', pictures: '{{step1.pictures}}', most: PLACES.linkedin.most } },
        // Links to pictures in Notion work for one hour, and your tap can come later.
        { key: 'step3', connector: 'notion', action: 'readPage', input: { page: '{{trigger.id}}' } },
        { key: 'step4', connector: 'buffer', action: 'createPost', input: { text: '{{step2.text}}', pictures: '{{step3.pictures}}', when: 'next' } },
        { key: 'step5', connector: 'notion', action: 'changePage', input: { page: '{{trigger.id}}', cells: { Posted: 'yes' } } },
      ],
    },
  },
  {
    key: 'share-news',
    group: 'posts',
    title: 'Share news from a website',
    detail: 'When a website publishes an article, the AI writes a short post about it. You change it, approve it or say no.',
    definition: {
      trigger: newArticle,
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: {
            task: 'Write a post of at most 600 characters for LinkedIn about this article. Say in your own words what is interesting about it, and who published it. Use only what the text says. Write plain text without Markdown and without a link.',
            text: '{{trigger.title}}\n\n{{trigger.text}}\n\nPublished by {{trigger.from}}',
            answers: answer('The finished post'),
          },
        },
        ask('step2', '{{step1.text}}\n\n{{trigger.link}}', PLACES.linkedin.most),
        { key: 'step3', connector: 'buffer', action: 'createPost', input: { text: '{{step2.text}}', pictures: '', when: 'next' } },
      ],
    },
  },
  {
    key: 'three-ideas',
    group: 'posts',
    title: 'Three ideas every Monday',
    detail: 'The AI suggests what you could post this week. You find the ideas on the first page of Lintel.',
    need: 'One or two sentences about what you do. You write them into the first step.',
    opens: 'step1',
    definition: {
      trigger: everyMonday,
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: { task: 'Suggest three different posts for this week, each in two sentences: what to show, and what to say about it. This is what we do: (write it here)', text: '', answers: answer('The three ideas, with an empty line between them') },
        },
        ask('step2', '{{step1.text}}'),
      ],
    },
  },
  {
    key: 'list-of-posts',
    group: 'posts',
    title: 'A list of all your posts',
    detail: 'Each new Instagram post becomes a row in a Google sheet, with its date, text and link.',
    need: 'A Google sheet with the columns Date, Text and Link.',
    definition: {
      trigger: { connector: 'instagram', trigger: 'newPost', every: 60, input: { which: 'all' } },
      steps: [day('step1', '{{trigger.time}}'), addRow('step2', { Date: '{{step1.text}}', Text: '{{trigger.caption}}', Link: '{{trigger.link}}' })],
    },
  },
  {
    key: 'article-by-email',
    group: 'news',
    title: 'An email for each new article',
    detail: 'You get an email when a blog or a website publishes something, with the first lines and the link.',
    definition: { trigger: newArticle, steps: [mail('step1', '{{trigger.title}}', '{{trigger.text}}\n\n{{trigger.link}}\n\nFrom {{trigger.from}}')] },
  },
  {
    key: 'article-in-short',
    group: 'news',
    title: 'Every article in three sentences',
    detail: 'The AI sums up what a website publishes. You get three sentences and the link by email, and decide if you want to read more.',
    definition: {
      trigger: newArticle,
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: { task: 'Sum up this text in at most three short sentences. Use only what the text says. If it is only one sentence long, give it back as it is.', text: '{{trigger.title}}\n\n{{trigger.text}}', answers: answer('The three sentences') },
        },
        mail('step2', '{{trigger.title}}', '{{step1.text}}\n\n{{trigger.link}}\n\nFrom {{trigger.from}}'),
      ],
    },
  },
  {
    key: 'only-your-subject',
    group: 'news',
    title: 'Only the articles about your subject',
    detail: 'Lintel reads the title and the first lines of each article, and sends you an email only if your word is in them. The example looks for the word “design”.',
    opens: 'step1',
    definition: {
      trigger: newArticle,
      steps: [
        {
          key: 'step1',
          connector: 'filter',
          action: 'onlyIf',
          input: { match: 'any', rules: ['{{trigger.title}}', '{{trigger.text}}'].map((value) => ({ value, test: 'contains', compare: 'design' })) },
        },
        mail('step2', '{{trigger.title}}', '{{trigger.text}}\n\n{{trigger.link}}\n\nFrom {{trigger.from}}'),
      ],
    },
  },
  {
    key: 'reading-list',
    group: 'news',
    title: 'A reading list in a sheet',
    detail: 'Everything that a website publishes becomes a row in a Google sheet, to read when you have time.',
    need: 'A Google sheet with the columns Date, Title and Link.',
    definition: { trigger: newArticle, steps: [day('step1', ''), addRow('step2', { Date: '{{step1.text}}', Title: '{{trigger.title}}', Link: '{{trigger.link}}' })] },
  },
  {
    key: 'reading-list-in-notion',
    group: 'news',
    title: 'A reading list in Notion',
    detail: 'Everything that a website publishes becomes a page in your Notion database, with the first lines and the link.',
    need: 'A database in Notion with a column named Name, which every new one has, and a column named Link.',
    definition: { trigger: newArticle, steps: [addPage('step1', { Name: '{{trigger.title}}', Link: '{{trigger.link}}' }, '{{trigger.text}}')] },
  },
  {
    key: 'weekly-reminder',
    group: 'mail',
    title: 'A reminder every week',
    detail: 'An email on the day and at the time that you choose, to yourself or to your team.',
    opens: 'step1',
    definition: { trigger: everyMonday, steps: [mail('step1', 'What we want to finish this week', 'Good morning,\n\nplease write down in one sentence what you want to finish this week, and send it to everyone.')] },
  },
  {
    key: 'end-of-month',
    group: 'mail',
    title: 'On the last day of the month',
    detail: 'An email that reminds you of the invoices, or of whatever has to be done before a month ends.',
    opens: 'step1',
    definition: {
      trigger: { connector: 'schedule', trigger: 'time', input: { often: 'month', monthDay: 31, time: '09:00', timeZone: ownTimeZone() } },
      steps: [mail('step1', 'Today: the invoices of this month', 'Today is {{trigger.date}}, the last day of the month. Time to write the invoices.')],
    },
  },
  {
    key: 'ask-after-a-week',
    group: 'mail',
    title: 'Ask again after a week',
    detail: 'You note every offer that you send in a sheet. After seven days, Lintel shows you a friendly email that asks about it, and sends it after your tap.',
    need: 'A Google sheet with the columns Name, Email and Project. Fill in Project last, with a name that is different in every row.',
    definition: {
      trigger: newRow('Project'),
      steps: [
        { key: 'step1', connector: 'delay', action: 'for', input: { amount: 7, unit: 'days' } },
        ask('step2', 'Hello {{trigger.cells.Name}},\n\na week ago I sent you our offer for {{trigger.cells.Project}}. Do you have any questions about it? I am happy to explain it, or to change something.\n\nKind regards'),
        mail('step3', 'Our offer for {{trigger.cells.Project}}', '{{step2.text}}', '{{trigger.cells.Email}}'),
      ],
    },
  },
  {
    key: 'row-by-email',
    group: 'mail',
    title: 'An email for each new row',
    detail: 'When somebody adds a row to a shared sheet, you get an email with its title and a link to it.',
    need: 'A Google sheet with a column that is different in every row. The template expects the name Title.',
    definition: { trigger: newRow('Title'), steps: [mail('step1', 'New in the sheet: {{trigger.cells.Title}}', '{{trigger.cells.Title}}\n\n{{trigger.link}}')] },
  },
  {
    key: 'post-in-telegram',
    group: 'messages',
    title: 'Your Instagram posts in Telegram',
    detail: 'Every new post goes to your Telegram channel or group, with its text, its pictures or its video, and the link.',
    definition: { trigger: newPost, steps: [tell('step1', 'telegram', '{{trigger.caption}}\n\n{{trigger.link}}', { pictures: '{{trigger.pictures}}', video: '{{trigger.video}}' })] },
  },
  {
    key: 'news-in-telegram',
    group: 'messages',
    title: 'News as a short message',
    detail: 'When a website publishes something, the AI sums it up in two sentences, and Telegram brings them to your phone.',
    definition: {
      trigger: newArticle,
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: { task: 'Sum up this text in at most two short sentences. Use only what the text says. If it is only one sentence long, give it back as it is.', text: '{{trigger.title}}\n\n{{trigger.text}}', answers: answer('The two sentences') },
        },
        tell('step2', 'telegram', '{{trigger.title}}\n\n{{step1.text}}\n\n{{trigger.link}}'),
      ],
    },
  },
  {
    key: 'idea-to-caption',
    group: 'messages',
    title: 'Send an idea, get a caption',
    detail: 'You write a few words to your bot in Telegram, wherever you are. A few minutes later it answers with a finished caption.',
    need: 'Choose your own chat in the first part, so that the bot writes only for you.',
    definition: {
      trigger: { connector: 'telegram', trigger: 'newMessage', every: 5, input: {} },
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: { task: 'Turn this idea into a caption for Instagram of at most 500 characters. Use only what the idea says, and invent no facts, names or numbers. Write plain text without Markdown.', text: '{{trigger.text}}', answers: answer('The finished caption') },
        },
        { key: 'step2', connector: 'telegram', action: 'answer', input: { chat: '{{trigger.chat}}', text: '{{step1.text}}' } },
      ],
    },
  },
  {
    key: 'post-in-discord',
    group: 'messages',
    title: 'Show new posts in your Discord',
    detail: 'Every new Instagram post appears in a channel of your Discord server, with its pictures and the link. For a reel, it is the text and the link.',
    definition: { trigger: newPost, steps: [tell('step1', 'discord', '{{trigger.caption}}\n\n{{trigger.link}}', { pictures: '{{trigger.pictures}}' })] },
  },
  {
    key: 'monday-in-slack',
    group: 'messages',
    title: 'Start the week in Slack',
    detail: 'Every Monday morning, your team gets a question in a channel. You choose the words, the day and the time.',
    opens: 'step1',
    definition: { trigger: everyMonday, steps: [tell('step1', 'slack', 'Good morning, everyone.\n\nWhat do you want to finish this week? Please answer in one sentence.')] },
  },
  {
    key: 'enquiry-in-slack',
    group: 'messages',
    title: 'Tell your team about each enquiry',
    detail: 'When somebody writes to you through your website, the whole message appears in a Slack channel right away.',
    need: FORM_NEEDS,
    definition: { trigger: enquiry, steps: [tell('step1', 'slack', '{{trigger.body.name}} wrote to us:\n\n{{trigger.body.message}}\n\n{{trigger.body.email}}')] },
  },
  {
    key: 'enquiries-in-notion',
    group: 'website',
    title: 'Enquiries from your website in Notion',
    detail: 'What people type into your contact form becomes a page in your Notion database, with the message on it.',
    need: `${FORM_NEEDS} You also need a database in Notion with the columns Name and Email.`,
    definition: { trigger: enquiry, steps: [addPage('step1', { Name: '{{trigger.body.name}}', Email: '{{trigger.body.email}}' }, '{{trigger.body.message}}')] },
  },
  {
    key: 'enquiries-in-a-sheet',
    group: 'website',
    title: 'Enquiries from your website in a sheet',
    detail: 'What people type into your contact form becomes a row in a Google sheet, with the day it came.',
    need: `${FORM_NEEDS} You also need a Google sheet with the columns Date, Name, Email and Message.`,
    definition: {
      trigger: enquiry,
      steps: [day('step1', ''), addRow('step2', { Date: '{{step1.text}}', Name: '{{trigger.body.name}}', Email: '{{trigger.body.email}}', Message: '{{trigger.body.message}}' })],
    },
  },
  {
    key: 'answer-an-enquiry',
    group: 'website',
    title: 'Answer an enquiry with one tap',
    detail: 'The AI writes an answer to what somebody asked in your contact form. You change it or approve it, and only then it goes out from your own address.',
    need: FORM_NEEDS,
    opens: 'step1',
    definition: {
      trigger: enquiry,
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: {
            task: 'Write a short and friendly answer to this enquiry. Thank the person, say in one sentence what you understood, and say that we will write again soon. Promise nothing else, and name no price and no date.',
            text: 'From {{trigger.body.name}}:\n\n{{trigger.body.message}}',
            answers: answer('The finished answer, from the greeting to the end'),
          },
        },
        ask('step2', '{{step1.text}}'),
        mail('step3', 'Your message to us', '{{step2.text}}', '{{trigger.body.email}}'),
      ],
    },
  },
  {
    key: 'sort-enquiries',
    group: 'website',
    title: 'Hear at once about new projects',
    detail: 'Every enquiry goes into a sheet. If it is about a project, you also get an email right away. The example looks for the words “project” and “build”.',
    need: `${FORM_NEEDS} You also need a Google sheet with the columns Name, Email and Message.`,
    opens: 'step1',
    definition: {
      trigger: enquiry,
      steps: [
        {
          key: 'step1',
          connector: 'paths',
          action: 'choose',
          input: { branches: [{ id: 'project', name: 'About a project', match: 'any', rules: ['project', 'build'].map((compare) => ({ value: '{{trigger.body.message}}', test: 'contains', compare })) }] },
        },
        { ...mail('step2', 'A new project? {{trigger.body.name}} wrote to you', '{{trigger.body.message}}\n\n{{trigger.body.email}}'), inside: { step: 'step1', branch: 'project' } },
        addRow('step3', { Name: '{{trigger.body.name}}', Email: '{{trigger.body.email}}', Message: '{{trigger.body.message}}' }),
      ],
    },
  },
  {
    key: 'is-my-website-up',
    group: 'website',
    title: 'Hear about it when your website is down',
    detail: 'Every hour, Lintel opens your website. If it does not answer, Lintel tries a few more times, and then sends you an alert.',
    need: 'Alerts on your phone or by email. You switch them on in Settings.',
    opens: 'step1',
    definition: {
      trigger: { connector: 'schedule', trigger: 'time', input: { often: 'hour', minute: 0, timeZone: ownTimeZone() } },
      steps: [{ key: 'step1', connector: 'http-request', action: 'send', input: { method: 'GET' } }],
    },
  },
  {
    key: 'small-example',
    group: 'learn',
    title: 'How data goes from step to step',
    detail: 'You type a name, the AI writes a welcome for it, and Lintel shows it to you.',
    definition: {
      trigger: button,
      steps: [
        { key: 'step1', connector: 'filter', action: 'onlyIf', input: { match: 'all', rules: [{ value: '{{trigger.body.name}}', test: 'exists', compare: '' }] } },
        { key: 'step2', connector: 'ai-text', action: 'write', input: { task: 'Write one friendly sentence that welcomes this person to our studio.', text: '{{trigger.body.name}}', answers: answer('The sentence') } },
        ask('step3', '{{step2.text}}'),
      ],
    },
  },
  {
    key: 'two-ways',
    group: 'learn',
    title: 'How a workflow splits in two',
    detail: 'You type a name. Lintel does one thing for Asha, and another thing for everybody else.',
    definition: {
      trigger: button,
      steps: [
        { key: 'step1', connector: 'paths', action: 'choose', input: { branches: [{ id: 'asha', name: 'For Asha', match: 'all', rules: [{ value: '{{trigger.body.name}}', test: 'is', compare: 'Asha' }] }] } },
        { ...ask('step2', 'This is the branch for Asha.'), inside: { step: 'step1', branch: 'asha' } },
        { ...ask('step3', 'This is the branch for everybody else. You typed {{trigger.body.name}}.'), inside: { step: 'step1', branch: 'otherwise' } },
      ],
    },
  },
  {
    key: 'one-by-one',
    group: 'learn',
    title: 'How steps repeat for a list',
    detail: 'Lintel goes through three lines, and the AI writes one sentence for each of them. Then you see all three together.',
    definition: {
      trigger: button,
      steps: [
        { key: 'step1', connector: 'loop', action: 'each', input: { list: 'A sketch on paper\nA model on the table\nThe finished house', most: 20 } },
        { key: 'step2', connector: 'ai-text', action: 'write', input: { task: 'Write one short sentence that could stand under a photo of this.', text: '{{step1.item}}', answers: answer('The sentence') }, inside: { step: 'step1', branch: 'each' } },
        { key: 'step3', connector: 'formatter', action: 'list', input: { list: '{{step1.results}}', part: 'text', how: 'all', between: 'line' } },
        ask('step4', '{{step3.text}}'),
      ],
    },
  },
]

export const templateAt = (key: string): Template | undefined => TEMPLATES.find((template) => template.key === key)

/** The templates in which all of these apps work. */
export const templatesWith = (...apps: string[]): Template[] => TEMPLATES.filter(({ definition: { trigger, steps } }) => apps.every((app) => trigger.connector === app || steps.some((step) => step.connector === app)))
