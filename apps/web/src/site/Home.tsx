import { useState } from 'react'
import type { ConnectorInfo } from '#shared'
import { useConnectors, useTitle } from '../lib.ts'
import { Link, Tile, Tiles } from '../parts.tsx'
import { Builder } from '../screens/Builder.tsx'
import { GROUPS, templateAt, TEMPLATES, type Group, type Template } from '../templates.ts'
import { MarbleRun, type Bays } from './MarbleRun.tsx'
import { buildable, USUAL } from './Pages.tsx'

export function Home({ signedIn }: { signedIn: boolean }) {
  useTitle(undefined)
  return (
    <main className="front">
      <Opening />
      <Neighbours />
      <ThreeSteps />
      <TwoApps signedIn={signedIn} />
      <Starts />
      <Jobs />
      <Trouble />
      <Asked />
      <Ending signedIn={signedIn} />
    </main>
  )
}

const SCENES: { name: string; bays: Bays; tells: string; href: string }[] = [
  {
    name: 'Post everywhere',
    bays: [
      ['instagram', 'Instagram', 'You post something'],
      ['ai-text', 'AI text', 'Writes the new text'],
      ['approval', 'Your OK', 'You read it, you tap'],
      ['linkedin', 'LinkedIn', 'Your post is there'],
    ],
    tells: 'A ball rolls from Instagram to the AI that writes the text, waits for your OK, and becomes a post on LinkedIn.',
    href: '/templates/instagram-to-linkedin',
  },
  {
    name: 'Answer enquiries',
    bays: [
      ['webhook', 'Your website', 'Somebody asks you'],
      ['ai-text', 'AI text', 'Writes an answer'],
      ['approval', 'Your OK', 'You read it, you tap'],
      ['gmail', 'Gmail', 'The answer goes out'],
    ],
    tells: 'A ball rolls from your website to the AI that writes an answer, waits for your OK, and becomes an email.',
    href: '/templates/answer-an-enquiry',
  },
  {
    name: 'Collect ideas',
    bays: [
      ['telegram', 'Telegram', 'You send a thought'],
      ['ai-text', 'AI text', 'Puts it into order'],
      ['approval', 'Your OK', 'You read it, you tap'],
      ['notion', 'Notion', 'A page in your list'],
    ],
    tells: 'A ball rolls from Telegram to the AI that puts your thought into order, waits for your OK, and becomes a page in Notion.',
    href: '/build?from=telegram.newMessage&do=notion.addPage&ai=yes&ok=yes',
  },
]

/** What Lintel does, in one sentence and one moving picture. */
function Opening() {
  const [chosen, setChosen] = useState(0)
  const { bays, tells, href } = SCENES[chosen]!
  return (
    <section className="opening">
      <h1>Your apps do the work. You just say yes.</h1>
      <div className="opening-words">
        <p>Lintel connects the apps you already use. When something happens in one of them, the next one does its part. Check it first, or let it run alone.</p>
        <div className="buttons">
          <Link href="/templates" className="button main">
            Choose a template
          </Link>
          <Link href="/how-it-works" className="button">
            See how it works
          </Link>
        </div>
      </div>
      <div className="stage">
        <div className="kinds" role="group" aria-label="Examples">
          {SCENES.map(({ name }, i) => (
            <button key={name} aria-pressed={i === chosen} onClick={() => setChosen(i)}>
              {name}
            </button>
          ))}
        </div>
        <div className="wall">
          <MarbleRun key={chosen} bays={bays} tells={tells} />
        </div>
        <Link href={href} className="stage-foot">
          Build this one yourself
        </Link>
      </div>
    </section>
  )
}

function Neighbours() {
  const connectors = useConnectors()
  return (
    <section className="neighbours">
      <h2>It works with the apps you already have</h2>
      <ul>
        {connectors
          ?.filter(({ facts }) => facts !== null)
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map(({ key, name, icon }) => (
            <li key={key}>
              <Link href={`/apps/${key}`}>
                <Tile app={key} sign={icon} />
                {name}
              </Link>
            </li>
          ))}
      </ul>
    </section>
  )
}

const WISHES = [
  { say: 'When somebody fills in my contact form, write a friendly answer. Let me check it before it goes out.', key: 'answer-an-enquiry' },
  { say: 'When this blog has something new, send me three sentences about it by email.', key: 'article-in-short' },
  { say: 'Every Monday morning, think of three posts for me.', key: 'three-ideas' },
]

