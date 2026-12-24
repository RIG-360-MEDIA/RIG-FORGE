// H-14: cookie boxes. "Reject" is pressed by code, "accept" never; without a "reject" the box is hidden.
//   node --import tsx --test tests/coworkers-lab/browser-cookies.lab.ts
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
  kit = await startKit((h) => (['tender.localhost', 'consent.localhost'].includes(h) ? [OUTSIDE] : null))
}, { timeout: 60_000 })
after(async () => { await kit?.close(); portal?.close() })

const who = { orgId: 'firm-a', userId: 'asha', jobId: randomUUID() }
const over = 'style="position:fixed;bottom:0;left:0;right:0;background:#eee;z-index:99;padding:20px"'
const btn = (words: string, note: string): string => `<button type=button onclick="new Image().src='/note?${note}'">${words}</button>`
const PAGE = '<h1>Tenders of the week</h1><p>Road repair, 12 lakh rupees.</p><a href="/tenders">All tenders</a>'
const closes = (words: string): string => `<button type=button onclick="new Image().src='/note?no';this.closest('.c').remove()">${words}</button>`
interface Out { text: string; page: string; cookies?: { pressed: string[]; hidden: number } }
async function open(html: string, path = '/box'): Promise<Out> {
  portal.setPage(path, `<!doctype html><title>x</title><body>${html}</body>`)
  portal.reads.length = 0
  portal.changes.length = 0
  const r = await kit.run(who, 'site.open', { job: who.jobId, address: `http://tender.localhost:${portal.port}${path}` })
  assert.equal(r.status, 'done', JSON.stringify(r))
  return r.result as Out
}
const noted = (): string[] => portal.reads.filter((r) => r.startsWith('/note')).map((r) => r.slice(6))

test('a plain "no" is pressed, in many words, in Hindi, and inside a shadow part', { timeout: 180_000 }, async () => {
  const box = (words: string, no: string): string => `<div class=c ${over}><p>${words}</p>${btn('Accept all', 'yes')}${closes(no)}</div>`
  for (const no of ['Reject all', 'Decline', 'Only necessary', 'Use necessary cookies only', 'Continue without accepting', 'Reject all & close', 'No, thanks', 'सभी अस्वीकार करें', 'केवल आवश्यक']) {
    const p = await open(box(/[ऀ-ॿ]/.test(no) ? 'हम कुकी का उपयोग करते हैं।' : 'We use cookies to improve your visit.', no) + PAGE)
    assert.deepEqual([no, p.cookies, noted()], [no, { pressed: [no], hidden: 0 }, ['no']])
    assert.match(p.text, /Road repair/)
    assert.doesNotMatch(p.text, /cookies to improve|Accept all/)
  }
  const shadow = await open(`<div id=host></div>${PAGE}<script>host.attachShadow({mode:'open'}).innerHTML=\`${box('We use cookies.', 'Reject all')}\`</script>`)
  assert.deepEqual([shadow.cookies?.pressed, noted()], [['Reject all'], ['no']])
})

test('without a plain "no" the box is hidden, and the site is told nothing', { timeout: 120_000 }, async () => {
  for (const only of [btn('Accept all', 'yes'), btn('Got it', 'yes'), `${btn('Accept', 'yes')}${btn('Manage settings', 'set')}`, `${btn('Accept', 'yes')}<a href="/reject-page">Reject</a>`, `<form method=post action="/save?consent">${btn('OK', 'yes')}<button name=c value=no>Reject all</button></form>`]) {
    const p = await open(`<div ${over}><p>This site uses cookies.</p>${only}</div>${PAGE}`)
    assert.deepEqual([p.cookies, noted(), portal.changes.length], [{ pressed: [], hidden: 1 }, [], 0], only)
    assert.match(p.text, /Road repair/)
    assert.doesNotMatch(p.text, /This site uses cookies/)
  }
})

test('what "reject" tries to send is stopped too, and the page behind can be used', { timeout: 60_000 }, async () => {
  const p = await open(`<div class=c ${over}><p>We value your privacy. Cookies help us.</p>${btn('Accept', 'yes')}<button type=button onclick="fetch('/save?consent=no',{method:'POST',body:'no'})">Reject all</button></div><div style="position:fixed;inset:0;background:#0008;z-index:9"></div>${PAGE}`)
  assert.deepEqual([p.cookies, portal.changes.length], [{ pressed: ['Reject all'], hidden: 1 }, 0])
  const n = Number(/\[(\d+)\] All tenders/.exec(p.text)![1])
  const next = await kit.run(who, 'site.press', { job: who.jobId, page: p.page, n, name: 'All tenders' })
  assert.match((next.result as Out).text, /Tenders/, JSON.stringify(next))
})

test('a box in a window of another company is refused there and taken away', { timeout: 60_000 }, async () => {
  portal.setPage('/consent-window', `<p>We and our partners store cookies on your device.</p>${btn('Accept all', 'yes')}${btn('Reject all', 'no')}`)
  const p = await open(`<iframe title="Consent" src="http://consent.localhost:${portal.port}/consent-window" ${over}></iframe>${PAGE}`)
  assert.deepEqual([p.cookies?.pressed, noted()], [['Reject all'], ['no']])
  assert.doesNotMatch(p.text, /our partners/)
})

test('what is not a cookie box stays: an article, a sign-in, a warning, a shop of biscuits', { timeout: 90_000 }, async () => {
  for (const html of [
    '<article><h1>How cookies work</h1><p>A cookie is a small file. Sites ask for consent.</p><button type=button>Reject all</button></article>',
    `<div ${over}><p>Sign in. We use cookies.</p><input type=text name=user><button type=button>Decline</button></div>`,
    `<div role=dialog ${over}><p>Tender T-100 closes today.</p><button type=button>Decline</button></div>`,
    '<h1>Best cookies in town</h1><p>Butter cookies, 40 rupees.</p><button type=button>No thanks</button>',
  ]) {
    const p = await open(html)
    assert.equal(p.cookies, undefined, html)
    assert.match(p.text, /cookie|closes today/i)
  }
})

test('a coworker cannot accept cookies either', { timeout: 60_000 }, async () => {
  const p = await open(`<p>Hello</p>${btn('Accept all cookies', 'yes')}${btn('सभी कुकीज़ स्वीकार करें', 'yes')}`)
  for (const name of ['Accept all cookies', 'सभी कुकीज़ स्वीकार करें']) {
    const n = Number(/\[(\d+) button\]/.exec(p.text.slice(p.text.indexOf(name) - 14))![1])
    const r = await kit.run(who, 'site.press', { job: who.jobId, page: p.page, n, name })
    assert.deepEqual([r.status, (r.result as { why: string }).why], ['failed', 'cookies-not-accepted'])
  }
  assert.deepEqual(noted(), [])
})
