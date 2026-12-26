import type { Choice, JsonObject } from '#shared'
import { withAccount } from './connections.ts'
import { fill } from './fill.ts'
import { findAction, findTrigger } from './find.ts'
import type { EngineDeps } from './start.ts'

export interface ChoicesOf {
  connector: string
  kind: 'action' | 'trigger'
  part: string
  field: string
  connection: string
  input: JsonObject
}

/** Reads the choices of a "live" box from the account. Returns null if there is no such box. */
export async function loadChoices(deps: EngineDeps, ownerId: string, { connector, kind, part, field, connection, input }: ChoicesOf): Promise<Choice[] | null> {
  const found = (kind === 'trigger' ? findTrigger : findAction)(deps.connectors, connector, part)
  const load = found?.choices && Object.hasOwn(found.choices, field) ? found.choices[field] : undefined
  if (!found || !load) return null
  return withAccount(deps, ownerId, connection, (request) => load(fill(found.fields, input, {}).input, request))
}
