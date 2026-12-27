import { useEffect, useState } from 'react'
import type { ConnectorInfo, Example, Folder, Json, Remembered, RunSummary, VersionInfo, WorkflowDetail } from '#shared'
import { api, go, reasons, unsaved, useLoad, useOnce, when } from '../lib.ts'
import { Data, Link, Loading, Problems, statusLabel, tone } from '../parts.tsx'
import { Items, TypedStart, type TriggerInfo } from './StartPart.tsx'

/** Starts the published version right now. */
export function RunNow({ workflow, info, example, changed }: { workflow: WorkflowDetail; info: TriggerInfo; example: Example; changed: boolean }) {
  const [item, setItem] = useState<Json>(example.from === 'made up' ? null : example.data)
  const [problems, setProblems] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const once = useOnce()
  const run = async (data?: Json) => {
    setBusy(true)
    setProblems([])
    try {
      const { runId } = await api<{ runId: string }>('POST', `/workflows/${workflow.id}/run`, { data, once: once(data) })
      go(`/history/${runId}`)
    } catch (error) {
      setProblems(reasons(error))
      setBusy(false)
    }
  }
  const button = (data: Json | undefined, ready: boolean) => (
    <button className="main fit" disabled={!ready || busy} onClick={() => void run(data)}>
      {busy ? 'Starting' : 'Start it now'}
    </button>
  )
  return (
    <div className="form">
      <p>
        Every step is done for real{changed ? `, by version ${workflow.version}. Your changes only count after you publish them.` : '.'}
        {info.kind === 'clock' && ' It runs as if the time had come.'}
        {info.kind === 'call' && ' You play the other workflow, and type what this one is given.'}
      </p>
      {info.kind === 'check' && <Items trigger={workflow.live!.trigger} chosen={item} verb="Start with this one" onChoose={setItem} />}
      {info.kind === 'webhook' || info.kind === 'manual' || info.kind === 'call' ? (
        <TypedStart kind={info.kind} start={example.data} actions={(data) => button(data, data !== undefined)} />
      ) : info.kind === 'clock' ? (
        // The server fills in the time itself.
        button(undefined, true)
      ) : (
        button(item, item !== null)
      )}
      {problems.length > 0 && <Problems list={problems} />}
    </div>
  )
}

/** The names of all the apps, in the order of the work. */
export function appsOf({ trigger, steps }: { trigger: { connector: string }; steps: string[] }, connectors: ConnectorInfo[]): string[] {
  return [trigger.connector, ...steps].map((key) => connectors.find((c) => c.key === key)?.name ?? 'Not chosen yet')
}

