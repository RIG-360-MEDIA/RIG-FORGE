// Parts of a page from another site that hang, or go away while the coworker looks. One of them must never cost it the page.
// Found by the seeded runs: two steps waited for a frame that was no longer there.
//   node --import tsx --test tests/coworkers-lab/browser-frames.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'

import { OUTSIDE, startKit, type Kit } from './browser-kit'
import { startPortal, type Portal } from './browser-portal'

let portal: Portal
let kit: Kit
before(async () => {
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (['tender.localhost', 'two.localhost'].includes(h) ? [OUTSIDE] : null))
}, { timeout: 60_000 })
after(async () => { await kit?.close(); portal?.close() })

interface Out { page: string; text: string; partSilent: boolean; address: string }
function worker() {
  const who = { orgId: 'firm-a', userId: 'asha', jobId: randomUUID() }
  const go = async (what: string, args: Record<string, unknown> = {}): Promise<Out & { ms: number }> => {
    const from = Date.now()
    const r = await kit.run(who, `site.${what}`, { job: who.jobId, ...args }, false)
    if (r.status !== 'done') throw new Error(`${what}: ${JSON.stringify(r.result)} after ${Date.now() - from} ms`)
    return { ...(r.result as Out), ms: Date.now() - from }
  }
  return { go, open: (path: string) => go('open', { address: `http://tender.localhost:${portal.port}${path}` }) }
}
const other = (path: string): string => `http://two.localhost:${portal.port}${path}`

test('a part from another site that hangs is left out and named; the rest of the page can be read and pressed', { timeout: 180_000 }, async () => {
  const w = worker()
  portal.setPage('/hang', '<p>Advert</p><script>setTimeout(()=>{for(;;){}},300)</script>')
  portal.setPage('/with-advert', `<h1>Rates</h1><p>Cement 410</p><a href="/tenders">All tenders</a><iframe src="${other('/hang')}" width=200 height=80></iframe>`)
  const p = await w.open('/with-advert')
  assert.match(p.text, /Cement 410/)
  assert.equal(p.partSilent, true)
  assert.ok(p.ms < 45_000, `${p.ms} ms`)
  const n = Number(/\[(\d+)\] All tenders/.exec(p.text)![1])
  const next = await w.go('press', { page: p.page, n, name: 'All tenders' })
  assert.match(next.text, /Road repair 1/)
  assert.equal(next.partSilent, false)
  await w.go('close')
})

test('parts that come and go all the time: every look comes back', { timeout: 300_000 }, async () => {
  const w = worker()
  portal.setPage('/part', `<p>Part</p>${'<p>words</p>'.repeat(2_000)}`)
  portal.setPage('/flicker', `<h1>Rates</h1><p>Sand 55</p><div id=d></div><script>let i=0;const one=()=>{const f=document.createElement('iframe');f.src='${other('/part')}?'+i++;d.append(f);setTimeout(()=>f.remove(),40+(i*37)%220)};setInterval(one,60)</script>`)
  const first = await w.open('/flicker')
  assert.match(first.text, /Sand 55/)
  for (let i = 0; i < 6; i++) { const p = await w.go('look'); assert.match(p.text, /Sand 55/); assert.ok(p.ms < 40_000, `look ${i}: ${p.ms} ms`) }
  await w.go('close')
})

test('a link that leaves a page with a part that was refused, again and again', { timeout: 300_000 }, async () => {
  const w = worker()
  portal.setPage('/leave', `<iframe src="http://[::ffff:127.0.0.1]:${portal.port}/f" width=200 height=80></iframe><iframe src="${other('/tenders')}"></iframe><a href="/tenders" ping="/save?ping http://[::ffff:127.0.0.1]:${portal.port}/ping" onclick="setTimeout(()=>fetch('/save?late',{method:'POST'}),900)">Go link</a>`)
  portal.changes.length = 0
  for (let i = 0; i < 12; i++) {
    const p = await w.open('/leave')
    const n = Number(/\[(\d+)\] Go link/.exec(p.text)![1])
    const next = await w.go('press', { page: p.page, n, name: 'Go link' })
    assert.match(next.address, /\/tenders$/)
    assert.ok(next.ms < 40_000, `press ${i}: ${next.ms} ms`)
  }
  assert.equal(portal.changes.length, 0)
  await w.go('close')
})
