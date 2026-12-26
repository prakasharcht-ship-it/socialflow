import { StepError } from '#connector-kit'
import type { Choice, JsonObject } from '#shared'
import { ConnectionProblem, openConnection } from './connections.ts'
import { fill } from './fill.ts'
import { findAction } from './find.ts'
import type { EngineDeps } from './start.ts'

/** Reads the choices of a "live" dropdown from the account. Returns null if there is no such dropdown. */
export async function loadChoices(
  deps: EngineDeps,
  ownerId: string,
  from: { connector: string; action: string; field: string; connection: string; input: JsonObject },
): Promise<Choice[] | null> {
  const action = findAction(deps.connectors, from.connector, from.action)
  const load = action?.choices && Object.hasOwn(action.choices, from.field) ? action.choices[from.field] : undefined
  if (!action || !load) return null
  const account = await openConnection(deps, ownerId, from.connection)
  try {
    return await load(fill(action.fields, from.input, {}).input, account.request)
  } catch (error) {
    if (error instanceof StepError && error.kind === 'signIn' && !(error instanceof ConnectionProblem)) throw (await account.refused(error.message)) ?? error
    throw error
  }
}
