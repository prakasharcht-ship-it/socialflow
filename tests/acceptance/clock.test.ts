import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { answerToError, wordsIn } from '#connector-kit'
import { minuteTick, readClock } from '#engine'
import { listAttention, watchClock } from '../../apps/api/attention.ts'
import { audit, readLog } from '../../apps/api/audit.ts'
import { deleteWorkflow } from '../../apps/api/workflows.ts'
import { http, MINUTE, World } from '../helpers.ts'

let world: World
beforeEach(async () => {
  world = await World.create()
})

describe('When the clock stops', () => {
  it('the first page says so, and is quiet again when it rings', async () => {
    // A new Lintel has not heard it yet. That is no reason to worry anybody.
    expect(await watchClock(world.deps, 'owner')).toEqual([])
    await world.tick()
    world.time += 9 * MINUTE
    expect(await watchClock(world.deps, 'owner')).toEqual([])
    world.time += 3 * MINUTE
    expect(await watchClock(world.deps, 'owner')).toMatchObject([{ key: 'clock', title: 'Nothing started by itself for 12 minutes', href: '/usage' }])
    world.time += 3 * 60 * MINUTE
    expect((await watchClock(world.deps, 'owner'))[0]!.title).toBe('Nothing started by itself for 3 hours')
    await world.tick()
    expect(await watchClock(world.deps, 'owner')).toEqual([])
  })

  it('a part that fails for ten minutes is told, and the others go on', async () => {
    let calls = 0
    let isBroken = true
    const ring = async () => {
      world.time += MINUTE
      await minuteTick(world.deps, {
        'sending alerts': async () => {
          if (isBroken) throw new Error('no')
        },
        'something else': async () => void calls++,
      })
    }
    for (let i = 0; i < 5; i++) await ring()
    expect(await listAttention(world.deps, 'owner')).toEqual([])
    for (let i = 0; i < 6; i++) await ring()
    expect(calls).toBe(11)
    expect(await listAttention(world.deps, 'owner')).toMatchObject([{ key: 'broken:sending alerts', title: 'Lintel has trouble with sending alerts' }])
    isBroken = false
    await ring()
    expect(await readClock(world.deps)).toEqual({ at: world.time, broken: {} })
    expect(await listAttention(world.deps, 'owner')).toEqual([])
  })
})

describe('The list of changes', () => {
  it('shows the newest first with the name of the workflow, only your own, and for a year', async () => {
    const id = await world.workflow([http('step1')])
    await env.DB.prepare(`INSERT OR IGNORE INTO users (id, name, created_at) VALUES ('other', 'Other', 0)`).run()
    await audit(world.deps, 'other', 'did something', id, world.time).run()
    expect(await readLog(env.DB, 'owner')).toMatchObject([{ what: 'switched on', workflow: 'Test' }, { what: 'created', workflow: 'Test' }])
    world.time += MINUTE
    await deleteWorkflow(world.deps, 'owner', id)
    expect(await readLog(env.DB, 'owner')).toMatchObject([{ what: 'deleted the workflow “Test”', workflow: null }, { workflow: 'A deleted workflow' }, {}])

    world.time = Date.parse('2028-01-20T04:07:00Z')
    await audit(world.deps, 'owner', 'signed in', null, world.time).run()
    await world.tick()
    expect((await readLog(env.DB, 'owner')).map((entry) => entry.what)).toEqual(['signed in'])
    await env.DB.batch([env.DB.prepare(`DELETE FROM audit_log WHERE owner_id = 'other'`), env.DB.prepare(`DELETE FROM users WHERE id = 'other'`)])
  })
})

describe('What an app says about a mistake', () => {
  it.each([
    [{ error: 'Not found' }, 'Not found'],
    [{ error: { message: 'No such sheet', code: 404 } }, 'No such sheet'],
    [{ errors: [{ detail: 'Name is missing' }], status: 'fail' }, 'Name is missing'],
    [{ error: 'invalid_grant', error_description: 'The code is too old' }, 'The code is too old'],
    [{ code: 12, ok: false }, '{"code":12,"ok":false}'],
    [' Just text ', 'Just text'],
    ['<!doctype html><html><head><title>\n Site  not found </title></head><body>…', 'Site not found'],
    ['<p>Oops</p>', ''],
    [null, 'null'],
    ['', ''],
  ])('%j becomes “%s”', (answer, words) => {
    expect(wordsIn(answer)).toBe(words)
  })

  it('is part of the message, without any programming signs', () => {
    expect(answerToError(404, { error: 'Not found' }, new Headers()).message).toBe('Nothing was found at this web address (404). Check the address. It said: Not found')
    expect(answerToError(404, '<html></html>', new Headers()).message).toBe('Nothing was found at this web address (404). Check the address.')
  })
})
