import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DataContext, DataList, type Pickable, type Source } from './data.tsx'

interface SheetProps {
  title: ReactNode
  about?: string
  tools?: ReactNode
  /** Data that the boxes in here can use. */
  sources: Source[]
  /** All parts of the workflow, to name data that can not be used here. */
  everything: Source[]
  left: ReactNode
  right?: ReactNode
  wide: boolean
  onClose: () => void
}

/** The settings of one part: below the drawing, or over the whole screen of a phone. */
export function Sheet({ title, about, tools, sources, everything, left, right, wide, onClose }: SheetProps) {
  const sheet = useRef<HTMLElement>(null)
  const picker = useRef<HTMLDialogElement>(null)
  const boxes = useRef(new Map<string, Pickable>())
  const [active, setActive] = useState<string>()
  const [first, setFirst] = useState<string>()

  useEffect(() => {
    // On a phone it covers everything, so the reading starts here.
    if (wide) sheet.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    else sheet.current?.querySelector('h2')?.focus()
  }, [])

  const add = useCallback((id: string, box: Pickable) => {
    boxes.current.set(id, box)
    // Without a tap before, the data goes into the first box.
    setFirst(sheet.current?.querySelector('.token-box')?.id)
    return () => {
      boxes.current.delete(id)
      setFirst(sheet.current?.querySelector('.token-box')?.id)
    }
  }, [])
  const use = useCallback((id: string, box: Pickable) => {
    boxes.current.set(id, box)
    setActive(id)
  }, [])
  const tools_ = useMemo(() => ({ sources, everything, use, add, open: () => picker.current?.showModal() }), [sources, everything, use, add])

  const target = boxes.current.get(active ?? '') ?? boxes.current.get(first ?? '')
  const list = (
    <DataList
      sources={sources}
      target={target?.label ?? null}
      onPick={(path) => {
        picker.current?.close()
        target?.insert(path)
      }}
    />
  )
  const second = right ?? (sources.length > 0 && wide && (
    <>
      <h3>Data you can use</h3>
      {list}
    </>
  ))
  return (
    <section ref={sheet} className={`sheet${second ? ' two' : ''}`}>
      <header className="sheet-head">
        <h2 tabIndex={-1}>{title}</h2>
        <button className="small" onClick={onClose}>
          {wide ? 'Close' : 'Done'}
        </button>
      </header>
      {about && <p className="help">{about}</p>}
      {tools && <div className="buttons tools">{tools}</div>}
      <div className="sheet-body">
        <div className="sheet-left">
          {sources.length > 0 ? <DataContext value={tools_}>{left}</DataContext> : left}
        </div>
        {second && <div className="sheet-right">{second}</div>}
      </div>
      {sources.length > 0 && !wide && (
        <dialog ref={picker} className="picker" aria-label="Insert data">
          <header className="sheet-head">
            <h2>Insert data</h2>
            <button className="small" onClick={() => picker.current?.close()}>
              Cancel
            </button>
          </header>
          {list}
        </dialog>
      )}
    </section>
  )
}
