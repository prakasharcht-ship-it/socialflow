import { env } from 'cloudflare:workers'
import type { Connector } from '#connector-kit'
import { connectors } from '#connectors'
import { prepareDatabase } from '#database'
import { advance, makeVault, minuteTick, startRun, type EngineDeps } from '#engine'
import type { Json, RunStatus, StepDefinition, TriggerDefinition, TriggerStatus } from '#shared'
import { createWorkflow, getWorkflow, publish, saveDraft, switchWorkflow } from '../apps/api/workflows.ts'
import { getRun } from '../apps/api/history.ts'
import { sendAlerts } from '../apps/api/alerts.ts'

export const MINUTE = 60_000
export const CODE = 'a-test-code-that-is-long-enough-1234'
const BY_HAND: TriggerDefinition = { connector: 'manual', trigger: 'button', input: {} }

interface Call {
  method: string
  url: string
  headers: Headers
  body: string
  /** The body, if it is not text. */
  bytes?: Uint8Array<ArrayBuffer>
  /** The body, if it is a form with files in it. */
  form?: FormData
}

/** Lintel with a clock, a queue and an internet that the test controls. */
export class World {
  time = Date.parse('2027-01-10T04:00:00Z')
  queue: string[] = []
  calls: Call[] = []
  /** What the other app does. Throw to act as a broken connection. */
  app: (call: Call) => Response | Promise<Response> = () => Response.json({ ok: true })
  /** What the AI says. Throw to act as the AI of Cloudflare with a problem. */
  brain: (input: any) => unknown = () => ({ response: 'From the AI', usage: { prompt_tokens: 100, completion_tokens: 50 } })
  asked: any[] = []
  deps: EngineDeps

  constructor(extra: Connector[] = []) {
    this.deps = {
      db: env.DB,
      connectors: [...connectors, ...extra],
      enqueue: async (runId) => {
        this.queue.push(runId)
      },
      fetch: (async (url: URL | string, init: RequestInit) => {
        const call = {
          method: init.method ?? 'GET',
          url: String(url),
          headers: new Headers(init.headers),
          body: typeof init.body === 'string' ? init.body : '',
          ...(init.body instanceof Uint8Array ? { bytes: init.body as Uint8Array<ArrayBuffer> } : {}),
          ...(init.body instanceof FormData ? { form: init.body } : {}),
          // If a part of it gets lost on the way, this fails, as on the real internet.
          ...(init.body instanceof ReadableStream ? { bytes: new Uint8Array(await new Response(init.body).arrayBuffer()) } : {}),
        }
        this.calls.push(call)
        return this.app(call)
      }) as unknown as typeof fetch,
      now: () => this.time,
      vault: makeVault(CODE),
      ai: async (_model, input) => {
        this.asked.push(input)
        return this.brain(input)
      },
    }
  }

  static async create(extra: Connector[] = []): Promise<World> {
    await prepareDatabase(env.DB)
    const all = ['workflows', 'connections', 'ai_use', 'usage', 'queue_use', 'devices', 'alerts', 'settings', 'audit_log', 'helpers', 'folders', 'step_use', 'invitations']
    await env.DB.batch([...all.map((table) => env.DB.prepare(`DELETE FROM ${table}`)), env.DB.prepare(`DELETE FROM users WHERE id <> 'owner'`), env.DB.prepare('UPDATE users SET keep_days = 30, month_limit = NULL')])
    return new World(extra)
  }

  async workflow(steps: StepDefinition[], { on = true, trigger = BY_HAND } = {}): Promise<string> {
    const id = await createWorkflow(this.deps, 'owner', 'Test', { trigger, steps }, { publish: true })
    if (on) await switchWorkflow(this.deps, 'owner', id, true)
    return id
  }

  /** Changes a workflow and publishes it. */
  async publish(id: string, steps: StepDefinition[], trigger = BY_HAND): Promise<void> {
    await this.draft(id, steps, trigger)
    const done = await publish(this.deps, 'owner', id, (await this.workflowNow(id)).revision)
    if (!done || 'problems' in done) throw new Error(`Not published: ${JSON.stringify(done)}`)
  }

  /** Changes a workflow without publishing it. */
  async draft(id: string, steps: StepDefinition[], trigger = BY_HAND): Promise<void> {
    if ((await saveDraft(this.deps, 'owner', id, (await this.workflowNow(id)).revision, { trigger, steps })) === null) throw new Error('The draft was not saved')
  }

  async workflowNow(id: string) {
    const workflow = await getWorkflow(this.deps, 'owner', id, '')
    if (!workflow) throw new Error('No such workflow')
    return workflow
  }

  async trigger(id: string): Promise<TriggerStatus> {
    return (await this.workflowNow(id)).status
  }

  /** What every run of a workflow started with, oldest first. */
  async started(id: string): Promise<any[]> {
    const { results } = await env.DB.prepare('SELECT trigger_data, status, created_at FROM runs WHERE workflow_id = ? ORDER BY created_at').bind(id).all<any>()
    return results.map((row) => ({ ...JSON.parse(row.trigger_data), status: row.status, createdAt: row.created_at }))
  }

  async start(workflowId: string, data: Json = { body: {} }, key: string = crypto.randomUUID()): Promise<string> {
    const started = await startRun(this.deps, { workflowId, key, data })
    if (!started) throw new Error('The run did not start')
    return started.runId
  }

  /** Lets the workers empty the queue. */
  async work(): Promise<void> {
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) await advance(this.deps, next)
  }

  /** One ring of the clock. */
  async tick(): Promise<void> {
    await minuteTick(this.deps, { 'sending alerts': () => sendAlerts(this.deps) })
    await this.work()
  }

  /** Lets time pass, with a tick every minute, as Cloudflare does. */
  async pass(minutes: number): Promise<void> {
    for (let i = 0; i < minutes; i++) {
      this.time += MINUTE
      await this.tick()
    }
  }

  async run(id: string) {
    const run = await getRun(this.deps, 'owner', id)
    if (!run) throw new Error('No such run')
    return run
  }

  async status(id: string): Promise<RunStatus> {
    return (await this.run(id)).status
  }
}

export function http(key: string, input: StepDefinition['input'] = {}): StepDefinition {
  return { key, connector: 'http-request', action: 'send', input: { method: 'GET', url: `https://app.example.com/${key}`, ...input } }
}

export function filter(key: string, value: string, test: string, compare = ''): StepDefinition {
  return { key, connector: 'filter', action: 'onlyIf', input: { match: 'all', rules: [{ value, test, compare }] } }
}
