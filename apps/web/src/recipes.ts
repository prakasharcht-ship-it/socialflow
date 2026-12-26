import type { WorkflowDefinition } from '#shared'

/** The address of the setup form. */
export const SETUP = '/setup/instagram-to-linkedin'

export const TONES = [
  { value: 'warm', label: 'Warm and professional', words: 'Warm and professional, as someone who loves their work and explains it simply.' },
  { value: 'factual', label: 'Short and factual', words: 'Short and factual. Say what it is, what is special about it, and nothing more.' },
  { value: 'story', label: 'Like a short story', words: 'Like a short story: begin with the problem or the idea, then tell how it was solved.' },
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
  const task = [
    'Rewrite this Instagram caption as a post for the LinkedIn page of a company.',
    `Tone: ${TONES.find((t) => t.value === tone)?.words ?? tone}`,
    'Keep every fact, name and number. Write in the same language as the caption.',
    'Use short paragraphs with an empty line between them, and at most 1,300 characters. Write plain text without Markdown.',
    'Leave out what only makes sense on Instagram, such as “link in bio” or “swipe”. Put at most three fitting hashtags at the end.',
    ...(about.trim() === '' ? [] : [`About the company: ${about.trim()}`]),
  ].join('\n')
  return {
    trigger: { connector: 'instagram', trigger: 'newPost', connection: instagram, every: 15, input: {} },
    steps: [
      { key: 'step1', connector: 'ai-text', action: 'write', input: { task, text: '{{trigger.caption}}', answers: [{ name: 'text', what: 'The finished LinkedIn post' }] } },
      { key: 'step2', connector: 'approval', action: 'ask', input: { text: '{{step1.text}}', pictures: '{{trigger.pictures}}', most: MOST_CHARACTERS } },
      // Days can pass before the tap, and links to pictures on Instagram do not last that long.
      { key: 'step3', connector: 'instagram', action: 'getPost', connection: instagram, input: { post: '{{trigger.id}}' } },
      { key: 'step4', connector: 'buffer', action: 'createPost', connection: buffer, input: { channel, text: '{{step2.text}}', pictures: '{{step3.pictures}}', when } },
    ],
  }
}

export const EMPTY: WorkflowDefinition = { trigger: { connector: '', trigger: '', input: {} }, steps: [] }

/** Needs no account, and shows how data goes from one part to the next. */
export const EXAMPLE: WorkflowDefinition = {
  trigger: { connector: 'manual', trigger: 'button', input: {} },
  steps: [
    { key: 'step1', connector: 'filter', action: 'onlyIf', input: { match: 'all', rules: [{ value: '{{trigger.body.name}}', test: 'exists', compare: '' }] } },
    { key: 'step2', connector: 'ai-text', action: 'write', input: { task: 'Write one friendly sentence that welcomes this person to our studio.', text: '{{trigger.body.name}}', answers: [{ name: 'text', what: 'The sentence' }] } },
    { key: 'step3', connector: 'approval', action: 'ask', input: { text: '{{step2.text}}', pictures: '' } },
  ],
}
