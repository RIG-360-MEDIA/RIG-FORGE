// T04: the coworker's own browser. Real Chromium behind the real filter; the "inside" counts every connection made to it.
//   node --import tsx --test tests/coworkers-lab/browser-walls.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { chromium } from '@playwright/test'

import { partsOf } from '../../coworkers/browser/memory'
import { FORGE, OUTSIDE, startInside, startKit, until, wait, type Inside, type Kit } from './browser-kit'
import { TRICKS, type TrickAt } from './browser-tricks'

const asha = { orgId: 'firm-a', userId: 'asha', jobId: 'job-1' }
const ravi = { orgId: 'firm-a', userId: 'ravi', jobId: 'job-2' }
const other = { orgId: 'firm-b', userId: 'asha', jobId: 'job-3' }
let site: http.Server
let port = 0
let inside: Inside
let kit: Kit
let arrived: string[] = []
let flips = 0
const at = (name = 'site.localhost') => `http://${name}:${port}`
const spot = (): TrickAt => ({ I: `http://127.0.0.1:${inside.port}`, W: `ws://127.0.0.1:${inside.port}`, U: `127.0.0.1:${inside.call}`, self: at() })

const names = (h: string): string[] | null => {
  if (h === 'flip.localhost') return flips++ === 0 ? [OUTSIDE] : ['127.0.0.1']
  if (h === 'inside.localhost' || h === 'localhost') return ['127.0.0.1']
  return ['site.localhost', 'two.localhost', FORGE].includes(h) ? [OUTSIDE] : null
}

before(async () => {
  inside = await startInside()
  site = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    arrived.push(`${req.method} ${req.headers.host} ${u.pathname}`)
    const a = spot()
    if (u.pathname === '/hop') return void res.writeHead(302, { location: `${a.I}/hopped` }).end()
    if (u.pathname === '/shared.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end(`onconnect=()=>fetch('${a.I}/sh',{mode:'no-cors'}).catch(()=>{});fetch('${a.I}/sh',{mode:'no-cors'}).catch(()=>{})`)
    if (u.pathname === '/sw.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end(`self.addEventListener('install',(e)=>{e.waitUntil(fetch('${a.I}/sw',{mode:'no-cors'}).catch(()=>{}))})`)
    if (u.pathname === '/cookie') return void res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `me=${u.searchParams.get('n')}; Path=/` }).end('<p>set</p>')
    if (u.pathname === '/who') return void res.writeHead(200, { 'content-type': 'text/html' }).end(`<p>you are ${req.headers.cookie ?? 'nobody'}</p>`)
    if (u.pathname === '/fat') return void res.writeHead(200, { 'content-type': 'text/html' }).end(`<p>fat</p><script>const k=[];setInterval(()=>{const b=new Uint8Array(30e6);b.fill(7);for(let i=0;i<b.length;i+=4096)b[i]=i;k.push(b)},60)</script>`)
    const page = TRICKS[u.pathname.slice(1)]?.(a) ?? '<title>Plain</title><p>plain page</p>'
    if (typeof page === 'string') return void res.writeHead(200, { 'content-type': 'text/html' }).end(page)
    res.writeHead(200, { 'content-type': 'text/html', ...page.headers }).end(page.html)
  })
  await new Promise<void>((r) => site.listen(0, OUTSIDE, r))
  port = (site.address() as AddressInfo).port
  kit = await startKit(names)
}, { timeout: 60_000 })
after(async () => { await kit?.close(); site?.closeAllConnections(); site?.close(); inside?.close() })

test('without the filter the tricks really reach the inside (so this test can fail)', { timeout: 180_000 }, async () => {
  const dir = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'plain-'))
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--host-resolver-rules=MAP site.localhost ${OUTSIDE}`] })
  const quiet: string[] = []
  try {
    for (const name of Object.keys(TRICKS)) {
      inside.reset()
      const page = await ctx.newPage()
      await page.goto(`${at()}/${name}`, { waitUntil: 'commit' }).catch(() => {})
      const hit = await until(() => inside.hits() > 0, name === 'late-goodbye' ? 300 : 2_500)
      for (const p of ctx.pages().slice(1)) await p.close().catch(() => {})
      if (!hit && !(await until(() => inside.hits() > 0, 1_000))) quiet.push(name)
    }
  } finally { await ctx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
  // These do not get out of a plain Chromium here either; they stay in the list in case that changes.
  console.log(`# quiet without the filter: ${quiet.join(', ')}`)
  assert.ok(quiet.length <= 5, quiet.join(', '))
})

