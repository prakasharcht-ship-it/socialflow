import { connectors } from '#connectors'
import { prepareDatabase } from '#database'
import type { EngineDeps } from '#engine'

export async function makeDeps(env: Env): Promise<EngineDeps> {
  await prepareDatabase(env.DB)
  return {
    db: env.DB,
    connectors,
    enqueue: async (runId) => {
      await env.STEPS.send({ runId })
    },
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
  }
}
