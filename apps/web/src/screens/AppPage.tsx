import type { ConnectorInfo } from '#shared'
import { useAccounts } from '../ConnectionForm.tsx'
import { useConnectors, useTitle } from '../lib.ts'
import { Data, Gone, Link, Loading, Tile, WithLinks } from '../parts.tsx'
import { templatesWith } from '../templates.ts'
import { AppBox, KINDS, needsAccount } from './Apps.tsx'
import { Builder } from './Builder.tsx'
import { TemplateBox } from './Templates.tsx'

interface PageProps {
  id: string
  /** The second app, on a page about two of them. */
  other: string
  signedIn: boolean
}

/** Everything about one app, or about two apps together. Visitors see it too. */
export function AppPage({ id, other, signedIn }: PageProps) {
  const connectors = useConnectors()
  if (!connectors) return <Loading what="Loading the app" />
  // The parts of Lintel itself have no page of their own.
  const [app, second] = [id, other].map((key) => connectors.find((one) => one.key === key && one.facts !== null))
  if (!app || (other !== '' && (!second || second === app))) return <Gone what="There is no such app" why="The address is not complete, or Lintel does not know this app yet." href="/apps" back="All apps" />
  return second ? <Two a={app} b={second} connectors={connectors} signedIn={signedIn} /> : <One app={app} connectors={connectors} signedIn={signedIn} />
}

