import { createServer } from 'node:http'

/** A pretend app. `answer` gets { method, url, headers, body } and decides what comes back. */
export async function pretendApp(answer) {
  const calls = []
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const call = JSON.parse(text)
    calls.push(call)
    const { status = 200, body = {}, headers = {} } = (await answer(call, calls)) ?? {}
    response.writeHead(status, { 'content-type': 'application/json', ...headers })
    response.end(Buffer.isBuffer(body) ? body : JSON.stringify(body))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { calls, address: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}
