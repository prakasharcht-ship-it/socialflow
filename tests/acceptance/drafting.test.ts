import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { connectors } from '#connectors'
import { sampleOf, type JsonObject, type StepDefinition } from '#shared'
import { describeDraft } from '../../apps/api/drafts.ts'
import { checkDefinition, hideDescribed, publish } from '../../apps/api/workflows.ts'
import { EXAMPLES, examplesFor } from '../../packages/drafting/examples.ts'
import { offerFor } from '../../packages/drafting/parts.ts'
import { World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
})

interface Row {
  do: string
  what?: string
  inside?: number
  branch?: string
}

/** The AI answers these two questions: which steps, and what goes into the boxes. */
function says(plan: { start?: string; steps?: Row[]; name?: string; cannot?: string[] }, boxes: Record<string, JsonObject> = {}): void {
  world.brain = ({ response_format: { json_schema: schema } }) => {
    const first = 'start' in schema.properties
    const { start = 'manual.button', steps = [], name = 'A test', cannot = [] } = plan
    const response = first ? { name, starts_when: '', start, cannot, steps: steps.map((row, i) => ({ number: i + 1, what: '', inside: 0, branch: '', ...row })) } : boxes
    return { response, usage: { prompt_tokens: 100, completion_tokens: 50 } }
  }
}

async function describe_(wish: string): Promise<{ id: string } | { problems: string[] }> {
  return describeDraft(world.deps, 'owner', { wish, timeZone: 'Asia/Kolkata' })
}

async function draft(wish: string) {
  const result = await describe_(wish)
  if ('problems' in result) throw new Error(result.problems.join(' '))
  const workflow = await world.workflowNow(result.id)
  const { trigger, steps } = workflow.draft!
  return { ...workflow, trigger, steps, notes: workflow.described!.notes, leftOut: workflow.described!.leftOut }
}

const kinds = (steps: StepDefinition[]) => steps.map(({ connector, action }) => `${connector}.${action}`)
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n
const addAccount = (id: string, connector: string, owner = 'owner') =>
  env.DB.prepare("INSERT INTO connections (id, owner_id, connector, name, sign_in, details, secrets, state, created_at, updated_at) VALUES (?, ?, ?, 'Studio', 'x', '{}', 'x', 'ready', 1, 1)").bind(id, owner, connector).run()

