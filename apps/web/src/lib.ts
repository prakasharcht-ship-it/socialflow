import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectorInfo, Json, JsonObject } from '#shared'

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

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
  } catch {
    throw new ApiError(0, 'Lintel can not be reached. Check your internet connection and try again.')
  }
  const answer = (await response.json().catch(() => ({}))) as { message?: string; problems?: string[] }
  if (response.status === 401 && path !== '/sign-in') window.dispatchEvent(new Event('signed-out'))
  if (!response.ok) throw new ApiError(response.status, answer.message ?? 'Something went wrong. Try again in a moment.', answer.problems)
  return answer as T
}

/** Loads something, and keeps it fresh while `every` returns a number of milliseconds. */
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
        if (live) setState((old) => ({ ...(old.path === path ? old : { path }), error: error as ApiError }))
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
    connectors ??= api<ConnectorInfo[]>('GET', '/connectors')
    connectors.then(setList, () => (connectors = undefined))
  }, [])
  return list
}

// ---- Moving between screens

/** Set by the editor while there are changes that are not saved. */
export const unsaved = { current: false }

export function go(path: string, { replace = false } = {}): void {
  if (unsaved.current && !confirm('Leave without saving your changes?')) return
  unsaved.current = false
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  window.dispatchEvent(new Event('moved'))
  window.scrollTo(0, 0)
}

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

// ---- Data from earlier steps

export interface DataGroup {
  label: string
  items: { path: string; example: string }[]
}

/** All the places inside some data, such as trigger.body.name */
export function paths(root: string, value: Json, limit = 60): DataGroup['items'] {
  const found: DataGroup['items'] = []
  const visit = (path: string, inner: Json, depth: number) => {
    if (found.length >= limit) return
    if (inner === null || typeof inner !== 'object') {
      found.push({ path, example: String(inner).slice(0, 40) })
    } else if (depth < 6) {
      // A list can also be used as a whole, such as all the pictures of a post.
      if (Array.isArray(inner) && inner.length > 0) found.push({ path, example: inner.length === 1 ? 'the whole list, 1 item' : `the whole list, ${inner.length} items` })
      const entries: [string, Json][] = Array.isArray(inner)
        ? inner.slice(0, 3).map((item, i) => [`${path}[${i}]`, item])
        : Object.entries(inner as JsonObject).filter(([key]) => /^[\w -]+$/.test(key)).map(([key, item]) => [`${path}.${key}`, item])
      for (const [next, item] of entries) visit(next, item, depth + 1)
    }
  }
  visit(root, value, 0)
  return found
}
