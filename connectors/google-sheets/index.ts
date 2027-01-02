import { defineConnector, StepError, text, type Item, type Request } from '#connector-kit'
import type { Field, Json, JsonObject } from '#shared'
import { googleSignIn } from '../google/sign-in.ts'
import { appendRow, call, linkTo, readColumns, readId, readParts, readPlace, readSheets, service, SITE, tidy, toCell, TooLong, WRONG_LINK, type Column, type Place } from './api.ts'

/** Rows that are read in one request, so that the answer stays short enough. */
const ROWS_AT_ONCE = 20
/** With more rows that look the same than this, nobody can tell which one is meant. */
const MOST_ALIKE = 20

const spreadsheet: Field = {
  key: 'spreadsheet',
  label: 'Link of the spreadsheet',
  type: 'text',
  required: true,
  typed: true,
  placeholder: 'https://docs.google.com/spreadsheets/d/…',
  help: 'Open the spreadsheet in your browser and copy the whole address.',
}
const sheet: Field = { key: 'sheet', label: 'Sheet', type: 'dropdown', live: true, required: true, help: 'The names at the bottom of the spreadsheet.' }

const checkLink = (input: JsonObject) => (text(input, 'spreadsheet').trim() === '' || readId(text(input, 'spreadsheet')) !== null ? [] : [WRONG_LINK])

export default defineConnector({
  key: 'google-sheets',
  name: 'Google Sheets',
  icon: '▦',
  version: '1.0.0',
  description: 'Adds rows to a spreadsheet, or starts when a new row appears.',
  reaches: ['spreadsheet', 'sheet'],
  facts: {
    kind: 'lists',
    cost: 'Free.',
    approval: 'A free Google Cloud project that only you can use. Google does not have to check it.',
    limits: 'Google allows 60 reads and 60 changes a minute. Lintel uses two for each new row, and two to five each time it looks.',
  },
  signIns: {
    google: googleSignIn({
      ...service,
      sites: [SITE],
      scopes: { 'https://www.googleapis.com/auth/spreadsheets': 'See, edit, create, and delete all your Google Sheets spreadsheets' },
      test: async (request) => {
        try {
          await call(request, 'nothing-has-this-name?fields=spreadsheetId')
        } catch (error) {
          // "Not found" is the right answer: the sign-in and the API work.
          if (!(error instanceof StepError) || !error.message.startsWith('There is no spreadsheet')) throw error
        }
      },
    }),
  },
  triggers: {
    newRow: {
      name: 'When a new row is in a sheet',
      description: 'Looks every few minutes and starts one run for each new row.',
      kind: 'check',
      connection: 'required',
      fields: [
        spreadsheet,
        sheet,
        {
          key: 'mark',
          label: 'Column that is different in every row',
          type: 'dropdown',
          live: true,
          required: true,
          help: 'Such as a title, a link or a date with time. Lintel uses it to know which rows it has seen. Fill this cell in last: a row counts as new as soon as there is something in it.',
        },
      ],
      choices: {
        sheet: (input, request) => readSheets(request, text(input, 'spreadsheet')),
        mark: async (input, request) => (await readColumns(request, readPlace(input))).map(({ name }) => ({ value: name, label: name })),
      },
      problems: checkLink,
      sample: { row: 2, cells: { Date: '2026-12-26', Text: 'The new library opens its doors.' }, link: 'https://docs.google.com/spreadsheets/d/EXAMPLE/edit#gid=0&range=2:2' },
      tells: ['cells'],
      look: async (input, request) => {
        const place = readPlace(input)
        const column = pick(await readColumns(request, place), text(input, 'mark'))
        const cells = await readColumn(request, place, column)
        // The first row holds the names.
        return cells.flatMap((cell, row): Item[] => (row === 0 || cell === '' ? [] : [{ key: cell, data: { row, mark: cell } }]))
      },
      read: async (input, where, request) => {
        const place = readPlace(input)
        const wanted = where as { row: number; mark: string }[]
        const rows = await readRows(request, place, wanted.map(({ row }) => row))
        const columns = await readColumns(request, place)
        const column = pick(columns, text(input, 'mark'))
        const marks = await readRows(request, place, wanted.map(({ row }) => row), column)
        return wanted.map(({ row, mark }) => {
          if (tidy(marks.get(row)?.[0] ?? '') !== mark) throw new StepError('temporary', 'Someone changed the sheet while Lintel was reading it. It looks again soon.')
          const cells = Object.fromEntries(columns.map(({ at, name }) => [name, rows.get(row)?.[at] ?? '']))
          return { row: row + 1, cells, link: linkTo(place, row + 1) }
        })
      },
    },
  },
  actions: {
    addRow: {
      name: 'Add a row',
      description: 'Writes a new row below the last one.',
      connection: 'required',
      fields: [spreadsheet, sheet, { key: 'cells', label: 'What goes into each column', type: 'handOver', live: true, help: 'The names come from the first row of the sheet. A box that you leave empty stays empty in the sheet.' }],
      choices: {
        sheet: (input, request) => readSheets(request, text(input, 'spreadsheet')),
        cells: async (input, request) => (await readColumns(request, readPlace(input))).map(({ name }) => ({ value: name, label: name })),
      },
      problems: checkLink,
      sample: { cells: { Date: '2026-12-26', Text: 'The new library opens its doors.' }, link: 'https://docs.google.com/spreadsheets/d/EXAMPLE/edit#gid=0' },
      repeat: () => 'ask',
      really: () => 'This really adds a row to your spreadsheet.',
      // Google Sheets has no key for "the same request again". So Lintel looks for a row with exactly this in it.
      find: async (input, { request, others }) => {
        const place = readPlace(input)
        const given = toRow(await readColumns(request, place), input)
        const best = given.toSorted((a, b) => usefulness(b.cell) - usefulness(a.cell))[0]!
        const alike = (await readColumn(request, place, best.column)).flatMap((cell, row) => (row > 0 && cell === tidy(best.cell) ? [row] : []))
        if (alike.length > MOST_ALIKE) throw new StepError('permanent', 'Too many rows in the sheet look like this one.')
        const rows = await readRows(request, place, alike, undefined, 'UNFORMATTED_VALUE')
        const same = [...rows.values()].filter((row) => given.every(({ column, cell }) => tidy(row[column.at] ?? '') === tidy(cell))).length
        const known = others.filter((other) => JSON.stringify((other as JsonObject | null)?.['cells']) === JSON.stringify(outputOf(place, given)['cells'])).length
        if (same - known > 1) throw new StepError('permanent', 'There are several rows in the sheet that look exactly like this one, so Lintel can not tell if this one is among them.')
        return same - known === 1 ? outputOf(place, given) : null
      },
      run: async (input, { request }) => {
        const place = readPlace(input)
        const given = toRow(await readColumns(request, place), input)
        const cells: Json[] = Array(Math.max(...given.map(({ column }) => column.at)) + 1).fill(null)
        for (const { column, cell } of given) cells[column.at] = cell
        await appendRow(request, place, cells)
        return { do: 'next', output: outputOf(place, given) }
      },
    },
  },
})

