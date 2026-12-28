import { useEffect, type ReactNode } from 'react'
import { useConnectors, useTitle } from '../lib.ts'
import { Gone, Link, Loading, Logo } from '../parts.tsx'
import { AppList } from '../screens/Apps.tsx'
import { TemplatePage, Templates } from '../screens/Templates.tsx'
import { Home } from './Home.tsx'

/** What everybody can see, also without a sign-in. */
export function Site({ section, id, signedIn }: { section: string; id: string; signedIn: boolean }) {
  // The front page has its own rhythm. The other pages look like those inside of Lintel.
  const isFront = section === '' || section === 'welcome'
  return (
    <Frame signedIn={signedIn} current={section}>
      {isFront ? (
        <Home />
      ) : (
        <main>
          {section === 'templates' && id ? <TemplatePage key={id} id={id} signedIn={signedIn} /> : section === 'templates' ? <Templates /> : section === 'apps' ? <PublicApps /> : section === 'privacy' ? <Privacy /> : <Gone what="There is no such page" why="The address is not complete, or it is from an older version of Lintel." href="/" back="To the front page" />}
        </main>
      )}
    </Frame>
  )
}

const PUBLIC = ['', 'welcome', 'templates', 'apps', 'privacy']

/** All other addresses show nothing before the sign-in. */
export const isPublic = (section: string) => PUBLIC.includes(section)

function Frame({ signedIn, current, children }: { signedIn: boolean; current: string; children: ReactNode }) {
  return (
    <div className="site">
      <header className="top">
        <Link href={signedIn ? '/welcome' : '/'} className="home" aria-label="Lintel, front page">
          <Logo />
        </Link>
        <nav className="places" aria-label="Main">
          <Link href="/templates" aria-current={current === 'templates' ? 'page' : undefined}>
            Templates
          </Link>
          <Link href="/apps" aria-current={current === 'apps' ? 'page' : undefined}>
            Apps
          </Link>
          <Link href={signedIn ? '/' : '/sign-in'} className="button">
            {signedIn ? 'My workflows' : 'Sign in'}
          </Link>
        </nav>
      </header>
      {children}
      <footer className="foot">
        <Logo />
        <p>A lintel is the beam above a door. It carries the load, so that you can walk through.</p>
        <nav aria-label="More pages">
          <Link href="/templates">Templates</Link>
          <Link href="/apps">Apps</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href={signedIn ? '/' : '/sign-in'}>{signedIn ? 'My workflows' : 'Sign in'}</Link>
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
