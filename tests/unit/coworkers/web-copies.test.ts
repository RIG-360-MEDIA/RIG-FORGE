// A second search service, and copies of pages that do not let us in: always called a copy with its day, never for what a
// site keeps for people with a sign-in, forbids to programs or forbids to be copied. All services here are pretended.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { OutboundError, type OutboundResponse } from '../../../lib/coworkers/outbound'
import { pageOpener, type Fetcher, type Opened } from '../../../lib/coworkers/open-page'
import { mayRead, readRules } from '../../../lib/coworkers/robots'
import { searchInTurn } from '../../../lib/coworkers/search-turn'
import { NotDoneError } from '../../../lib/coworkers/tools'
import { searxng, type SearchService } from '../../../lib/coworkers/tools-web'
import { copiesFrom, copyDay, readCopyAddress, withCopies } from '../../../lib/coworkers/web-copies'

const BASE = 'https://copies.example'
const PAGE = 'https://www.town.example/tender?id=7'
type Reply = { status?: number; body?: string; type?: string; url?: string; headers?: Record<string, string> } | OutboundError
const signal = new AbortController().signal
/** Enough words to be taken for a real page, so that only the rule under test can refuse it. */
const WORDS = '<p>The office opens at ten and closes at five on every working day. Forms are given out at the first counter.</p>'

/** What each address answers; anything else is not there. */
function web(o: { page?: Reply; robots?: Reply; copy?: Reply; more?: Record<string, Reply>; usable?: (a: string) => boolean; now?: () => number } = {}) {
  const asked: string[] = []
  const at: Record<string, Reply> = {
    [PAGE]: o.page ?? { status: 403 }, 'https://www.town.example/robots.txt': o.robots ?? { status: 404 },
    [`${BASE}/web/2id_/${PAGE}`]: o.copy ?? { url: `${BASE}/web/20251231190000id_/${PAGE}`, body: '<title>निविदा</title><p>EMD Rs 2,00,000. Last day 14 January.</p><a href="/form.pdf">Form</a>' }, ...o.more,
  }
  const fetcher: Fetcher = async (a): Promise<OutboundResponse> => {
    asked.push(a)
    const r = at[a] ?? { status: 404 }
    if (r instanceof OutboundError) throw r
    return { url: r.url ?? a, status: r.status ?? 200, headers: { 'content-type': r.type ?? 'text/html', ...r.headers }, body: Buffer.from(r.body ?? '') }
  }
  const usable = o.usable ?? (() => true)
  const open = withCopies(pageOpener({ fetcher, usable }), copiesFrom({ base: BASE, fetcher, usable, now: o.now }))
  return { asked, open: (a = PAGE): Promise<Opened> => open(a, signal), refused: (a = PAGE) => open(a, signal).then((p) => `opened: ${p.title}`, (e: unknown) => (e as Error).message) }
}

test('a page that refuses us is read as a copy, and every place says that it is one, with the Indian day', async () => {
  const p = await web().open()
  assert.equal(p.title, 'Copy of 1 January 2026: निविदा', 'half past midnight in India')
  assert.match(p.text, /EMD Rs 2,00,000/)
  assert.match(p.notes.join('\n'), /The page itself did not open: [^]*It is a copy of 1 January 2026, kept by copies\.example\. Say "copy of 1 January 2026"/)
  assert.deepEqual(p.links.map((l) => l.address), ['https://www.town.example/form.pdf'], 'its links lead to the real site')
  assert.equal(copyDay(p.title), '1 January 2026')
  assert.equal(copyDay('Copy of the plan: x'), null)
})

test('a page that opens is never replaced by a copy, and without the setting there are none', async () => {
  const w = web({ page: { body: '<title>Now</title><p>Open today</p>' } })
  assert.equal((await w.open()).title, 'Now')
  assert.deepEqual(w.asked, [PAGE])
  const live = pageOpener({ fetcher: async (a) => ({ url: a, status: 403, headers: {}, body: Buffer.from('') }), usable: () => true })
  assert.equal(withCopies(live, null), live)
})

