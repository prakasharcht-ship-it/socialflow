import type { WorkflowDefinition } from '#shared'
import { ownTimeZone } from './times.ts'

/** The address of the setup form. */
export const SETUP = '/setup/instagram-to-linkedin'

/** Each tone with how to go about it. A caption is already written with care, so most of it can stay. */
export const TONES = [
  {
    value: 'warm',
    label: 'Warm and professional',
    words: 'Warm and professional, as someone who loves their work and explains it simply.',
    how: 'Edit it, do not retell it: keep its sentences and their order, and change only what these points ask for.',
  },
  { value: 'factual', label: 'Short and factual', words: 'Short and factual.', how: 'Say in short, plain sentences what it is and what is special about it. Cut decoration, never information.' },
  { value: 'story', label: 'Like a short story', words: 'Like a short story.', how: 'Begin with the problem or the idea, then tell how it was solved. Use its own sentences wherever they fit.' },
]

export interface Answers {
  instagram: string
  buffer: string
  channel: string
  tone: string
  about: string
  when: string
}

const MOST_CHARACTERS = 3000

/** Builds the whole workflow from the few answers of the setup form. */
export function instagramToLinkedIn({ instagram, buffer, channel, tone, about, when }: Answers): WorkflowDefinition {
  const { words, how } = TONES.find((t) => t.value === tone) ?? TONES[0]!
  const task = [
    `Turn this Instagram caption into a post for the LinkedIn page of a company. ${how}`,
    `- Tone: ${words}`,
    '- Every fact, name, number and reason stays, with the same meaning. If the caption says who made the pictures, that stays too.',
    '- Add nothing: no new facts, names, praise, feelings or questions, and no phrases such as “we are pleased to announce”. A caption of a few words stays a post of a few words.',
    '- Take out emojis and what only makes sense on Instagram, such as “link in bio”, “more in our stories”, “swipe”, “tag someone” or “tell us below”. A real question to the readers stays.',
    '- Correct slang and spelling mistakes.',
    '- Short paragraphs, each with one thought in one to three sentences. Always leave an empty line between two paragraphs.',
    '- End with at most three hashtags in a paragraph of their own. Take them from the caption if it has some.',
    '- At most 1,300 characters. Plain text without Markdown.',
    ...(about.trim() === '' ? [] : [`About the company, only to understand the caption better: ${about.trim()}`]),
  ].join('\n')
  return {
    trigger: { connector: 'instagram', trigger: 'newPost', connection: instagram, every: 15, input: {} },
    steps: [
      { key: 'step1', connector: 'ai-text', action: 'write', input: { task, text: '{{trigger.caption}}', answers: answer('The finished LinkedIn post') } },
      { key: 'step2', connector: 'approval', action: 'ask', input: { text: '{{step1.text}}', pictures: '{{trigger.pictures}}', most: MOST_CHARACTERS } },
      // Days can pass before the tap, and links to pictures on Instagram do not last that long.
      { key: 'step3', connector: 'instagram', action: 'getPost', connection: instagram, input: { post: '{{trigger.id}}' } },
      { key: 'step4', connector: 'buffer', action: 'createPost', connection: buffer, input: { channel, text: '{{step2.text}}', pictures: '{{step3.pictures}}', when } },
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
        { key: 'step1', connector: 'approval', action: 'ask', input: { text: '{{trigger.cells.Text}}', pictures: '', most: MOST_CHARACTERS } },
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
        { key: 'step2', connector: 'approval', action: 'ask', input: { text: '{{step1.text}}\n\n{{trigger.link}}', pictures: '', most: MOST_CHARACTERS } },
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
