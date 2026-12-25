// The free search engines give little when many ask: tails that follow people are cut off, few results get a second page,
// and the same words are not asked twice.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { rememberedSearch } from '../../../lib/coworkers/search-kept'
import { searxng, type SearchService } from '../../../lib/coworkers/tools-web'
import { andShorter, withoutTail } from '../../../lib/coworkers/web-address'

const signal = new AbortController().signal
const json = (body: object) => ({ headers: { 'content-type': 'application/json' }, status: 200, body: Buffer.from(JSON.stringify(body)) })
const pages = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ url: `https://site${from + i}.example/`, title: `S${from + i}` }))

test('the tail that follows people is cut off an address; what the page needs stays', () => {
  assert.equal(withoutTail('https://www.shop.example/tile-21644206173.html?srsltid=AY6E9633hSn'), 'https://www.shop.example/tile-21644206173.html')
  assert.equal(withoutTail('https://shop.example/p?id=7&utm_source=x&utm_medium=y&gclid=1&fbclid=2&msclkid=3#top'), 'https://shop.example/p?id=7#top')
  assert.equal(withoutTail('https://shop.example/p?q=a+b&id=%20'), 'https://shop.example/p?q=a+b&id=%20', 'nothing to cut: not one letter changes')
  assert.equal(withoutTail('not an address'), 'not an address')
})

test('an address that was given is known without its tail too, and nothing else is', () => {
  assert.deepEqual(andShorter(['https://a.example/x?pos=1&k=2#c', 'https://b.example/y', 'word']), [
    'https://a.example/x?pos=1&k=2#c', 'https://b.example/y', 'word', 'https://a.example/x',
    'https://www.a.example/x?pos=1&k=2#c', 'https://www.b.example/y', 'https://www.a.example/x',
    // Also without its last details, never with one it did not have.
    'https://a.example/x?pos=1', 'https://www.a.example/x?pos=1',
  ])
})

test('few results get a second page; enough results, news with enough, and a second page that fails do no harm', async () => {
  const asked: string[] = []
  const from = (first: number, second: () => object): SearchService => searxng('https://search.example', async (a) => {
    const page = new URL(a).searchParams.get('pageno') ?? '1'
    asked.push(page)
    return { url: a, ...json(page === '1' ? { results: pages(first) } : second()) }
  })
  assert.equal((await from(7, () => ({ results: pages(7, 5) }))('x', 'web', signal)).length, 12, 'the same address counts once')
  assert.deepEqual(asked.splice(0), ['1', '2'])
  assert.equal((await from(10, () => ({}))('x', 'web', signal)).length, 10)
  assert.deepEqual(asked.splice(0), ['1'])
  assert.equal((await from(3, () => { throw new Error('down') })('x', 'web', signal)).length, 3)
  assert.equal((await from(3, () => ({ nothing: 1 }))('x', 'web', signal)).length, 3)
  asked.length = 0
  assert.equal((await from(0, () => ({ results: pages(3) }))('x', 'web', signal)).length, 0)
  assert.deepEqual(asked, ['1'], 'nothing on the first page: there is no second')
})

test('the same words are asked once in a while, whatever the spaces and capitals; news is asked again sooner; nothing found and failures are not kept', async () => {
  let now = 0, asked = 0
  let give = pages(2).map((p) => ({ title: p.title, address: p.url, about: '', date: null as string | null }))
  let fail = false
  const s = rememberedSearch(async () => { asked += 1; if (fail) throw new Error('down'); return give }, { now: () => now, most: 2 })
  await s('Fire  door width', 'web', signal); await s(' fire door WIDTH ', 'web', signal)
  assert.equal(asked, 1)
  await s('fire door width', 'news', signal)
  assert.equal(asked, 2, 'news is another question')
  now += 61 * 60_000
  await s('fire door width', 'web', signal); assert.equal(asked, 2)
  await s('fire door width', 'news', signal); assert.equal(asked, 3)
  now += 6 * 60 * 60_000
  await s('fire door width', 'web', signal); assert.equal(asked, 4)
  const first = await s('fire door width', 'web', signal); first.length = 0
  assert.equal((await s('fire door width', 'web', signal)).length, 2, 'nobody can change what is kept')
  give = []
  await s('nothing', 'web', signal); await s('nothing', 'web', signal); assert.equal(asked, 6)
  fail = true
  await assert.rejects(s('down', 'web', signal)); await assert.rejects(s('down', 'web', signal)); assert.equal(asked, 8)
  fail = false; give = first.length ? first : [{ title: 'a', address: 'https://a.example/', about: '', date: null }]
  for (const w of ['one', 'two', 'three']) await s(w, 'web', signal)
  asked = 0; await s('one', 'web', signal); assert.equal(asked, 1, 'the oldest goes when there are too many')
})