describe('a description in your own words becomes a draft', () => {
  it('with the right start, the right steps, and data that goes from one to the next', async () => {
    says(
      { name: 'Posts into my sheet', start: 'instagram.newPost', steps: [{ do: 'google-sheets.addRow' }, { do: 'gmail.send' }] },
      {
        trigger: { every: '60' },
        step1: { spreadsheet: '', cells: [{ name: 'Date', value: '{{trigger.time}}' }, { name: 'Text', value: '{{trigger.caption}}' }] },
        step2: { to: '', subject: 'A new post', text: 'It is online: {{trigger.link}}' },
      },
    )
    const { name, trigger, steps, isOn, version, live, described } = await draft('When I post on Instagram, add it to my sheet and send me an email.')
    expect({ name, isOn, version, live }).toEqual({ name: 'Posts into my sheet', isOn: false, version: 0, live: null })
    expect(trigger).toEqual({ connector: 'instagram', trigger: 'newPost', every: 60, input: { which: 'pictures' } })
    expect(kinds(steps)).toEqual(['google-sheets.addRow', 'gmail.send'])
    expect(steps[0]!.input).toMatchObject({ cells: { Date: '{{trigger.time}}', Text: '{{trigger.caption}}' } })
    expect(steps[1]!.input).toMatchObject({ subject: 'A new post', text: 'It is online: {{trigger.link}}' })
    expect(described!.wish).toBe('When I post on Instagram, add it to my sheet and send me an email.')
  })

  it('and nothing starts, is published or goes to another app', async () => {
    says({ start: 'schedule.time', steps: [{ do: 'gmail.send' }] })
    const { id } = await draft('Send me an email every day')
    await world.pass(3)
    expect([await count('runs'), world.calls.length, world.queue.length]).toEqual([0, 0, 0])
    expect((await world.workflowNow(id)).version).toBe(0)
  })

  it('that says what is still missing instead of making it up', async () => {
    says({ start: 'rss.newItem', steps: [{ do: 'gmail.send' }] }, { trigger: { url: 'https://archdaily.example/feed' }, step1: { to: 'me@example.com', subject: 'News', text: 'See https://made-up.example/x and {{trigger.link}}' } })
    const { trigger, steps, draft: definition } = await draft('Send me an email when the magazine has something new')
    expect(trigger.input['url'] ?? '').toBe('')
    expect(steps[0]!.input['to'] ?? '').toBe('')
    expect(steps[0]!.input['text']).toBe('See  and {{trigger.link}}')
    const problems = await checkDefinition(world.deps, 'owner', 'x', definition!)
    expect(new Set(problems.map(({ at }) => at))).toEqual(new Set(['trigger', 'step1']))
  })

  it('that keeps the addresses you wrote yourself', async () => {
    says({ start: 'rss.newItem', steps: [{ do: 'gmail.send' }] }, { trigger: { url: 'www.news.example.org' }, step1: { to: 'asha@example.com', subject: 'News', text: '{{trigger.title}}' } })
    const { trigger, steps } = await draft('When news.example.org has something new, email it to asha@example.com.')
    expect(trigger.input['url']).toBe('https://www.news.example.org')
    expect(steps[0]!.input['to']).toBe('asha@example.com')
  })

  it('and does not add an ending that you did not write', async () => {
    says({ start: 'rss.newItem', steps: [{ do: 'gmail.send' }] }, { trigger: { url: 'https://www.news.example.org/architecture/feed/' }, step1: { to: 'asha@news.example.org', subject: 'News', text: 'From https://news.example.org/about' } })
    const { trigger, steps } = await draft('Email me the news of news.example.org')
    expect(trigger.input['url']).toBe('https://news.example.org')
    expect(steps[0]!.input).toMatchObject({ subject: 'News', text: 'From news.example.org' })
    expect(steps[0]!.input['to'] ?? '').toBe('')
  })

  it('in the time zone of your device', async () => {
    says({ start: 'schedule.time', steps: [{ do: 'ai-text.write' }] }, { trigger: { often: 'week', weekday: '1', time: '9:00', timeZone: 'America/New_York' }, step1: { task: 'Suggest three ideas' } })
    const { trigger } = await draft('Every Monday at 9, suggest three ideas')
    expect(trigger.input).toMatchObject({ often: 'week', weekday: '1', time: '09:00', timeZone: 'Asia/Kolkata' })
  })

  it('with the account filled in where there is only one', async () => {
    await addAccount('one', 'gmail')
    await addAccount('two', 'instagram')
    await addAccount('three', 'instagram')
    says({ start: 'instagram.newPost', steps: [{ do: 'gmail.send' }] })
    const { trigger, steps } = await draft('Email me when I post on Instagram')
    expect([trigger.connection, steps[0]!.connection]).toEqual([undefined, 'one'])
  })

  it('that never takes the account of someone else', async () => {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, name, created_at) VALUES ('other', 'Other', 1)").run()
    await addAccount('theirs', 'gmail', 'other')
    says({ steps: [{ do: 'gmail.send' }] })
    expect((await draft('Send an email')).steps[0]!.connection).toBeUndefined()
  })
})

const POST: Row = { do: 'buffer.createPost' }

