import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { decide, makeVault, settleHold, stopRun } from '#engine'
import type { StepDefinition } from '#shared'
import { listAttention } from '../../apps/api/attention.ts'
import { encrypt, fromBase64Url, toBase64Url, type Device } from '../../apps/api/push.ts'
import { addDevice, changeSettings, readSettings, removeDevice, testAlerts } from '../../apps/api/settings.ts'
import { switchWorkflow } from '../../apps/api/workflows.ts'
import { http, MINUTE, World } from '../helpers.ts'

/** A pretend browser that can really read what was sent to it. */
class Browser {
  got: { title: string; body: string; href: string; tag: string }[] = []
  status = 201
  constructor(readonly device: Device, private readonly pair: CryptoKeyPair) {}

  static async create(endpoint: string): Promise<Browser> {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair
    const p256dh = toBase64Url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
    return new Browser({ endpoint, p256dh, auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))) }, pair)
  }

  /** The other side of the standard, written on its own. */
  async read(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const [salt, size, theirs, locked] = [bytes.slice(0, 16), bytes[20]!, bytes.slice(21, 21 + bytes[20]!), bytes.slice(21 + bytes[20]!)]
    expect(size).toBe(65)
    const sender = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: sender } as never, this.pair.privateKey, 256))
    const hmac = async (key: Uint8Array<ArrayBuffer>, ...data: (string | Uint8Array)[]) => {
      const all = data.flatMap((part) => [...(typeof part === 'string' ? new TextEncoder().encode(part) : part)])
      return new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), new Uint8Array(all)))
    }
    const one = new Uint8Array([1])
    const secret = await hmac(await hmac(fromBase64Url(this.device.auth)!, shared), 'WebPush: info\0', fromBase64Url(this.device.p256dh)!, theirs, one)
    const prk = await hmac(salt, secret)
    const key = (await hmac(prk, 'Content-Encoding: aes128gcm\0', one)).slice(0, 16)
    const iv = (await hmac(prk, 'Content-Encoding: nonce\0', one)).slice(0, 12)
    const open = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']), locked))
    expect(open.at(-1)).toBe(2)
    return new TextDecoder().decode(open.slice(0, -1))
  }

  async take(call: { headers: Headers; bytes?: Uint8Array<ArrayBuffer> }): Promise<Response> {
    if (this.status === 201) this.got.push(JSON.parse(await this.read(call.bytes!)))
    return new Response(null, { status: this.status })
  }
}

let world: World
let phone: Browser
const PHONE = 'https://web.push.apple.com/QGuQyavXutnMH'

const ask: StepDefinition = { key: 'step1', connector: 'approval', action: 'ask', input: { text: 'Shall I?', pictures: '' } }

