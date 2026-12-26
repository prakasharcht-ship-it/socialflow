import { useCallback, useEffect, useRef, useState } from 'react'
import type { Flaw, WorkflowDefinition, WorkflowDetail } from '#shared'
import { api, unsaved, type ApiError } from '../lib.ts'

const PAUSE = 700
const TRY_AGAIN = 5000

export interface Draft {
  definition: WorkflowDefinition
  /** What is missing before it can be published. */
  problems: Flaw[]
  /** The state of the draft that the problems are about. You may have changed something since. */
  checked: WorkflowDefinition
  /** It differs from what runs. */
  changed: boolean
  /** Something you just did is not on the server yet. */
  saving: boolean
  trouble: { text: string; elsewhere: boolean } | null
  change: (definition: WorkflowDefinition) => void
  /** Saves what is left. False if that did not work. */
  save: () => Promise<boolean>
  revision: () => number
  /** Forgets what could not be saved. */
  giveUp: () => void
}

/** Keeps what you are working on, and saves it by itself a moment after each change. */
export function useDraft(loaded: WorkflowDetail): Draft {
  const { id } = loaded
  const [definition, show] = useState(() => (loaded.draft ?? loaded.live)!)
  const [{ problems, checked }, setCheck] = useState({ problems: loaded.problems, checked: definition })
  const [changed, setChanged] = useState(loaded.draft !== null)
  const [saving, setSaving] = useState(false)
  const [trouble, setTrouble] = useState<Draft['trouble']>(null)
  const now = useRef({ definition, saved: definition, revision: loaded.revision, lost: '' }).current
  const running = useRef<Promise<boolean> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const save = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current)
    const work = async () => {
      while (now.definition !== now.saved) {
        const sending = now.definition
        const text = JSON.stringify(sending)
        try {
          const done = await api<{ revision: number; changed: boolean; problems: Flaw[] }>('PUT', `/workflows/${id}/draft`, { revision: now.revision, definition: sending }, { keepalive: text.length < 20_000 })
          Object.assign(now, { revision: done.revision, saved: sending, lost: '' })
          setCheck({ problems: done.problems, checked: sending })
          setChanged(done.changed)
          setTrouble(null)
        } catch (error) {
          const { status, message } = error as ApiError
          if (status === 409 && now.lost !== '' && (await wasMine())) continue
          // The answer can get lost after the server has saved it.
          if (status === 0) {
            now.lost = text
            timer.current = setTimeout(() => void save(), TRY_AGAIN)
          }
          setTrouble({ text: message, elsewhere: status === 409 })
          return false
        }
      }
      setSaving(false)
      return true
    }
    /** Was the last change my own one, whose answer never arrived? */
    const wasMine = async () => {
      const there = await api<WorkflowDetail>('GET', `/workflows/${id}`).catch(() => null)
      const mine = there !== null && there.revision === now.revision + 1 && JSON.stringify(there.draft ?? there.live) === now.lost
      if (mine) Object.assign(now, { revision: there.revision, lost: '' })
      return mine
    }
    return (running.current ??= work().finally(() => (running.current = null)))
  }, [id, now])

  // Published, thrown away, or changed in another tab.
  useEffect(() => {
    if (loaded.revision <= now.revision || running.current || now.definition !== now.saved) return
    const next = (loaded.draft ?? loaded.live)!
    Object.assign(now, { definition: next, saved: next, revision: loaded.revision, lost: '' })
    show(next)
    setCheck({ problems: loaded.problems, checked: next })
    setChanged(loaded.draft !== null)
    setTrouble(null)
  }, [loaded, now])

  useEffect(() => {
    unsaved.current = trouble !== null
  }, [trouble])

  // Whoever leaves the page right after typing loses nothing.
  useEffect(() => {
    const hide = () => document.hidden && void save()
    const warn = (event: BeforeUnloadEvent) => unsaved.current && event.preventDefault()
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('beforeunload', warn)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('beforeunload', warn)
      unsaved.current = false
      void save()
    }
  }, [save])

  return {
    definition,
    problems,
    checked,
    changed: changed || saving,
    saving,
    trouble,
    save,
    revision: () => now.revision,
    change: (next) => {
      now.definition = next
      show(next)
      setSaving(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void save(), PAUSE)
    },
    giveUp: () => {
      clearTimeout(timer.current)
      now.definition = now.saved
      setSaving(false)
    },
  }
}
