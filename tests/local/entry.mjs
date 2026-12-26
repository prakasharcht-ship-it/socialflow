import { WorkerEntrypoint } from 'cloudflare:workers'

export { default } from '../../apps/api/index.ts'

/** Stands in for the AI of Cloudflare, which does not exist on this computer. The pretend app writes the answer. */
export class PretendAi extends WorkerEntrypoint {
  async run(model, input) {
    const response = await fetch('https://ai.example.com/run', { method: 'POST', body: JSON.stringify({ model, input }) })
    return response.json()
  }
}
