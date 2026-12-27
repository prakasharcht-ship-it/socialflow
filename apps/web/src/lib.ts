import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectorInfo } from '#shared'

// ---- Talking to the server

export class ApiError extends Error {
  readonly status: number
  readonly problems: string[]
  constructor(status: number, message: string, problems: string[] = []) {
    super(message)
    this.status = status
    this.problems = problems
  }
}

/** With `keepalive`, the request is still sent when the page is closed at the same moment. */
export async function api<T>(method: string, path: string, body?: unknown, { keepalive = false } = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      ...(keepalive ? { keepalive } : {}),
    })
  } catch {
    throw new ApiError(0, 'Lintel can not be reached. Check your internet connection and try again.')
  }
  const answer = (await response.json().catch(() => ({}))) as { message?: string; problems?: string[] }
  if (response.status === 401 && path !== '/sign-in') window.dispatchEvent(new Event('signed-out'))
  if (!response.ok) throw new ApiError(response.status, answer.message ?? 'Something went wrong. Try again in a moment.', answer.problems)
  return answer as T
}

const TRY_AGAIN = 15_000

/**
 * Loads something, and keeps it fresh while `every` returns a number of milliseconds.
 * Without internet it goes on trying, so a screen never stays old without a word.
 */
export function useLoad<T>(path: string, every?: (data: T) => number | null) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError }>({ path })
  const everyRef = useRef(every)
  everyRef.current = every
  const [round, setRound] = useState(0)
  const reload = useCallback(() => setRound((n) => n + 1), [])

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      try {
        const data = await api<T>('GET', path)
        if (!live) return
        setState({ path, data })
        const wait = everyRef.current?.(data) ?? null
        if (wait !== null) timer = setTimeout(later, wait)
      } catch (error) {
        if (!live) return
        setState((old) => ({ ...(old.path === path ? old : { path }), error: error as ApiError }))
        const { status } = error as ApiError
        if (status === 0 || status >= 500) timer = setTimeout(later, TRY_AGAIN)
      }
    }
    // Nobody is looking at a hidden tab, so it does not use up the free allowance.
    const later = () => (document.hidden ? (timer = setTimeout(later, 2000)) : void load())
    void load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [path, round])

  const current = state.path === path ? state : { path }
  return { data: current.data, error: current.error, reload }
}

let connectors: Promise<ConnectorInfo[]> | undefined
export function useConnectors(): ConnectorInfo[] | undefined {
  const [list, setList] = useState<ConnectorInfo[]>()
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      connectors ??= api<ConnectorInfo[]>('GET', '/connectors')
      connectors.then(
        (all) => live && setList(all),
        () => {
          connectors = undefined
          if (live) timer = setTimeout(load, 3000)
        },
      )
    }
    load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [])
  return list
}

/** What to show to the person: the list of problems, or the message if there is no list. */
export function reasons(error: unknown): string[] {
  const { problems, message } = error as ApiError
  return problems?.length > 0 ? problems : [message]
}

/**
 * Gives one random word for one wish. If the answer got lost on the way and you
 * tap again, the server sees the same word and does not do it twice.
 */
export function useOnce(): (wish?: unknown) => string {
  const last = useRef<{ wish: string; word: string }>(undefined)
  return (wish) => {
    const text = JSON.stringify(wish) ?? ''
    if (last.current?.wish !== text) last.current = { wish: text, word: crypto.randomUUID() }
    return last.current.word
  }
}

// ---- Moving between screens

/** The name of the browser tab, so that several tabs and the history of the browser can be told apart. */
export function useTitle(title: string | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} – Lintel` : 'Lintel'
  }, [title])
}

/** Set by the editor while there are changes that are not saved. */
export const unsaved = { current: false }

export function go(path: string, { replace = false } = {}): void {
  if (unsaved.current && !confirm('Leave without saving your changes?')) return
  unsaved.current = false
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  window.dispatchEvent(new Event('moved'))
  window.scrollTo(0, 0)
}

/** Changes only what comes after the question mark, so the screen itself stays. */
export function look(search: string, { push = false } = {}): void {
  history[push ? 'pushState' : 'replaceState'](push ? { sheet: true } : history.state, '', location.pathname + search)
  window.dispatchEvent(new Event('moved'))
}

/** True where there is room for two columns. The style sheet uses the same width. */
export function useWide(): boolean {
  const [wide, setWide] = useState(() => WIDE.matches)
  useEffect(() => {
    const update = () => setWide(WIDE.matches)
    WIDE.addEventListener('change', update)
    return () => WIDE.removeEventListener('change', update)
  }, [])
  return wide
}
const WIDE = matchMedia('(min-width: 52rem)')

export function usePath(): string {
  const [path, setPath] = useState(location.pathname + location.search)
  useEffect(() => {
    const update = () => setPath(location.pathname + location.search)
    window.addEventListener('popstate', update)
    window.addEventListener('moved', update)
    return () => {
      window.removeEventListener('popstate', update)
      window.removeEventListener('moved', update)
    }
  }, [])
  return path
}

// ---- Words for times

export function when(time: number): string {
  const seconds = Math.round((Date.now() - time) / 1000)
  if (seconds < 45) return 'just now'
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`
  const date = new Date(time)
  const clock = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (date.toDateString() === new Date().toDateString()) return `today, ${clock}`
  return `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${clock}`
}

/** For a moment that is still to come. */
export function upcoming(time: number): string {
  const date = new Date(time)
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (date.toDateString() === new Date().toDateString()) return `today, ${clock(time)}`
  if (date.toDateString() === tomorrow.toDateString()) return `tomorrow, ${clock(time)}`
  return `${date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(time)}`
}

export function clock(time: number): string {
  return new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  return `${Math.round(ms / 60_000)} min`
}