test('behind a sign-in, gone, or an address with a key in it: no copy is even asked for', async () => {
  for (const [page, why] of [[{ status: 401 }, 'page-refused-us'], [{ status: 404 }, 'page-not-there'], [{ status: 410 }, 'page-not-there'], [new OutboundError('inside-address', 'x'), 'inside-address']] as Array<[Reply, string]>) {
    const w = web({ page })
    assert.equal(await w.refused(), why)
    assert.deepEqual(w.asked, [PAGE])
  }
  for (const more of ['?token=abc', '?a=1&access_token=x', '?X-Amz-Signature=1', '?key=1', '#session=1']) {
    const a = `https://www.town.example/x${more}`
    const w = web({ more: { [a]: { status: 403 } } })
    assert.equal(await w.refused(a), 'page-refused-us')
    assert.ok(!w.asked.some((x) => x.startsWith(BASE)), more)
  }
})

test('what the site forbids to programs or to be copied stays out, in all the ways it can say so', async () => {
  const no = 'page-refused-us'
  for (const robots of [{ body: 'User-agent: *\nDisallow: /' }, { body: 'User-agent: ia_archiver\nDisallow: /' }, { body: 'User-agent: archive.org_bot\nDisallow: /tender' }, { status: 403 }, { status: 401 }] as Reply[]) {
    const w = web({ robots })
    assert.equal(await w.refused(), no)
    assert.ok(!w.asked.includes(`${BASE}/web/2id_/${PAGE}`), JSON.stringify(robots))
  }
  const url = `${BASE}/web/20260101000000id_/${PAGE}`
  for (const copy of [{ url, headers: { 'x-robots-tag': 'noarchive' }, body: WORDS }, { url, headers: { 'x-archive-orig-x-robots-tag': 'googlebot: noindex, NOARCHIVE' }, body: WORDS }, { url, body: `<meta content="noarchive" name="robots">${WORDS}` }, { url, body: `<META NAME=robots CONTENT='none'>${WORDS}` }] as Reply[]) assert.equal(await web({ copy }).refused(), no, JSON.stringify(copy))
  assert.match(await web({ copy: { url, body: `<meta name="robots" content="index"><p>We have none in stock.</p>${WORDS}` } }).refused(), /^opened/)
})

test('a site that is down: the rules it had last count; rules nobody knows are a no', async () => {
  const down = new OutboundError('connection-failed', 'x')
  const kept = `${BASE}/web/2id_/https://www.town.example/robots.txt`
  const from = `${BASE}/web/20260101000000id_/https://www.town.example/robots.txt`
  const site = (rules: Reply) => web({ page: down, robots: down, more: { [kept]: rules } })
  assert.match(await site({ url: from, body: 'User-agent: *\nDisallow: /admin' }).refused(), /^opened: Copy of/)
  for (const rules of [{ url: from, body: 'User-agent: *\nDisallow: /' }, { status: 404 }, { url: `${BASE}/web/20260101000000id_/https://other.example/robots.txt`, body: '' }, down] as Reply[]) assert.equal(await site(rules).refused(), 'page-not-reached')
})

test('a copy of another page or site is not taken, and nothing the coworker may not open', async () => {
  for (const url of [`${BASE}/web/20260101000000id_/https://other.example/tender`, `${BASE}/wrong/2026`, 'https://elsewhere.example/web/20260101000000id_/https://www.town.example/x', `${BASE}/web/20261399000000id_/x`]) assert.equal(await web({ copy: { url, body: WORDS } }).refused(), 'page-refused-us', url)
  assert.equal(await web({ copy: { url: `${BASE}/web/20260101000000id_/https://town.example/inside`, body: WORDS }, usable: (a) => !a.startsWith('https://town.example/inside') }).refused(), 'page-refused-us')
  for (const copy of [{ status: 404 }, { status: 500 }, new OutboundError('timeout', 'x'), { url: `${BASE}/web/20260101000000id_/${PAGE}`, body: '' }, { url: `${BASE}/web/20260101000000id_/${PAGE}`, body: '<title>Log in</title><p>Please log in to go on. Password:</p>' }] as Reply[]) assert.equal(await web({ copy }).refused(), 'page-refused-us')
})