describe('nothing goes out without your OK', () => {

  it('so an Approval step comes before a post', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'ai-text.write' }, POST] }, { step1: { task: 'Rewrite it', text: '{{trigger.caption}}' }, step2: { text: '{{step1.text}}', pictures: '{{trigger.pictures}}', when: 'now' } })
    const { steps, notes } = await draft('When I post on Instagram, rewrite it and post it on LinkedIn now.')
    expect(kinds(steps)).toEqual(['ai-text.write', 'approval.ask', 'instagram.getPost', 'buffer.createPost'])
    expect(steps.map(({ key }) => key)).toEqual(['step1', 'step2', 'step3', 'step4'])
    expect(steps[1]!.input).toMatchObject({ text: '{{step1.text}}', pictures: '{{trigger.pictures}}', most: 3000 })
    // The links of the pictures stop working after a while, so they are got again after your tap.
    expect(steps[2]!.input).toEqual({ post: '{{trigger.id}}' })
    expect(steps[3]!.input).toMatchObject({ text: '{{step2.text}}', pictures: '{{step3.pictures}}', when: 'now' })
    expect(notes).toEqual([{ at: 'step2', text: expect.stringContaining('without your OK') }])
  })

  it('and one that is already there is used, not a second one', async () => {
    says(
      { start: 'rss.newItem', steps: [{ do: 'ai-text.write' }, { do: 'approval.ask' }, POST] },
      { trigger: { url: 'example.com' }, step1: { task: 'Write about it', text: '{{trigger.text}}' }, step2: { text: '{{step1.text}}' }, step3: { text: '{{step1.text}} {{trigger.link}}', when: 'next' } },
    )
    const { steps, notes } = await draft('When example.com publishes something, write a post, show it to me, and post it.')
    expect(kinds(steps)).toEqual(['ai-text.write', 'approval.ask', 'buffer.createPost'])
    // You are asked about exactly what goes out.
    expect(steps[1]!.input['text']).toBe('{{step1.text}} {{trigger.link}}')
    expect(steps[2]!.input['text']).toBe('{{step2.text}}')
    expect(notes).toEqual([])
  })

  it('and one that would ask nothing gets the text that was written before it', async () => {
    says({ start: 'schedule.time', steps: [{ do: 'ai-text.write' }, { do: 'google-sheets.addRow' }, { do: 'approval.ask' }] }, { step1: { task: 'Three ideas', answers: [{ name: 'first', what: 'An idea' }, { name: 'second', what: 'Another one' }] }, step2: { cells: [] }, step3: { text: 'Here they are:' } })
    expect((await draft('Every day, note three ideas in my sheet and show them to me')).steps[2]!.input['text']).toBe('Here they are:\n\n{{step1.first}}\n\n{{step1.second}}')
  })

  it('and it stands in the same branch as the post', async () => {
    says(
      { start: 'instagram.newPost', steps: [{ do: 'paths.choose' }, { ...POST, inside: 1, branch: 'Many pictures' }, { do: 'google-sheets.addRow', inside: 1, branch: 'Otherwise' }] },
      { step1: { branches: [{ name: 'Many pictures', rules: [{ value: '{{trigger.pictures}}', test: 'moreThan', compare: '3' }] }] }, step2: { text: '{{trigger.caption}}' }, step3: { spreadsheet: '', cells: [] } },
    )
    const { steps, draft: definition } = await draft('If a new Instagram post has many pictures, post it on LinkedIn, otherwise add it to my sheet')
    expect(kinds(steps)).toEqual(['paths.choose', 'approval.ask', 'buffer.createPost', 'google-sheets.addRow'])
    const [branch] = steps[0]!.input['branches'] as JsonObject[]
    expect(branch).toMatchObject({ name: 'Many pictures' })
    expect(steps.map(({ inside }) => inside)).toEqual([undefined, { step: 'step1', branch: branch!['id'] }, { step: 'step1', branch: branch!['id'] }, { step: 'step1', branch: 'otherwise' }])
    const problems = await checkDefinition(world.deps, 'owner', 'x', definition!)
    expect(problems.filter(({ at }) => at === 'step1' || at === 'step2')).toEqual([])
  })

  it('but a draft in Buffer needs none, because nobody sees it', async () => {
    says({ steps: [POST] }, { step1: { text: 'Hello', when: 'draft' } })
    expect(kinds((await draft('Put a draft into Buffer')).steps)).toEqual(['buffer.createPost'])
  })

  it('and an email to people from your data needs one, but one to an address you wrote does not', async () => {
    says({ start: 'webhook.received', steps: [{ do: 'gmail.send' }, { do: 'gmail.send' }] }, { step1: { to: '{{trigger.body.email}}', subject: 'Thank you', text: 'Hello {{trigger.body.name}}' }, step2: { to: 'me@example.com', subject: 'New', text: 'Someone wrote' } })
    const { steps } = await draft('When someone fills in the form, thank them by email, and tell me at me@example.com')
    expect(kinds(steps)).toEqual(['approval.ask', 'gmail.send', 'gmail.send'])
    expect(steps[1]!.input).toMatchObject({ to: '{{trigger.body.email}}', text: '{{step1.text}}' })
  })
})

