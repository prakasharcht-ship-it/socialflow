/**
 * Pulls the plug: kills the whole server while a run is in the middle of a step,
 * starts it again, and checks what the run did. Six cases, each on its own
 * server, because the local queue handles only one message at a time.
 *
 * npm run test:crash
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { globSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PretendBuffer } from '../pretend.ts'
import { pretendApp } from './app.mjs'

const CODE = crypto.randomUUID() + crypto.randomUUID()
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function startServer(port, folder, app) {
  const server = spawn('node', ['tests/local/server.mjs', port, folder, app.address], {
    env: { ...process.env, SIGN_IN_CODE: CODE },
    stdio: ['ignore', 'pipe', 'ignore'],
    detached: true,
  })
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (data) => String(data).includes('ready') && resolve())
    server.on('exit', () => reject(new Error('The server did not start')))
  })
  return { pullThePlug: () => process.kill(-server.pid, 'SIGKILL') }
}

/** Lintel calls a step dead after 2 minutes, and one with uploads after 10. This is as if the server stayed off that long. */
function minutesLater(folder, minutes) {
  const files = globSync(join(folder, '**/*.sqlite')).filter((file) => file.includes('D1') && !file.includes('metadata'))
  assert.equal(files.length, 1)
  const db = new DatabaseSync(files[0])
  assert.equal(db.prepare('UPDATE runs SET wake_at = wake_at - ? WHERE lease IS NOT NULL').run(minutes * 60_000 + 5000).changes, 1)
  db.close()
}

