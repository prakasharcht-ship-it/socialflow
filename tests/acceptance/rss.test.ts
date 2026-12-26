import { beforeEach, describe, expect, it } from 'vitest'
import { previewTrigger } from '#engine'
import type { TriggerDefinition } from '#shared'
import { readFeed } from '../../connectors/rss/feed.ts'
import { http, World } from '../helpers.ts'

let world: World
let pages: Record<string, string>
beforeEach(async () => {
  world = await World.create()
  pages = {}
  world.app = ({ url }) => (url in pages ? new Response(pages[url]) : new Response('Not here', { status: 404 }))
})

const SITE = 'https://blog.example.com/'
const FEED = 'https://blog.example.com/feed.xml'
const trigger = (url = FEED): TriggerDefinition => ({ connector: 'rss', trigger: 'newItem', every: 5, input: { url } })
const item = (n: number, more = '') =>
  `<item><title>Article ${n}</title><link>https://blog.example.com/${n}</link><guid isPermaLink="false">id-${n}</guid><pubDate>Sat, 26 Dec 2026 10:0${n}:00 +0530</pubDate>${more}</item>`
const rss = (...items: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:dc="x"><channel><title>The &amp; Blog</title><link>${SITE}</link>${items.join('\n')}</channel></rss>`

describe('Reading a feed', () => {
  it('RSS, with codes, frames and tags in the text', () => {
    const feed = readFeed(
      rss(
        item(1, '<description><![CDATA[<p>Clay &amp; wood.</p><p>5 < 6 &#8211; <a href="x">really</a></p><script>bad()</script>]]></description><dc:creator><![CDATA[A. Writer]]></dc:creator>'),
        item(2, '<description>&lt;b&gt;Bold&lt;/b&gt; &amp;amp; simple&lt;br/&gt;Second&#x20;line</description>'),
      ),
    )!
    expect(feed.title).toBe('The & Blog')
    expect(feed.entries).toEqual([
      { key: 'id-1', title: 'Article 1', link: 'https://blog.example.com/1', text: 'Clay & wood.\n5 < 6 – really', author: 'A. Writer', published: '2026-12-26T04:31:00.000Z' },
      { key: 'id-2', title: 'Article 2', link: 'https://blog.example.com/2', text: 'Bold & simple\nSecond line', author: '', published: '2026-12-26T04:32:00.000Z' },
    ])
  })

  it('Atom, as YouTube and many blogs write it', () => {
    const feed = readFeed(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title type="html">Films</title><link rel="self" href="https://x.example.com/self"/>
      <entry><id>yt:1</id><title>One</title><link rel="edit" href="https://x.example.com/edit"/><link rel='alternate' href='https://x.example.com/1?a=1&amp;b=2'/><author><name>Someone</name><uri>u</uri></author><updated>2026-12-26T10:00:00Z</updated><content type="xhtml"><div>Hello <i>you</i></div></content></entry></feed>`)!
    expect(feed).toEqual({ title: 'Films', entries: [{ key: 'yt:1', title: 'One', link: 'https://x.example.com/1?a=1&b=2', text: 'Hello you', author: 'Someone', published: '2026-12-26T10:00:00.000Z' }] })
  })

  it('RSS 1.0 without any ID, and a feed that is empty', () => {
    expect(readFeed('<rdf:RDF xmlns="x"><channel><title>Old</title></channel><item rdf:about="z"><title>T</title><link>https://e.example.com/</link></item></rdf:RDF>')).toMatchObject({ title: 'Old', entries: [{ key: 'https://e.example.com/', title: 'T' }] })
    expect(readFeed(rss())).toEqual({ title: 'The & Blog', entries: [] })
    expect(readFeed('<!doctype html><html><head></head></html>')).toBeNull()
    expect(readFeed('{"feed": "<rss"}')).toBeNull()
  })

  it('leaves out what is incomplete, and is quick even if the text is strange', () => {
    const cut = rss(item(1), item(2)).split('<guid isPermaLink="false">id-2')[0]!
    expect(readFeed(cut)!.entries.map((entry) => entry.key)).toEqual(['id-1'])
    const start = performance.now()
    for (const strange of ['<rss>' + '<item>'.repeat(40_000), '<rss>' + '<item '.repeat(40_000), '<rss><item>' + '<title'.repeat(40_000) + '</item>', '<rss><item><description>' + '<'.repeat(200_000) + '</description></item>', '<rss><item><link ' + 'href '.repeat(40_000) + '</item>']) readFeed(strange)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

describe('When a website publishes something', () => {
  it('each new article starts one run, the oldest first', async () => {
    pages[FEED] = rss(item(2), item(1))
    const id = await world.workflow([http('step1')], { trigger: trigger() })
    await world.pass(6)
    pages[FEED] = rss(item(4), item(3), item(2).replace('Article 2', 'Article 2, corrected'))
    await world.pass(20)
    expect(await world.started(id)).toMatchObject([
      { title: 'Article 3', link: 'https://blog.example.com/3', from: 'The & Blog', author: '', text: '' },
      { title: 'Article 4' },
    ])
  })

  it('finds the feed of a normal page by itself', async () => {
    pages[SITE] = '<!DOCTYPE html><html><head><link rel="stylesheet" href="x.css"><link title="x" type=\'application/rss+xml\' href=\'/feed.xml\' rel=\'alternate\'></head></html>'
    pages[FEED] = rss(item(2), item(1))
    expect(await previewTrigger(world.deps, 'owner', trigger(SITE))).toMatchObject({ count: 2, items: [{ title: 'Article 2' }, { title: 'Article 1' }] })
  })

  it('says what to do if there is none', async () => {
    pages[SITE] = '<html><head></head><body>Hello</body></html>'
    await expect(previewTrigger(world.deps, 'owner', trigger(SITE))).rejects.toThrow('does not say where its feed is')
    pages[SITE] = '<html><link rel="alternate" type="application/atom+xml" href="/other">'
    await expect(previewTrigger(world.deps, 'owner', trigger(SITE))).rejects.toThrow('(404)')
    pages['https://blog.example.com/other'] = 'Not a feed'
    await expect(previewTrigger(world.deps, 'owner', trigger(SITE))).rejects.toThrow('but that is not one')
    pages[SITE] = '<html><link rel="alternate" type="application/atom+xml" href="http://192.168.0.1/feed">'
    await expect(previewTrigger(world.deps, 'owner', trigger(SITE))).rejects.toThrow('private address')
    world.app = () => new Response('', { status: 403 })
    await expect(previewTrigger(world.deps, 'owner', trigger(SITE))).rejects.toThrow('does not let programs read it')
  })

  it('works with a feed that is longer than Lintel reads', async () => {
    const long = (n: number) => `<item><guid>g${n}</guid><title>T${n}</title><description>${'word '.repeat(2000)}</description></item>`
    pages[FEED] = rss(...Array.from({ length: 60 }, (_, i) => long(60 - i)))
    const preview = await previewTrigger(world.deps, 'owner', trigger())
    expect(preview).toMatchObject({ kind: 'items', count: 26 })
  })
})
