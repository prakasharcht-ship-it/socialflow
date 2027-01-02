import type { ReactNode } from 'react'
import type { ConnectorInfo } from '#shared'
import { useConnectors, useTitle } from '../lib.ts'
import { Link, Loading } from '../parts.tsx'
import { Builder } from '../screens/Builder.tsx'
import { TemplateBox } from '../screens/Templates.tsx'
import { templateAt } from '../templates.ts'
import { PART_OF_EACH } from '../twoApps.ts'

/** What is not about a single app or template. Everybody can read it, also after the sign-in. */
export const PAGES: Record<string, (props: { signedIn: boolean }) => ReactNode> = {
  'how-it-works': HowItWorks,
  build: Build,
  'with-ai': WithAi,
  cost: Cost,
  safety: Safety,
  help: Help,
}

const nameOf = (connectors: ConnectorInfo[] | undefined, key: string) => connectors?.find((one) => one.key === key)

function HowItWorks() {
  useTitle('How it works')
  const connectors = useConnectors()
  const rows = (keys: string[], of: 'triggers' | 'actions') =>
    keys.flatMap((key) => {
      const app = nameOf(connectors, key)
      return app ? [{ key, name: of === 'triggers' ? (app.triggers[0]?.name ?? app.name) : app.name, detail: of === 'triggers' ? (app.triggers[0]?.description ?? '') : app.description }] : []
    })
  return (
    <>
      <h1>How it works</h1>
      <p className="lead">A workflow is a short list: one thing that starts it, and the steps that follow. You put it together once. Lintel does it each time.</p>

      <section className="part wide-part">
        <h2>Something starts it</h2>
        <p className="help">A new post, a new row or a message in one of your apps. Lintel looks for new things every few minutes, and takes each of them only once. These can start it too:</p>
        {connectors ? <Parts list={rows(['schedule', 'webhook', 'manual'], 'triggers')} /> : <Loading what="Loading the parts" />}
      </section>

      <section className="part wide-part">
        <h2>Steps follow, one after another</h2>
        <p className="help">Each step can use what the steps before it brought along: the text of the post, its pictures, the name of the person. You tap on it, and it stands in the box.</p>
        <Parts list={rows(['ai-text', 'approval', 'filter', 'paths', 'loop', 'delay', 'formatter', 'storage'], 'actions')} />
      </section>

      <section className="part wide-part">
        <h2>You try it before it counts</h2>
        <p className="help">You build in a draft, and nothing of it runs. You can test every single step with your own data. If a test would really send something, Lintel says so first. Then you publish it and switch it on.</p>
        <p className="help">Each time you publish, Lintel keeps the version before. You can go back to it.</p>
      </section>

      <section className="part wide-part">
        <h2>It works, and you can look</h2>
        <p className="help">It runs on a server, so your phone and your computer can be off. The history shows each run with every step, what went in and what came out. If something needs you, an alert comes to your phone or by email.</p>
      </section>

      <Onward>
        <Link href="/templates?group=learn" className="button main">
          Look at small examples
        </Link>
        <Link href="/build" className="button">
          Put two apps together
        </Link>
      </Onward>
    </>
  )
}

function Parts({ list }: { list: { key: string; name: string; detail: string }[] }) {
  return (
    <dl className="parts-list">
      {list.map(({ key, name, detail }) => (
        <div key={key}>
          <dt>{name}</dt>
          <dd>{detail}</dd>
        </div>
      ))}
    </dl>
  )
}

function Build({ signedIn }: { signedIn: boolean }) {
  useTitle('Put two apps together')
  const connectors = useConnectors()
  return (
    <>
      <h1>Put two apps together</h1>
      <p className="lead">Choose what starts it and what should happen then. On the way, the AI can write a text, and Lintel can ask you first.</p>
      {connectors ? <Builder apps={buildable(connectors)} connectors={connectors} signedIn={signedIn} usual={USUAL} /> : <Loading what="Loading the apps" />}
    </>
  )
}

export const USUAL = { from: 'telegram.newMessage', to: 'notion.addPage' }

/** The AI has a box of its own there, so it is not in the lists. */
export const buildable = (connectors: ConnectorInfo[]) => connectors.filter((app) => app.facts !== null && app.key !== 'ai-text').toSorted((a, b) => a.name.localeCompare(b.name))

