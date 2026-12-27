import { advance, minuteTick } from '#engine'
import { sendAlerts } from './alerts.ts'
import { api } from './api.ts'
import { makeDeps } from './deps.ts'
import { DOOR, receiveHelper } from './helpers/sign-in.ts'
import { receive } from './webhook.ts'

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/hooks/')) return receive(request, env, pathname.slice('/hooks/'.length))
    if (pathname === DOOR || pathname.startsWith('/oauth/') || pathname.startsWith('/.well-known/')) return receiveHelper(request, env, ctx)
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
    const deps = await makeDeps(env)
    await minuteTick(deps, { 'sending alerts': () => sendAlerts(deps) })
  },
} satisfies ExportedHandler<Env, { runId: string }>