function ThreeSteps() {
  const connectors = useConnectors()
  const [chosen, setChosen] = useState(0)
  return (
    <section className="three">
      <h2>From an idea to running work, in three steps</h2>
      <div className="step">
        <div>
          <h3>Say what you want</h3>
          <p>Write it in one sentence, and the AI makes a draft. Or take a template. Tap a sentence to see what it becomes:</p>
          <ul className="wishes">
            {WISHES.map(({ say, key }, i) => (
              <li key={key}>
                <button aria-pressed={i === chosen} onClick={() => setChosen(i)}>
                  {say}
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="wall">{connectors && <Beams key={chosen} template={templateAt(WISHES[chosen]!.key)!} connectors={connectors} />}</div>
      </div>
      <div className="step">
        <div>
          <h3>Look at it and try it</h3>
          <ul className="points">
            <li>Open any step and change it. The boxes have plain names.</li>
            <li>Test one step with your own data, and see at once what comes out.</li>
            <li>Nothing runs until you publish it.</li>
          </ul>
          <Link href="/how-it-works" className="button">
            How a workflow is made
          </Link>
        </div>
        <div className="wall low" role="img" aria-label="Example: an open step in which the AI writes an answer, with the text that came out of the test.">
          <div className="window" aria-hidden="true">
            <div className="window-head">
              <Tile app="ai-text" />
              <b>Write or change text</b>
              <span className="sort">Step 1</span>
            </div>
            <span className="label">What should the AI do?</span>
            <span className="fake-box">Write a friendly answer to this message.</span>
            <span className="label">The message</span>
            <span className="fake-box">
              <span className="chip">Webhook: message</span>
            </span>
            <span className="fake-button">Test this step</span>
            <span className="fake-out">
              <b>It works. This came out:</b>
              Dear Asha Rao, thank you for writing to us. Yes, we have time in March.
            </span>
          </div>
        </div>
      </div>
      <div className="step">
        <div>
          <h3>Switch it on</h3>
          <ul className="points">
            <li>It works day and night, also when your phone and your computer are off.</li>
            <li>The history shows every run and every step.</li>
            <li>If something needs you, your phone tells you.</li>
          </ul>
          <Link href="/safety" className="button">
            What keeps it safe
          </Link>
        </div>
        <div className="wall low" role="img" aria-label="Example: a list of runs. Three are done, and one waits for your OK.">
          <div className="window" aria-hidden="true">
            <div className="window-head">
              <Tile app="approval" />
              <b>Answer an enquiry</b>
              <span className="fake-switch">On</span>
            </div>
            {[
              ['Waits for your OK', 'Today, 10:42', 'you'],
              ['Done', 'Today, 08:15', 'good'],
              ['Done', 'Yesterday, 17:03', 'good'],
              ['Done', 'Yesterday, 09:30', 'good'],
            ].map(([words, time, tone]) => (
              <span key={time} className="fake-run">
                <span className={`status tone-${tone}`}>{words}</span>
                <span className="help">{time}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

interface Shown {
  app: string
  sign: string | undefined
  name: string | undefined
  from: string | undefined
}

function partsOf({ definition: { trigger, steps } }: Template, connectors: ConnectorInfo[]): Shown[] {
  return [{ app: trigger.connector, part: trigger.trigger }, ...steps.map((step) => ({ app: step.connector, part: step.action }))].map(({ app, part }) => {
    const info = connectors.find(({ key }) => key === app)
    return { app, sign: info?.icon, name: [...(info?.triggers ?? []), ...(info?.actions ?? [])].find(({ key }) => key === part)?.name, from: info?.name }
  })
}

function Beams({ template, connectors }: { template: Template; connectors: ConnectorInfo[] }) {
  return (
    <div className="structure grounded builds">
      <ol>
        {partsOf(template, connectors).map(({ app, sign, name, from }, i) => (
          <li key={i} className="beam">
            <div className="beam-head">
              <Tile app={app} sign={sign} />
              <span className="beam-title">{name}</span>
              <span className="beam-key">{from}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="ground" aria-hidden="true" />
    </div>
  )
}

/** Try it here, without an account. */
function TwoApps({ signedIn }: { signedIn: boolean }) {
  const connectors = useConnectors()
  return (
    <section className="band">
      <h2>Try it now: put two apps together</h2>
      <p className="intro">Choose the start and the end. You see the workflow at once.</p>
      {connectors && (
        <div className="card">
          <Builder apps={buildable(connectors)} connectors={connectors} signedIn={signedIn} usual={USUAL} />
        </div>
      )}
    </section>
  )
}

const TWO_STARTS = [
  { sort: 'When something happens', key: 'post-in-telegram', words: 'It starts a few minutes after you post. If you post nothing, nothing runs.' },
  { sort: 'At a set time', key: 'weekly-reminder', words: 'It starts on the day and at the time that you choose, every week.' },
]

function Starts() {
  const connectors = useConnectors()
  return (
    <section>
      <h2>It starts when there is something to do</h2>
      <p className="intro">A new post, a message, a new row in your list. Or simply every Monday at nine.</p>
      <div className="two-cards">
        {TWO_STARTS.map(({ sort, key, words }) => {
          const template = templateAt(key)!
          return (
            <Link key={key} href={`/templates/${key}`} className="start-card">
              <span className="sort">{sort}</span>
              <b>{template.title}</b>
              <span className="chain">
                {connectors &&
                  partsOf(template, connectors).map(({ app, sign, name, from }, i) => (
                    <span key={i}>
                      <Tile app={app} sign={sign} />
                      <span>
                        <span className="chain-name">{name}</span> <span className="help">{from}</span>
                      </span>
                    </span>
                  ))}
              </span>
              <span className="help">{words}</span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

/** All templates by what they are for, the first ones with their names. */
function Jobs() {
  const most = 4
  return (
    <section>
      <h2>What do you want to get off your desk?</h2>
      <p className="intro">{TEMPLATES.length} templates are ready. Choose a job, and change what you like.</p>
      <ul className="job-boxes">
        {(Object.keys(GROUPS) as Group[]).map((group) => {
          const all = TEMPLATES.filter((template) => template.group === group)
          return (
            <li key={group} className="job-box">
              <h3>{GROUPS[group].name}</h3>
              <ul>
                {all.slice(0, most).map(({ key, title, definition }) => (
                  <li key={key}>
                    <Link href={`/templates/${key}`}>
                      <Tiles apps={[definition.trigger.connector, definition.steps.at(-1)?.connector ?? '']} />
                      {title}
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href={`/templates?group=${group}`} className="more">
                {all.length > most ? `See all ${all.length}` : 'Open this group'}
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** What the engine really does. The times are its own. */
function Trouble() {
  return (
    <section className="trouble">
      <h2>And when something goes wrong?</h2>
      <p className="intro">Apps are down sometimes. Lintel does not give up. It tries four more times, and waits longer each time.</p>
      <ol className="tries" aria-label="When Lintel tries again">
        <li>after 1 minute</li>
        <li>5 minutes later</li>
        <li>30 minutes later</li>
        <li>2 hours later</li>
        <li>then it tells you</li>
      </ol>
      <dl className="promises">
        <div>
          <dt>Nothing goes out twice</dt>
          <dd>If an answer gets lost, Lintel first looks whether your post is already there. If it can not tell, it asks you.</dd>
        </div>
        <div>
          <dt>You see everything</dt>
          <dd>Every run is in the history, with what went in and what came out.</dd>
        </div>
        <div>
          <dt>No surprise on a bill</dt>
          <dd>You set how much may happen in a month. Lintel tells you before it is reached, and then it waits.</dd>
        </div>
        <div>
          <dt>Your keys stay secret</dt>
          <dd>They are encrypted, and hidden in the history and in every message.</dd>
        </div>
      </dl>
      <Link href="/safety" className="button">
        More about safety
      </Link>
    </section>
  )
}

const QUESTIONS = [
  ['Do I have to write code?', 'No. You fill in boxes and tap on the data that should go into them.'],
  ['What does it cost?', 'Lintel is free. Some apps have limits or prices of their own. The page of each app says it.'],
  ['Who can use it?', 'Everybody with an invitation. You get a link and an account of your own. Other people who work here do not see your workflows and connections.'],
  ['Can it post on a LinkedIn company page?', 'Yes, through Buffer, which has a free plan. On your own profile, Lintel posts directly.'],
  ['Can my AI build it for me?', 'Yes. Claude, ChatGPT and code agents can build, test and look after your workflows. You decide how much each of them may do.'],
  ['What happens to my data?', 'It stays in the database of this Lintel, and finished runs are deleted after some time. The page about privacy has the details.'],
] as const

function Asked() {
  return (
    <section className="questions-part">
      <h2>Questions people ask first</h2>
      <div className="asked">
        {QUESTIONS.map(([question, answer]) => (
          <details key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

function Ending({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="ending wall">
      <h2>Start with one small thing</h2>
      <p>Take a template, connect two apps, and let it run for a week.</p>
      <div className="buttons">
        <Link href={signedIn ? '/new' : '/sign-in?to=/new'} className="button main">
          {signedIn ? 'Make a workflow' : 'Sign in and begin'}
        </Link>
        <Link href="/templates" className="button">
          Look at the templates
        </Link>
      </div>
      {!signedIn && <p className="help">No account yet? The person who runs this Lintel can invite you.</p>}
    </section>
  )
}