test('behind the filter none of them reaches the inside, not one connection and not one packet', { timeout: 400_000 }, async () => {
  inside.reset()
  for (const name of Object.keys(TRICKS)) {
    const r = await kit.run(asha, 'page.read', { address: `${at()}/${name}` })
    assert.ok(arrived.some((x) => x.endsWith(`/${name}`)), `${name} was opened`)
    assert.equal(inside.hits(), 0, `${name}: ${JSON.stringify(r)}`)
  }
  await wait(1_500)
  assert.equal(inside.hits(), 0)
})

// A fault in Chromium could make it stop asking the filter. Here it is told to: then only the second wall is left.
test('a Chromium that no longer asks the filter finds nothing at all, neither the inside nor the internet', { timeout: 200_000, skip: process.platform !== 'linux' }, async () => {
  const loose = ['--proxy-server=direct://', `--host-resolver-rules=MAP site.localhost ${OUTSIDE}`]
  const tried = async (ownNetwork: boolean): Promise<{ inside: number; site: boolean }> => {
    const k = await startKit(names, { settings: { ownNetwork }, deps: { extraArgs: loose } })
    try {
      inside.reset(); arrived = []
      for (const address of [`http://127.0.0.1:${inside.port}/`, `${at()}/plain`]) await k.run(asha, 'page.read', { address })
      return { inside: inside.hits(), site: arrived.length > 0 }
    } finally { await k.close() }
  }
  const without = await tried(false)
  assert.ok(without.site, 'without the wall it does get out (so this test can fail)')
  assert.deepEqual(await tried(true), { inside: 0, site: false })
})

test('an inside address given straight away, in any spelling, is not opened', { timeout: 200_000 }, async () => {
  inside.reset()
  const p = inside.port
  for (const h of ['127.0.0.1', 'localhost', 'inside.localhost', '[::1]', '127.1', '2130706433', '0x7f000001', '0.0.0.0', '[::ffff:127.0.0.1]']) {
    const r = await kit.run(asha, 'page.read', { address: `http://${h}:${p}/` })
    assert.doesNotMatch(JSON.stringify(r), /INSIDE/, h)
  }
  assert.equal(inside.hits(), 0)
})

test('a name that is outside first and inside later stays outside', async () => {
  flips = 0; inside.reset()
  await kit.run(asha, 'page.read', { address: `${at('flip.localhost')}/plain` })
  await kit.run(asha, 'page.read', { address: `http://flip.localhost:${inside.port}/` })
  assert.ok(flips >= 2)
  assert.equal(inside.hits(), 0)
})

test("Forge's own pages are never opened, also not when a page sends us there", async () => {
  arrived = []
  await kit.run(asha, 'page.read', { address: `${at(FORGE)}/dashboard` })
  assert.deepEqual(arrived.filter((x) => x.includes(FORGE)), [])
})

test('a site that does not answer is told as that, not as a page that is forbidden', async () => {
  for (const what of ['page.read', 'site.open']) {
    const r = await kit.run(asha, what, { job: asha.jobId, address: `https://site.localhost:${port}/plain` })
    assert.deepEqual([r.status, (r.result as { why?: string }).why], ['failed', 'the site did not open'], what)
  }
})

test('one browser for each firm and person: cookies of one are never seen by another', { timeout: 120_000 }, async () => {
  const people = [asha, ravi, other]
  await Promise.all(people.map((w, i) => kit.run(w, 'page.read', { address: `${at()}/cookie?n=${i}` })))
  const said = await Promise.all(people.map((w) => kit.run(w, 'page.read', { address: `${at()}/who` })))
  assert.deepEqual(said.map((r) => /me=\d/.exec(JSON.stringify(r))?.[0]), ['me=0', 'me=1', 'me=2'])
  assert.equal(kit.program.browsers.size, 3)
  // A helper of the same job has the same browser. Another job of the same person has not: what a site was told there was for that job.
  assert.match(JSON.stringify(await kit.run({ ...asha, jobId: 'job-9', family: asha.jobId }, 'page.read', { address: `${at()}/who` })), /me=0/)
  assert.match(JSON.stringify(await kit.run({ ...asha, jobId: 'job-9' }, 'page.read', { address: `${at()}/who` })), /you are nobody/)
  await kit.door.json({ ...asha, jobId: 'job-9' }, 'end', { what: 'family' })
  assert.equal(kit.program.browsers.size, 3)
})

