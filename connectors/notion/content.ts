import { harmless, StepError, text, type Request } from '#connector-kit'
import type { Json, JsonObject, Picture } from '#shared'
import { call, readList, wordsOf } from './api.ts'
import { addressOf, richText } from './columns.ts'

const MOST = { paragraphs: 85, blocks: 100 }

/** Puts pictures into Notion, one after the other, and gives their new IDs. Notion forgets those that no page uses after an hour. */
export async function keepPictures(request: Request, some: Picture[]): Promise<string[]> {
  const ids: string[] = []
  for (const { url } of some) {
    const id = await harmless(async () => {
      const made = text(await call(request, 'POST', 'file_uploads', {}), 'id')
      const kept = await call(request, 'POST', `file_uploads/${encodeURIComponent(made)}/send`, undefined, { form: { fields: {}, pictures: [{ name: 'file', address: url }] } })
      if (kept['status'] !== 'uploaded') throw new StepError('temporary', 'Notion could not keep one of the pictures.')
      return made
    })
    ids.push(id)
  }
  return ids
}

/** What stands on the page: the paragraphs of the text, and then the pictures. */
export function toBlocks(words: string, pictures: Picture[], ids: string[]): JsonObject[] {
  const all = words.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  // There is only room for so many, so the rest of a very long text stays together.
  const paragraphs = all.length > MOST.paragraphs ? [...all.slice(0, MOST.paragraphs - 1), all.slice(MOST.paragraphs - 1).join('\n\n')] : all
  return [
    ...paragraphs.map((part) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: richText(part) } })),
    ...ids.map((id, i) => ({ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id }, caption: pictures[i]!.alt === '' ? [] : richText(pictures[i]!.alt.slice(0, 500)) } })),
  ]
}

const SIGNS: Record<string, string> = { bulleted_list_item: '• ', to_do: '• ', numbered_list_item: '• ' }

/** Reads what stands on a page, from top to bottom. */
export async function readContent(request: Request, page: string): Promise<{ text: string; pictures: Picture[]; video: string }> {
  const blocks = await readList(request, { path: `blocks/${encodeURIComponent(page)}/children` }, MOST.blocks)
  let words = ''
  let inList = false
  const pictures: Picture[] = []
  let video = ''
  for (const block of blocks) {
    const type = text(block, 'type')
    const about = (block[type] ?? {}) as JsonObject
    if (type === 'image') pictures.push({ url: addressOf(about), alt: wordsOf(about['caption']) })
    if (type === 'video' && video === '') video = addressOf(about)
    const said = wordsOf(about['rich_text'] as Json).trim()
    if (said === '') continue
    const sign = SIGNS[type] ?? ''
    words += (words === '' ? '' : inList && sign !== '' ? '\n' : '\n\n') + sign + said
    inList = sign !== ''
  }
  return { text: words, pictures: pictures.filter(({ url }) => url !== ''), video }
}