beforeEach(async () => {
  world = await World.create()
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('host', 'lintel.example.workers.dev')`).run()
  phone = await Browser.create(PHONE)
  world.app = (call) => (call.url === PHONE ? phone.take(call) : Response.json({ ok: true }))
})

const connect = (browser = phone, name = 'iPhone') => addDevice(world.deps, 'owner', { ...browser.device, name })
const titles = () => phone.got.map((message) => message.title)

describe('A message to a phone', () => {
  it('is encrypted exactly as the example in the standard (RFC 8291)', async () => {
    const jwkOf = (publicKey: string, d: string) => {
      const raw = fromBase64Url(publicKey)!
      return { kty: 'EC', crv: 'P-256', x: toBase64Url(raw.slice(1, 33)), y: toBase64Url(raw.slice(33)), d, ext: true }
    }
    const publicKey = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
    const jwk = jwkOf(publicKey, 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw')
    const curve = { name: 'ECDH', namedCurve: 'P-256' }
    const pair = {
      privateKey: await crypto.subtle.importKey('jwk', jwk, curve, true, ['deriveBits']),
      publicKey: await crypto.subtle.importKey('raw', fromBase64Url(publicKey)!, curve, true, []),
    } as CryptoKeyPair
    const device = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
    const body = await encrypt(new TextEncoder().encode('When I grow up, I want to be a watermelon'), device, { pair, salt: fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw')! })
    expect(toBase64Url(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )
  })

  it('carries a signature that Apple, Google and Mozilla accept', async () => {
    await connect()
    expect(await testAlerts(world.deps, 'owner')).toEqual({ sent: 1 })
    expect(phone.got).toEqual([{ title: 'This is a test', body: 'Alerts from Lintel arrive here.', href: '/settings', tag: 'test' }])
    const { headers } = world.calls[0]!
    expect(Object.fromEntries(headers)).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '86400', urgency: 'high' })
    const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(headers.get('authorization')!)!
    const [head, claim, signature] = token!.split('.')
    const read = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)!))
    expect(read(head!)).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(read(claim!)).toEqual({ aud: 'https://web.push.apple.com', sub: 'https://lintel.example.workers.dev', exp: world.time / 1000 + 43_200 })
    expect(key).toBe((await readSettings(world.deps, 'owner')).pushKey)
    const verify = await crypto.subtle.importKey('raw', fromBase64Url(key!)!, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verify, fromBase64Url(signature!)!, new TextEncoder().encode(`${head}.${claim}`))).toBe(true)
  })

  it('goes only to public addresses, and nothing about a device is saved in the open', async () => {
    const bad = async (change: Partial<Device>) => {
      try {
        return await addDevice(world.deps, 'owner', { ...phone.device, ...change })
      } catch (error) {
        return String(error)
      }
    }
    expect(await bad({ endpoint: 'https://192.168.1.4/push' })).toContain('private address')
    expect(await bad({ endpoint: 'http://push.example.com/x' })).toHaveProperty('problems')
    expect(await bad({ p256dh: 'AAAA' })).toHaveProperty('problems')
    expect(await bad({ auth: '%%%' })).toHaveProperty('problems')
    await connect()
    await connect()
    expect((await readSettings(world.deps, 'owner')).devices).toMatchObject([{ name: 'iPhone' }])
    const everything = JSON.stringify([(await env.DB.prepare('SELECT * FROM devices').all()).results, (await env.DB.prepare('SELECT * FROM settings').all()).results])
    for (const secret of [PHONE, phone.device.auth, phone.device.p256dh, '"d"']) expect(everything).not.toContain(secret)
    for (let i = 0; i < 6; i++) await connect(await Browser.create(`${PHONE}${i}`), `Phone ${i}`)
    expect((await readSettings(world.deps, 'owner')).devices).toHaveLength(5)
  })

  it('a device that is gone leaves the list, and one that is busy is tried again', async () => {
    await connect()
    await world.start(await world.workflow([ask]))
    await world.work()
    phone.status = 503
    await world.pass(3)
    expect(world.calls).toHaveLength(2)
    phone.status = 201
    await world.pass(10)
    expect(titles()).toEqual(['Test: waiting for your OK'])
    phone.status = 410
    expect(await testAlerts(world.deps, 'owner')).toHaveProperty('problems')
    expect((await readSettings(world.deps, 'owner')).devices).toEqual([])
    expect(await testAlerts(world.deps, 'owner')).toMatchObject({ problems: [expect.stringContaining('nowhere to send')] })
  })

  it('after a change of the sign-in code, devices are asked again', async () => {
    await connect()
    const before = (await readSettings(world.deps, 'owner')).pushKey
    world.deps.vault = makeVault('another-code-that-is-long-enough-5678')
    const after = await readSettings(world.deps, 'owner')
    expect(after.devices).toEqual([])
    expect(after.pushKey).not.toBe(before)
  })
})

describe('You are told', () => {
  beforeEach(() => connect())

  it('once, that something waits for your OK', async () => {
    const run = await world.start(await world.workflow([ask]))
    await world.work()
    await world.pass(1)
    expect(phone.got).toEqual([{ title: 'Test: waiting for your OK', body: 'Shall I?', href: `/history/${run}`, tag: `decision:${run}:0` }])
    await world.pass(180)
    expect(phone.got).toHaveLength(1)
    await decide(world.deps, 'owner', run, { text: 'Yes' })
    await world.work()
    await world.pass(5)
    expect(phone.got).toHaveLength(1)
  })

  it('once for each round of a loop, but never in a flood', async () => {
    const id = await world.workflow([ask])
    for (let i = 0; i < 9; i++) await world.start(id)
    await world.work()
    await world.pass(5)
    expect(phone.got).toMatchObject([{ title: '9 things need you', href: '/' }])
  })

  it('that a run failed, with the reason, and not for every single one', async () => {
    world.app = (call) => (call.url === PHONE ? phone.take(call) : new Response('No such page', { status: 404 }))
    const id = await world.workflow([http('step1')])
    const run = await world.start(id)
    await world.work()
    await world.pass(1)
    expect(phone.got).toEqual([{ title: 'Test: failed', body: expect.stringContaining('404'), href: `/history/${run}`, tag: `failed:${id}` }])
    for (let i = 0; i < 4; i++) {
      await world.start(id)
      await world.pass(10)
    }
    expect(phone.got).toHaveLength(1)
    await world.pass(30)
    expect(phone.got).toHaveLength(2)
    expect(phone.got[1]).toMatchObject({ title: 'Test: 4 runs failed', href: `/history?workflow=${id}&status=error` })
    await world.pass(180)
    expect(phone.got).toHaveLength(2)
    await world.start(id)
    await world.pass(2)
    expect(titles().at(-1)).toBe('Test: failed')
  })

  it('that nobody knows whether something arrived', async () => {
    world.app = (call) => {
      if (call.url === PHONE) return phone.take(call)
      throw new Error('cut')
    }
    const run = await world.start(await world.workflow([http('step1', { method: 'POST' })]))
    await world.work()
    await world.pass(1)
    expect(phone.got).toMatchObject([{ title: 'Test: did it arrive?', href: `/history/${run}` }])
    await settleHold(world.deps, 'owner', run, 'it worked')
    await world.pass(90)
    expect(phone.got).toHaveLength(1)
  })

  it('again, if the same thing goes wrong a second time later', async () => {
    const connection = 'c1'
    const breaks = (state: string) =>
      env.DB.prepare(
        `INSERT INTO connections (id, owner_id, name, connector, sign_in, details, secrets, state, problem, created_at, updated_at) VALUES (?1, 'owner', 'Studio', 'buffer', 'key', '{}', 'x', ?2, 'The key was refused.', 0, 0)
         ON CONFLICT (id) DO UPDATE SET state = ?2`,
      )
        .bind(connection, state)
        .run()
    await breaks('needs reconnecting')
    await world.pass(2)
    expect(phone.got).toMatchObject([{ title: 'Reconnect “Studio”', body: 'The key was refused.', href: '/connections/c1' }])
    // It comes and goes every few minutes. That is one message in an hour, not one each time.
    for (let i = 0; i < 5; i++) {
      await breaks('ready')
      await world.pass(2)
      await breaks('needs reconnecting')
      await world.pass(2)
    }
    expect(phone.got).toHaveLength(1)
    await breaks('ready')
    await world.pass(60)
    await breaks('needs reconnecting')
    await world.pass(1)
    expect(phone.got).toHaveLength(2)
  })

  it('nothing about what was put right within the minute, or by you', async () => {
    const run = await world.start(await world.workflow([ask]))
    await world.work()
    await stopRun(world.deps, 'owner', run)
    await world.pass(5)
    expect(phone.got).toEqual([])
  })

  it('nothing old, when the first device comes later', async () => {
    const { devices } = await readSettings(world.deps, 'owner')
    await removeDevice(world.deps, 'owner', devices[0]!.id)
    await world.start(await world.workflow([ask]))
    await world.work()
    await world.pass(3)
    await connect()
    await world.pass(3)
    expect(phone.got).toEqual([])
    expect(await listAttention(world.deps, 'owner')).toHaveLength(1)
  })

  it('when a workflow keeps failing, and Lintel switches it off', async () => {
    world.app = (call) => (call.url === PHONE ? phone.take(call) : new Response('', { status: call.url.endsWith('ok') ? 200 : 404 }))
    const id = await world.workflow([http('step1', { url: 'https://app.example.com/{{trigger.page}}' })])
    await world.start(id, { page: 'ok' })
    for (let i = 0; i < 19; i++) await world.start(id, { page: 'gone' })
    await world.pass(5)
    // 19 of 20 is 95%, but 20 runs are not more than 20.
    expect((await world.workflowNow(id)).isOn).toBe(true)
    await world.start(id, { page: 'gone' })
    await world.pass(5)
    expect(await world.workflowNow(id)).toMatchObject({ isOn: false, switchedOff: expect.stringContaining('20 of 21 runs failed') })
    expect(titles()).toContain('Test: switched off')
    expect(await listAttention(world.deps, 'owner')).toMatchObject([{ title: 'Test: switched off', href: `/workflows/${id}` }])

    // You put it right and switch it on. The old failures do not count any more.
    await switchWorkflow(world.deps, 'owner', id, true)
    expect((await world.workflowNow(id)).switchedOff).toBeNull()
    await world.start(id, { page: 'gone' })
    await world.pass(6)
    expect((await world.workflowNow(id)).isOn).toBe(true)
    expect(await listAttention(world.deps, 'owner')).toEqual([])
  })

  it('a workflow that mostly works stays on, however many runs it has', async () => {
    world.app = (call) => (call.url === PHONE ? phone.take(call) : new Response('', { status: call.url.endsWith('ok') ? 200 : 404 }))
    const id = await world.workflow([http('step1', { url: 'https://app.example.com/{{trigger.page}}' })])
    for (let i = 0; i < 40; i++) await world.start(id, { page: i < 3 ? 'ok' : 'gone' })
    await world.pass(6)
    expect((await world.workflowNow(id)).isOn).toBe(true)
  })

  it('before the free amount of the day runs out, once', async () => {
    const use = (neurons: number) =>
      env.DB.prepare(`INSERT INTO ai_use VALUES ('owner', '2027-01-10', ?1) ON CONFLICT DO UPDATE SET neurons = ?1`).bind(neurons).run()
    await use(7900)
    await world.pass(3)
    expect(phone.got).toEqual([])
    await use(8100)
    await world.pass(90)
    expect(phone.got).toMatchObject([{ title: 'The free AI of today is nearly used up', body: '8,100 of 10,000 are used. Counting starts anew in about 20 hours.', href: '/usage' }])
    await use(10_000)
    await env.DB.prepare(`INSERT INTO queue_use VALUES ('2027-01-10', 2800) ON CONFLICT DO UPDATE SET messages = 2800`).run()
    await world.pass(2)
    expect(titles().slice(1).sort()).toEqual(['The free AI of today is used up', 'The free steps of today are nearly used up'])
  })

  it('before your monthly limit is reached, and when runs wait for it', async () => {
    await changeSettings(world.deps, 'owner', { monthLimit: 5 })
    const id = await world.workflow([http('step1')])
    for (let i = 0; i < 4; i++) await world.start(id)
    await world.work()
    await world.pass(1)
    expect(phone.got).toMatchObject([{ title: 'Your monthly limit is nearly reached', body: expect.stringContaining('4 of 5 actions') }])
    for (let i = 0; i < 3; i++) await world.start(id)
    await world.work()
    await world.pass(1)
    expect(phone.got.slice(1)).toMatchObject([{ title: 'Your monthly limit is reached', href: '/usage' }])
  })
})

describe('Settings', () => {
  it('refuse what makes no sense, and change nothing then', async () => {
    for (const bad of [{ keepDays: 0 }, { keepDays: 400 }, { keepDays: 'x' }, { monthLimit: 0 }, { monthLimit: 1.5 }, { mail: 'not mine' }]) {
      expect(await changeSettings(world.deps, 'owner', bad)).toHaveLength(1)
    }
    expect(await readSettings(world.deps, 'owner')).toMatchObject({ keepDays: 30, mail: null, devices: [] })
  })

  it('old runs are deleted after the days you choose, and waiting ones never', async () => {
    const id = await world.workflow([http('step1')])
    const done = await world.start(id)
    const waits = await world.start(await world.workflow([ask]))
    await world.work()
    await changeSettings(world.deps, 'owner', { keepDays: 3 })
    world.time += 3 * 24 * 60 * MINUTE - 30 * MINUTE
    await world.pass(20)
    expect(await world.status(done)).toBe('success')
    await world.pass(60)
    await expect(world.run(done)).rejects.toThrow('No such run')
    expect(await world.status(waits)).toBe('on hold')
  })
})
