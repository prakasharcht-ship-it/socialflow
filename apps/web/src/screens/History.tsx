import { useEffect, useState } from 'react'
import type { RunSummary, WorkflowSummary } from '#shared'
import { api, go, useLoad, useTitle, when } from '../lib.ts'
import { Link, Loading, Problem, RUN_STATUSES, Status, statusLabel } from '../parts.tsx'

interface Page {
  runs: RunSummary[]
  more: boolean
}

export function History({ search }: { search: string }) {
  useTitle('History')
  const filter = new URLSearchParams(search)
  const active = (page: Page) => (page.runs.some((run) => run.status === 'running' || run.status === 'waiting') ? 3000 : 20_000)
  const { data, error, reload } = useLoad<Page>(`/runs?${filter}`, active)
  const workflows = useLoad<WorkflowSummary[]>('/workflows').data
  const [older, setOlder] = useState<Page>()
  const [problem, setProblem] = useState('')
  useEffect(() => setOlder(undefined), [search])

  const choose = (key: string, value: string) => {
    const next = new URLSearchParams(filter)
    if (value) next.set(key, value)
    else next.delete(key)
    go(`/history${next.size > 0 ? `?${next}` : ''}`, { replace: true })
  }
  const shown = older ?? data
  const runs = [...(data?.runs ?? [])]
  // Older pages follow the first page. A run that moved down is not shown twice.
  for (const run of older?.runs ?? []) if (!runs.some((r) => r.id === run.id)) runs.push(run)

  const showOlder = async () => {
    const last = runs.at(-1)!
    try {
      const page = await api<Page>('GET', `/runs?${new URLSearchParams([...filter, ['before', `${last.createdAt}_${last.id}`]])}`)
      setOlder({ runs: [...(older?.runs ?? []), ...page.runs], more: page.more })
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  return (
    <>
      <div className="heading">
        <h1>History</h1>
      </div>
      <Search words={filter.get('words') ?? ''} onSearch={(words) => choose('words', words)} />
      <div className="filters">
        <label>
          <span className="label">Workflow</span>
          <select value={filter.get('workflow') ?? ''} onChange={(e) => choose('workflow', e.target.value)}>
            <option value="">All</option>
            {workflows?.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Result</span>
          <select value={filter.get('status') ?? ''} onChange={(e) => choose('status', e.target.value)}>
            <option value="">All</option>
            {RUN_STATUSES.map((status) => (
              <option key={status} value={status}>
                {statusLabel(status)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <Problem action={<button onClick={reload}>Try again</button>}>{error.message}</Problem>}
      {!data && !error && <Loading what="Loading runs" />}
      {data && runs.length === 0 && (
        <section className="empty">
          <h2>{search ? 'No runs match' : 'Nothing has run yet'}</h2>
          <p>{search ? 'Choose “All” above and empty the search box to see everything.' : 'Open a workflow and press Run now. Every run shows up here, with the data of each step.'}</p>
          {!search && (
            <button className="main" onClick={() => go('/workflows')}>
              Go to workflows
            </button>
          )}
        </section>
      )}
      {runs.length > 0 && (
        <ul className="rows">
          {runs.map((run) => (
            <li key={run.id}>
              <Link href={`/history/${run.id}`} className="row">
                <span className="row-main">
                  <span className="row-title">{run.workflowName}</span>
                  <span className="row-detail">
                    <Status status={run.status} /> {when(run.createdAt)}
                  </span>
                  {run.message && <span className="row-detail message">{run.message}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {problem && <Problem>{problem}</Problem>}
      {shown?.more && <button onClick={showOlder}>Show older runs</button>}
      {runs.length > 0 && !shown?.more && <p className="help">
          These are all of them. Older runs are deleted, after as many days as you choose in <Link href="/settings">Settings</Link>.
        </p>}
    </>
  )
}

/** Looks in the data of every step, and in the messages. It starts a moment after you stop typing. */
function Search({ words, onSearch }: { words: string; onSearch: (words: string) => void }) {
  const [value, setValue] = useState(words)
  useEffect(() => {
    if (value.trim() === words) return
    const timer = setTimeout(() => onSearch(value.trim()), 500)
    return () => clearTimeout(timer)
  }, [value, words])
  return (
    <label className="field search">
      <span className="label">Search</span>
      <input type="search" value={value} maxLength={100} placeholder="Words in the data or in a message" onChange={(e) => setValue(e.target.value)} />
    </label>
  )
}
