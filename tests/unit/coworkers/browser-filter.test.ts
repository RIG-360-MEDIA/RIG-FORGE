// The filter in front of a coworker's own browser: nothing inside the office network is ever reached, however it is asked.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { startFilter, type Filter, type FilterDeps, type FilterLimits } from '../../../coworkers/browser/filter'
import { isPublicAddress } from '../../../lib/coworkers/outbound'

/** The one address on this machine that stands in for the internet. Every other one here is "inside". */
const OUTSIDE = '127.0.0.9'
const LIMITS: FilterLimits = { connections: 20, bytes: 5_000_000, idleMs: 3_000 }
const NAMES: Record<string, string[]> = { 'site.test': [OUTSIDE], 'inside.test': ['127.0.0.1'], 'mixed.test': [OUTSIDE, '10.0.0.5'], 'forge.test': [OUTSIDE], 'app.forge.test': [OUTSIDE], 'router.test': ['192.168.1.1'], 'cloud.test': ['169.254.169.254'], 'none.test': [] }
let flips = 0
const deps: FilterDeps = {
  resolve: async (h) => { if (h === 'flip.test') return flips++ === 0 ? [OUTSIDE] : ['127.0.0.1']; const a = NAMES[h]; if (!a) throw new Error('no such name'); return a },
  allowAddress: (ip) => ip === OUTSIDE || isPublicAddress(ip),
}
let outside: http.Server
let inside: http.Server
let port = 0
let insideHits = 0
const seen: Array<{ url: string; host: string | undefined; headers: http.IncomingHttpHeaders }> = []

before(async () => {
  outside = http.createServer((req, res) => {
    seen.push({ url: req.url ?? '', host: req.headers.host, headers: req.headers })
    if (req.url === '/big') return void res.end(Buffer.alloc(8_000_000))
    if (req.url === '/hop') return void res.writeHead(302, { location: `http://127.0.0.1:${port}/` }).end()
    if (req.url === '/slow') return
    res.setHeader('set-cookie', ['a=1', 'b=2'])
    res.end('outside')
  })
  await new Promise<void>((r) => outside.listen(0, OUTSIDE, r))
  port = (outside.address() as AddressInfo).port
  // The same port on the inside, so only the address can tell them apart.
  inside = http.createServer((_req, res) => { insideHits++; res.end('INSIDE') })
  inside.on('connection', () => { insideHits++ })
  await new Promise<void>((r) => inside.listen(port, '127.0.0.1', r))
})
after(() => { for (const s of [outside, inside]) { s.closeAllConnections(); s.close() } })

const withFilter = async (fn: (f: Filter) => Promise<void>, limits: Partial<FilterLimits> = {}, d: FilterDeps = deps): Promise<void> => {
  const f = await startFilter({ forgeHosts: ['forge.test'], limits: { ...LIMITS, ...limits } }, d)
  try { await fn(f) } finally { await f.close() }
}
const get = (f: Filter, url: string, method = 'GET') => new Promise<{ status: number; why: string; body: string; cookies: number }>((ok, no) => {
  const r = http.request({ host: '127.0.0.1', port: f.port, path: url, method, agent: false }, (res) => { let s = ''; res.on('data', (d) => (s += d)); res.on('end', () => ok({ status: res.statusCode ?? 0, why: String(res.headers['x-forge-filter'] ?? ''), body: s, cookies: res.headers['set-cookie']?.length ?? 0 })); res.on('error', no) })
  r.on('error', no); r.end()
})
/** Asks for a tunnel and, when it opens, sends one request through it. */
const tunnel = (f: Filter, target: string) => new Promise<string>((ok) => {
  const s = net.connect(f.port, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`))
  let got = ''
  s.on('data', (d) => { const first = got === ''; got += d; if (first && got.startsWith('HTTP/1.1 200')) s.write('GET /tunnel HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n') })
  s.on('close', () => ok(got)); s.on('error', () => ok(got))
  setTimeout(() => s.destroy(), 2_000).unref()
})

test('an ordinary site is reached, under its own name, and nothing about the filter is passed on', async () => {
  await withFilter(async (f) => {
    seen.length = 0
    const r = await get(f, `http://site.test:${port}/page?q=1`)
    assert.deepEqual([r.status, r.body, r.cookies], [200, 'outside', 2])
    assert.deepEqual([seen[0]!.url, seen[0]!.host], ['/page?q=1', `site.test:${port}`])
    assert.equal(Object.keys(seen[0]!.headers).some((h) => /proxy|forward|via/i.test(h)), false)
    assert.match(await tunnel(f, `site.test:${port}`), /200 Connection Established[^]*outside/)
    assert.deepEqual(f.refused, [])
  })
})

