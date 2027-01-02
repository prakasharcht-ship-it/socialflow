import { useState } from 'react'
import { useConnectors, useTitle } from '../lib.ts'
import { Link } from '../parts.tsx'
import { TemplateRow } from '../screens/Templates.tsx'
import { Builder } from '../screens/Builder.tsx'
import { GROUPS, templateAt, TEMPLATES, type Group } from '../templates.ts'
import { MarbleRun } from './MarbleRun.tsx'
import { buildable, USUAL } from './Pages.tsx'

export function Home({ signedIn }: { signedIn: boolean }) {
  useTitle(undefined)
  return (
    <main className="front">
      <Opening />
      <TwoApps signedIn={signedIn} />
      <SayIt />
      <Shelf />
      <Trouble />
      <Partners />
      <Asked />
    </main>
  )
}

/** What Lintel does, in one sentence and one moving picture. */
function Opening() {
  return (
    <section className="opening">
      <h1>Post once. Lintel does the rest.</h1>
      <div className="opening-words">
        <p>You post on Instagram. Lintel writes the text for LinkedIn and posts it there too, with all the pictures. It does the same kind of work between your other apps.</p>
        <div className="buttons">
          <Link href="/templates" className="button main">
            See the templates
          </Link>
          <Link href="/how-it-works" className="button">
            How it works
          </Link>
        </div>
      </div>
      <MarbleRun />
    </section>
  )
}

const ON_SHELF = ['instagram-to-linkedin', 'posts-from-notion', 'article-in-short', 'answer-an-enquiry', 'idea-to-caption', 'enquiry-in-slack']

function Shelf() {
  const connectors = useConnectors()
  return (
    <section>
      <h2>Ready to use</h2>
      <p className="intro">Take one of {TEMPLATES.length} templates and change what you like. The words on each beam are the apps, in the order of the work.</p>
      <ul className="templates">
        {ON_SHELF.map((key) => (
          <li key={key}>
            <TemplateRow template={templateAt(key)!} connectors={connectors} />
          </li>
        ))}
      </ul>
      <nav className="jobs" aria-label="Templates by what they are for">
        <Link href="/templates" className="button">
          See all {TEMPLATES.length} templates
        </Link>
        {(Object.keys(GROUPS) as Group[]).map((group) => (
          <Link key={group} href={`/templates?group=${group}`}>
            {GROUPS[group].name}
          </Link>
        ))}
      </nav>
    </section>
  )
}

/** Try it here, without an account. */
function TwoApps({ signedIn }: { signedIn: boolean }) {
  const connectors = useConnectors()
  return (
    <section>
      <h2>Put two apps together</h2>
      <p className="intro">Choose what starts it and what should happen then. The beams on the side follow.</p>
      {connectors && <Builder apps={buildable(connectors)} connectors={connectors} signedIn={signedIn} usual={USUAL} />}
    </section>
  )
}

const WISHES = [
  { say: 'When somebody fills in my contact form, write a friendly answer. Let me check it before it goes out by email.', key: 'answer-an-enquiry' },
  { say: 'When a website publishes something, tell me by email in three sentences what it says.', key: 'article-in-short' },
  { say: 'Every Monday morning, think of three posts about our work and show them to me.', key: 'three-ideas' },
]

/** One sentence becomes a workflow. The examples are real templates. */
function SayIt() {
  const connectors = useConnectors()
  const [chosen, setChosen] = useState(0)
  const { definition } = templateAt(WISHES[chosen]!.key)!
  const parts = [{ app: definition.trigger.connector, part: definition.trigger.trigger }, ...definition.steps.map((step) => ({ app: step.connector, part: step.action }))]
  return (
    <section className="say-it">
      <div className="say-it-words">
        <h2>Say what should happen</h2>
        <p className="intro">Tap a sentence and see what it becomes.</p>
        <ul className="wishes">
          {WISHES.map(({ say, key }, i) => (
            <li key={key}>
              <button aria-pressed={i === chosen} onClick={() => setChosen(i)}>
                {say}
              </button>
            </li>
          ))}
        </ul>
        <ol className="steps">
          <li>
            <b>Say it, or take a template.</b> The AI turns your sentence into a draft. It never switches anything on.
          </li>
          <li>
            <b>Look through it.</b> Open each step, change what you like, and test it with your own data.
          </li>
          <li>
            <b>Switch it on.</b> From then on it works by itself, also while your phone and your computer are off.
          </li>
        </ol>
      </div>
      {connectors && (
        <div key={chosen} className="structure grounded builds">
          <ol>
            {parts.map(({ app, part }, i) => {
              const info = connectors.find(({ key }) => key === app)
              return (
                <li key={i} className="beam">
                  <div className="beam-head">
                    <span className="beam-title">{[...(info?.triggers ?? []), ...(info?.actions ?? [])].find(({ key }) => key === part)?.name}</span>
                    <span className="beam-key">{info?.name}</span>
                  </div>
                </li>
              )
            })}
          </ol>
          <div className="ground" aria-hidden="true" />
        </div>
      )}
    </section>
  )
}

/** What the engine really does. The times are its own. */
function Trouble() {
  return (
    <section className="trouble">
      <h2>And when something goes wrong</h2>
      <p className="intro">Apps are down sometimes, and the internet breaks. Lintel tries four more times, and it waits longer each time.</p>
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
          <dd>If the answer of an app gets lost, Lintel first looks whether your post is already there. If it can not tell, it asks you.</dd>
        </div>
        <div>
          <dt>You see everything</dt>
          <dd>Every run is in the history, with each step, what went in and what came out.</dd>
        </div>
        <div>
          <dt>No surprise on a bill</dt>
          <dd>You set how much Lintel may do in a month. When that is reached, it waits, and it tells you before.</dd>
        </div>
        <div>
          <dt>Your keys stay secret</dt>
          <dd>They are encrypted, and hidden in the history and in every message.</dd>
        </div>
      </dl>
    </section>
  )
}

function Partners() {
  const connectors = useConnectors()
  return (
    <section>
      <h2>What it works with</h2>
      <p className="intro">Lintel goes in through the official door of each app, with your approval. You can take that back at any time.</p>
      <ul className="partners">
        {connectors
          ?.filter(({ facts }) => facts !== null)
          .map(({ key, name, description }) => (
            <li key={key}>
              <Link href={`/apps/${key}`}>{name}</Link>
              <span>{description}</span>
            </li>
          ))}
        <li>
          <Link href="/with-ai">Claude, ChatGPT and code agents</Link>
          <span>They can build, test and look after your workflows for you. You decide how much each of them may do.</span>
        </li>
      </ul>
      <Link href="/apps" className="button">
        See all apps
      </Link>
    </section>
  )
}

const QUESTIONS = [
  ['Do I have to write code?', 'No. You fill in boxes and tap on the data that should go into them. The names of the boxes are plain words.'],
  ['What does it cost?', 'Lintel is free. Some apps have limits or prices of their own. X, for example, takes money for each post that comes from a program. The page of the apps says it for each of them.'],
  ['Who can use it?', 'Everybody with an invitation. The person who runs this Lintel sends you a link, and you get an account of your own. Nobody else who works here can see your workflows and connections.'],
  ['Can it post on a LinkedIn company page?', 'Yes, through Buffer, which has a free plan. On your own profile, Lintel posts directly.'],
  ['What happens to my data?', 'It stays in the database of this Lintel, and finished runs are deleted after some time. The page about privacy has the details.'],
] as const

function Asked() {
  return (
    <section>
      <h2>Good to know</h2>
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
