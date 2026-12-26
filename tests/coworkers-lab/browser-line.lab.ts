// The coworker's own browser where nothing can reach it: a real Chromium, the real worker's walk, and the page's picture and
// hands over the line, with the way over the internet put in between.
//   node --import tsx --test tests/coworkers-lab/browser-line.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { BrowserDoor } from '../../lib/coworkers/browser-door'
import { BrowserLine, walkBrowserLine } from '../../lib/coworkers/browser-line'
import { pictureStream } from '../../lib/coworkers/browser-stream'
import { publicHalf, readBrowserTicket, UsedTickets } from '../../lib/coworkers/browser-ticket'
import { OUTSIDE, startKit, until, wait, type Kit } from './browser-kit'
import { startPortal, type Portal } from './browser-portal'

/** One way over the internet, there and back again. */
const WAY_MS = 60
let portal: Portal
let kit: Kit
let forge: http.Server
const line = new BrowserLine()
const stop = new AbortController()
before(async () => {
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (h === 'tender.localhost' ? [OUTSIDE] : null))
  const used = new UsedTickets()
  forge = http.createServer((q, r) => void (async () => {
    let body = ''
    for await (const c of q) body += String(c)
    await wait(WAY_MS)
    const path = q.url!.endsWith('/next') ? 'line-next' : 'line-answer'
    const t = readBrowserTicket(/^Ticket (\S+)$/.exec(q.headers.authorization ?? '')?.[1], { worker: publicHalf(kit.keys.worker) }, path, body)
    if (!t.ok || !used.use(t.claims)) { r.writeHead(404).end('{}'); return }
    const data = path === 'line-next' ? { asks: await line.next(25_000) } : { taken: line.answer(JSON.parse(body) as never) }
    await wait(WAY_MS)
    r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true, data }))
  })().catch(() => r.destroy()))
  await new Promise<void>((ok) => forge.listen(0, '127.0.0.1', ok))
  void walkBrowserLine({ fetcher: fetch, forge: `http://127.0.0.1:${(forge.address() as AddressInfo).port}`, browser: `http://127.0.0.1:${kit.program.port}`, commandKey: kit.keys.worker, signal: stop.signal, onError: (e) => console.error(e) })
}, { timeout: 60_000 })
after(async () => { stop.abort(); forge?.close(); forge?.closeAllConnections(); await kit?.close(); portal?.close() })

interface Pic { open: boolean; no: number; picture?: string; hands?: string; address?: string }
test('watching and driving a real browser over the line, as fast as the way allows', { timeout: 120_000 }, async () => {
  const who = { orgId: 'firm-a', userId: 'asha', jobId: randomUUID() }
  assert.ok(await until(() => line.connected, 5_000))
  const web = new BrowserDoor('web', { url: (...a) => line.ask(...a), privateKey: kit.keys.web })
  const opened = await kit.run(who, 'site.open', { job: who.jobId, address: `http://tender.localhost:${portal.port}/tenders` }, true)
  assert.equal(opened.status, 'done', JSON.stringify(opened))
  const { line: l } = (await web.view(who, 'drive')) as { line: string }
  // A long page, so there is something to scroll.
  const page = (await kit.program.browsers.find(who))!.ctx.pages().filter((p) => p.url().startsWith('http')).at(-1)!
  await page.evaluate(() => { for (let i = 0; i < 80; i++) { const p = document.createElement('p'); p.textContent = `Line ${i} of a long list of tenders`; document.body.append(p) } })

  const gone = new AbortController()
  const res = (await pictureStream<Pic>(async (since, wait_) => (await web.json(who, 'live', { line: l, ...(since === undefined ? {} : { since }), wait: wait_ }, { timeoutMs: 25_000 })) as Pic, undefined, gone.signal))!
  const got: Array<Pic & { at: number }> = []
  void (async () => {
    const from = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    let rest = ''
    for (;;) { const { done, value } = await from.read(); if (done) return; rest += value; for (let i = rest.indexOf('\n\n'); i >= 0; i = rest.indexOf('\n\n')) { got.push({ ...(JSON.parse(rest.slice(6, i)) as Pic), at: performance.now() }); rest = rest.slice(i + 2) } }
  })().catch(() => {})
  assert.ok(await until(() => got.some((p) => p.picture), 5_000), 'a picture came over the line')

  const hands = (body: Record<string, unknown>) => web.json(who, 'hands', { line: l, ...body })
  await hands({ do: 'take' })
  assert.ok(await until(() => got.at(-1)?.hands === 'person', 20_000), 'the person has the wheel')
  await wait(1_000)
  // The person scrolls: how long until they see it?
  const took: number[] = []
  for (let i = 0; i < 6; i++) {
    const [no, t0] = [got.at(-1)!.no, performance.now()]
    await hands({ do: 'input', events: [{ kind: 'mouse', type: 'wheel', x: 400, y: 400, dx: 0, dy: i % 2 === 0 ? 300 : -300 }] })
    if (await until(() => got.at(-1)!.no > no && Boolean(got.at(-1)!.picture), 3_000)) took.push(Math.round(got.find((p) => p.no > no)!.at - t0))
    await wait(700)
  }
  console.log(`# seen after ${took.join(', ')} ms, with ${WAY_MS} ms each way`)
  assert.ok(took.length >= 5, `only ${took.length} of 6 were seen`)
  assert.ok(took.every((ms) => ms < 1_500), took.join())
  await hands({ do: 'give' })
  assert.ok(await until(() => got.at(-1)?.hands === 'coworker', 10_000))
  gone.abort()
})