test('the address of a copy says when and of what', () => {
  const r = (a: string) => { const x = readCopyAddress(BASE, a); return x && [x.at.toISOString(), x.of] }
  assert.deepEqual(r(`${BASE}/web/20281231235959/http://a.example/x?y=1`), ['2028-12-31T23:59:59.000Z', 'http://a.example/x?y=1'])
  assert.deepEqual(r(`${BASE}/web/20260228000000id_/https:/a.example/`), ['2026-02-28T00:00:00.000Z', 'https://a.example/'])
  assert.equal(r(`${BASE}/web/2026/https://a.example/`), null)
})

test('the site is asked for its rules once an hour, not for every page', async () => {
  let now = 0
  const w = web({ now: () => now })
  await w.open(); await w.open()
  const rules = () => w.asked.filter((a) => a.endsWith('robots.txt')).length
  assert.equal(rules(), 1)
  now = 61 * 60_000; await w.open()
  assert.equal(rules(), 2)
})

test('rules for another program than ours', () => {
  const text = 'User-agent: ia_archiver\nDisallow: /a\n\nUser-agent: *\nDisallow: /b'
  assert.deepEqual([mayRead(readRules(text, 'ia_archiver'), 'https://x.example/a'), mayRead(readRules(text), 'https://x.example/a'), mayRead(readRules(text), 'https://x.example/b')], [false, true, false])
})

const HIT = [{ title: 'One', address: 'https://one.example/', about: '', date: null }]
test('the second search service is asked when the first does not work, and the first is left alone for two minutes', async () => {
  let now = 0
  const asked: string[] = []
  let [firstWorks, secondWorks] = [false, true]
  const service = (name: string, works: () => boolean): SearchService => async () => { asked.push(name); if (!works()) throw new NotDoneError('search-not-working'); return name === 'one' ? HIT : [] } 
  const failed: number[] = []
  const s = searchInTurn([service('one', () => firstWorks), service('two', () => secondWorks)], { now: () => now, onFail: (n) => failed.push(n) })
  const go = () => s('सीमेंट rate', 'web', signal)
  assert.deepEqual([await go(), asked, failed], [[], ['one', 'two'], [1]], 'nothing found is an answer')
  await go()
  assert.deepEqual(asked, ['one', 'two', 'two'])
  now = 3 * 60_000; firstWorks = true
  assert.deepEqual(await go(), HIT)
  firstWorks = secondWorks = false
  await assert.rejects(go(), /search-not-working/)
  secondWorks = true; asked.length = 0
  assert.deepEqual(await go(), [])
  await assert.rejects(searchInTurn([])('x', 'web', signal), /search-not-set-up/)
})

test('stopped by the person: the second service is not asked any more', async () => {
  const stop = new AbortController()
  let two = 0
  const s = searchInTurn([async () => { stop.abort(); throw new Error('stopped') }, async () => { two += 1; return [] }])
  await assert.rejects(s('x', 'web', stop.signal), /stopped/)
  assert.equal(two, 0)
})

test('nothing found because no engine answered is "not working", so the second service gets its turn', async () => {
  const from = (body: object): SearchService => searxng('https://search.example', async (a) => ({ url: a, status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)) }))
  await assert.rejects(from({ results: [], unresponsive_engines: [['a', 'timeout']] })('x', 'web', signal), /search-not-working/)
  assert.deepEqual(await from({ results: [], unresponsive_engines: [] })('x', 'web', signal), [])
  assert.equal((await from({ results: [{ url: 'https://one.example/', title: 'One' }], unresponsive_engines: [['a', 'timeout']] })('x', 'web', signal)).length, 1)
})

test('news is what the web search found in the last month: the news lists of the free engines are mostly empty', async () => {
  const asked: URLSearchParams[] = []
  const s = searxng('https://search.example', async (a) => { asked.push(new URL(a).searchParams); return { url: a, status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"results":[]}') } })
  for (const kind of ['news', 'web', 'images'] as const) await s('master plan', kind, signal)
  assert.deepEqual(asked.map((p) => [p.get('categories'), p.get('time_range')]), [['general', 'month'], ['general', null], ['images', null]])
})
