// The waiting line for our model machine, and the safe fetcher (no inside addresses, by any trick).
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'

import { isPublicAddress, outboundFetch, OutboundError, type OutboundDeps } from '../../../lib/coworkers/outbound'
import { FairQueue, QueueFullError, type QueueSeat } from '../../../lib/coworkers/queue'

const never = new AbortController().signal
const tick = () => new Promise((r) => setImmediate(r))

/** Fills the only place, queues everyone, then lets them through one by one. */
async function order(seats: Array<[string, QueueSeat]>): Promise<string[]> {
  const q = new FairQueue(1)
  const out: string[] = []
  let open = (): void => {}
  const first = q.run({ kind: 'coworker', orgId: 'first', userId: 'x' }, never, () => new Promise<void>((r) => (open = r)))
  const all = seats.map(([name, seat]) => q.run(seat, never, async () => { out.push(name); await tick() }))
  await tick()
  open()
  await Promise.all([first, ...all])
  assert.deepEqual(q.size, { running: 0, waiting: 0 })
  return out
}
const seat = (orgId: string, userId = 'u', kind: QueueSeat['kind'] = 'coworker'): QueueSeat => ({ orgId, userId, kind })

test('queue: bylaw answers first, then firms take turns, then people inside a firm', async () => {
  assert.deepEqual(await order([['a1', seat('a')], ['a2', seat('a')], ['a3', seat('a')], ['b1', seat('b')], ['law', seat('c', 'u', 'bylaw')]]), ['law', 'a1', 'b1', 'a2', 'a3'])
  assert.deepEqual(await order([['a1', seat('a', 'asha')], ['a2', seat('a', 'asha')], ['a3', seat('a', 'asha')], ['r1', seat('a', 'ravi')]]), ['a1', 'r1', 'a2', 'a3'])
})

test('queue: never more running than places; a failure or a person leaving frees the place', async () => {
  const q = new FairQueue(2)
  let now = 0
  let most = 0
  const jobs = Array.from({ length: 200 }, (_, i) =>
    q.run(seat(`f${i % 7}`, `u${i % 3}`), never, async () => {
      most = Math.max(most, ++now)
      await tick()
      now -= 1
      if (i % 5 === 0) throw new Error('model broke')
    }),
  )
  const done = await Promise.allSettled(jobs)
  assert.equal(most, 2)
  assert.equal(done.filter((d) => d.status === 'rejected').length, 40)
  const leave = new AbortController()
  let open = (): void => {}
  const holder = q.run(seat('a'), never, () => new Promise<void>((r) => (open = r)))
  const holder2 = q.run(seat('a'), never, async () => { await holder })
  let ran = false
  const quitter = q.run(seat('b'), leave.signal, async () => { ran = true })
  leave.abort(new Error('stopped'))
  await assert.rejects(quitter, /stopped/)
  await assert.rejects(q.run(seat('b'), leave.signal, async () => {}), /stopped/)
  await tick()
  open()
  await holder2
  assert.equal(ran, false)
  assert.deepEqual(q.size, { running: 0, waiting: 0 })
})

test('queue: a full line refuses instead of growing for ever', async () => {
  const q = new FairQueue(1, 3)
  let open = (): void => {}
  const holder = q.run(seat('a'), never, () => new Promise<void>((r) => (open = r)))
  const waiting = [1, 2, 3].map(() => q.run(seat('a'), never, async () => {}))
  await assert.rejects(q.run(seat('a'), never, async () => {}), QueueFullError)
  await tick()
  open()
  await Promise.all([holder, ...waiting])
})