describe('the AI only chooses, and Lintel checks', () => {
  it('apps that Lintel does not have are named, not replaced', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'gmail.send' }, { do: 'whatsapp.send' }] })
    const { steps, leftOut } = await draft('When I post on Instagram, send me an email and a WhatsApp message')
    expect(kinds(steps)).toEqual(['gmail.send'])
    expect(leftOut).toEqual([expect.stringContaining('WhatsApp')])
  })

  it('a wish that it can do nothing for makes no draft', async () => {
    says({ start: 'none', cannot: ['Ordering a pizza'] })
    expect(await describe_('Order a pizza when I am hungry')).toEqual({ problems: [expect.stringContaining('not do this yet'), 'Ordering a pizza'] })
    expect(await count('workflows')).toBe(0)
  })

  it('data that does not exist is taken out, and you are told where', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'gmail.send' }] }, { step1: { subject: 'By {{trigger.author}}', text: '{{Trigger.Caption}} {{step1.id}} {{step9.text}} {{trigger.pictures[0].url}}' } })
    const { steps, notes } = await draft('Email me when I post on Instagram')
    expect(steps[0]!.input['subject']).toBe('By')
    expect(steps[0]!.input['text']).not.toMatch(/step/)
    expect(steps[0]!.input['text']).toContain('{{trigger.pictures.0.url}}')
    expect(notes.map(({ at }) => at)).toContain('step1')
  })

  it('small mistakes in the names of data are repaired', async () => {
    says({ start: 'rss.newItem', steps: [{ do: 'ai-text.write' }, { do: 'gmail.send' }] }, { step1: { task: 'Shorten', text: '{trigger.text}' }, step2: { subject: '{{step1.title}}', text: '{{step1.Text}} trigger.link' } })
    const { steps, notes } = await draft('Shorten news and mail them')
    expect(steps[0]!.input['text']).toBe('{{trigger.text}}')
    expect(steps[1]!.input['subject']).toBe('{{trigger.title}}')
    expect(steps[1]!.input['text']).toContain('{{step1.text}}')
    expect(notes).toEqual([])
  })

  it('choices that do not exist stay as they usually are', async () => {
    says({ start: 'schedule.time', steps: [{ do: 'delay.for' }, { do: 'gmail.send' }] }, { trigger: { often: 'sometimes', time: 'noon', monthDay: 'x' }, step1: { amount: 'a few', unit: 'Hours' } })
    const { trigger, steps } = await draft('Wait and mail')
    expect(trigger.input).toMatchObject({ often: 'day', time: '09:00', monthDay: 1 })
    expect(steps[0]!.input).toMatchObject({ amount: 1, unit: 'hours' })
  })

  it('a wrong name for what the AI wrote means all of it', async () => {
    const answers = [{ name: 'first', what: 'An idea' }, { name: 'second', what: 'Another one' }]
    says({ steps: [{ do: 'ai-text.write' }, { do: 'gmail.send' }] }, { step1: { task: 'Ideas', answers }, step2: { subject: '{{step1.title}}', text: 'Here: {{step1.text}}' } })
    const { steps, notes } = await draft('Send me two ideas')
    expect(steps[1]!.input).toMatchObject({ subject: '', text: 'Here: {{step1.first}}\n\n{{step1.second}}' })
    expect(notes).toEqual([{ at: 'step2', text: expect.stringContaining('“Subject”') }])
    says({ steps: [{ do: 'ai-text.write' }, { do: 'gmail.send' }] }, { step1: { task: 'An idea', answers: [answers[0]!] }, step2: { subject: '{{step1.title}}', text: '{{step1.text}}' } })
    expect((await draft('Send me an idea')).steps[1]!.input).toMatchObject({ subject: '{{step1.first}}', text: '{{step1.first}}' })
  })

  it('an AI step always gets what it writes about', async () => {
    says({ start: 'rss.newItem', steps: [{ do: 'ai-text.write' }, { do: 'ai-text.write' }] }, { step1: { task: 'Write about the article', text: '' }, step2: { task: 'Translate it', text: '{{step1.text}}' } })
    const { steps, notes } = await draft('When https://news.example.org has something new, write about it, and translate that')
    expect(steps.map(({ input }) => input['text'])).toEqual(['{{trigger.title}}\n\n{{trigger.link}}\n\n{{trigger.text}}', '{{step1.text}}'])
    expect(notes).toEqual([{ at: 'step1', text: expect.stringContaining('what starts the workflow') }])
    // At a set time, there is nothing to write about.
    says({ start: 'schedule.time', steps: [{ do: 'ai-text.write' }] }, { step1: { task: 'An idea', text: '' } })
    expect(await draft('An idea every day')).toMatchObject({ steps: [{ input: { text: '' } }], notes: [] })
  })

  it('a post that only repeats what you wrote gets the real text', async () => {
    const wish = 'When a new row is in my sheet, post the text on LinkedIn.'
    says({ start: 'google-sheets.newRow', steps: [POST] }, { step1: { text: wish.toUpperCase(), when: 'next' } })
    const { steps, notes } = await draft(wish)
    expect(steps[0]!.input['text']).toBe('{{trigger.cells.Text}}')
    expect(steps[1]!.input['text']).toBe('{{step1.text}}')
    expect(notes).toContainEqual({ at: 'step2', text: expect.stringContaining('what starts the workflow') })
    says({ start: 'google-sheets.newRow', steps: [POST] }, { step1: { text: 'post the text on LinkedIn', when: 'next' } })
    expect((await draft(wish)).steps[0]!.input['text']).toBe('{{trigger.cells.Text}}')
    // This is really meant as a text.
    says({ start: 'schedule.time', steps: [POST] }, { step1: { text: 'Follow us on LinkedIn', when: 'next' } })
    expect((await draft('Every Monday, post “Follow us on LinkedIn”')).steps[0]!.input['text']).toBe('Follow us on LinkedIn')
    // Which column is meant is not clear here, so you choose it.
    says({ start: 'google-sheets.newRow', steps: [POST] }, { step1: { text: '', when: 'next' } })
    expect((await draft('Post each new row on LinkedIn')).steps[0]!.input['text']).toBe('')
    says({ start: 'instagram.newPost', steps: [POST] }, { step1: { when: 'next' } })
    expect((await draft('Post my Instagram posts on LinkedIn')).steps[0]!.input).toMatchObject({ text: '{{trigger.caption}}', pictures: '{{trigger.pictures}}' })
  })

  it('says so if an app that you named is not in the draft', async () => {
    const forgotten = async (wish: string, start: string, steps: Row[], boxes: Record<string, JsonObject> = {}) => {
      says({ start, steps }, boxes)
      return (await draft(wish)).notes.filter(({ text }) => text.startsWith('You wrote')).map(({ text }) => /“(.*)”/.exec(text)![1])
    }
    expect(await forgotten('For each picture, add a row to my sheet', 'instagram.newPost', [{ do: 'formatter.text' }])).toEqual(['sheet'])
    expect(await forgotten('When I post on Instagram, email me', 'instagram.newPost', [{ do: 'gmail.send' }])).toEqual([])
    // Another app also reaches Instagram, but the start already does what is meant.
    expect(await forgotten('When I post on Instagram, note it in my sheet', 'instagram.newPost', [{ do: 'google-sheets.addRow' }])).toEqual([])
    // Here, "email" is only the name of a column.
    const cells = { step1: { cells: [{ name: 'Email', value: '{{trigger.body.email}}' }] } }
    expect(await forgotten('Save the name and email from my form in my sheet', 'webhook.received', [{ do: 'google-sheets.addRow' }], cells)).toEqual([])
  })

  it('after your OK, every step takes the text as you approved it', async () => {
    says(
      { start: 'webhook.received', steps: [{ do: 'ai-text.write' }, { do: 'approval.ask' }, { do: 'gmail.send' }, { do: 'google-sheets.addRow' }] },
      { step1: { task: 'Write a friendly answer', text: '{{trigger.body}}' }, step2: { text: '{{step1.text}}' }, step3: { to: '', subject: 'Hello', text: 'Hi!\n\n{{step1.text}}' }, step4: { cells: [{ name: 'Answer', value: '{{ step1.text }}' }, { name: 'Form', value: '{{trigger.body}}' }] } },
    )
    const { steps } = await draft('Answer my contact form, and let me check it first')
    expect(steps[1]!.input['text']).toBe('{{step1.text}}')
    expect(steps[2]!.input['text']).toBe('Hi!\n\n{{step2.text}}')
    expect(steps[3]!.input['cells']).toEqual({ Answer: '{{step2.text}}', Form: '{{trigger.body}}' })
    // What is not after it can not have it.
    says({ start: 'manual.button', steps: [{ do: 'ai-text.write' }, { do: 'paths.choose' }, { ...POST, inside: 2, branch: 'Monday' }, { do: 'gmail.send' }] }, { step1: { task: 'Write' }, step3: { text: '{{step1.text}}', when: 'next' }, step4: { to: 'me@example.com', subject: 'Hello', text: '{{step1.text}}' } })
    const other = await draft('On Mondays, post a text. Always email it to me@example.com')
    expect(kinds(other.steps)).toEqual(['ai-text.write', 'paths.choose', 'approval.ask', 'buffer.createPost', 'gmail.send'])
    expect(other.steps[4]!.input['text']).toBe('{{step1.text}}')
    says({ start: 'manual.button', steps: [{ do: 'ai-text.write' }, { do: 'paths.choose' }, { ...POST, inside: 2, branch: 'Monday' }, POST] }, { step1: { task: 'Write' }, step3: { text: '{{step1.text}}', when: 'next' }, step4: { text: '{{step1.text}}', when: 'next' } })
    const twice = await draft('On Mondays, post a text twice')
    expect(kinds(twice.steps)).toEqual(['ai-text.write', 'paths.choose', 'approval.ask', 'buffer.createPost', 'approval.ask', 'buffer.createPost'])
    expect(twice.steps.map(({ input }) => input['text'])).toEqual([undefined, undefined, '{{step1.text}}', '{{step3.text}}', '{{step1.text}}', '{{step5.text}}'])
  })

  it('an example that the AI copied becomes the data itself', async () => {
    const { caption, time } = sampleOf(connectors.find(({ key }) => key === 'instagram')!.triggers['newPost']!, {}) as { caption: string; time: string }
    const cells = async (wish: string, values: JsonObject) => {
      says({ start: 'instagram.newPost', steps: [{ do: 'google-sheets.addRow' }] }, { step1: { cells: Object.entries(values).map(([name, value]) => ({ name, value })) } })
      return (await draft(wish)).steps[0]!.input['cells']
    }
    const wish = 'When I post on Instagram, note it in my sheet'
    expect(await cells(wish, { Date: time.slice(0, 10), Time: time, Text: `New: ${caption}` })).toEqual({ Date: '{{trigger.time}}', Time: '{{trigger.time}}', Text: 'New: {{trigger.caption}}' })
    // Here, it is really meant.
    expect(await cells(`${wish} with the words ${caption}`, { Text: caption })).toEqual({ Text: caption })
  })

  it('the same email is not sent twice', async () => {
    const mail = { to: 'me@example.com', subject: 'New', text: '{{trigger.caption}}' }
    const sent = async (first: JsonObject, second: JsonObject) => {
      says({ start: 'instagram.newPost', steps: [{ do: 'gmail.send' }, { do: 'gmail.send' }] }, { step1: first, step2: second })
      return (await draft('When I post on Instagram, email me@example.com and friend@example.com')).steps.length
    }
    expect(await sent(mail, mail)).toBe(1)
    expect(await sent(mail, { ...mail, to: 'friend@example.com' })).toBe(2)
    // An example of the first email is an ordinary sentence.
    const usual = { ...mail, subject: 'A new post is online' }
    expect(await sent(usual, usual)).toBe(1)
  })

  it('what the AI writes always arrives somewhere', async () => {
    const steps: Row[] = [{ do: 'ai-text.write' }, { do: 'gmail.send' }]
    const task = 'Write an idea for a sketch'
    const sent = async (words: string, more: Row[] = [], boxes: Record<string, JsonObject> = {}) => {
      says({ start: 'schedule.time', steps: [...steps, ...more] }, { step1: { task }, step2: { to: 'me@example.com', subject: 'Idea', text: words }, ...boxes })
      const made = await draft('Every morning, email me an idea for a sketch')
      return [made.steps[1]!.input['text'], made.notes.filter(({ at }) => at === 'step2').length]
    }
    expect(await sent('Good morning!\n\n{{step1.text}}')).toEqual(['Good morning!\n\n{{step1.text}}', 0])
    expect(await sent('Good morning!')).toEqual(['Good morning!\n\n{{step1.text}}', 1])
    expect(await sent(task)).toEqual(['{{step1.text}}', 1])
    // The answer of a website goes only where nothing stands yet.
    const forecast = async (words: string) => {
      says({ start: 'schedule.time', steps: [{ do: 'http-request.send' }, { do: 'gmail.send' }] }, { step1: { method: 'GET', url: 'https://api.example.com/forecast' }, step2: { to: 'me@example.com', subject: 'Forecast', text: words } })
      return (await draft('Every day, get https://api.example.com/forecast and email it to me@example.com')).steps[1]!.input['text']
    }
    expect(await forecast('')).toBe('{{step1.body}}')
    expect(await forecast('It is done.')).toBe('It is done.')
    // A later step takes it, so this email is about something else.
    expect(await sent('A new idea is there', [{ do: 'google-sheets.addRow' }], { step3: { cells: [{ name: 'Idea', value: '{{step1.text}}' }] } })).toEqual(['A new idea is there', 0])
  })

  it('what a start tells about really exists', () => {
    for (const { triggers } of world.deps.connectors) {
      for (const { tells = [], sample } of Object.values(triggers)) expect(Object.keys(sample as JsonObject)).toEqual(expect.arrayContaining(tells))
    }
    for (const { actions } of world.deps.connectors) {
      for (const { reads, fields } of Object.values(actions)) if (reads) expect(fields.map(({ key }) => key)).toContain(reads)
    }
  })

  it('a rule compares data, also if the AI wrote only its name', async () => {
    const branch = (value: string) => ({ branches: [{ name: 'Many', match: 'all', rules: [{ value, test: 'more', compare: '3' }] }] })
    const rows: Row[] = [{ do: 'paths.choose' }, { do: 'google-sheets.addRow', inside: 1, branch: 'Many' }]
    const rule = async (value: string) => {
      says({ start: 'instagram.newPost', steps: rows }, { step1: branch(value) })
      const { steps, notes } = await draft('If I post more than three pictures, note it')
      return [(steps[0]!.input['branches'] as { rules: JsonObject[] }[])[0]!.rules?.[0]?.['value'], ...notes.filter(({ at }) => at === 'step1').map(({ text }) => text.slice(0, 15))]
    }
    expect(await rule('pictures')).toEqual(['{{trigger.pictures}}'])
    expect(await rule('{{trigger.pictures}}')).toEqual(['{{trigger.pictures}}'])
    expect(await rule('the number of pictures')).toEqual(['', 'Look at “Rules”'])
    // The wrong way round, or all of it in the first box.
    const compared = async (rules: JsonObject) => {
      says({ start: 'google-sheets.newRow', steps: rows }, { step1: { branches: [{ name: 'Many', match: 'all', rules: [rules] }] } })
      const { steps, notes } = await draft('If the status is ready, note it')
      return [(steps[0]!.input['branches'] as { rules: JsonObject[] }[])[0]!.rules[0], notes.filter(({ at }) => at === 'step1').length]
    }
    expect(await compared({ value: 'Ready', test: 'is', compare: '{{trigger.cells.Status}}' })).toEqual([{ value: '{{trigger.cells.Status}}', test: 'is', compare: 'Ready' }, 0])
    expect(await compared({ value: 'Ready', test: 'is', compare: '' })).toEqual([{ value: '', test: 'is', compare: 'Ready' }, 1])
    expect(await compared({ value: '{{trigger.cells.Status}}', test: 'is', compare: 'Ready' })).toEqual([{ value: '{{trigger.cells.Status}}', test: 'is', compare: 'Ready' }, 0])
    // Elsewhere, words are fine.
    says({ start: 'instagram.newPost', steps: [{ do: 'formatter.text' }] }, { step1: { text: 'caption', how: 'replace', find: '#', with: '' } })
    expect((await draft('Take the # out of the caption')).steps[0]!.input).toMatchObject({ text: '{{trigger.caption}}', find: '#' })
  })

  it('a limit that you did not ask for is left out', async () => {
    const most = async (wish: string) => {
      says({ steps: [{ do: 'ai-text.write' }, { do: 'approval.ask' }] }, { step1: { task: 'Ideas' }, step2: { text: '{{step1.text}}', most: '1300' } })
      return (await draft(wish)).steps[1]!.input['most']
    }
    expect(await most('Show me an idea')).toBeUndefined()
    expect(await most('Show me an idea with 1,300 characters')).toBe(1300)
    expect(await most('Show me an idea, number 21300')).toBeUndefined()
  })

  it('a weekday means once a week, even if the AI forgot to say so', async () => {
    says({ start: 'schedule.time', steps: [{ do: 'gmail.send' }] }, { trigger: { weekday: '5', time: '5 pm' } })
    expect((await draft('Mail me on Fridays at 5')).trigger.input).toMatchObject({ often: 'week', weekday: '5', time: '17:00' })
    const mixedUp = async (wish: string, boxes: JsonObject) => {
      says({ start: 'schedule.time', steps: [{ do: 'gmail.send' }] }, { trigger: { time: '09:00', ...boxes } })
      const { often, weekday } = (await draft(wish)).trigger.input
      return `${often} ${weekday}`
    }
    expect(await mixedUp('Every Monday at 9, mail me', { often: 'day', weekday: '1' })).toBe('week 1')
    expect(await mixedUp('Every Thursday at 9, mail me', { often: 'week', weekday: '3' })).toBe('week 4')
    expect(await mixedUp('Every day at 9, mail me', { often: 'day', weekday: '1' })).toBe('day 1')
    expect(await mixedUp('Mail me from Monday to Friday at 9', { often: 'weekdays', weekday: '1' })).toBe('weekdays 1')
  })

  it('branches with nothing in them are left out, also one in another', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'paths.choose' }, { do: 'paths.choose', inside: 1, branch: 'With pictures' }, { do: 'gmail.send' }] })
    expect((await draft('Email me')).steps.map(({ action }) => action)).toEqual(['send'])
  })

  it('does not say that something is missing if it is there', async () => {
    says({ start: 'manual.button', steps: [POST], cannot: ['X is not supported yet', 'Posting on Threads', 'Liking posts on X'] })
    expect((await draft('Post on X')).leftOut).toEqual(['Liking posts on X'])
  })

  it('a named branch counts, even if the AI put in the wrong number', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'paths.choose' }, { do: 'gmail.send', inside: 2, branch: 'Many' }, { do: 'google-sheets.addRow', inside: 0, branch: 'Otherwise' }] })
    const { steps } = await draft('With many pictures, email me. Otherwise note it.')
    const [many] = steps[0]!.input['branches'] as JsonObject[]
    expect(steps.map(({ inside }) => inside)).toEqual([undefined, { step: 'step1', branch: many!['id'] }, { step: 'step1', branch: 'otherwise' }])
  })

  it('a step “inside” of one that holds nothing comes next to it', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'loop.each' }, { do: 'google-sheets.addRow', inside: 1 }, { do: 'gmail.send', inside: 2 }, { do: 'storage.count' }] })
    const { steps } = await draft('For each picture, add a row and email me')
    expect(steps.map(({ inside }) => inside?.step)).toEqual([undefined, 'step1', 'step1', undefined])
  })

  it('a loop holds the steps that are repeated', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'loop.each' }, { do: 'http-request.send', inside: 1 }] }, { step1: { list: '{{trigger.pictures}}' }, step2: { url: '{{step1.item.url}}', method: 'GET' } })
    const { steps } = await draft('For each picture of a new post, send a request with it to my api')
    expect(steps[1]!.inside).toEqual({ step: 'step1', branch: 'each' })
    expect(steps[1]!.input['url']).toBe('{{step1.item.url}}')
  })

  it('nonsense from the AI is no problem', async () => {
    says({ steps: [{ do: 'gmail.send', inside: 7, branch: 'x' }, { do: 'paths.choose' }, { do: 'loop.each' }, null as unknown as Row] }, { step1: { to: { a: 1 }, subject: ['a', 'b'], text: null } as unknown as JsonObject })
    const { steps } = await draft('Send an email')
    expect(kinds(steps)).toEqual(['gmail.send'])
    expect(steps[0]!.input['subject']).toBe('a, b')
  })

  it('if it can not fill in the boxes, you still get the steps', async () => {
    says({ start: 'instagram.newPost', steps: [{ do: 'gmail.send' }] })
    const plan = world.brain
    world.brain = (input) => {
      if (!('start' in input.response_format.json_schema.properties)) throw new Error("5024: JSON Mode couldn't be met")
      return plan(input)
    }
    const { steps, notes } = await draft('Email me when I post on Instagram')
    expect(kinds(steps)).toEqual(['gmail.send'])
    expect(notes[0]).toEqual({ at: null, text: expect.stringContaining('The boxes are still empty') })
  })

  it('it is told only about what Lintel has, and asked for nothing secret', async () => {
    says({ start: 'http-request.newItems', steps: [{ do: 'http-request.send' }] }, { step1: { headers: [{ name: 'X', value: 'a', secret: 'b' }] } })
    await draft('Ask the api at https://example.com/list and send it on')
    const [plan, boxes] = world.asked
    expect(plan.messages[0].content).toContain('instagram.newPost')
    expect(JSON.stringify(boxes.response_format)).not.toMatch(/secret|password/i)
  })

  it('it sees how the answer has to look, and dots that it copies are not taken for an answer', async () => {
    says({ start: 'manual.button', steps: [{ do: 'gmail.send' }] }, { step1: { to: '...', subject: '...', text: 'Soon ...' } })
    const { steps } = await draft('Send an email')
    expect(world.asked[1].messages[1].content).toContain('{"step1":{"to":"...","subject":"...","text":"..."}}')
    expect(steps[0]!.input).toMatchObject({ to: '', subject: '', text: 'Soon ...' })
  })
})