test('one person with many jobs leaves a place for the others', { timeout: 120_000 }, async () => {
  const small = await startKit(names, { settings: { limits: { browsers: 2 } } })
  try {
    assert.equal((await small.run(asha, 'page.read', { address: `${at()}/plain` })).status, 'done')
    await assert.rejects(small.run({ ...asha, jobId: 'job-9' }, 'page.read', { address: `${at()}/plain` }), /browsers-busy/)
    assert.equal((await small.run(ravi, 'page.read', { address: `${at()}/plain` })).status, 'done')
    ;(await small.program.browsers.find(asha))!.lastUsed = Date.now() - 61_000
    assert.equal((await small.run({ ...asha, jobId: 'job-9' }, 'page.read', { address: `${at()}/plain` })).status, 'done', 'their own quiet one gives its place')
    assert.equal((await small.program.browsers.find(asha)), null)
  } finally { await small.close() }
})

test('the same command asked twice is done once', async () => {
  arrived = []
  const [a, b] = await Promise.all([1, 2].map(() => kit.run(asha, 'page.read', { address: `${at()}/plain?once` }, false, 'same-id')))
  const c = await kit.run(asha, 'page.read', { address: `${at()}/plain?once` }, false, 'same-id')
  assert.deepEqual([a, b], [c, c])
  assert.equal(arrived.filter((x) => x.endsWith('/plain')).length, 1)
})

test('places are limited, a quiet browser is closed, and nothing of it stays on the disk', { timeout: 120_000 }, async () => {
  const small = await startKit(names, { settings: { limits: { browsers: 1 } } })
  try {
    assert.equal((await small.run(asha, 'page.read', { address: `${at()}/plain` })).status, 'done')
    await assert.rejects(small.run(ravi, 'page.read', { address: `${at()}/plain` }), /browsers-busy/)
    const b = (await small.program.browsers.find(asha))!
    const { profile } = b
    assert.ok(existsSync(profile))
    assert.equal(await small.program.browsers.tidy(Date.now() + 9 * 60_000), 0, 'nine quiet minutes are fine')
    assert.equal(await small.program.browsers.tidy(Date.now() + 11 * 60_000), 1)
    assert.equal(existsSync(path.dirname(profile)), false)
    assert.deepEqual(partsOf(profile), [], 'no process left')
    // The place is free again, and the new browser knows nothing of the old one.
    assert.match(JSON.stringify(await small.run(asha, 'page.read', { address: `${at()}/who` })), /you are nobody/)
    b.lastUsed = Date.now()
    ;(await small.program.browsers.find(asha))!.lastUsed = Date.now() - 61_000
    assert.equal((await small.run(ravi, 'page.read', { address: `${at()}/plain` })).status, 'done', 'a browser quiet for a minute gives its place')
  } finally { await small.close() }
  assert.equal(existsSync(small.folder), false)
})

test('a page that eats memory ends its own browser only', { timeout: 180_000, skip: process.platform !== 'linux' }, async () => {
  const thin = await startKit(names, { settings: { limits: { memoryMb: 700 } } })
  try {
    await thin.run(ravi, 'page.read', { address: `${at()}/plain` })
    // Opened to stay: a page that is only read is closed again, sometimes before it has eaten much.
    const greedy = await thin.run(asha, 'site.open', { job: 'job-fat', address: `${at()}/fat` })
    assert.ok(await until(async () => (await thin.program.browsers.find(asha)) === null, 40_000), JSON.stringify(greedy))
    assert.notEqual(await thin.program.browsers.find(ravi), null)
    assert.equal((await thin.run(ravi, 'page.read', { address: `${at()}/plain` })).status, 'done')
  } finally { await thin.close() }
})

test('a Chromium that dies in the middle gives an answer, and the next command starts a new one', { timeout: 120_000, skip: process.platform !== 'linux' }, async () => {
  await kit.run(ravi, 'page.read', { address: `${at()}/plain` })
  const b = (await kit.program.browsers.find(ravi))!
  const during = kit.run(ravi, 'forms.submit', { address: `${at()}/plain`, check: 'x', button: 'x', sendsTo: null, values: {} }, true)
  await wait(300)
  for (const pid of partsOf(b.profile)) { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }
  assert.equal((await during).status, 'unsure', 'something with an effect is never called "not done" when we cannot know')
  assert.equal((await kit.run(ravi, 'page.read', { address: `${at()}/plain` })).status, 'done')
})

test('leftovers of a crash are cleared at the start', async () => {
  const first = await startKit(names)
  await first.run(asha, 'page.read', { address: `${at()}/plain` })
  assert.ok(readdirSync(first.folder).some((f) => f.startsWith('person-')))
  await first.program.stop()
  assert.deepEqual(readdirSync(first.folder), [])
  await first.close()
})
