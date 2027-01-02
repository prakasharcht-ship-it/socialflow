import { useEffect, type ReactNode } from 'react'
import { useConnectors, useTitle } from '../lib.ts'
import { Gone, Link, Loading, Logo, Tile } from '../parts.tsx'
import { AppPage } from '../screens/AppPage.tsx'
import { AppList, KINDS } from '../screens/Apps.tsx'
import { TemplatePage, Templates } from '../screens/Templates.tsx'
import { GROUPS, type Group } from '../templates.ts'
import { Home } from './Home.tsx'
import { PAGES } from './Pages.tsx'

interface Place {
  section: string
  id: string
  other: string
}

/** What everybody can see, also without a sign-in. */
export function Site({ section, id, other, signedIn }: Place & { signedIn: boolean }) {
  // The front page has its own rhythm. The other pages look like those inside of Lintel.
  const isFront = section === '' || section === 'welcome'
  return (
    <Frame signedIn={signedIn} current={section}>
      {isFront ? <Home signedIn={signedIn} /> : <main>{pageAt({ section, id, other }, signedIn)}</main>}
    </Frame>
  )
}

function pageAt({ section, id, other }: Place, signedIn: boolean): ReactNode {
  const Page = PAGES[section]
  if (Page && id === '') return <Page signedIn={signedIn} />
  if (section === 'templates') return id ? <TemplatePage key={id} id={id} signedIn={signedIn} /> : <Templates />
  if (section === 'apps') return id ? <AppPage key={`${id}/${other}`} id={id} other={other} signedIn={signedIn} /> : <PublicApps />
  if (section === 'privacy') return <Privacy />
  return <Gone what="There is no such page" why="The address is not complete, or it is from an older version of Lintel." href="/" back="To the front page" />
}

/** These look the same with and without a sign-in. */
export const isForAll = (section: string) => section === 'welcome' || section === 'privacy' || section in PAGES

/** All other addresses show nothing before the sign-in. */
export const isPublic = (section: string) => ['', 'templates', 'apps'].includes(section) || isForAll(section)

interface MenuGroup {
  name: string
  /** The sections that stand in it, for the line under the open one. */
  sections: string[]
  links: [href: string, name: string, detail?: string][]
}

const groupLinks = (Object.keys(GROUPS) as Group[]).map((group): [string, string] => [`/templates?group=${group}`, GROUPS[group].name])

const MENU: MenuGroup[] = [
  {
    name: 'What it does',
    sections: ['how-it-works', 'with-ai', 'build', 'safety'],
    links: [
      ['/how-it-works', 'How it works', 'What starts a workflow, and what follows'],
      ['/build', 'Put two apps together', 'Choose, and see the workflow at once'],
      ['/with-ai', 'Work with AI', 'Claude, ChatGPT and code agents build for you'],
      ['/safety', 'Safety', 'Your keys, and what goes out'],
    ],
  },
  { name: 'Apps', sections: ['apps'], links: [['/apps', 'All apps'], ...Object.entries(KINDS).map(([kind, name]): [string, string] => [`/apps?kind=${kind}`, name])] },
  { name: 'Templates', sections: ['templates'], links: [['/templates', 'All templates'], ...groupLinks] },
]

/** On a phone there is one menu with the pages themselves. */
const SHORT: [string, string][] = [
  ['/apps', 'Apps'],
  ['/templates', 'Templates'],
  ['/build', 'Put two apps together'],
  ['/how-it-works', 'How it works'],
  ['/with-ai', 'Work with AI'],
  ['/cost', 'Cost'],
  ['/safety', 'Safety'],
  ['/help', 'Help'],
]

