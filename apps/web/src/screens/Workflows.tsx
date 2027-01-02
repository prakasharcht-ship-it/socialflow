import { useState, type ReactNode } from 'react'
import { startsByItself, type Attention, type ConnectorInfo, type Folder, type TriggerKind, type WorkflowSummary } from '#shared'
import { api, go, look, reasons, upcoming, useConnectors, useLoad, useTitle, when } from '../lib.ts'
import { appsOf, Link, Loading, Problem, Problems, SearchBox, SmallBeam, statusLabel, tone } from '../parts.tsx'
import { foldersChanged, MenuSign } from '../Menu.tsx'
import { Beginnings } from './NewWorkflow.tsx'

type Show = 'on' | 'off' | 'favorites'
const SHOW: Record<Show, { name: string; fits: (workflow: WorkflowSummary) => boolean; none: string }> = {
  favorites: { name: 'Favorites', fits: ({ isFavorite }) => isFavorite, none: 'Tap the star next to a workflow, and you find it here.' },
  on: { name: 'On', fits: ({ isOn }) => isOn, none: 'No workflow is switched on.' },
  off: { name: 'Off', fits: ({ isOn }) => !isOn, none: 'All of your workflows are switched on.' },
}

export function Workflows({ search }: { search: string }) {
  useTitle('Workflows')
  const { data, error, reload } = useLoad<WorkflowSummary[]>('/workflows')
  const folders = useLoad<Folder[]>('/folders')
  const connectors = useConnectors()
  const [adding, setAdding] = useState(false)

  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data || !connectors || (!folders.data && !folders.error)) return <Loading what="Loading your workflows" />

  if (data.length === 0) {
    return (
      <>
        <section className="empty">
          <EmptyDrawing />
          <h1>No workflows yet</h1>
          <p>A workflow waits for something to happen, then does its steps in order.</p>
        </section>
        <Beginnings />
      </>
    )
  }

  const asked = new URLSearchParams(search)
  const show = (asked.get('show') ?? '') in SHOW ? (asked.get('show') as Show) : null
  const words = (asked.get('q') ?? '').trim().toLowerCase()
  const list = data.filter((workflow) => (show === null || SHOW[show].fits(workflow)) && [workflow.name, ...appsOf(workflow, connectors)].join(' ').toLowerCase().includes(words))
  const isPart = show !== null || words !== ''
  const all = folders.data ?? []
  const folder = all.find(({ id }) => id === asked.get('folder'))
  // An empty folder is only worth a place if you look at everything.
  const known = (folder ? [folder] : all).filter(({ id }) => !isPart || list.some(({ folderId }) => folderId === id))
  const loose = folder ? [] : list.filter((workflow) => !all.some((one) => one.id === workflow.folderId))
  const reloadAll = () => (folders.reload(), reload(), foldersChanged())
  const rows = (list: WorkflowSummary[]) => (
    <ul className="rows">
      {list.map((workflow) => (
        <WorkflowRow key={workflow.id} workflow={workflow} connectors={connectors} onChanged={reload} />
      ))}
    </ul>
  )

  return (
    <>
      <div className="heading wide-part">
        <h1>Workflows</h1>
        <div className="buttons">
          <button onClick={() => setAdding(!adding)} aria-expanded={adding}>
            New folder
          </button>
          <button className="main in-side" onClick={() => go('/new')}>
            New workflow
          </button>
        </div>
      </div>
      {adding && <FolderForm button="Make the folder" onCancel={() => setAdding(false)} onSave={async (name) => (await api('POST', '/folders', { name }), setAdding(false), reloadAll())} />}
      <div className="finder wide-part">
        <div className="kinds" role="group" aria-label="Which workflows">
          <button aria-pressed={show === null && !folder} onClick={() => look('')}>
            All <span className="count">{data.length}</span>
          </button>
          {(Object.keys(SHOW) as Show[]).map((key) => (
            <button key={key} aria-pressed={show === key} onClick={() => look(`?show=${key}`)}>
              {SHOW[key].name} <span className="count">{data.filter(SHOW[key].fits).length}</span>
            </button>
          ))}
        </div>
        {data.length > 5 && <SearchBox label="Find a workflow" value={asked.get('q') ?? ''} />}
      </div>
      {isPart && list.length === 0 && <p>{words !== '' ? 'No workflow fits. Look for its name, or for the name of an app in it.' : SHOW[show!].none}</p>}
      {(loose.length > 0 || (known.length === 0 && !isPart)) && <section className="wide-part">{rows(loose)}</section>}
      {known.map((folder) => {
        const inside = list.filter((workflow) => workflow.folderId === folder.id)
        return (
          <FolderSection key={folder.id} folder={folder} empty={inside.length === 0} onChanged={reloadAll}>
            {rows(inside)}
          </FolderSection>
        )
      })}
    </>
  )
}

