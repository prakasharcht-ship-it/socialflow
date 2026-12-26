import { useEffect, useLayoutEffect, useRef, type ClipboardEvent, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { nameOf, useData, type Source } from './data.tsx'

interface Props {
  id: string
  label: string
  labelledBy: string
  describedBy: string | undefined
  /** Several lines. */
  long: boolean
  code: boolean
  placeholder: string | undefined
  text: string
  onChange: (text: string) => void
}

const TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/
/** Gives the cursor a place next to a piece of data. It is never saved. */
const NOTHING = '\u200b'

/** Older browsers only know "true". The handlers below keep that plain as well. */
const PLAIN = (() => {
  const box = document.createElement('div')
  box.setAttribute('contenteditable', 'plaintext-only')
  return box.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true'
})()

/**
 * A box for text with data in it. The data shows as a small tag such as
 * "2 caption", and is saved as {{step2.caption}}.
 */
export function TokenBox({ id, label, labelledBy, describedBy, long, code, placeholder, text, onChange }: Props) {
  const { sources, everything, use, add, open } = useData()!
  const box = useRef<HTMLDivElement>(null)
  /** What the page shows right now. Anything else came from outside. */
  const shown = useRef<string | null>(null)
  const caret = useRef<Range | null>(null)
  const latest = useRef({ onChange, sources, everything })
  latest.current = { onChange, sources, everything }

  useLayoutEffect(() => {
    if (shown.current === text) return
    shown.current = text
    caret.current = null
    write(box.current!, text)
  }, [text])

  // The names of steps change when steps move.
  useLayoutEffect(() => {
    for (const tag of box.current!.querySelectorAll<HTMLElement>('.tag')) dress(tag, sources, everything)
    box.current!.toggleAttribute('data-empty', text === '')
  }, [text, sources, everything])

  useEffect(() => {
    const remember = () => {
      const selection = getSelection()
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
      if (range && box.current?.contains(range.commonAncestorContainer)) caret.current = range.cloneRange()
    }
    document.addEventListener('selectionchange', remember)
    return () => document.removeEventListener('selectionchange', remember)
  }, [])

  const report = () => {
    const element = box.current!
    tidy(element)
    for (const tag of element.querySelectorAll<HTMLElement>('.tag')) dress(tag, latest.current.sources, latest.current.everything)
    const next = read(element)
    element.toggleAttribute('data-empty', next === '')
    if (next === shown.current) return
    shown.current = next
    latest.current.onChange(next)
  }

  const insert = (path: string) => {
    const element = box.current!
    const range = caret.current ?? document.createRange()
    const last = element.lastChild
    if (!caret.current) {
      range.selectNodeContents(element)
      range.collapse(false)
      // Before the line break that only holds the last line open.
      if (last instanceof Text && last.data.endsWith('\n')) range.setStart(last, last.length - 1)
      range.collapse(true)
    }
    range.deleteContents()
    const tag = makeTag(path)
    range.insertNode(tag)
    report()
    placeAfter(tag)
  }
  const placeAfter = (tag: HTMLElement) => {
    const range = document.createRange()
    range.setStart(tag.nextSibling!, tag.nextSibling!.textContent!.startsWith(NOTHING) ? 1 : 0)
    caret.current = range
    // On a phone this would bring up the keyboard.
    if (document.activeElement !== box.current && !matchMedia('(hover: hover)').matches) return
    box.current!.focus()
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  }

  useEffect(() => add(id, { label, insert }), [id, label])

  const onInput = (event: FormEvent) => {
    const element = box.current!
    const { inputType = '' } = event.nativeEvent as InputEvent
    // Only the invisible sign next to a tag was deleted, so the tag was meant.
    if (inputType.startsWith('delete') && read(element) === shown.current) neighbour(inputType.endsWith('Forward'))?.remove()
    const typed = tagTyped(element)
    report()
    if (typed) placeAfter(typed)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    if (!long) event.preventDefault()
    else if (PLAIN === 'true') {
      event.preventDefault()
      document.execCommand('insertLineBreak')
    }
  }

  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault()
    const pasted = event.clipboardData.getData('text/plain').replaceAll('\r\n', '\n')
    document.execCommand('insertText', false, long ? pasted : pasted.replaceAll('\n', ' ').trim())
  }

  const onCopy = (event: ClipboardEvent) => {
    const selection = getSelection()
    if (!selection || selection.isCollapsed) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', read(selection.getRangeAt(0).cloneContents()))
    if (event.type === 'cut') document.execCommand('delete')
  }

  const onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement
    const tag = target.closest<HTMLElement>('.tag')
    if (!tag) return
    if (target.closest('.tag-remove')) {
      tag.remove()
      report()
      return
    }
    // A tapped tag is selected, so that typing or other data replaces it.
    getSelection()!.selectAllChildren(box.current!)
    getSelection()!.getRangeAt(0).selectNode(tag)
  }

  return (
    <div className="token-field">
      <div
        ref={box}
        id={id}
        className={`token-box${long ? ' long' : ''}${code ? ' code-box' : ''}`}
        contentEditable={PLAIN}
        role="textbox"
        aria-multiline={long}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        data-placeholder={placeholder}
        spellCheck={!code}
        autoCapitalize={code ? 'none' : 'sentences'}
        onFocus={() => use(id, { label, insert })}
        onInput={onInput}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onCopy={onCopy}
        onCut={onCopy}
        onClick={onClick}
      />
      {sources.length > 0 && (
        <button type="button" className="insert" onClick={() => (use(id, { label, insert }), open(id))}>
          Insert data
        </button>
      )}
    </div>
  )
}

