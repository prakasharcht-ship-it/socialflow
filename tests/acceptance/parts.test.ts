import { describe, expect, it } from 'vitest'
import type { Field, Json } from '#shared'
import httpRequest from '../../connectors/http-request/index.ts'
import filterConnector from '../../connectors/filter/index.ts'
import { checkSaved, fill } from '../../packages/engine/fill.ts'
import { checkAddress, isPrivate, request } from '../../packages/engine/outbound.ts'

describe('Private addresses', () => {
  it.each([
    'http://localhost/', 'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://127.1/',
    'http://10.0.0.5/', 'http://172.16.0.1/', 'http://172.31.255.255/', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data',
    'http://100.64.0.1/', 'http://0.0.0.0/', 'http://255.255.255.255/', 'http://[::1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/',
    'http://[fc00::1]/', 'http://[fe80::1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', 'http://router/', 'http://printer.local/',
    'http://db.internal/', 'http://LOCALHOST./', 'http://a.localhost/', 'http://metadata.google.internal/',
  ])('%s is refused', (address) => {
    expect(() => checkAddress(address, null)).toThrow(/private/)
  })

  it.each(['ftp://example.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pass@example.com/', 'not an address'])('%s is refused', (address) => {
    expect(() => checkAddress(address, null)).toThrow()
  })

  it.each(['example.com', '8.8.8.8', '172.32.0.1', '192.0.1.1', '[2606:4700::1111]', 'postman-echo.com', 'localhost.example.com'])('%s is allowed', (host) => {
    expect(isPrivate(host)).toBe(false)
  })

  it('Lintel can not call itself', () => {
    expect(() => checkAddress('https://lintel.me.workers.dev/hooks/x', 'lintel.me.workers.dev')).toThrow(/own address/)
  })

  it('a redirect to a private address is refused, and never requested', async () => {
    const asked: string[] = []
    const fake = (async (url: URL) => {
      asked.push(url.href)
      return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })
    }) as unknown as typeof fetch
    await expect(request({ fetch: fake, ownHost: null }, 'https://example.com/')).rejects.toThrow(/private/)
    expect(asked).toEqual(['https://example.com/'])
  })

  it('a redirect to another site does not take keys along', async () => {
    const seen: string[][] = []
    const fake = (async (url: URL, init: RequestInit) => {
      seen.push([...new Headers(init.headers).keys()])
      return url.host === 'a.example.com' ? new Response(null, { status: 307, headers: { location: 'https://b.example.com/' } }) : new Response('ok')
    }) as unknown as typeof fetch
    await request({ fetch: fake, ownHost: null }, 'https://a.example.com/', { headers: { authorization: 'x', 'x-shop-token': 'x', apikey: 'x', accept: 'text/plain' } })
    expect(seen).toEqual([['accept', 'apikey', 'authorization', 'user-agent', 'x-shop-token'], ['accept', 'user-agent']])
  })

  it('a very long answer is cut short instead of filling the memory', async () => {
    const fake = (async () => new Response('x'.repeat(400_000))) as unknown as typeof fetch
    const answer = await request({ fetch: fake, ownHost: null }, 'https://example.com/')
    expect(answer.cutShort).toBe(true)
    expect(answer.text).toHaveLength(256 * 1024)
  })
})

