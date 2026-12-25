// The way to Microsoft through the real way out (outboundFetch) and a real server on this machine, because a pretended
// fetcher can be kinder than the real one: redirects, empty bodies, pieces, lengths and time limits are real here.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'

import { Graph } from '../../../lib/coworkers/graph'
import { outboundFetch, OutboundError, type OutboundRequest } from '../../../lib/coworkers/outbound'
import { NotDoneError } from '../../../lib/coworkers/tools'

interface Hit { host: string; method: string; path: string; headers: http.IncomingHttpHeaders; body: Buffer }
type Say = { status: number; headers?: Record<string, string>; body?: string | Buffer } | 'hang up'
const hits: Hit[] = []
let say: (h: Hit) => Say = () => ({ status: 404 })
let port = 0
const server = http.createServer((q, r) => {
  const parts: Buffer[] = []
  q.on('data', (c: Buffer) => parts.push(c))
  q.on('end', () => {
    const h: Hit = { host: String(q.headers['x-for']), method: q.method!, path: q.url!, headers: q.headers, body: Buffer.concat(parts) }
    hits.push(h)
    const a = say(h)
    if (a === 'hang up') { q.socket.destroy(); return }
    r.writeHead(a.status, a.headers).end(a.body)
  })
})
/** Everything as it is, only the last step leads to this machine instead of the internet. */
const here = (address: string, req: OutboundRequest = {}): ReturnType<typeof outboundFetch> => {
  const u = new URL(address)
  if (u.protocol !== 'https:' || req.httpsOnly !== true) throw new OutboundError('not-secure')
  return outboundFetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`, { ...req, httpsOnly: false, headers: { ...req.headers, 'x-for': u.host } }, { allowAddress: () => true })
}
const waited: number[] = []
const graph = new Graph({ fetcher: here, keys: { key: async () => ({ token: 'the-key', account: null }), use: async () => ({ parts: ['files'], since: null, account: null }) }, sleep: async (ms) => { waited.push(ms) } })
const who = { orgId: 'firm-a', userId: 'asha' }
const FILE = '/drives/d/items/i/content'
const no = (why: string) => (e: Error): boolean => { assert.deepEqual([e instanceof NotDoneError, e.message], [true, why]); return true }

before(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port })
after(() => { server.close() })
beforeEach(() => { hits.length = 0; waited.length = 0 })

test('a file comes through the redirect Graph answers with, and the key does not go along', async () => {
  say = (h) => (h.host === 'graph.microsoft.com' ? { status: 302, headers: { location: 'https://studio.sharepoint.com/download?tempauth=x' } } : { status: 200, body: 'level +3.20' })
  assert.equal((await graph.bytes(who, 'files', FILE, 1000)).toString(), 'level +3.20')
  assert.deepEqual(hits.map((h) => [h.host, h.path, h.headers.authorization]), [['graph.microsoft.com', `/v1.0${FILE}`, 'Bearer the-key'], ['studio.sharepoint.com', '/download?tempauth=x', undefined]])
})

test('a redirect to anywhere else is not followed, not even a second one from Microsoft', async () => {
  for (const to of ['https://evil.example/x', 'http://studio.sharepoint.com/x', 'https://studio.sharepoint.com.evil.example/x', 'https://a:b@studio.sharepoint.com/x']) {
    hits.length = 0
    say = () => ({ status: 302, headers: { location: to } })
    await assert.rejects(graph.bytes(who, 'files', FILE, 1000), no('microsoft-odd-address'))
    assert.equal(hits.length, 1, to)
  }
  hits.length = 0
  say = (h) => ({ status: 302, headers: { location: h.host === 'graph.microsoft.com' ? 'https://studio.sharepoint.com/a' : 'https://evil.example/b' } })
  await assert.rejects(graph.bytes(who, 'files', FILE, 1000), no('microsoft-said-no'))
  assert.deepEqual(hits.map((h) => h.host), ['graph.microsoft.com', 'studio.sharepoint.com'])
  // A plain question or a change is never carried on to another address either.
  hits.length = 0
  await assert.rejects(graph.ask(who, 'mail', { method: 'POST', path: '/me/messages/x/send' }), no('microsoft-said-no'))
  assert.equal(hits.length, 1)
})

test('a file that is too big, and a line that breaks, while it is read', async () => {
  say = (h) => (h.host === 'graph.microsoft.com' ? { status: 302, headers: { location: 'https://studio.sharepoint.com/a' } } : { status: 200, body: Buffer.alloc(2000) })
  await assert.rejects(graph.bytes(who, 'files', FILE, 1000), no('too-big'))
  say = () => 'hang up'
  await assert.rejects(graph.bytes(who, 'files', FILE, 1000), no('microsoft-not-answering'))
})

test('a change without content says so, and an empty answer is an answer', async () => {
  say = () => ({ status: 202 })
  assert.equal((await graph.ask(who, 'mail', { method: 'POST', path: '/me/messages/x/send' })).status, 202)
  assert.deepEqual([hits[0]!.headers['content-length'], hits[0]!.headers['transfer-encoding'], hits[0]!.body.length], ['0', undefined, 0])
  say = () => ({ status: 204 })
  assert.deepEqual((await graph.ask(who, 'mail', { method: 'DELETE', path: '/me/messages/x' })).body, {})
  say = () => 'hang up'
  await assert.rejects(graph.ask(who, 'mail', { method: 'POST', path: '/me/messages/x/send' }), (e: Error) => !(e instanceof NotDoneError))
})

test('it waits as long as "Retry-After" says', async () => {
  let n = 0
  say = () => (n++ === 0 ? { status: 429, headers: { 'Retry-After': '3' } } : { status: 200, body: '{"id":"x"}' })
  assert.equal((await graph.ask(who, 'files', { path: '/me/drive' })).body.id, 'x')
  assert.deepEqual(waited, [3000])
})

test('a big file goes in pieces: 202 for each, and the last one brings the file', async () => {
  const content = Buffer.alloc(10 * 320 * 1024 + 5, 7)
  say = (h) => (String(h.headers['content-range']).startsWith('bytes 0-') ? { status: 202, body: '{"nextExpectedRanges":["3276800-"]}' } : { status: 201, body: '{"id":"new"}' })
  assert.deepEqual(await graph.put(who, 'https://studio.sharepoint.com/up?x=1', content, 'file'), { id: 'new' })
  assert.deepEqual(hits.map((h) => [h.headers['content-range'], h.headers['content-length'], h.body.length, h.headers.authorization]), [['bytes 0-3276799/3276805', '3276800', 3276800, undefined], ['bytes 3276800-3276804/3276805', '5', 5, undefined]])
  // The last answer of Outlook has no body at all.
  say = () => ({ status: 201, headers: { location: 'https://outlook.office.com/x' } })
  assert.deepEqual(await graph.put(who, 'https://outlook.office.com/up', Buffer.from('x'), 'mail'), {})
})
