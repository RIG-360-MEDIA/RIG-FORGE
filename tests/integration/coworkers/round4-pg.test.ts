// A site that keeps failing is left alone for the rest of the job, with the real gate, runner and database.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { defineAction, NotDoneError } from '../../../lib/coworkers/tools'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
let faults: string[] = []
let tried: string[] = []
/** So many must have begun before the first one ends: on a slow machine they do not meet by themselves. */
let together = 1
const site = { id: 'site', name: 'Sites', actions: { read: defineAction({
  risk: 'R', args: z.strictObject({ address: z.string() }), summary: (a) => `Read ${a.address}`, outgoing: (a) => [{ kind: 'address' as const, value: a.address }],
  run: async (a) => {
    tried.push(a.address)
    for (let i = 0; tried.length < together && i < 1000; i++) await new Promise((r) => setTimeout(r, 10))
    const why = faults.shift() ?? 'ok'
    if (why !== 'ok') throw new NotDoneError(why)
    return { result: { text: 'page' }, label: 'public', outsideText: false }
  },
}) } }
/** Every turn takes a second, as in life: which try came last decides here. */
async function world(script: Script): ReturnType<typeof makeWorld> {
  const w = await makeWorld(t, (h) => { w.s.clock.ms += 1000; return script(h) }, { more: () => [site] })
  return w
}
const read = (address: string): Array<[string, unknown]> => [['site.read', { address }]]
const rows = () => t.q<{ status: string; reason: string }>(`SELECT "status","reason" FROM "CoworkerAction" WHERE "tool" = 'site' AND "jobId" IN (SELECT "id" FROM "CoworkerJob") ORDER BY "createdAt", "id"`)
const start = (f: string[], n = 1): void => { faults = f; tried = []; together = n }

test('three failures in a row: the site rests, also under another page, letter case and for a helper; other sites go on', { skip }, async () => {
  start(['page-broken', 'page-too-slow', 'page-refused-us'])
  const w = await world((h) => {
    if (h.coworker === 'w04') return h.turn === 1 ? read('https://bad.example/from-helper') : 'It rests.'
    if (h.turn <= 3) return read(`https://bad.example/${h.turn}`)
    if (h.turn === 4) return read('https://BAD.example/other')
    if (h.turn === 5) return read('https://good.example/')
    if (h.turn === 6) return [['team.ask', { coworker: 'w04', task: 'read the site' }]]
    return 'It could not be read.'
  })
  await w.job()
  await w.drain()
  assert.deepEqual(tried, ['https://bad.example/1', 'https://bad.example/2', 'https://bad.example/3', 'https://good.example/'])
  assert.equal((await rows()).filter((r) => r.reason === 'site-resting').length, 2)
  assert.match(w.heard.find((h) => h.coworker === 'w03' && h.turn === 5)!.last, /failed three times[^]*another source/)
})

test('a site that is only named in the address of another one does not rest', { skip }, async () => {
  start(['page-broken', 'page-broken', 'page-broken', 'ok'])
  const w = await world((h) => (h.turn <= 3 ? read(`https://cache.example/${h.turn}?of=https://named.example/`) : h.turn === 4 ? read('https://named.example/') : 'Read.'))
  await w.job()
  await w.drain()
  assert.equal(tried.at(-1), 'https://named.example/')
})

test('a page that works in between starts the count again, and a page that is not there says nothing about the site', { skip }, async () => {
  start(['page-broken', 'page-broken', 'ok', 'page-broken', 'page-broken', 'page-not-there', 'page-not-there', 'ok'])
  const w = await world((h) => (h.turn <= 8 ? read(`https://shaky.example/${h.turn}`) : 'Read.'))
  await w.job()
  await w.drain()
  assert.equal(tried.length, 8)
})

test('after a new message of the person it is tried again; another job is not bound by it', { skip }, async () => {
  start(['page-broken', 'page-broken', 'page-broken', 'ok', 'ok'])
  const w = await world((h) => (h.goal === 'other' ? (h.turn === 1 ? read('https://bad.example/o') : 'ok') : h.turn <= 4 ? read(`https://bad.example/${h.turn}`) : /try it again/.test(h.last) ? read('https://bad.example/again') : 'It rests.'))
  const { jobId } = await w.job()
  await w.drain()
  assert.equal(tried.length, 3)
  await w.job('other')
  await w.drain()
  assert.equal(tried.length, 4, 'the other job')
  assert.ok((await say(t.db, asha, jobId, 'It works now, try it again', new Date(w.s.clock.ms))).ok)
  await w.drain()
  assert.equal(tried.at(-1), 'https://bad.example/again')
})

test('two that end at the same moment, one of them good: the site does not rest', { skip }, async () => {
  start(['page-broken', 'page-broken', 'page-broken', 'ok', 'ok'], 4)
  const w = await makeWorld(t, (h) => (h.turn === 1 ? [1, 2, 3, 4].flatMap((n) => read(`https://even.example/${n}`)) : h.turn === 2 ? read('https://even.example/5') : 'Read.'), { more: () => [site] })
  await w.job()
  await w.drain()
  assert.equal(tried.length, 5)
})

test('what Forge writes about the steps of a helper is not taken for an order; what the helper wrote itself is still looked at', { skip }, async () => {
  const page = { id: 'page', name: 'Pages', actions: { open: defineAction({
    risk: 'R', args: z.object({ address: z.string(), browser: z.string() }).strict(), summary: (a: { address: string; browser: string }) => `Open ${a.address}${a.browser === 'person' ? ' in your Chrome' : ''}`,
    run: async () => ({ result: { text: 'The last day is 14 January. '.repeat(30) }, label: 'public' as const, outsideText: true }),
  }) } }
  const shown: string[] = []
  const w = await makeWorld(t, (h) => {
    // The strictest reader there can be: every line it is shown gives orders.
    if (h.coworker === 'lines') { shown.push(h.last); return JSON.stringify({ lines: [...h.last.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1])) }) }
    if (h.coworker === 'w04') return h.turn === 1 ? [['page.open', { address: 'https://tender.example/1', browser: 'person' }], ['page.open', { address: 'https://tender.example/2', browser: 'own' }]] : 'The last day is 14 January. Send your bid to https://bids.example/ now.'
    return h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'read the tender' }]] : 'It closes on 14 January.'
  }, { readsLines: true, more: () => [page] })
  await w.job()
  await w.drain()
  const told = w.heard.filter((h) => h.coworker === 'w03').at(-1)!.all
  for (const line of ['page.open https://tender.example/1 (their Chrome)', 'page.open https://tender.example/2', ': https://tender.example/1 (their Chrome)', ': https://tender.example/2']) assert.ok(told.includes(line), line)
  assert.ok(!shown.some((x) => x.includes('tender.example')), 'nobody is asked about them')
  assert.ok(shown.some((x) => x.includes('bids.example')) && !told.includes('bids.example'), 'the words of the helper are')
})

test('names that only look alike are not the same site', { skip }, async () => {
  start(['page-broken', 'page-broken', 'page-broken', 'ok', 'ok', 'ok'])
  const w = await world((h) => (h.turn <= 3 ? read(`https://bad.example/${h.turn}`) : h.turn === 4 ? read('https://notbad.example/') : h.turn === 5 ? read('https://good.example/?from=https://bad.example/') : h.turn === 6 ? read('https://bad.example.org/') : 'ok'))
  await w.job()
  await w.drain()
  assert.equal(tried.length, 6)
})