describe('Filling in data', () => {
  const field = (type: Field['type'], more: Partial<Field> = {}): Field => ({ key: 'box', label: 'Box', type, ...more })
  const data = { trigger: { body: { name: 'A&B', list: [1, 2], items: [{ id: 5 }], nothing: null } }, step1: { ok: true } }
  const one = (f: Field, value: string) => fill([f], { box: value }, data)

  it('puts data in text', () => expect(one(field('text'), 'Hi {{trigger.body.name}}, {{ trigger.body.items[0].id }}').input).toEqual({ box: 'Hi A&B, 5' }))
  it('keeps the kind of a value that stands alone', () => expect(one(field('text'), '{{trigger.body.list}}').input).toEqual({ box: [1, 2] }))
  it('makes data safe inside a web address', () => expect(one(field('url'), 'https://x.com/?q={{trigger.body.name}}').input).toEqual({ box: 'https://x.com/?q=A%26B' }))
  it('notes what was not found', () => {
    const { input, notes } = one(field('text'), 'Hi {{trigger.body.age}}')
    expect(input).toEqual({ box: 'Hi ' })
    expect(notes).toEqual(['Nothing was found for {{trigger.body.age}}, so it was left empty.'])
  })
  it('does not reach into the language itself', () => {
    for (const path of ['trigger.constructor', 'trigger.__proto__', 'trigger.body.list.length', 'trigger.body.name.length']) {
      expect(one(field('text'), `{{${path}}}`).notes).toHaveLength(1)
    }
  })
  it('data that looks like a template is not filled in again', () => {
    expect(fill([field('text')], { box: 'x {{trigger.a}}' }, { trigger: { a: '{{trigger.b}}', b: 'secret' } }).input).toEqual({ box: 'x {{trigger.b}}' })
  })
  it('finds broken JSON when saving', () => {
    expect(checkSaved([field('json')], { box: '{ "a": {{trigger.x}} }' })[0]).toContain('not valid JSON')
    expect(checkSaved([field('json')], { box: '{ "a": "{{trigger.x}}" }' })).toEqual([])
  })
})

describe('Filter', () => {
  const says = async (value: Json, test: string, compare = '') => {
    const result = await filterConnector.actions['onlyIf']!.run({ match: 'all', rules: [{ value, test, compare }] }, { request, requestKey: '' } as never)
    return result.do === 'next'
  }
  it.each([
    ['Chennai', 'is', 'chennai ', true], ['a', 'isNot', 'b', true], ['Hello World', 'contains', 'WORLD', true], ['Hello', 'lacks', 'x', true],
    ['Hello', 'starts', 'he', true], [12, 'more', '9', true], ['12', 'less', '9', false], ['abc', 'more', '1', false], [null, 'less', '5', false],
    ['', 'empty', '', true], [null, 'exists', '', false], [0, 'exists', '', true], ['x', 'unknown-test', '', false],
    ['1,200', 'more', '1000', true], ['3,5', 'more', '1', false],
  ])('%s %s %s → %s', async (value, test, compare, expected) => expect(await says(value, test, compare)).toBe(expected))

  it.each([['more', '3', true], ['more', '4', false], ['less', '5', true], ['is', '4', true], ['is', '3', false], ['isNot', '3', true], ['exists', '', true], ['empty', '', false], ['contains', 'plan', true]])(
    'four pictures: %s %s → %s',
    async (test, compare, expected) => expect(await says(['plan', 'section', 'view', 'model'], test, compare)).toBe(expected),
  )
  it('an empty list is empty', async () => {
    expect([await says([], 'empty'), await says([], 'exists'), await says([], 'less', '1')]).toEqual([true, false, true])
  })
})

describe('Keys and passwords', () => {
  const { problems, hide } = httpRequest.actions['send']!
  it.each(['Authorization', 'X-Api-Key', 'cookie', 'api_key', 'X-Auth-Token', 'apikey'])('the header %s can not be saved', (name) => {
    expect(problems!({ url: 'https://x.com', headers: [{ name, value: 'abc' }] })).toHaveLength(1)
  })
  it('normal headers can', () => expect(problems!({ url: 'https://x.com?author=me', headers: [{ name: 'Accept', value: 'x' }] })).toEqual([]))
  it('a key in the address can not be saved', () => expect(problems!({ url: 'https://x.com/?access_token=abc' })).toHaveLength(1))
  it('a key that arrives in the data is hidden in history', () => {
    const shown = JSON.stringify(hide!({ url: 'https://x.com/?token=S3CRET&a=1', headers: [{ name: 'Authorization', value: 'S3CRET' }] }))
    expect(shown).not.toContain('S3CRET')
    expect(shown).toContain('a=1')
  })
})
