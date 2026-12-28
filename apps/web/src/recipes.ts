import type { JsonObject, StepDefinition, WorkflowDefinition } from '#shared'
import { ownTimeZone } from './times.ts'

/** Each tone with how to go about it. A caption is already written with care, so most of it can stay. */
export const TONES = [
  {
    value: 'warm',
    label: 'Warm and professional',
    words: 'Warm and professional, as someone who loves their work and explains it simply.',
    how: 'Edit it, do not retell it: keep its sentences and their order, and change only what these points ask for.',
    short: 'Choose the sentences of it that say the most, and keep their words and their order.',
  },
  {
    value: 'factual',
    label: 'Short and factual',
    words: 'Short and factual.',
    how: 'Say in short, plain sentences what it is and what is special about it. Cut decoration, never information.',
    short: 'Say in short, plain sentences what it is and what is special about it.',
  },
  {
    value: 'story',
    label: 'Like a short story',
    words: 'Like a short story.',
    how: 'Begin with the problem or the idea, then tell how it was solved. Use its own sentences wherever they fit.',
    short: 'Say in few sentences what the problem or the idea was, and how it was solved. Use its own words wherever they fit.',
  },
]

type Tone = (typeof TONES)[number]

/** A network that posts from Instagram can go to. */
export interface Place {
  /** The address of its setup form. */
  path: string
  name: string
  /** What the form says about it. */
  detail: string
  /** The most characters that its text may have. */
  most: number
  task: (tone: Tone) => string[]
  answers: { name: string; what: string; most?: number }[]
}

const FACTS = 'Every fact, name, number and reason'
const NOTHING_NEW = '- Add nothing: no new facts, names, praise, feelings or questions, and no phrases such as “we are pleased to announce”. A caption of a few words stays a post of a few words.'
const ONLY_ON_INSTAGRAM = '- Take out emojis and what only makes sense on Instagram, such as “link in bio”, “more in our stories”, “swipe”, “tag someone” or “tell us below”. A real question to the readers stays.'
const SPELLING = '- Correct slang and spelling mistakes.'
const PARAGRAPHS = '- Short paragraphs, each with one thought in one to three sentences. Always leave an empty line between two paragraphs.'
const HASHTAGS = '- End with at most three hashtags in a paragraph of their own. Take them from the caption if it has some.'

const inShort = (what: string, characters: number, { words, short }: Tone): string[] => [
  `Turn this Instagram caption into ${what} of at most ${characters} characters. ${short}`,
  `- Tone: ${words}`,
  `- ${FACTS} that you use keeps its meaning. Say what it is about, and leave out what matters less.`,
  NOTHING_NEW,
  ONLY_ON_INSTAGRAM,
  SPELLING,
  '- At most one hashtag, at the end. Take it from the caption, and leave it out if it has none.',
  '- Plain text without Markdown.',
]

export const PLACES: Record<'linkedin' | 'x' | 'threads' | 'youtube', Place> = {
  linkedin: {
    path: '/setup/instagram-to-linkedin',
    name: 'LinkedIn',
    detail: 'Each new Instagram post is rewritten and posted on your LinkedIn page or your own profile, with its pictures or its video.',
    most: 3000,
    task: ({ words, how }) => [
      `Turn this Instagram caption into a post for the LinkedIn page of a company. ${how}`,
      `- Tone: ${words}`,
      `- ${FACTS} stays, with the same meaning. If the caption says who made the pictures, that stays too.`,
      NOTHING_NEW,
      ONLY_ON_INSTAGRAM,
      SPELLING,
      PARAGRAPHS,
      HASHTAGS,
      '- At most 1,300 characters. Plain text without Markdown.',
    ],
    answers: [{ name: 'text', what: 'The finished LinkedIn post' }],
  },
  x: {
    path: '/setup/instagram-to-x',
    name: 'X',
    detail: 'Each new Instagram post becomes a short post on X, with its pictures or its video.',
    most: 280,
    task: (tone) => inShort('one short post for X', 230, tone),
    // X counts some signs twice, so there is some room left.
    answers: [{ name: 'text', what: 'The finished post for X', most: 260 }],
  },
  threads: {
    path: '/setup/instagram-to-threads',
    name: 'Threads',
    detail: 'Each new Instagram post becomes a short post on Threads, with its pictures or its video.',
    most: 500,
    task: (tone) => inShort('a post for Threads', 420, tone),
    answers: [{ name: 'text', what: 'The finished post for Threads', most: 480 }],
  },
  youtube: {
    path: '/setup/instagram-to-youtube',
    name: 'YouTube',
    detail: 'Each new reel is uploaded to your YouTube channel, with a title and a description. Photos stay on Instagram, because YouTube takes only videos.',
    most: 5000,
    task: ({ words, how }) => [
      `Turn this Instagram caption of a video into a title and a description for the same video on YouTube. For the description: ${how}`,
      `- Tone: ${words}`,
      `- ${FACTS} stays, with the same meaning.`,
      NOTHING_NEW,
      ONLY_ON_INSTAGRAM,
      SPELLING,
      PARAGRAPHS,
      HASHTAGS,
      '- Plain text without Markdown.',
    ],
    answers: [
      { name: 'title', what: 'A title of at most 70 characters that says what the video shows, without hashtags and without quotation marks', most: 100 },
      { name: 'text', what: 'The finished description' },
    ],
  },
}

