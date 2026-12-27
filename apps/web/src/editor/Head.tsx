import { useEffect, useState } from 'react'
import { startsByItself, type TriggerKind, type WorkflowDetail } from '#shared'
import { api, clock, reasons, upcoming, when } from '../lib.ts'

interface HeadProps {
  workflow: WorkflowDetail
  kind: TriggerKind | undefined
  busy: boolean
  open: string
  onFlip: () => void
  onOpen: (part: string) => void
  onRenamed: () => void
}

export function Head({ workflow, kind, busy, open, onFlip, onOpen, onRenamed }: HeadProps) {
  const [name, setName] = useState(workflow.name)
  const [problem, setProblem] = useState('')
  useEffect(() => setName(workflow.name), [workflow.name])
  const rename = async () => {
    if (name.trim() === workflow.name) return
    try {
      await api('PATCH', `/workflows/${workflow.id}`, { name })
      setProblem('')
      onRenamed()
    } catch (error) {
      setProblem(reasons(error).join(' '))
    }
  }
  const { isOn, version } = workflow
  const button = (part: string, label: string) => (
    <button aria-expanded={open === part} onClick={() => onOpen(part)}>
      {label}
    </button>
  )
  return (
    <div className="editor-head">
      <h1>
        <textarea
          className="name"
          aria-label="Name of the workflow"
          rows={1}
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value.replace(/\s+/g, ' '))}
          onBlur={() => void rename()}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
        />
      </h1>
      {problem && <p className="error-text">{problem}</p>}
      <div className="state">
        {startsByItself(kind) && (
          <button role="switch" aria-checked={isOn} aria-label="Workflow is on" className="switch" disabled={busy || version === 0} onClick={onFlip}>
            <span />
          </button>
        )}
        <p>
          <b>{version === 0 ? 'Not published yet' : !startsByItself(kind) ? 'Ready' : isOn ? 'On' : 'Off'}</b>
          <span className="help">{version === 0 ? 'Put it together below, then publish it.' : inWords(kind, isOn, workflow.status)}</span>
        </p>
      </div>
      <div className="buttons">
        {version > 0 && button('run', 'Run now')}
        {version > 0 && button('versions', 'Versions')}
        {button('settings', 'Settings')}
      </div>
    </div>
  )
}

export function Held({ count, busy, onAnswer }: { count: number; busy: boolean; onAnswer: (start: boolean) => void }) {
  const one = count === 1
  return (
    <div className="verdict tone-you">
      <h2>{one ? 'One new item waits for you' : `${count} new items came at once`}</h2>
      <p>{one && 'Very much came at once. '}That can be right, or a mistake in the settings. Lintel waits for you before it starts {one ? 'it' : 'them'}.</p>
      <div className="buttons">
        <button className="main" disabled={busy} onClick={() => confirm(`Start ${one ? 'one run' : `${count} runs`} now?`) && onAnswer(true)}>
          {one ? 'Start it' : 'Start them all'}
        </button>
        <button disabled={busy} onClick={() => confirm(`Skip ${one ? 'one item' : `${count} items`}? Skipped items do not start later either.`) && onAnswer(false)}>
          {one ? 'Skip it' : 'Skip them'}
        </button>
      </div>
    </div>
  )
}

function inWords(kind: TriggerKind | undefined, isOn: boolean, { nextAt, checkedAt, found }: WorkflowDetail['status']): string {
  if (kind === 'manual') return 'It starts when you press Run now.'
  if (kind === 'call') return 'It runs when another workflow uses it as a step.'
  if (kind === 'clock') return isOn && nextAt !== null ? `It runs next ${upcoming(nextAt)}.` : 'Nothing starts by itself. Run now still works.'
  if (kind === 'check') {
    if (!isOn || nextAt === null) return 'It does not look. When you switch it on, everything that is already there counts as old.'
    const last = checkedAt === null ? '' : ` The last look was ${when(checkedAt)}${found === null ? '' : `, with ${found} in the list`}.`
    return `It looks for new items again at ${clock(nextAt)}.${last}`
  }
  return isOn ? 'It runs when data arrives.' : 'Data that arrives is refused. Run now still works.'
}