function One({ app, connectors, signedIn }: { app: ConnectorInfo; connectors: ConnectorInfo[]; signedIn: boolean }) {
  useTitle(app.name)
  const { key, name, description, triggers, actions, signIns } = app
  const { cost, approval, limits } = app.facts!
  const templates = templatesWith(key)
  return (
    <>
      <Link href="/apps" className="back">
        All apps
      </Link>
      <div className="app-head wide-part">
        <div className="app-intro">
          <Tile app={key} sign={app.icon} className="big" />
          <div>
            <h1>{name}</h1>
            <p className="help">{KINDS[app.facts!.kind]}</p>
          </div>
          <p className="lead">{description}</p>
          <dl className="counts">
            <Count of={templates.length} one="template" many="templates" />
            <Count of={triggers.length} one="way to start" many="ways to start" />
            <Count of={actions.length} one="thing it can do" many="things it can do" />
          </dl>
        </div>
        <div className="wall">
          <div className="wall-card">
            <h2>{needsAccount(app) ? `Connect ${name}` : `${name} is ready to use`}</h2>
            <p>{needsAccount(app) ? 'You do this once. After that, every workflow of yours can use it.' : 'You need no account for it. Just choose it in a workflow.'}</p>
            {!signedIn ? (
              <SignInFirst to={`/apps/${key}`} words={needsAccount(app) ? `Sign in to connect ${name}` : 'Sign in to use it'} />
            ) : signIns.length > 0 ? (
              <Accounts app={app} />
            ) : (
              <Link href="/build" className="button main">
                Put two apps together
              </Link>
            )}
          </div>
        </div>
      </div>

      {templates.length > 0 && (
        <section className="wide-part">
          <h2>Templates with {name}</h2>
          <ul className="templates">
            {templates.map((template) => (
              <li key={template.key}>
                <TemplateBox template={template} connectors={connectors} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The AI goes between any two apps, so it is a box to tick there. */}
      {key !== 'ai-text' && <section className="wide-part">
        <h2>Connect {name} with another app</h2>
        <ul className="app-boxes small">
          {partnersOf(app, connectors).map((partner) => (
            <li key={partner.key}>
              <AppBox app={partner} title={`${name} and ${partner.name}`} detail={KINDS[partner.facts!.kind]} href={`/apps/${key}/${partner.key}`} />
            </li>
          ))}
        </ul>
      </section>}

      <section className="two-sides wide-part">
        <div>
          <h2>It can start a workflow</h2>
          {triggers.length === 0 && <p className="help">Nothing in {name} starts a workflow. Let another app, a time or a button start it.</p>}
          <Starts app={app} />
        </div>
        <div>
          <h2>It can do something for you</h2>
          {actions.length === 0 && <p className="help">{name} only starts workflows. What happens then, another app does.</p>}
          <Does app={app} />
        </div>
      </section>

      <WithYourAi title={`Let your AI work with ${name}`} say={`Make a workflow with ${name}: ${(triggers[0] ?? actions[0])!.name}. Show me the draft before you publish it.`} />

      <section className="two-sides wide-part">
        <div>
          <h2>Good to know before</h2>
          <dl className="facts">
            <div>
              <dt>Cost</dt>
              <dd>{cost}</dd>
            </div>
            <div>
              <dt>What it needs</dt>
              <dd>{approval}</dd>
            </div>
            <div>
              <dt>Limits</dt>
              <dd>{limits}</dd>
            </div>
          </dl>
        </div>
        <div>
          <h2>{signIns.length > 0 ? 'How you connect it' : 'Nothing to connect'}</h2>
          {signIns.length === 0 && <p>You need no account for it. Choose it in a workflow, and it is there.</p>}
          {signIns.map((signIn) => (
            <details key={signIn.key} className="ability plain" open={signIns.length === 1}>
              <summary>
                <b>{signIn.name}</b>
                <span className="help">{signIn.description}</span>
              </summary>
              {signIn.how.length > 0 && (
                <ol className="how">
                  {signIn.how.map((step) => (
                    <li key={step}>
                      <WithLinks text={step.replace('below', 'into Lintel')} />
                    </li>
                  ))}
                </ol>
              )}
            </details>
          ))}
        </div>
      </section>

      <section className="wide-part">
        <h2>Questions about {name}</h2>
        <div className="asked">
          {questionsAbout(app).map(([question, answer]) => (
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

const Count = ({ of, one, many }: { of: number; one: string; many: string }) => (
  <div>
    <dt>{of === 1 ? one : many}</dt>
    <dd>{of}</dd>
  </div>
)

const Starts = ({ app }: { app: ConnectorInfo }) =>
  app.triggers.map((part) => (
    <details key={part.key} className="ability">
      <summary>
        <Tile app={app.key} sign={app.icon} />
        <b>{part.name}</b>
        <span className="help">{part.description}</span>
        <span className="sort">Starts a workflow</span>
      </summary>
      <h3>What the next steps can use, for example</h3>
      <Data value={part.sample} />
    </details>
  ))

const Does = ({ app }: { app: ConnectorInfo }) =>
  app.actions.map((part) => (
    <details key={part.key} className="ability">
      <summary>
        <Tile app={app.key} sign={app.icon} />
        <b>{part.name}</b>
        <span className="help">{part.description}</span>
        <span className="sort">Does something</span>
      </summary>
      <h3>What you fill in</h3>
      <ul className="boxes">
        {part.fields.map((field) => (
          <li key={field.key}>
            {field.label}
            {field.required ? '' : ', if you like'}
          </li>
        ))}
      </ul>
    </details>
  ))

function WithYourAi({ title, say }: { title: string; say: string }) {
  return (
    <section className="part wide-part">
      <h2>{title}</h2>
      <p className="help">Claude, ChatGPT and code agents can build it for you. They never see your keys. Say for example:</p>
      <p className="say">“{say}”</p>
      <p>
        <Link href="/with-ai">How you connect your AI</Link>
      </p>
    </section>
  )
}

function questionsAbout({ name, triggers, signIns }: ConnectorInfo): [question: string, answer: string][] {
  const isLookedAt = triggers.some(({ kind }) => kind === 'check')
  return [
    ...(isLookedAt
      ? ([
          [`How fast does Lintel notice something new in ${name}?`, 'It looks every few minutes. How often, you choose in the first part of your workflow.'],
          ['What about things that were there before?', 'Lintel leaves them alone. It takes only what is new after you switched the workflow on, and each thing once.'],
        ] as [string, string][])
      : []),
    ...(signIns.length > 0
      ? ([
          [`Does Lintel know my password for ${name}?`, `No. You give Lintel a key that you can take back, or you approve it on the page of the app. Lintel encrypts it, and shows it to nobody.`],
          ['How do I take it back?', `Open Connections, tap the account and delete it. You can also end the key or the approval in the settings of ${name}.`],
        ] as [string, string][])
      : []),
    [`What if ${name} does not answer?`, 'Lintel tries again after 1 minute, 5 minutes, 30 minutes and 2 hours. Then it tells you. If nobody can tell whether something arrived, it asks you, so that nothing goes out twice.'],
  ]
}

function Two({ a, b, connectors, signedIn }: { a: ConnectorInfo; b: ConnectorInfo; connectors: ConnectorInfo[]; signedIn: boolean }) {
  useTitle(`${a.name} and ${b.name}`)
  const templates = templatesWith(a.key, b.key)
  const starters = [a, b].filter((app) => app.triggers.length > 0).map((app) => app.name)
  return (
    <>
      <Link href={`/apps/${a.key}`} className="back">
        All about {a.name}
      </Link>
      <div className="pair-head">
        <Tile app={a.key} sign={a.icon} className="big" />
        <Tile app={b.key} sign={b.icon} className="big" />
      </div>
      <h1>
        {a.name} and {b.name}
      </h1>
      <p className="lead">
        {starters.length === 2
          ? 'Either of them can start, and the other one goes on from there. You copy nothing by hand.'
          : starters.length === 1
            ? `${starters[0]} starts, and the work goes on by itself from there. You copy nothing by hand.`
            : 'Neither of them can start a workflow. A time, a button or data from your website does that, and then both can work.'}
      </p>
      <Builder apps={[a, b]} connectors={connectors} signedIn={signedIn} />
      {templates.length > 0 && (
        <section className="wide-part">
          <h2>Templates with both</h2>
          <ul className="templates">
            {templates.map((template) => (
              <li key={template.key}>
                <TemplateBox template={template} connectors={connectors} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="two-sides wide-part">
        {[a, b].map((app) => (
          <div key={app.key}>
            <h2>What {app.name} can do</h2>
            <Starts app={app} />
            <Does app={app} />
            <dl className="facts">
              <div>
                <dt>Cost</dt>
                <dd>{app.facts!.cost}</dd>
              </div>
              <div>
                <dt>What it needs</dt>
                <dd>{app.facts!.approval}</dd>
              </div>
            </dl>
            <Link href={`/apps/${app.key}`}>Everything about {app.name}</Link>
          </div>
        ))}
      </section>
      <WithYourAi title="Let your AI put them together" say={`Make a workflow with ${a.name} and ${b.name}. Ask me what should happen, and show me the draft before you publish it.`} />
    </>
  )
}

/** Those first that stand together in a template. */
function partnersOf(app: ConnectorInfo, connectors: ConnectorInfo[]): ConnectorInfo[] {
  const together = new Map(connectors.map((one) => [one.key, templatesWith(app.key, one.key).length]))
  return connectors.filter((one) => one.facts !== null && one !== app && one.key !== 'ai-text').toSorted((x, y) => together.get(y.key)! - together.get(x.key)! || x.name.localeCompare(y.name))
}

function Accounts({ app }: { app: ConnectorInfo }) {
  const accounts = useAccounts()
  const mine = accounts.data?.connections.filter((one) => one.connector === app.key) ?? []
  return (
    <div className="buttons">
      {mine.map(({ id, name }) => (
        <Link key={id} className="button" href={`/connections/${id}`}>
          Open “{name}”
        </Link>
      ))}
      <Link className={mine.length === 0 ? 'button main' : 'button'} href={`/connections/new?app=${app.key}`}>
        {mine.length === 0 ? `Connect ${app.name}` : 'Add another account'}
      </Link>
    </div>
  )
}

export function SignInFirst({ to, words }: { to: string; words: string }) {
  return (
    <div className="field">
      <Link href={`/sign-in?to=${encodeURIComponent(to)}`} className="button main">
        {words}
      </Link>
      <span className="help">No account yet? The person who runs this Lintel can invite you.</span>
    </div>
  )
}