const SAY = [
  ['Look', 'What did Lintel do today? Is anything waiting for me?'],
  ['Build', 'Make a workflow that sends me the news of this blog every morning.'],
  ['Test', 'Test the text step with my newest post, and show me the text.'],
  ['Repair', 'The last run failed. Find out why, and put it right.'],
  ['Answer', 'Show me the text that waits for my OK. Yes, post it.'],
] as const

function WithAi() {
  useTitle('Work with AI')
  return (
    <>
      <h1>Let your AI do the building</h1>
      <p className="lead">Claude, ChatGPT and code agents can work in Lintel for you. You say in a chat what you want, and they build it, test it and look after it.</p>

      <section className="part wide-part">
        <h2>What you can say</h2>
        <dl className="parts-list">
          {SAY.map(([what, words]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>“{words}”</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="two-sides wide-part">
        <div>
          <h2>How you connect it</h2>
          <ol className="how">
            <li>Sign in, open Settings, and find “AI apps”.</li>
            <li>Choose your app there. Lintel shows the steps for it, and the address or the line to copy.</li>
            <li>Your app opens Lintel, and Lintel asks you. Choose what it may do, then “Allow”.</li>
          </ol>
          <p className="help">There are steps for Claude, Claude Code, ChatGPT, Codex, OpenCode, Gemini CLI, Cursor and VS Code. Other apps work too, if they can use an MCP server.</p>
        </div>
        <div>
          <h2>You stay in charge</h2>
          <ul className="points">
            <li>An app may do everything, or only look. You choose, and you can change it later.</li>
            <li>It never sees your keys. They stay in Lintel.</li>
            <li>It never needs a key or a password in the chat. You sign in on the page of Lintel.</li>
            <li>In the settings you see each app that you let in, and can remove it.</li>
          </ul>
        </div>
      </section>

      <section className="part wide-part">
        <h2>No AI app? Lintel has a small one inside</h2>
        <p className="help">Write in one sentence what should happen, and it makes a draft. It can also write and change texts as a step of your workflow. It is free, needs no account, and has a limit for each day.</p>
      </section>

      <Onward>
        <Link href="/sign-in?to=/settings" className="button main">
          Connect an AI app
        </Link>
        <Link href="/how-it-works" className="button">
          How a workflow works
        </Link>
      </Onward>
    </>
  )
}

function Cost() {
  useTitle('Cost')
  const connectors = useConnectors()
  const apps = connectors?.filter((app) => app.facts !== null).toSorted((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      <h1>Lintel is free</h1>
      <p className="lead">There is no plan to buy and no card to enter. Because everybody here shares one free server, each account has a part of it.</p>

      <section className="part wide-part">
        <h2>What an account with an invitation has</h2>
        <dl className="amounts">
          <div>
            <dt>{PART_OF_EACH.actions}</dt>
            <dd>actions in a month, unless the person who invited you chose another number</dd>
          </div>
          <div>
            <dt>{PART_OF_EACH.switchedOn}</dt>
            <dd>workflows that are switched on at the same time. You can have more that are off</dd>
          </div>
          <div>
            <dt>20</dt>
            <dd>texts from the AI in a day, more or less. Long texts use up more</dd>
          </div>
        </dl>
        <p className="help">If a part is used up, your workflows wait and go on by themselves. Nothing gets lost, and no bill comes.</p>
      </section>

      <section className="two-sides wide-part">
        <div>
          <h2>What counts as an action</h2>
          <p>One step that worked in an app: a post, a row, an email, or a text from the AI.</p>
        </div>
        <div>
          <h2>What does not count</h2>
          <p>Starting, looking for new things, filters, waiting, asking you, and steps that failed.</p>
        </div>
      </section>

      <section className="wide-part">
        <h2>What the apps themselves cost</h2>
        {apps ? (
          <dl className="facts costs">
            {apps.map(({ key, name, facts }) => (
              <div key={key}>
                <dt>
                  <Link href={`/apps/${key}`}>{name}</Link>
                </dt>
                <dd>{facts!.cost}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <Loading what="Loading the apps" />
        )}
      </section>
    </>
  )
}

function Safety() {
  useTitle('Safety')
  return (
    <>
      <h1>Safety</h1>
      <p className="lead">You give Lintel the keys to your apps. This is how it looks after them, and what it can not promise.</p>

      <section className="two-sides wide-part">
        <div>
          <h2>Your keys</h2>
          <ul className="points">
            <li>They are encrypted before they are stored, and no screen shows them again.</li>
            <li>The history and every message hide them, also when an app repeats one in its answer.</li>
            <li>A key goes only to the app that it belongs to.</li>
            <li>Lintel never asks for the password of an app. Where an app has a page to approve, you approve there.</li>
          </ul>
        </div>
        <div>
          <h2>What goes out</h2>
          <ul className="points">
            <li>A step can ask you first. Without your OK, nothing after it happens.</li>
            <li>Nothing is sent twice. If nobody can tell whether something arrived, Lintel asks you.</li>
            <li>You set how much may happen in a month.</li>
            <li>One switch turns a workflow off. Nothing new starts after that.</li>
          </ul>
        </div>
        <div>
          <h2>Who gets in</h2>
          <ul className="points">
            <li>Only people with an invitation have an account.</li>
            <li>Everybody sees only their own workflows, connections and history. A test checks this at every address of Lintel.</li>
            <li>Your settings list each sign-in and each change for a year.</li>
            <li>You can sign out all your devices at once.</li>
          </ul>
        </div>
        <div>
          <h2>What Lintel refuses</h2>
          <ul className="points">
            <li>It opens no private or internal address, only what is public on the internet.</li>
            <li>It runs no program code that somebody typed in.</li>
            <li>It uses the official way into each app. It reads no pages with tricks and steers no browser.</li>
          </ul>
        </div>
      </section>

      <section className="part wide-part">
        <h2>What it can not promise</h2>
        <ul className="points">
          <li>Lintel has no certificate from an outside auditor, and no team that is awake day and night. It is made for a few people who know each other.</li>
          <li>The person who runs it could technically read what is stored. Accept an invitation only from somebody you trust.</li>
          <li>If an app is down or changes its rules, a step can fail. Lintel tries again, and then tells you.</li>
        </ul>
      </section>

      <Onward>
        <Link href="/privacy" className="button">
          What is stored about you
        </Link>
      </Onward>
    </>
  )
}

const FIRST = ['small-example', 'idea-to-caption', 'article-in-short']

const TROUBLE = [
  ['A run failed. What now?', 'Open History and tap the run. The step that failed says why, in plain words, and often what to do. Put it right, then choose “Run all of it again”.'],
  ['My workflow does nothing', 'Look whether it is switched on. It takes only what is new since then, and it looks every few minutes, so wait a little. “Look now” in its first part shows what it would find.'],
  ['An app wants my approval again', 'Some apps end an approval after a while. Lintel stops what needs it, keeps it, and tells you. Open Connections, tap the account and approve it again. What waited goes on then.'],
  ['Something waits for me', 'A step asks for your OK, or nobody knows whether something arrived. It stands at the top of your first page. Look at it, and answer.'],
  ['I lost my sign-in code', 'Ask the person who invited you. They can send you a new link, and your workflows stay as they are.'],
  ['My app is not in the list', 'If it can send data to a web address, a workflow can start with that. If it has an API, the step “HTTP Request” can call it.'],
] as const

function Help() {
  useTitle('Help')
  const connectors = useConnectors()
  return (
    <>
      <h1>Help</h1>
      <p className="lead">Your first workflow step by step, and what to do if something does not work.</p>

      <section className="two-sides wide-part">
        <div>
          <h2>Your first workflow</h2>
          <ol className="how">
            <li>Open your invitation, and save the sign-in code that you see.</li>
            <li>
              Take a <Link href="/templates">template</Link>. The small examples need no account at all.
            </li>
            <li>Connect the apps in it. The steps for each app stand next to the boxes.</li>
            <li>Tap each part that says “Not finished”, and fill it in. Test it there.</li>
            <li>Publish it, and switch it on.</li>
            <li>Look into History after the first run.</li>
          </ol>
        </div>
        <div>
          <h2>Good ones to begin with</h2>
          <ul className="templates">
            {FIRST.flatMap((key) => {
              const template = templateAt(key)
              return template ? [<li key={key}><TemplateBox template={template} connectors={connectors} /></li>] : []
            })}
          </ul>
        </div>
      </section>

      <section className="wide-part">
        <h2>If something does not work</h2>
        <div className="asked">
          {TROUBLE.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  )
}

const Onward = ({ children }: { children: ReactNode }) => <div className="buttons onward">{children}</div>