test('fetcher: every way of writing an inside address is refused, and nothing connects', async () => {
  const inside = [
    '127.0.0.1', '127.9.9.9', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.101.102.103', '0.0.0.0', '255.255.255.255',
    '224.0.0.1', '198.18.0.1', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:5', '64:ff9b::7f00:1', 'fe80::1', 'fd00::1', 'fc00::1', 'ff02::1', '2002:7f00:1::', '2001:db8::1', '2001:0:1::1', 'fe80::1%eth0', 'nonsense', '',
  ]
  for (const ip of inside) assert.equal(isPublicAddress(ip), false, ip)
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e']) assert.equal(isPublicAddress(ip), true, ip)
  let hits = 0
  const server = http.createServer((_q, s) => { hits += 1; s.end('secret') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  const urls = ['127.0.0.1', 'localhost', '2130706433', '0x7f000001', '0177.0.0.1', '127.1', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '127.0.0.1.', '⑫7.0.0.1']
  for (const h of urls) await assert.rejects(outboundFetch(`http://${h}:${port}/`), OutboundError, h)
  for (const u of ['file:///c:/windows/win.ini', 'ftp://a.example/', 'javascript:1', 'data:text/html,x', 'http://user:pw@a.example/', 'not a url', '']) await assert.rejects(outboundFetch(u), /bad-address/, u)
  // A name that gives one good and one inside address.
  await assert.rejects(outboundFetch(`http://mixed.example:${port}/`, {}, { resolve: async () => ['8.8.8.8', '127.0.0.1'] }), /inside-address/)
  await assert.rejects(outboundFetch('http://none.example/', {}, { resolve: async () => [] }), /not-found/)
  assert.equal(hits, 0)
  server.close()
})

test('fetcher: goes only to the address that was checked, and checks every redirect again', async () => {
  const seen: Array<{ host?: string; url?: string; auth?: string; method?: string; body: string }> = []
  let to = ''
  const server = http.createServer((q, s) => {
    let body = ''
    q.on('data', (c) => (body += c))
    q.on('end', () => {
      seen.push({ host: q.headers.host, url: q.url, auth: q.headers.authorization, method: q.method, body })
      if (q.url === '/go') s.writeHead(302, { location: to }).end()
      else if (q.url === '/keep') s.writeHead(307, { location: '/kept' }).end()
      else if (q.url === '/loop') s.writeHead(302, { location: '/loop' }).end()
      else if (q.url === '/big') s.end(Buffer.alloc(200_000))
      else if (q.url === '/hang') s.write('...')
      else s.end('ok')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  let lookups = 0
  // "good" and "other" stand for public sites. The second look-up of "flip" turns to an inside address.
  const deps: OutboundDeps = {
    resolve: async (h) => { lookups += 1; return h === 'inside.example' || (h === 'flip.example' && lookups > 1) ? ['10.0.0.1'] : ['127.0.0.1'] },
    allowAddress: (ip) => ip === '127.0.0.1',
  }
  const at = (h: string, p: string) => `http://${h}.example:${port}${p}`
  assert.equal((await outboundFetch(at('flip', '/'), {}, deps)).body.toString(), 'ok')
  assert.equal(lookups, 1, 'looked up once, so it cannot change its mind before connecting')
  to = at('inside', '/')
  await assert.rejects(outboundFetch(at('good', '/go'), {}, deps), /inside-address/)
  to = 'file:///etc/passwd'
  await assert.rejects(outboundFetch(at('good', '/go'), {}, deps), /bad-address/)
  seen.length = 0
  to = at('other', '/x')
  await outboundFetch(at('good', '/go'), { method: 'POST', body: 'private', headers: { authorization: 'Bearer k' } }, deps)
  assert.deepEqual(seen[1], { host: `other.example:${port}`, url: '/x', auth: undefined, method: 'GET', body: '' }, 'key and content stay with the first site')
  seen.length = 0
  await outboundFetch(at('good', '/keep'), { method: 'POST', body: 'b', headers: { authorization: 'Bearer k' } }, deps)
  assert.deepEqual([seen[1]!.method, seen[1]!.body, seen[1]!.auth], ['POST', 'b', 'Bearer k'])
  await assert.rejects(outboundFetch(at('good', '/loop'), {}, deps), /too-many-redirects/)
  await assert.rejects(outboundFetch(at('good', '/big'), { maxBytes: 100_000 }, deps), /too-large/)
  await assert.rejects(outboundFetch(at('good', '/hang'), { timeoutMs: 150 }, deps), /timeout/)
  await assert.rejects(outboundFetch(at('good', '/'), { httpsOnly: true }, deps), /not-secure/)
  await assert.rejects(outboundFetch('http://slow.example/', { timeoutMs: 100 }, { resolve: () => new Promise(() => {}) }), /timeout/)
  server.closeAllConnections()
  server.close()
})