/** `steps` gets a function that makes a step for the pretend app. The plug is pulled when that app gets a call that ends in /2, or the `atPost`th post for Buffer. */
async function crash(port, { steps, atPost = 1, minutes = 2 }, check) {
  const home = `http://127.0.0.1:${port}`
  let hang = true
  const buffer = new PretendBuffer(() => Date.now())
  const app = await pretendApp(async (request) => {
    const { url } = request
    if (url.includes('buffer.com')) {
      const before = buffer.posts.length
      const answer = buffer.answer(request)
      // The post is there now, but Lintel never hears about it.
      while (hang && buffer.posts.length > before && buffer.posts.length === atPost) await wait(20)
      return answer
    }
    while (hang && url.endsWith('/2')) await wait(20)
    return { body: { ok: true } }
  })
  const requests = () => app.calls.filter((call) => !call.url.includes('buffer.com')).map((call) => Number(call.url.at(-1)))

  let cookie = ''
  const call = async (method, path, body) => {
    const response = await fetch(`${home}/api${path}`, {
      method,
      headers: { origin: home, cookie, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    if (path === '/sign-in') cookie = response.headers.get('set-cookie').split(';')[0]
    const answer = await response.json()
    assert.ok(response.ok, `${method} ${path}: ${answer.message}`)
    return answer
  }

  const folder = await mkdtemp(join(tmpdir(), 'lintel-crash-'))
  let server = await startServer(port, folder, app)
  try {
    await call('POST', '/sign-in', { code: CODE })
    const step = (n, input) => ({ key: `step${n}`, connector: 'http-request', action: 'send', input: { url: `https://app.example.com/${n}`, ...input } })
    const { id: connection } = await call('POST', '/connections', { connector: 'buffer', signIn: 'key', name: 'Buffer', values: { key: buffer.key } })
    const all = steps(step).map((one) => (one.connector === 'buffer' ? { ...one, connection } : one))
    const { id } = await call('POST', '/workflows', {
      name: 'Crash',
      definition: { trigger: { connector: 'manual', trigger: 'button', input: {} }, steps: all },
    })
    const { runId } = await call('POST', `/workflows/${id}/run`, {})
    while (!requests().includes(2) && buffer.posts.length < atPost) await wait(20)
    const before = await call('GET', `/runs/${runId}`)
    assert.equal(before.status, 'running')

    server.pullThePlug()
    await wait(500)
    await assert.rejects(fetch(home), 'the server is really dead')
    hang = false
    minutesLater(folder, minutes)
    server = await startServer(port, folder, app)

    const settled = async () => {
      for (let i = 0; i < 300; i++) {
        const run = await call('GET', `/runs/${runId}`)
        if (!['running', 'waiting'].includes(run.status)) return run
        await wait(100)
      }
      throw new Error('The run never went on')
    }
    await check({ run: await settled(), before, requests, buffer, settled, app, call, workflow: id, control: (name) => call('POST', `/runs/${runId}/${name}`) })
  } finally {
    server.pullThePlug()
    app.close()
    await rm(folder, { recursive: true, force: true })
  }
}

/** A step before, the one in which the plug is pulled, and a step after. */
const around = (second) => ({ steps: (step) => [step(1, { method: 'POST' }), step(2, second), step(3, { method: 'POST' })] })
const inLoop = (one) => ({ ...one, inside: { step: 'step1', branch: 'each' } })
const loop = { key: 'step1', connector: 'loop', action: 'each', input: { list: 'one\ntwo\nthree', most: 20 } }
const count = (key, name) => ({ key, connector: 'storage', action: 'count', input: { name, by: 1 } })
const toBuffer = (key, input) => ({ key, connector: 'buffer', action: 'createPost', input: { channel: 'chan-li', when: 'next', ...input } })
const remembered = async (call, workflow) => Object.fromEntries((await call('GET', `/workflows/${workflow}/storage`)).map(({ name, value }) => [name, value]))

const cases = [
  crash(8791, around({ method: 'GET' }), async ({ run, requests }) => {
    assert.equal(run.status, 'success', run.message)
    assert.deepEqual(requests(), [1, 2, 2, 3])
    console.log('✓ Reading: did step 2 again by itself, did not repeat step 1, and finished.')
  }),
  crash(8792, around({ method: 'POST', again: 'send' }), async ({ run, requests, app }) => {
    assert.equal(run.status, 'success', run.message)
    assert.deepEqual(requests(), [1, 2, 2, 3])
    const calls = app.calls.filter((c) => c.url.endsWith('/2'))
    assert.equal(new Set(calls.map((c) => c.headers['idempotency-key'])).size, 1)
    console.log('✓ Posting, with “send it again” chosen: sent again with the same key, and finished.')
  }),
  crash(8793, around({ method: 'POST' }), async ({ run, requests, settled, control }) => {
    assert.equal(run.status, 'on hold', run.message)
    assert.deepEqual(requests(), [1, 2])
    await control('it-worked')
    assert.equal((await settled()).status, 'success')
    assert.deepEqual(requests(), [1, 2, 3])
    console.log('✓ Posting: did not post twice. It asked first, then went on.')
  }),
  crash(
    8794,
    { minutes: 10, steps: (step) => [step(1, { method: 'POST' }), toBuffer('step2', { text: 'Hello', pictures: 'https://pictures.example.com/1.jpg' }), step(3, { method: 'POST' })] },
    async ({ run, requests, buffer }) => {
      assert.equal(run.status, 'success', run.message)
      assert.equal(buffer.posts.length, 1)
      assert.equal(run.steps[1].output.id, 'post1')
      assert.deepEqual(requests(), [1, 3])
      console.log('✓ Buffer: looked first, found the post, did not post twice, and finished.')
    },
  ),
  crash(
    8795,
    // The same words in every round, so that only Lintel can tell the posts apart.
    { minutes: 10, atPost: 2, steps: (step) => [loop, inLoop(count('step2', 'before')), inLoop(toBuffer('step3', { text: 'Hello' })), inLoop(count('step4', 'after')), step(5, { method: 'POST' })] },
    async ({ run, before, requests, buffer, call, workflow }) => {
      assert.equal(before.round, 'step1:2')
      assert.equal(run.status, 'success', run.message)
      assert.equal(buffer.posts.length, 3)
      assert.deepEqual(await remembered(call, workflow), { after: 3, before: 3 })
      assert.equal(run.steps[0].output.results.length, 3)
      assert.deepEqual(requests(), [5])
      console.log('✓ In the middle of a loop: three posts for three items, none of them twice, counted three times, and finished.')
    },
  ),
  crash(
    8796,
    {
      steps: (step) => [
        { key: 'step1', connector: 'paths', action: 'choose', input: { branches: [{ id: 'yes00001', name: 'Yes', match: 'all', rules: [{ value: 'a', test: 'is', compare: 'a' }] }] } },
        { ...count('step2', 'runs'), inside: { step: 'step1', branch: 'yes00001' } },
        { ...step(2, { method: 'POST' }), key: 'step3', inside: { step: 'step1', branch: 'yes00001' } },
        { ...step(4, { method: 'POST' }), inside: { step: 'step1', branch: 'otherwise' } },
        step(5, { method: 'POST' }),
      ],
    },
    async ({ run, requests, settled, control, call, workflow }) => {
      assert.equal(run.status, 'on hold', run.message)
      await control('send-again')
      const done = await settled()
      assert.equal(done.status, 'success', done.message)
      assert.deepEqual(requests(), [2, 2, 5])
      assert.deepEqual(await remembered(call, workflow), { runs: 1 })
      console.log('✓ In a branch: stayed in the same branch, asked before sending again, counted once, and finished.')
    },
  ),
]
const results = await Promise.allSettled(cases)
const failed = results.filter((result) => result.status === 'rejected')
for (const { reason } of failed) console.error(reason)
process.exit(failed.length > 0 ? 1 : 0)
