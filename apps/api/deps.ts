import { connectors } from '#connectors'
import { prepareDatabase } from '#database'
import { makeVault, type EngineDeps, type Vault } from '#engine'

let vault: { code: string | undefined; vault: Vault } | undefined

export async function makeDeps(env: Env): Promise<EngineDeps> {
  await prepareDatabase(env.DB)
  if (vault?.code !== env.SIGN_IN_CODE || !vault) vault = { code: env.SIGN_IN_CODE, vault: makeVault(env.SIGN_IN_CODE) }
  return {
    db: env.DB,
    connectors,
    enqueue: async (runId) => {
      await env.STEPS.send({ runId })
    },
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    vault: vault.vault,
    // The model names in the types are a snapshot. Cloudflare checks the name itself.
    ai: (model, input) => env.AI.run(model as string, input),
  }
}
