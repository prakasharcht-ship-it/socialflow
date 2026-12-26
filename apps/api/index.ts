import { advance, minuteTick } from '#engine'
import { api } from './api.ts'
import { makeDeps } from './deps.ts'
import { receive } from './webhook.ts'

const KEEP_HISTORY_DAYS = 30

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/hooks/')) return receive(request, env, pathname.slice('/hooks/'.length))
    return api.fetch(request, env, ctx)
  },

  async queue(batch, env) {
    const deps = await makeDeps(env)
    for (const message of batch.messages) {
      await advance(deps, message.body.runId)
      message.ack()
    }
  },

  async scheduled(_event, env) {
    await minuteTick(await makeDeps(env), { keepHistoryDays: KEEP_HISTORY_DAYS })
  },
} satisfies ExportedHandler<Env, { runId: string }>