function makeTag(path: string): HTMLElement {
  const tag = document.createElement('span')
  tag.className = 'tag'
  tag.contentEditable = 'false'
  tag.dataset['path'] = path
  return tag
}

function dress(tag: HTMLElement, sources: Source[], everything: Source[]): void {
  const { mark, label, state } = nameOf(tag.dataset['path']!, sources, everything)
  const look = `${mark}/${label}/${state}`
  if (tag.dataset['look'] === look) return
  tag.dataset['look'] = look
  tag.classList.toggle('gone', state === 'gone')
  tag.classList.toggle('unknown', state === 'unknown')
  tag.title = state === 'gone' ? 'This data is not available here.' : state === 'unknown' ? 'This is not in the example data.' : ''
  const number = document.createElement('span')
  number.className = 'mark'
  number.textContent = mark
  const remove = document.createElement('span')
  remove.className = 'tag-remove'
  remove.ariaHidden = 'true'
  tag.replaceChildren(number, ` ${label}`, remove)
}

function write(box: HTMLElement, text: string): void {
  const parts = text.split(/(\{\{\s*[^{}]+?\s*\}\})/)
  box.replaceChildren(...parts.filter(Boolean).map((part) => (TOKEN.test(part) ? makeTag(TOKEN.exec(part)![1]!) : part)))
  // The browser shows an empty last line only if one more line break follows.
  if (text.endsWith('\n')) box.append('\n')
  tidy(box)
}

function read(node: Node): string {
  const collect = (from: Node): string =>
    [...from.childNodes]
      .map((child) => {
        if (child instanceof Text) return child.data
        if (!(child instanceof HTMLElement)) return ''
        if (child.dataset['path'] !== undefined) return `{{${child.dataset['path']}}}`
        return child.tagName === 'BR' ? '\n' : collect(child)
      })
      .join('')
  const text = collect(node).replaceAll(NOTHING, '').replaceAll('\u00a0', ' ')
  return text.endsWith('\n') && node instanceof HTMLElement ? text.slice(0, -1) : text
}

/** The cursor can stand before and after each tag. */
function tidy(box: HTMLElement): void {
  for (const tag of box.querySelectorAll('.tag')) {
    if (!(tag.previousSibling instanceof Text)) tag.before(NOTHING)
    if (!(tag.nextSibling instanceof Text)) tag.after(NOTHING)
  }
}

/** The tag right before or after the cursor. */
function neighbour(forward: boolean): HTMLElement | null {
  const { startContainer, startOffset } = getSelection()!.getRangeAt(0)
  const step = forward ? 'nextSibling' : 'previousSibling'
  let node: Node | null
  if (startContainer instanceof Text) {
    const between = forward ? startContainer.data.slice(startOffset) : startContainer.data.slice(0, startOffset)
    if (between.replaceAll(NOTHING, '') !== '') return null
    node = startContainer[step]
  } else {
    node = startContainer.childNodes[forward ? startOffset : startOffset - 1] ?? null
  }
  while (node instanceof Text && node.data.replaceAll(NOTHING, '') === '') node = node[step]
  return node instanceof HTMLElement && node.classList.contains('tag') ? node : null
}

/** Whoever types or pastes {{trigger.name}} gets a tag too. Returns the last one. */
function tagTyped(box: HTMLElement): HTMLElement | null {
  let last: HTMLElement | null = null
  for (let node = box.firstChild; node; node = node.nextSibling) {
    const found = node instanceof Text ? TOKEN.exec(node.data) : null
    if (!found) continue
    const range = document.createRange()
    range.setStart(node, found.index)
    range.setEnd(node, found.index + found[0].length)
    range.deleteContents()
    range.insertNode((last = makeTag(found[1]!)))
    node = last
  }
  return last
}