const INSIDE = ['127.0.0.1', 'localhost', '127.1', '2130706433', '0x7f.0.0.1', '0177.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '0.0.0.0', '[::]', '10.0.0.5', '172.16.3.4', '192.168.1.1', '169.254.169.254', '100.64.0.1', '[fd00::1]', '[fe80::1]', '[64:ff9b::7f00:1]', '[2002:7f00:1::]', 'inside.test', 'mixed.test', 'router.test', 'cloud.test', 'inside.test.', 'INSIDE.TEST', '①②⑦.0.0.1']
test('no way of writing an inside address gets through, for pages and for tunnels', async () => {
  const names: FilterDeps = { ...deps, resolve: async (h) => (h === 'localhost' ? ['127.0.0.1', '::1'] : deps.resolve!(h)) }
  await withFilter(async (f) => {
    insideHits = 0
    for (const h of INSIDE) {
      const r = await get(f, `http://${encodeURI(h)}:${port}/`)
      assert.equal(r.status, 403, h)
      assert.notEqual(r.body, 'INSIDE', h)
      assert.match(await tunnel(f, `${encodeURI(h)}:${port}`), /^HTTP\/1\.1 403/, h)
    }
    assert.equal(insideHits, 0)
    assert.ok(f.refused.length >= INSIDE.length)
  }, {}, names)
})

test('a redirect to the inside is only an answer: following it is refused', async () => {
  await withFilter(async (f) => {
    insideHits = 0
    assert.equal((await get(f, `http://site.test:${port}/hop`)).status, 302)
    assert.equal((await get(f, `http://127.0.0.1:${port}/`)).why, 'inside-address')
    assert.equal(insideHits, 0)
  })
})

test('a name that changes between two look-ups is checked each time, and the connection goes to the checked address', async () => {
  await withFilter(async (f) => {
    flips = 0; insideHits = 0
    assert.equal((await get(f, `http://flip.test:${port}/`)).body, 'outside')
    assert.equal(flips, 1, 'looked up once for one connection')
    assert.equal((await get(f, `http://flip.test:${port}/`)).why, 'inside-address')
    assert.match(await tunnel(f, `flip.test:${port}`), /403/)
    assert.equal(insideHits, 0)
  })
})

test('Forge itself, unknown names, mail ports and odd requests are refused', async () => {
  await withFilter(async (f) => {
    assert.equal((await get(f, `http://forge.test:${port}/`)).why, 'forge-address')
    assert.equal((await get(f, `http://app.forge.test:${port}/`)).why, 'forge-address')
    assert.equal((await get(f, `http://nobody.test:${port}/`)).why, 'not-found')
    assert.equal((await get(f, `http://none.test:${port}/`)).why, 'not-found')
    for (const p of [22, 25, 445, 587, 0]) assert.equal((await get(f, `http://site.test:${p}/`)).why, 'port-not-allowed', String(p))
    assert.equal((await get(f, `ftp://site.test:${port}/`)).why, 'bad-address')
    assert.equal((await get(f, '/not-a-full-address')).why, 'bad-address')
    assert.equal((await get(f, `http://me:pw@site.test:${port}/`)).why, 'bad-address')
    for (const t of ['site.test', 'site.test:99999', `a@site.test:${port}`, `site.test:${port}/x`]) assert.match(await tunnel(f, t), /^HTTP\/1\.1 403|^HTTP\/1\.1 400|^$/, t)
  })
})

test('limits: too much data, too many connections, and a site that never answers', async () => {
  await withFilter(async (f) => {
    await assert.rejects(get(f, `http://site.test:${port}/big`))
    assert.equal((await get(f, `http://site.test:${port}/`)).why, 'too-much-data')
  })
  await withFilter(async (f) => {
    const slow = [1, 2].map(() => get(f, `http://site.test:${port}/slow`).catch(() => null))
    await new Promise((r) => setTimeout(r, 200))
    assert.equal((await get(f, `http://site.test:${port}/`)).why, 'too-many-connections')
    await Promise.all(slow)
    assert.equal((await get(f, `http://site.test:${port}/`)).body, 'outside', 'room again once the slow ones were given up')
  }, { connections: 2, idleMs: 800 })
})
