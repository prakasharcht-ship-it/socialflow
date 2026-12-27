import { createMcpHandler, InMemoryTransport, ProtocolError, ProtocolErrorCode, Server, type CallToolResult } from '@modelcontextprotocol/server'
import { StepError } from '#connector-kit'
import { makeDeps } from '../deps.ts'
import type { Helper } from './list.ts'
import { CHANGING } from './tools/change.ts'
import { INSTRUCTIONS } from './tools/guide.ts'
import { Refused, readInto, type Room, type Tool } from './tools/kit.ts'
import { LOOKING } from './tools/look.ts'

const LONGEST_REQUEST = 300 * 1024
const QUIET = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

/** What the app gets to see of a tool. The hints decide how it asks the person before using it. */
const describe = ({ name, title, description, input, does }: Tool) => ({
  name,
  title,
  description,
  inputSchema: input as { type: 'object' },
  annotations: { title, readOnlyHint: does === 'looks', destructiveHint: does === 'acts', idempotentHint: does === 'looks', openWorldHint: does === 'acts' },
})

const TO_LOOK = LOOKING.map(describe)
const ALL = [...TO_LOOK, ...CHANGING.map(describe)]

/** Answers one request of an app that was let in. */
export async function serveTools(request: Request, env: Env, ctx: ExecutionContext, helper: Helper): Promise<Response> {
  const { origin } = new URL(request.url)
  const handler = createMcpHandler(
    () => {
      const server = new Server({ name: 'lintel', title: 'Lintel', version: '1.0.0', websiteUrl: origin }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS })
      server.setRequestHandler('tools/list', async () => ({ tools: helper.mayChange ? ALL : TO_LOOK }))
      server.setRequestHandler('tools/call', async ({ params }) => {
        const deps = { ...(await makeDeps(env)), by: helper.name }
        return use({ deps, ownerId: helper.ownerId, origin, finish: (work) => ctx.waitUntil(work.catch(() => {})) }, helper, params.name, params.arguments)
      })
      return server
    },
    { responseMode: 'json', maxRequestBodySize: LONGEST_REQUEST, logger: QUIET },
  )
  return handler.fetch(request)
}

async function use(room: Room, { mayChange, name: app }: Helper, name: string, given: unknown): Promise<CallToolResult> {
  const looking = LOOKING.find((tool) => tool.name === name)
  const tool = looking ?? CHANGING.find((other) => other.name === name)
  if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `There is no tool “${name.slice(0, 60)}”.`)
  if (!looking && !mayChange) return says(`The person lets ${app} only look into Lintel. They can change that at ${room.origin}/settings.`, true)
  try {
    const answer = await tool.run(room, readInto(tool.input, given))
    return says(typeof answer === 'string' ? answer : JSON.stringify(answer))
  } catch (error) {
    if (error instanceof Refused || error instanceof StepError) return says(error.message, true)
    const code = crypto.randomUUID().slice(0, 8)
    console.error(JSON.stringify({ message: 'A tool broke', code, tool: name, error: String(error) }))
    return says(`Something inside Lintel broke. Look whether it was done before you try again. The reason can be found in the logs with this code: ${code}`, true)
  }
}

function says(words: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: words }], ...(isError ? { isError } : {}) }
}

/**
 * The first request of all takes the library twice as long as Cloudflare gives a request
 * for free, because it sets itself up. While Lintel starts there is more time, so it talks
 * to itself then. Only things that need no network, clock or chance are allowed there.
 */
async function warmUp(): Promise<void> {
  const server = new Server({ name: 'lintel', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', async () => ({ tools: TO_LOOK }))
  server.setRequestHandler('tools/call', async () => says(''))
  const [app, door] = InMemoryTransport.createLinkedPair()
  await server.connect(door)
  const params = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'lintel', version: '1.0.0' } }
  await app.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params })
  await app.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  await app.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'none', arguments: {} } })
}
// If it fails, the first request only takes longer.
warmUp().catch(() => {})
