import { useEffect } from 'react'
import type { Folder } from '#shared'
import { useLoad, usePath, useTitle } from './lib.ts'
import { Link, Logo } from './parts.tsx'

/** The signs in the menu, drawn with lines on a field of 24 by 24. */
const SIGNS = {
  home: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6',
  workflows: 'M3 5h18M6 5v5M18 5v5M3 10h18M6 10v9M18 10v9',
  star: 'M12 3.5l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1-5.4-3-5.4 3 1.1-6.1L3.2 9.9l6.1-.8z',
  folder: 'M3 5.5h6l2 2.5h10v11H3z',
  templates: 'M5 3.5h14v17H5zM9 8h6M9 12h6M9 16h3',
  apps: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  connections: 'M9 12h6M10 8H7a4 4 0 0 0 0 8h3M14 8h3a4 4 0 0 1 0 8h-3',
  ai: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z',
  history: 'M4.5 8a8.5 8.5 0 1 1-1 4M4 3.5V8h4.5M12 7.5V12l3 2',
  usage: 'M5 20v-9M12 20V4M19 20v-6',
  settings: 'M4 7h8M18 7h2M4 17h2M12 17h8M12 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0M6 17a3 3 0 1 0 6 0 3 3 0 0 0-6 0',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6.5 6.5 0 0 1 3.5 5.5',
  help: 'M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5v.1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
  website: 'M3 5h18v14H3zM3 9.5h18',
  more: 'M4 7h16M4 12h16M4 17h16',
}
type Sign = keyof typeof SIGNS

export function MenuSign({ sign, isFull = false }: { sign: Sign; isFull?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={isFull ? 'sign drawn full' : 'sign drawn'} aria-hidden="true">
      <path d={SIGNS[sign]} />
    </svg>
  )
}

interface Place {
  href: string
  name: string
  sign: Sign
  /** The first parts of the addresses that belong to it. */
  sections: string[]
}

const HOME: Place = { href: '/', name: 'Home', sign: 'home', sections: [''] }
const WORKFLOWS: Place = { href: '/workflows', name: 'Workflows', sign: 'workflows', sections: ['workflows', 'new', 'instagram'] }
const CONNECTIONS: Place = { href: '/connections', name: 'Connections', sign: 'connections', sections: ['connections', 'connect'] }
const HISTORY: Place = { href: '/history', name: 'History', sign: 'history', sections: ['history'] }
const TEMPLATES: Place = { href: '/templates', name: 'Templates', sign: 'templates', sections: ['templates'] }
const APPS: Place = { href: '/apps', name: 'Apps', sign: 'apps', sections: ['apps'] }
const AI: Place = { href: '/ai', name: 'Claude and other AI', sign: 'ai', sections: ['ai'] }
const USAGE: Place = { href: '/usage', name: 'Usage', sign: 'usage', sections: ['usage'] }
const PEOPLE: Place = { href: '/people', name: 'People', sign: 'people', sections: ['people'] }
const SETTINGS: Place = { href: '/settings', name: 'Settings', sign: 'settings', sections: ['settings'] }
const HELP: Place = { href: '/help', name: 'Help', sign: 'help', sections: [] }
const WEBSITE: Place = { href: '/welcome', name: 'Website', sign: 'website', sections: [] }

/** Tell the menu that there is a new folder, or one less. */
export const foldersChanged = () => void window.dispatchEvent(new Event('folders'))

/** On a wide screen, everything stands on the left. */
export function SideMenu({ section, isOwner }: { section: string; isOwner: boolean }) {
  const path = usePath()
  const { data: folders, reload } = useLoad<Folder[]>('/folders')
  useEffect(() => {
    window.addEventListener('folders', reload)
    return () => window.removeEventListener('folders', reload)
  }, [reload])
  const asked = new URLSearchParams(path.split('?')[1])
  const isList = section === 'workflows' && path.split('?')[0] === '/workflows'
  const [folder, show] = [isList ? asked.get('folder') : null, isList ? asked.get('show') : null]
  const item = (place: Place) => {
    const isHere = place.sections.includes(section) && !(place === WORKFLOWS && (folder !== null || show === 'favorites'))
    return <Item key={place.href} href={place.href} name={place.name} sign={place.sign} isHere={isHere} />
  }
  return (
    <div className="side">
      <Link href="/" className="home" aria-label="Lintel, Home">
        <Logo />
      </Link>
      <Link href="/new" className="button main">
        New workflow
      </Link>
      <nav aria-label="Main">
        {item(HOME)}
        {item(WORKFLOWS)}
        <div className="side-folders">
          <Item href="/workflows?show=favorites" name="Favorites" sign="star" isHere={show === 'favorites'} />
          {folders?.map(({ id, name }) => (
            <Item key={id} href={`/workflows?folder=${id}`} name={name} sign="folder" isHere={folder === id} />
          ))}
        </div>
        {[TEMPLATES, APPS].map(item)}
        <hr />
        {[CONNECTIONS, AI, HISTORY, USAGE].map(item)}
        <hr />
        {[...(isOwner ? [PEOPLE] : []), SETTINGS, HELP, WEBSITE].map(item)}
      </nav>
    </div>
  )
}

const Item = ({ href, name, sign, isHere }: { href: string; name: string; sign: Sign; isHere: boolean }) => (
  <Link href={href} aria-current={isHere ? 'page' : undefined}>
    <MenuSign sign={sign} />
    <span>{name}</span>
  </Link>
)

/** On a phone, the four that one needs most stand at the thumb. The rest is under More. */
export function Tabs({ section }: { section: string }) {
  const four = [HOME, WORKFLOWS, CONNECTIONS, HISTORY]
  const isMore = !four.some(({ sections }) => sections.includes(section)) && section !== 'settings'
  return (
    <nav className="tabs" aria-label="Main">
      {four.map(({ href, name, sign, sections }) => (
        <Item key={href} href={href} name={name} sign={sign} isHere={sections.includes(section)} />
      ))}
      <Item href="/more" name="More" sign="more" isHere={isMore} />
    </nav>
  )
}

export function More({ isOwner }: { isOwner: boolean }) {
  useTitle('More')
  const places: [Place, string][] = [
    [TEMPLATES, 'Ready-made workflows'],
    [APPS, 'What Lintel can work with'],
    [{ ...WORKFLOWS, href: '/workflows?show=favorites', name: 'Favorites', sign: 'star' }, 'The workflows with a star'],
    [AI, 'Let an AI app build and run your workflows'],
    [USAGE, 'How much of the free amounts you have used'],
    ...(isOwner ? ([[PEOPLE, 'Invite somebody, and see who is here']] as [Place, string][]) : []),
    [SETTINGS, 'Alerts, devices and your account'],
    [HELP, 'Answers, and what to do if something is wrong'],
    [WEBSITE, 'The pages that everybody can see'],
  ]
  return (
    <>
      <h1>More</h1>
      <ul className="rows">
        {places.map(([{ href, name, sign }, detail]) => (
          <li key={href}>
            <Link href={href} className="row">
              <MenuSign sign={sign} />
              <span className="row-main">
                <span className="row-title">{name}</span>
                <span className="row-detail">{detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