export type PlaceKey = keyof typeof PLACES

export const placeAt = (path: string): PlaceKey | undefined => (Object.keys(PLACES) as PlaceKey[]).find((key) => PLACES[key].path === path)

export interface Answers {
  place: PlaceKey
  instagram: string
  which: string
  tone: string
  about: string
  /** Shows each text before it goes out. */
  askFirst: boolean
  /** Your own LinkedIn profile, Threads and YouTube also work without Buffer. */
  through: { connector: 'buffer' | 'linkedin' | 'threads' | 'youtube'; connection: string }
  /** The other boxes of the step that posts, such as the page and the time. */
  target: JsonObject
}

/** Builds the whole workflow from the few answers of the setup form. */
export function fromInstagram({ place, instagram, which, tone, about, askFirst, through, target }: Answers): WorkflowDefinition {
  const { task, answers, most } = PLACES[place]
  const isVideo = place === 'youtube'
  const lines = [...task(TONES.find((t) => t.value === tone) ?? TONES[0]!), ...(about.trim() === '' ? [] : [`About the company, only to understand the caption better: ${about.trim()}`])]
  const write: StepDefinition = { key: 'step1', connector: 'ai-text', action: 'write', input: { task: lines.join('\n'), text: '{{trigger.caption}}', answers } }
  // Under a video, the first line of what you approved becomes the title.
  const shown = isVideo ? '{{step1.title}}\n\n{{step1.text}}' : '{{step1.text}}'
  const ask: StepDefinition = { key: 'step2', connector: 'approval', action: 'ask', input: { text: shown, pictures: '{{trigger.pictures}}', video: '{{trigger.video}}', most } }
  const [fresh, post] = askFirst ? ['step3', 'step4'] : ['step2', 'step3']
  const words: JsonObject = askFirst ? { ...(isVideo ? { title: '' } : {}), text: '{{step2.text}}' } : { ...(isVideo ? { title: '{{step1.title}}' } : {}), text: '{{step1.text}}' }
  return {
    trigger: { connector: 'instagram', trigger: 'newPost', connection: instagram, every: 15, input: { which: isVideo ? 'videos' : which } },
    steps: [
      write,
      ...(askFirst ? [ask] : []),
      // Days can pass before that, and links to pictures and videos on Instagram do not last long.
      { key: fresh!, connector: 'instagram', action: 'getPost', connection: instagram, input: { post: '{{trigger.id}}' } },
      {
        key: post!,
        connector: through.connector,
        action: isVideo ? 'postVideo' : 'createPost',
        connection: through.connection,
        input: { ...words, ...(isVideo ? {} : { pictures: `{{${fresh}.pictures}}` }), video: `{{${fresh}.video}}`, ...target },
      },
    ],
  }
}

export const EMPTY: WorkflowDefinition = { trigger: { connector: '', trigger: '', input: {} }, steps: [] }

const answer = (what: string) => [{ name: 'text', what }]