/** What waits for you, above everything else. */
export function NeedsYou({ list }: { list: Attention[] }) {
  if (list.length === 0) return null
  return (
    <section className="attention" aria-label="Needs you">
      <h2>Needs you</h2>
      <ul>
        {list.map((item) => (
          <li key={item.key}>
            <Link href={item.href}>{item.title}</Link>
            <span className="message">{item.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A line of a list, with a star to tap. */
export function WorkflowRow({ workflow, connectors, onChanged }: { workflow: WorkflowSummary; connectors: ConnectorInfo[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const { id, name, isFavorite } = workflow
  const flip = async () => {
    setBusy(true)
    // If it did not work, the star stays as it was.
    await api('PATCH', `/workflows/${id}`, { isFavorite: !isFavorite }).catch(() => {})
    setBusy(false)
    onChanged()
  }
  return (
    <li className="with-star">
      <button className="star" aria-pressed={isFavorite} aria-label={`${name}, favorite`} disabled={busy} onClick={() => void flip()}>
        <MenuSign sign="star" isFull={isFavorite} />
      </button>
      <Row workflow={workflow} connectors={connectors} />
    </li>
  )
}

function Row({ workflow, connectors }: { workflow: WorkflowSummary; connectors: ConnectorInfo[] }) {
  const starter = connectors.find((c) => c.key === workflow.trigger.connector)
  const kind = starter?.triggers.find((t) => t.key === workflow.trigger.trigger)?.kind
  const apps = appsOf(workflow, connectors)
  return (
    <Link href={`/workflows/${workflow.id}`} className="row">
      <span className="row-main">
        <span className="row-title">{workflow.name}</span>
        <span className="row-detail">
          {howItStarts(workflow, kind, starter?.name ?? '')}
          {workflow.published && workflow.hasDraft && <span className="draft-mark"> Has a draft</span>}
        </span>
        <span className="row-detail">
          {workflow.lastRun ? (
            <>
              Last run: <b className={`tone-text-${tone(workflow.lastRun.status)}`}>{statusLabel(workflow.lastRun.status).toLowerCase()}</b>, {when(workflow.lastRun.createdAt)}
            </>
          ) : (
            'Has not run yet'
          )}
        </span>
      </span>
      <SmallBeam apps={apps} state={(startsByItself(kind) ? workflow.isOn : workflow.published) ? 'on' : workflow.published ? 'off' : 'draft'} />
    </Link>
  )
}

function FolderSection({ folder, empty, onChanged, children }: { folder: Folder; empty: boolean; onChanged: () => void; children: ReactNode }) {
  const [changing, setChanging] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const remove = async () => {
    if (!empty && !confirm(`Delete the folder “${folder.name}”? The workflows in it stay, and keep running.`)) return
    await api('DELETE', `/folders/${folder.id}`).then(onChanged, (error) => setProblems(reasons(error)))
  }
  return (
    <section className="wide-part folder">
      <div className="heading">
        <h2>{folder.name}</h2>
        <span className="buttons">
          <button className="plain" onClick={() => setChanging(!changing)} aria-expanded={changing}>
            Rename
          </button>
          <button className="plain danger" onClick={() => void remove()}>
            Delete folder
          </button>
        </span>
      </div>
      {changing && (
        <FolderForm start={folder.name} button="Rename" onCancel={() => setChanging(false)} onSave={async (name) => (await api('PATCH', `/folders/${folder.id}`, { name }), setChanging(false), onChanged())} />
      )}
      {problems.length > 0 && <Problems list={problems} />}
      {empty ? <p className="help">This folder is empty. Open a workflow, then choose the folder in its settings.</p> : children}
    </section>
  )
}

function FolderForm({ start = '', button, onSave, onCancel }: { start?: string; button: string; onSave: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(start)
  const [problems, setProblems] = useState<string[]>([])
  return (
    <form
      className="folder-form"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(name).catch((error: unknown) => setProblems(reasons(error)))
      }}
    >
      <input aria-label="Name of the folder" placeholder="Name of the folder" value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} />
      <button>{button}</button>
      <button type="button" className="plain" onClick={onCancel}>
        Cancel
      </button>
      {problems.length > 0 && <Problems list={problems} />}
    </form>
  )
}

function howItStarts({ isOn, nextAt, published }: WorkflowSummary, kind: TriggerKind | undefined, name: string): string {
  if (!published) return 'Not published yet'
  if (kind === 'manual') return 'Starts when you press Run now'
  if (kind === 'call') return 'Runs when another workflow uses it'
  if (!isOn) return `Off, starts with ${name}`
  if (nextAt !== null && kind === 'clock') return `On, runs next ${upcoming(nextAt)}`
  if (nextAt !== null && kind === 'check') return `On, looks for new items next ${upcoming(nextAt)}`
  return `On, starts with ${name}`
}

function EmptyDrawing() {
  return (
    <svg className="empty-drawing" viewBox="0 0 240 120" aria-hidden="true">
      <path className="ghost" d="M20 12h200v14H20zM40 26h14v80H40zM186 26h14v80h-14z" />
      <path className="solid" d="M0 106h240" />
      <path className="hatch" d="M10 118l12-12M34 118l12-12M58 118l12-12M82 118l12-12M106 118l12-12M130 118l12-12M154 118l12-12M178 118l12-12M202 118l12-12M226 118l12-12" />
    </svg>
  )
}