describe('the examples for the AI', () => {
  it('use only what Lintel has, and are left out without it', () => {
    const { connectors } = world.deps
    expect(examplesFor(offerFor(connectors, ''))).toHaveLength(EXAMPLES.length)
    expect(examplesFor(offerFor(connectors.filter(({ key }) => key !== 'gmail'), ''))).toHaveLength(EXAMPLES.filter(({ steps }) => steps.every((step) => step.do !== 'gmail.send')).length)
  })
})

describe('what you write', () => {
  it('is refused with a password or a key in it, before the AI sees it', async () => {
    for (const wish of ['Log in to my site with password: hunter22', `Use sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'} to get my orders`]) {
      expect(await describe_(wish)).toEqual({ problems: [expect.stringContaining('password or a key')] })
    }
    expect(world.asked).toEqual([])
    expect(await count('workflows')).toBe(0)
  })

  it('can have a long web address in it', async () => {
    says({ steps: [{ do: 'gmail.send' }] })
    expect(await describe_('Email me from https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit')).toHaveProperty('id')
  })

  it('has to be there, and not too long', async () => {
    for (const body of [null, {}, { wish: ' ' }, { wish: 7 }, { wish: 'a '.repeat(1500) }]) expect(await describeDraft(world.deps, 'owner', body as any)).toHaveProperty('problems')
    expect(world.asked).toEqual([])
  })

  it('waits for the next day when the free AI amount is used up', async () => {
    world.brain = () => {
      throw new Error('4006: you have used up your daily free allocation of 10,000 neurons')
    }
    const result = await describe_('Email me when I post on Instagram')
    expect(result).toEqual({ problems: [expect.stringMatching(/^The free AI amount of today is used up\. The next one starts in 20 hours\./)] })
    expect(await count('workflows')).toBe(0)
  })

  it('stays with the draft until you hide it or publish', async () => {
    says({ steps: [{ do: 'formatter.date' }] })
    const first = await draft('What day is it?')
    expect(await hideDescribed(world.deps, 'someone else', first.id)).toBe(false)
    expect(await hideDescribed(world.deps, 'owner', first.id)).toBe(true)
    expect((await world.workflowNow(first.id)).described).toBeNull()

    const second = await draft('What day is it?')
    expect(await publish(world.deps, 'owner', second.id, second.revision)).toEqual({ version: 1 })
    expect((await world.workflowNow(second.id)).described).toBeNull()
  })
})
