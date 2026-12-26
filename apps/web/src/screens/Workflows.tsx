import { useState, type ReactNode } from 'react'
import { startsByItself, type Attention, type ConnectorInfo, type Folder, type TriggerKind, type WorkflowDefinition, type WorkflowSummary } from '#shared'
import { appsOf } from '../editor/Panels.tsx'
import { api, go, reasons, upcoming, useConnectors, useLoad, when } from '../lib.ts'
import { Link, Loading, Problem, Problems, statusLabel, tone } from '../parts.tsx'
import { EMPTY, EXAMPLE, SETUP } from '../recipes.ts'

export function Workflows() {
  const { data, error, reload } = useLoad<WorkflowSummary[]>('/workflows')
  const folders = useLoad<Folder[]>('/folders')
  const attention = useLoad<Attention[]>('/attention', () => 60_000).data ?? []
  const connectors = useConnectors()
  const [adding, setAdding] = useState(false)

  if (error && !data) return <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>
  if (!data || !connectors || (!folders.data && !folders.error)) return <Loading what="Loading your workflows" />

  if (data.length === 0) {
    return (
      <section className="empty">
        <EmptyDrawing />
        <h1>No workflows yet</h1>
        <p>A workflow waits for something to happen, then does its steps in order.</p>
        <Beginnings />
      </section>
    )
  }

  const known = folders.data ?? []
  const loose = data.filter((workflow) => !known.some((folder) => folder.id === workflow.folderId))
  const reloadAll = () => (folders.reload(), reload())
  const rows = (list: WorkflowSummary[]) => (
    <ul className="rows">
      {list.map((workflow) => (
        <li key={workflow.id}>
          <Row workflow={workflow} connectors={connectors} />
        </li>
      ))}
    </ul>
  )

  return (
    <>
      {attention.length > 0 && (
        <section className="attention" aria-label="Needs you">
          <h2>Needs you</h2>
          <ul>
            {attention.map((item) => (
              <li key={item.title + item.href}>
                <Link href={item.href}>{item.title}</Link>
                <span className="message">{item.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="heading wide-part">
        <h1>Workflows</h1>
        <div className="buttons">
          <button onClick={() => setAdding(!adding)} aria-expanded={adding}>
            New folder
          </button>
          <button className="main" onClick={() => go('/new')}>
            New workflow
          </button>
        </div>
      </div>
      {adding && <FolderForm button="Make the folder" onCancel={() => setAdding(false)} onSave={async (name) => (await api('POST', '/folders', { name }), setAdding(false), reloadAll())} />}
      {(loose.length > 0 || known.length === 0) && <section className="wide-part">{rows(loose)}</section>}
      {known.map((folder) => {
        const inside = data.filter((workflow) => workflow.folderId === folder.id)
        return (
          <FolderSection key={folder.id} folder={folder} empty={inside.length === 0} onChanged={reloadAll}>
            {rows(inside)}
          </FolderSection>
        )
      })}
    </>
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
      <Beam apps={apps} state={(startsByItself(kind) ? workflow.isOn : workflow.published) ? 'on' : workflow.published ? 'off' : 'draft'} />
    </Link>
  )
}

/** The workflow as a small beam. Yellow while it is on, grey until it is published. */
function Beam({ apps, state }: { apps: string[]; state: string }) {
  const most = 5
  return (
    <span className={`small-beam ${state}`}>
      {apps.slice(0, apps.length > most ? most - 1 : most).map((app, i) => (
        <span key={i}>{app}</span>
      ))}
      {apps.length > most && <span>and {apps.length - most + 1} more</span>}
    </span>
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

export function NewWorkflow() {
  return (
    <>
      <Link href="/" className="back">
        All workflows
      </Link>
      <h1>New workflow</h1>
      <Beginnings />
    </>
  )
}

function Beginnings() {
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  // It is a draft from the first moment, so nothing you do gets lost.
  const begin = (name: string, definition: WorkflowDefinition, part: string) => async () => {
    setBusy(true)
    try {
      const { id } = await api<{ id: string }>('POST', '/workflows', { name, definition, draft: true })
      go(`/workflows/${id}?part=${part}`, { replace: location.pathname === '/new' })
    } catch (error) {
      setProblems(reasons(error))
      setBusy(false)
    }
  }
  const beginnings = [
    { title: 'An empty workflow', detail: 'Choose what starts it, and add the steps yourself.', do: begin('New workflow', EMPTY, 'trigger') },
    { title: 'From Instagram to your LinkedIn page', detail: 'A form with a few questions. Each new post is rewritten, shown to you, and posted after your tap.', do: () => go(SETUP) },
    { title: 'A small example', detail: 'It needs no account, and shows how data goes from one step to the next.', do: begin('A small example', EXAMPLE, 'step1') },
  ]
  return (
    <>
      {problems.length > 0 && <Problems list={problems} />}
      <ul className="choices beginnings">
        {beginnings.map(({ title, detail, do: start }) => (
          <li key={title}>
            <button className="choice" disabled={busy} onClick={start}>
              <b>{title}</b>
              <span className="help">{detail}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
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
