/**
 * Runs the whole of Lintel on this computer: the real code, database, queue and
 * screens. Requests to the outside go to a pretend app instead of the internet.
 *
 * node tests/local/server.mjs <port> <data folder> <address of the pretend app>
 */
import { unstable_startWorker } from 'wrangler'

const [port, folder, app] = process.argv.slice(2)

const worker = await unstable_startWorker({
  config: 'wrangler.jsonc',
  entrypoint: 'tests/local/entry.mjs',
  bindings: {
    SIGN_IN_CODE: { type: 'plain_text', value: process.env.SIGN_IN_CODE ?? '' },
    AI: { type: 'service', service: 'lintel', entrypoint: 'PretendAi' },
  },
  dev: {
    server: { hostname: '127.0.0.1', port: Number(port) },
    persist: folder,
    watch: false,
    inspector: false,
    logLevel: 'error',
    outboundService: async (request) => {
      const body = await request.text()
      return fetch(app, {
        method: 'POST',
        body: JSON.stringify({ method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body }),
      })
    },
  },
})
await worker.ready
console.log('ready')

// Cloudflare rings the clock every minute. Here it rings every second.
setInterval(async () => {
  const response = await fetch(`http://127.0.0.1:${port}/cdn-cgi/handler/scheduled`)
  if (!response.ok) throw new Error(`The clock did not ring: ${response.status}`)
}, 1000)