/** Opens below its name. A choice closes it, and so do Escape and a tap next to it. */
function DropDown({ name, className, isHere = false, children }: { name: string; className: string; isHere?: boolean; children: ReactNode }) {
  return (
    <details
      name="menu"
      className={`drop ${className}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.currentTarget.open = false
        event.currentTarget.querySelector('summary')!.focus()
      }}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && (event.currentTarget.open = false)}
      onClick={(event) => (event.target as Element).closest('a') && (event.currentTarget.open = false)}
    >
      <summary data-here={isHere || undefined}>{name}</summary>
      <div className="drop-sheet" tabIndex={-1}>
        {children}
      </div>
    </details>
  )
}

function Frame({ signedIn, current, children }: { signedIn: boolean; current: string; children: ReactNode }) {
  const connectors = useConnectors()
  const apps = connectors?.filter((app) => app.facts !== null).toSorted((a, b) => a.name.localeCompare(b.name)) ?? []
  const here = (href: string) => (href === `/${current}` ? 'page' : undefined)
  return (
    <div className="site">
      <header className="top">
        <Link href={signedIn ? '/welcome' : '/'} className="home" aria-label="Lintel, front page">
          <Logo />
        </Link>
        <nav className="places" aria-label="Main">
          <div className="in-line">
            {MENU.map(({ name, sections, links }) => (
              <DropDown key={name} name={name} className="of-group" isHere={sections.includes(current)}>
                <div>
                  {links.map(([href, title, detail]) => (
                    <Link key={href} href={href}>
                      {title}
                      {detail && <span className="help">{detail}</span>}
                    </Link>
                  ))}
                </div>
                {name === 'Apps' && (
                  <div className="drop-apps">
                    {apps.map(({ key, name: appName, icon }) => (
                      <Link key={key} href={`/apps/${key}`}>
                        <Tile app={key} sign={icon} />
                        {appName}
                      </Link>
                    ))}
                  </div>
                )}
              </DropDown>
            ))}
            <Link href="/cost" aria-current={here('/cost')}>
              Cost
            </Link>
            <Link href="/help" aria-current={here('/help')}>
              Help
            </Link>
          </div>
          <Link href={signedIn ? '/' : '/sign-in'} className="button">
            {signedIn ? 'My workflows' : 'Sign in'}
          </Link>
          <DropDown name="Menu" className="menu">
            {SHORT.map(([href, name]) => (
              <Link key={href} href={href} aria-current={here(href)}>
                {name}
              </Link>
            ))}
          </DropDown>
        </nav>
      </header>
      {children}
      <footer className="foot">
        <div className="foot-about">
          <Logo />
          <p>A lintel is the beam above a door. It carries the load, so that you can walk through.</p>
        </div>
        <nav aria-label="More about Lintel">
          <h2>Lintel</h2>
          <Link href="/how-it-works">How it works</Link>
          <Link href="/with-ai">Work with AI</Link>
          <Link href="/build">Put two apps together</Link>
          <Link href="/cost">Cost</Link>
          <Link href="/safety">Safety</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/help">Help</Link>
        </nav>
        <nav aria-label="Templates">
          <h2>Templates</h2>
          {(Object.keys(GROUPS) as Group[]).map((group) => (
            <Link key={group} href={`/templates?group=${group}`}>
              {GROUPS[group].name}
            </Link>
          ))}
        </nav>
        <nav aria-label="Apps" className="foot-apps">
          <h2>Apps</h2>
          {apps.map((app) => (
            <Link key={app.key} href={`/apps/${app.key}`}>
              {app.name}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  )
}

function PublicApps() {
  useTitle('Apps')
  const connectors = useConnectors()
  return (
    <>
      <h1>Apps</h1>
      <p className="lead">What Lintel can work with, what each app costs, and what it asks of you. Lintel uses only the official way into each app, and never asks for the password of an app.</p>
      {connectors ? <AppList connectors={connectors} /> : <Loading what="Loading the apps" />}
    </>
  )
}

function Privacy() {
  useTitle('Privacy')
  useEffect(() => void window.scrollTo(0, 0), [])
  return (
    <article className="words">
      <h1>Privacy</h1>
      <p>This page says what Lintel stores, where it is, and how it goes away again.</p>
      <h2>If you only look at the public pages</h2>
      <p>Lintel stores nothing about you. There are no ads, no counters and no programs of other companies on these pages.</p>
      <h2>If you have an account</h2>
      <ul>
        <li>Your name, as the person who invited you wrote it, and a fingerprint of your sign-in code, but not the code itself.</li>
        <li>Your workflows, with everything you wrote in them.</li>
        <li>The history of your runs, with the data that went through them, such as the text of a post. Finished runs are deleted after the number of days in your settings.</li>
        <li>The keys and approvals of the apps that you connect. They are encrypted before they are stored, and no screen shows them again.</li>
        <li>A list of sign-ins and changes, for one year.</li>
        <li>If you switch on alerts, the address that your browser gives for them, encrypted too.</li>
        <li>One cookie that keeps you signed in. Lintel has no other cookies.</li>
      </ul>
      <h2>Who gets your data</h2>
      <p>Lintel runs at Cloudflare, so the database is there, and so is the AI that writes texts. An app that you connect gets only what your workflows send to it. An AI app that you let in, such as Claude, sees your workflows and their history until you remove it. Alerts travel through the company that makes your browser, encrypted so that it can not read them. Nothing is sold, and nobody else gets anything.</p>
      <h2>What Lintel does with your Google, Meta and LinkedIn account</h2>
      <p>Only what the steps of your own workflows say: read your own posts, add rows to a spreadsheet that you chose, send an email, or publish a post. What Lintel reads there is used for nothing else, and never to train an AI.</p>
      <h2>How to get rid of it</h2>
      <p>Delete a workflow, and its history goes with it. Delete a connection, and its key is gone. You can also take the approval back at the app itself, at any time. If you were invited, “Delete my account” in the settings deletes everything of yours at once.</p>
      <h2>Who is responsible</h2>
      <p>The person who runs this Lintel, and who invited you. Ask them if you want to know, change or delete something. In Lintel they see your name, when you were last here, how many of your workflows are on, and how many actions you used, but not the workflows themselves. Lintel runs in their Cloudflare account, so they could technically read what is stored there. Accept an invitation only from somebody you trust.</p>
    </article>
  )
}