export function Versions({ workflow, connectors, changed, onOpen }: { workflow: WorkflowDetail; connectors: ConnectorInfo[]; changed: boolean; onOpen: (version: number) => void }) {
  const { data, error } = useLoad<VersionInfo[]>(`/workflows/${workflow.id}/versions`)
  if (error && !data) return <Problems list={[error.message]} />
  if (!data) return <Loading what="Loading the versions" />
  if (data.length === 0) return <p>There is no version yet. The first one is made when you publish.</p>
  return (
    <>
      <p className="help">Each time you publish, Lintel keeps a version. An old one opens as a draft first, so you can look at it before it runs.</p>
      <ul className="rows">
        {data.map(({ version, createdAt, ...outline }) => (
          <li key={version} className="version">
            <span className="row-main">
              <span className="row-title">Version {version}</span>
              <span className="row-detail">{version === workflow.version ? `Runs now, published ${when(createdAt)}` : `Published ${when(createdAt)}`}</span>
              <span className="row-detail">{appsOf(outline, connectors).join(', ')}</span>
            </span>
            {version !== workflow.version && (
              <button className="small" onClick={() => (!changed || confirm('This replaces the draft you are working on. Go on?')) && onOpen(version)}>
                Open as draft
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

const NEW = 'new'

export function Settings({ workflow, onReload }: { workflow: WorkflowDetail; onReload: () => void }) {
  const folders = useLoad<Folder[]>('/folders')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const tell = async (work: () => Promise<unknown>) => {
    setProblems([])
    try {
      await work()
    } catch (error) {
      setProblems(reasons(error))
    }
  }
  const move = (folderId: string | null) =>
    tell(async () => {
      await api('PATCH', `/workflows/${workflow.id}`, { folderId })
      setAdding(false)
      onReload()
    })
  const remove = () => {
    if (!confirm(`Delete “${workflow.name}” with all its versions and its whole history? This can not be undone.`)) return
    void tell(async () => {
      await api('DELETE', `/workflows/${workflow.id}`)
      unsaved.current = false
      go('/')
    })
  }
  return (
    <div className="form narrow">
      <div className="field">
        <label className="label" htmlFor="folder">
          Folder
        </label>
        <select id="folder" value={adding ? NEW : (workflow.folderId ?? '')} disabled={!folders.data} onChange={(e) => (e.target.value === NEW ? setAdding(true) : void move(e.target.value || null))}>
          <option value="">No folder</option>
          {folders.data?.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
          <option value={NEW}>New folder…</option>
        </select>
        <span className="help">Folders only sort your first page. They change nothing about what runs.</span>
      </div>
      {adding && (
        <form
          className="field"
          onSubmit={(event) => {
            event.preventDefault()
            void tell(async () => {
              const { id } = await api<{ id: string }>('POST', '/folders', { name })
              folders.reload()
              setName('')
              await move(id)
            })
          }}
        >
          <label className="label" htmlFor="folder-name">
            Name of the new folder
          </label>
          <input id="folder-name" value={name} maxLength={100} autoFocus onChange={(e) => setName(e.target.value)} />
          <div className="buttons">
            <button>Make the folder</button>
          </div>
        </form>
      )}
      {problems.length > 0 && <Problems list={problems} />}
      <Memory workflowId={workflow.id} />
      <button className="danger fit" onClick={remove}>
        Delete this workflow
      </button>
    </div>
  )
}

/** What the workflow remembers from one run to the next. */
function Memory({ workflowId }: { workflowId: string }) {
  const { data, reload } = useLoad<Remembered[]>(`/workflows/${workflowId}/storage`)
  const [problems, setProblems] = useState<string[]>([])
  if (!data?.length) return null
  const forget = (name: string) => {
    if (!confirm(`Forget “${name}”? The next run starts without it.`)) return
    api('POST', `/workflows/${workflowId}/storage/forget`, { name }).then(reload, (error: unknown) => setProblems(reasons(error)))
  }
  return (
    <section className="field">
      <h3>What it remembers</h3>
      <ul className="rows">
        {data.map(({ name, value, updatedAt }) => (
          <li key={name} className="version">
            <div className="row-main">
              <span className="row-title">{name}</span>
              {value !== null && typeof value === 'object' ? (
                <details>
                  <summary>{Array.isArray(value) ? `A list with ${value.length} ${value.length === 1 ? 'item' : 'items'}` : 'Several values'}</summary>
                  <Data value={value} />
                </details>
              ) : (
                <Data value={value} />
              )}
              <span className="row-detail">Saved {when(updatedAt)}</span>
            </div>
            <button className="small" onClick={() => forget(name)}>
              Forget
            </button>
          </li>
        ))}
      </ul>
      {problems.length > 0 && <Problems list={problems} />}
    </section>
  )
}

/** What happened lately, while no part is open. */
export function LastRuns({ workflowId }: { workflowId: string }) {
  const { data, reload } = useLoad<{ runs: RunSummary[] }>(`/runs?workflow=${workflowId}`)
  // A run that starts by itself appears without loading the page again.
  useEffect(() => {
    const timer = setInterval(() => !document.hidden && reload(), 60_000)
    return () => clearInterval(timer)
  }, [reload])
  if (!data) return null
  return (
    <section className="last-runs">
      <h2>Last runs</h2>
      {data.runs.length === 0 ? (
        <p className="help">It has not run yet.</p>
      ) : (
        <ul className="rows">
          {data.runs.slice(0, 5).map((run) => (
            <li key={run.id}>
              <Link href={`/history/${run.id}`} className="row">
                <b className={`tone-text-${tone(run.status)}`}>{statusLabel(run.status)}</b>
                <span className="row-detail">{when(run.createdAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.runs.length > 5 && <Link href={`/history?workflow=${workflowId}`}>See its whole history</Link>}
    </section>
  )
}