interface Given {
  column: Column
  cell: string | number | boolean
}

/** Only the boxes with something in them, each with its place in the sheet. */
function toRow(columns: Column[], input: JsonObject): Given[] {
  const given = Object.entries((input['cells'] ?? {}) as JsonObject).flatMap(([name, value]): Given[] => {
    const cell = toCell(value)
    return cell === null ? [] : [{ column: pick(columns, name), cell }]
  })
  if (given.length === 0) throw new StepError('badData', 'There is nothing to add, because every box is empty.')
  return given
}

function pick(columns: Column[], name: string): Column {
  const found = columns.find((column) => column.name === name)
  if (!found) throw new StepError('permanent', `The sheet has no column “${name}” any more. Its first row now says: ${columns.map((column) => column.name).join(', ').slice(0, 300)}.`)
  return found
}

function outputOf(place: Place, given: Given[]): { cells: JsonObject; link: string } {
  return { cells: Object.fromEntries(given.map(({ column, cell }) => [column.name, cell])), link: linkTo(place) }
}

/** Text that is long says more about a row than a number, but takes longer to read. */
function usefulness(cell: Json): number {
  const length = typeof cell === 'string' ? cell.length : 1
  return length > 200 ? 1 / length : length
}

/** A whole column as text, from the first row on. */
async function readColumn(request: Request, place: Place, { at, name }: Column): Promise<string[]> {
  try {
    const [found] = await readParts(request, place, [{ fromColumn: at, toColumn: at + 1 }], 'UNFORMATTED_VALUE')
    return (found?.values ?? []).map((row) => tidy(row[0] ?? ''))
  } catch (error) {
    if (error instanceof TooLong) throw new StepError('badData', `There is too much text in the column “${name}” to read all of it. Choose a column with less text, such as a link or a date.`)
    throw error
  }
}

async function readRows(request: Request, place: Place, rows: number[], only?: Column, how: 'FORMATTED_VALUE' | 'UNFORMATTED_VALUE' = only ? 'UNFORMATTED_VALUE' : 'FORMATTED_VALUE'): Promise<Map<number, Json[]>> {
  const found = new Map<number, Json[]>()
  for (let i = 0; i < rows.length; i += ROWS_AT_ONCE) {
    const parts = rows.slice(i, i + ROWS_AT_ONCE).map((row) => ({ fromRow: row, toRow: row + 1, ...(only ? { fromColumn: only.at, toColumn: only.at + 1 } : {}) }))
    for (const { row, values } of await readParts(request, place, parts, how)) found.set(row, values[0] ?? [])
  }
  return found
}
