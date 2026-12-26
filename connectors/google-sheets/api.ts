import { readAnswer, StepError, text, type OutboundResponse, type Request } from '#connector-kit'
import type { Choice, Json, JsonObject } from '#shared'
import { googleError } from '../google/sign-in.ts'

// Google Sheets API v4. Official documentation:
// https://developers.google.com/workspace/sheets/api/reference/rest
export const SITE = 'sheets.googleapis.com'
const API = `https://${SITE}/v4/spreadsheets`
const MOST_COLUMNS = 100

export const service = { api: 'Google Sheets API', library: 'sheets.googleapis.com' }

/** One sheet of a spreadsheet. By its number, so that renaming it changes nothing. */
export interface Place {
  id: string
  sheet: number
}

export interface Column {
  /** Counted from 0. */
  at: number
  /** The first cell, as a name that later steps can point at. */
  name: string
}

/** The part of the link that says which spreadsheet it is. Null if it is not such a link. */
export function readId(link: string): string | null {
  return /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})(?:[/?#]|$)/.exec(link.trim())?.[1] ?? null
}

export function readPlace(input: JsonObject): Place {
  const id = readId(text(input, 'spreadsheet'))
  if (id === null) throw new StepError('badData', WRONG_LINK)
  const sheet = text(input, 'sheet')
  if (!/^\d+$/.test(sheet)) throw new StepError('badData', 'Choose the sheet first.')
  return { id, sheet: Number(sheet) }
}

export const WRONG_LINK = 'This is not the link of a Google spreadsheet. Open the spreadsheet in your browser and copy the whole address. It starts with https://docs.google.com/spreadsheets/d/'

export function linkTo({ id, sheet }: Place, row?: number): string {
  return `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${sheet}${row === undefined ? '' : `&range=${row}:${row}`}`
}

export async function call(request: Request, path: string, body?: JsonObject): Promise<JsonObject> {
  const response = await request(`${API}/${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (response.status !== 200) throw explain(response)
  if (response.cutShort) throw new TooLong()
  return readAnswer(response.text) as JsonObject
}

/** The answer was longer than what Lintel reads at once. */
export class TooLong extends StepError {
  constructor() {
    super('badData', 'There is too much text in this sheet to read it at once.')
  }
}

function explain(response: OutboundResponse): StepError {
  const problem = googleError(service, response)
  if (response.status === 404) return new StepError('permanent', 'There is no spreadsheet at this link any more. Check the link.')
  if (response.status === 403 && problem.kind === 'permanent' && problem.message.includes('does not have permission')) {
    return new StepError('permanent', 'The Google account of this connection may not use this spreadsheet. Share the spreadsheet with that account, and let it edit.')
  }
  if (response.status === 400 && /No grid with id|grid.*not found/i.test(problem.message)) return new StepError('permanent', 'This sheet was deleted from the spreadsheet. Choose another one.')
  if (response.status === 400 && /not supported for this document/i.test(problem.message)) {
    return new StepError('permanent', 'This is an Excel file. Open it in Google Sheets, choose “File” and “Save as Google Sheets”, and use the link of the new spreadsheet.')
  }
  // Google may have done the work before it gave up.
  if (response.status >= 500) return new StepError('temporary', problem.message, { received: 'unknown' })
  return problem
}

export async function readSheets(request: Request, link: string): Promise<Choice[]> {
  const id = readId(link)
  if (id === null) throw new StepError('badData', WRONG_LINK)
  const { sheets } = await call(request, `${id}?fields=sheets.properties(sheetId,title,sheetType)`)
  return (Array.isArray(sheets) ? sheets : []).flatMap((one) => {
    const about = ((one as JsonObject)['properties'] ?? {}) as JsonObject
    // A sheet that is only a chart has no rows.
    return (about['sheetType'] ?? 'GRID') === 'GRID' ? [{ value: String(about['sheetId'] ?? 0), label: text(about, 'title') }] : []
  })
}

interface Part {
  fromRow?: number
  toRow?: number
  fromColumn?: number
  toColumn?: number
}

/** Reads parts of a sheet. Rows and columns count from 0, and the end is not included. */
export async function readParts(request: Request, { id, sheet }: Place, parts: Part[], how: 'FORMATTED_VALUE' | 'UNFORMATTED_VALUE'): Promise<{ row: number; values: Json[][] }[]> {
  const { valueRanges } = await call(request, `${id}/values:batchGetByDataFilter`, {
    valueRenderOption: how,
    dataFilters: parts.map(({ fromRow, toRow, fromColumn, toColumn }) => ({
      gridRange: {
        sheetId: sheet,
        ...(fromRow === undefined ? {} : { startRowIndex: fromRow }),
        ...(toRow === undefined ? {} : { endRowIndex: toRow }),
        ...(fromColumn === undefined ? {} : { startColumnIndex: fromColumn }),
        ...(toColumn === undefined ? {} : { endColumnIndex: toColumn }),
      },
    })),
  })
  return (Array.isArray(valueRanges) ? valueRanges : []).map((one) => {
    const { range, values } = ((one as JsonObject)['valueRange'] ?? {}) as { range?: string; values?: Json[][] }
    // Such as 'My posts'!A5:C5. A whole column has no number, and starts at the top.
    return { row: Number(/![A-Z]+(\d+)/.exec(range ?? '')?.[1] ?? 1) - 1, values: values ?? [] }
  })
}

/** The names in the first row. */
export async function readColumns(request: Request, place: Place): Promise<Column[]> {
  const [first] = await readParts(request, place, [{ fromRow: 0, toRow: 1 }], 'FORMATTED_VALUE')
  const columns = nameColumns(first?.values[0] ?? [])
  if (columns.length === 0) throw new StepError('badData', 'The first row of this sheet is empty. Write a name into the first cell of each column, such as Date, Text and Link.')
  return columns
}

export function nameColumns(cells: Json[]): Column[] {
  if (cells.length > MOST_COLUMNS) throw new StepError('badData', `This sheet has more than ${MOST_COLUMNS} columns. Lintel can not work with that many.`)
  const names = new Set<string>()
  return cells.every((cell) => String(cell ?? '').trim() === '')
    ? []
    : cells.map((cell, at) => {
        // A point or a bracket would confuse the way that later steps point at data.
        const given = String(cell ?? '').replace(/[.[\]{}\s]+/g, ' ').trim()
        const letter = `column ${letterOf(at)}`
        const name = given === '' ? letter : names.has(given) ? `${given} (${letter})` : given
        names.add(name)
        return { at, name }
      })
}

function letterOf(at: number): string {
  return at < 26 ? String.fromCharCode(65 + at) : letterOf(Math.floor(at / 26) - 1) + letterOf(at % 26)
}

export async function appendRow(request: Request, { id, sheet }: Place, cells: Json[]): Promise<void> {
  const values = cells.map((cell): JsonObject => (cell === null ? {} : { userEnteredValue: kindOf(cell) }))
  await call(request, `${id}:batchUpdate`, { requests: [{ appendCells: { sheetId: sheet, rows: [{ values }], fields: 'userEnteredValue' } }] })
}

function kindOf(cell: Json): JsonObject {
  if (typeof cell === 'number') return { numberValue: cell }
  return typeof cell === 'boolean' ? { boolValue: cell } : { stringValue: String(cell) }
}

/** The same text, whatever a program does with line breaks and spaces at the ends. */
export function tidy(cell: Json): string {
  return String(cell ?? '').replace(/\r\n?/g, '\n').trim()
}

/** What goes into one cell. Text always stays text, so nothing from outside can become a formula. */
export function toCell(value: Json): string | number | boolean | null {
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null
  if (typeof value === 'number' || typeof value === 'boolean') return value
  // 1200 is a number. 0987 and +91 98 are not, they are text.
  if (typeof value === 'string') return /^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/.test(value) ? Number(value) : tidy(value)
  if (!Array.isArray(value)) return typeof value['url'] === 'string' ? value['url'] : JSON.stringify(value)
  return value.map((one) => String(toCell(one) ?? '')).join('\n') || null
}