export interface Template {
  title: string
  detail: string
  definition: WorkflowDefinition
  /** The part that opens first, where there is something to fill in. */
  opens?: string
}

/** Whole workflows. Only what is different for each person is still empty. */
export const TEMPLATES: Template[] = [
  {
    title: 'A list of all your posts',
    detail: 'Each new Instagram post becomes a row in a Google sheet, with its date, text and link. The first row of the sheet has to say Date, Text and Link.',
    definition: {
      trigger: { connector: 'instagram', trigger: 'newPost', every: 60, input: {} },
      steps: [
        { key: 'step1', connector: 'formatter', action: 'date', input: { date: '{{trigger.time}}', add: 0, unit: 'days', timeZone: ownTimeZone(), look: 'computer', withTime: false } },
        { key: 'step2', connector: 'google-sheets', action: 'addRow', input: { cells: { Date: '{{step1.text}}', Text: '{{trigger.caption}}', Link: '{{trigger.link}}' } } },
      ],
    },
  },
  {
    title: 'Posts that you plan in a sheet',
    detail: 'You write into a Google sheet with a column named Text. Each new row is shown to you, and goes to your page after your tap.',
    definition: {
      trigger: { connector: 'google-sheets', trigger: 'newRow', every: 15, input: { mark: 'Text' } },
      steps: [
        { key: 'step1', connector: 'approval', action: 'ask', input: { text: '{{trigger.cells.Text}}', pictures: '', most: PLACES.linkedin.most } },
        { key: 'step2', connector: 'buffer', action: 'createPost', input: { text: '{{step1.text}}', pictures: '', when: 'next' } },
      ],
    },
  },
  {
    title: 'Share news from a website',
    detail: 'When a website publishes an article, the AI writes a short post about it. You change it, approve it or say no.',
    definition: {
      trigger: { connector: 'rss', trigger: 'newItem', every: 60, input: {} },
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
        { key: 'step2', connector: 'approval', action: 'ask', input: { text: '{{step1.text}}\n\n{{trigger.link}}', pictures: '', most: PLACES.linkedin.most } },
        { key: 'step3', connector: 'buffer', action: 'createPost', input: { text: '{{step2.text}}', pictures: '', when: 'next' } },
      ],
    },
  },
  {
    title: 'An email for each new article',
    detail: 'You get an email when a blog or a website publishes something, with the first lines and the link.',
    definition: {
      trigger: { connector: 'rss', trigger: 'newItem', every: 60, input: {} },
      steps: [{ key: 'step1', connector: 'gmail', action: 'send', input: { subject: '{{trigger.title}}', text: '{{trigger.text}}\n\n{{trigger.link}}\n\nFrom {{trigger.from}}' } }],
    },
  },
  {
    title: 'Three ideas every Monday',
    detail: 'The AI suggests what you could post this week. You need no account for it.',
    opens: 'step1',
    definition: {
      trigger: { connector: 'schedule', trigger: 'time', input: { often: 'week', weekday: '1', time: '09:00', timeZone: ownTimeZone() } },
      steps: [
        {
          key: 'step1',
          connector: 'ai-text',
          action: 'write',
          input: { task: 'Suggest three different posts for this week, each in two sentences: what to show, and what to say about it. This is what we do: (write it here)', text: '', answers: answer('The three ideas, with an empty line between them') },
        },
        { key: 'step2', connector: 'approval', action: 'ask', input: { text: '{{step1.text}}', pictures: '' } },
      ],
    },
  },
  {
    title: 'A small example',
    detail: 'It needs no account, and shows how data goes from one step to the next.',
    opens: 'step1',
    definition: {
      trigger: { connector: 'manual', trigger: 'button', input: {} },
      steps: [
        { key: 'step1', connector: 'filter', action: 'onlyIf', input: { match: 'all', rules: [{ value: '{{trigger.body.name}}', test: 'exists', compare: '' }] } },
        { key: 'step2', connector: 'ai-text', action: 'write', input: { task: 'Write one friendly sentence that welcomes this person to our studio.', text: '{{trigger.body.name}}', answers: answer('The sentence') } },
        { key: 'step3', connector: 'approval', action: 'ask', input: { text: '{{step2.text}}', pictures: '' } },
      ],
    },
  },
]
