import type { AnchorHTMLAttributes, ReactNode } from 'react'
import type { RunStatus, RunStepDetail } from '#shared'
import { go } from './lib.ts'

export function Link({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        go(href)
      }}
    />
  )
}

export function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 24 18" aria-hidden="true">
        <path d="M0 0h24v6H0zM4 6h4v12H4zM16 6h4v12h-4z" />
      </svg>
      Lintel
    </span>
  )
}

const STATUS: Record<RunStatus | RunStepDetail['status'], { label: string; tone: string }> = {
  waiting: { label: 'Waiting for its turn', tone: 'quiet' },
  running: { label: 'Running', tone: 'busy' },
  delayed: { label: 'Delayed', tone: 'busy' },
  success: { label: 'Done', tone: 'good' },
  filtered: { label: 'Stopped by filter', tone: 'quiet' },
  error: { label: 'Failed', tone: 'bad' },
  retrying: { label: 'Will try again', tone: 'busy' },
  'on hold': { label: 'Needs you', tone: 'you' },
  stopped: { label: 'Stopped by you', tone: 'quiet' },
  'not reached': { label: 'Not reached', tone: 'none' },
}

export const RUN_STATUSES: RunStatus[] = ['success', 'filtered', 'error', 'on hold', 'retrying', 'running', 'waiting', 'stopped']

export function statusLabel(status: RunStatus | RunStepDetail['status']): string {
  return STATUS[status].label
}

export function tone(status: RunStatus | RunStepDetail['status']): string {
  return STATUS[status].tone
}

export function Status({ status }: { status: RunStatus | RunStepDetail['status'] }) {
  return <span className={`status tone-${tone(status)}`}>{statusLabel(status)}</span>
}

export function Problem({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="problem" role="alert">
      <div>{children}</div>
      {action}
    </div>
  )
}

export function Loading({ what }: { what: string }) {
  return (
    <div className="loading" role="status">
      <span className="loading-beam" aria-hidden="true" />
      {what}
    </div>
  )
}

/**
 * A workflow drawn as a structure: every step is a beam on two posts, and the
 * work travels down like a load until it reaches the ground.
 */
export function Beam({ tone, children }: { tone?: string; children: ReactNode }) {
  return <li className={`beam${tone ? ` tone-${tone}` : ''}`}>{children}</li>
}

export function Structure({ grounded, children }: { grounded: boolean; children: ReactNode }) {
  return (
    <div className={`structure${grounded ? ' grounded' : ''}`}>
      <ol>{children}</ol>
      <div className="ground" aria-hidden="true" />
    </div>
  )
}
