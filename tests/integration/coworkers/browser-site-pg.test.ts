// Working through a website with everything real: the gate, a yes, the database, the browser program and Chromium. The
// pretend portal is the judge: it says what arrived.
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'

import { BrowserDoorError, type BrowserDoor } from '../../../lib/coworkers/browser-door'
import { FORGE, OUTSIDE, startKit, type Kit } from '../../coworkers-lab/browser-kit'
import { startPortal, type Portal } from '../../coworkers-lab/browser-portal'
import { closeAll, FORM, whyOf, worker as newWorker, type Shown } from './browser-world'
import { freshDatabase, setup, skip, type TestDb } from './harness'

let t: TestDb
let kit: Kit
let portal: Portal
before(async () => {
  if (skip) return
  t = await freshDatabase()
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (['tender.localhost', FORGE].includes(h) ? [OUTSIDE] : null))
}, { timeout: 120_000 })
after(async () => { if (skip) return; await kit.close(); portal.close(); await t.close() })
afterEach(closeAll)

const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
const worker = (o: Parameters<typeof newWorker>[3] = {}) => newWorker(t, kit, portal, o)


test('from the first page to one approved send: nothing before the yes, once after it, and the card is what stands on the page', { skip, timeout: 120_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/tenders')
  assert.match((await w.press('Road repair 1')).text, /Tender T-100/)
  assert.equal((await w.good('back', { page: w.now().page })).sameAs, 't1c0')
  await w.open('/form')
  await w.type({ Firm: 'Rao & Sons' })
  const stopped = await w.press('Hand in')
  assert.ok(stopped.notes.some((x) => /Nothing was sent.*site__send/.test(x)), stopped.notes.join())
  const asked = await w.send('Hand in')
  const row = await w.row((asked as { actionId: string }).actionId)
  assert.deepEqual([row.args.card!.values, row.args.card!.account], [{ Firm: 'Rao & Sons' }, 'Asha Rao'])
  assert.match(row.summary, /^Press "Hand in" on tender\.localhost:\d+ as Asha Rao: 1 value$/)
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  const done = await w.yes(asked)
  assert.equal(done.status, 'done', JSON.stringify(done))
  assert.match((done as { result: Shown }).result.text, /Received\. Number R-/)
  assert.equal((await w.gate().executeApproved(w.job.orgId, (asked as { actionId: string }).actionId)).status, 'done')
  assert.deepEqual(portal.changes.map((c) => new URLSearchParams(c.body).get('firm')), ['Rao & Sons'])
})

test('a coworker cannot write the card itself, and a second run of the job reads what was stored', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/form')
  await w.type({ Firm: 'Rao' })
  const args = { page: w.now().page, n: w.n('Hand in'), name: 'Hand in' }
  assert.equal(whyOf(await w.ask('send', { ...args, card: { site: 'x', address: 'http://x', account: null, button: 'Hand in', method: 'POST', to: 'http://x', values: {}, files: [], hidden: '' } })), 'bad-arguments')
  const first = await w.ask('send', args, 'again')
  // The page is gone and so is the browser: the stored step still answers the same.
  await kit.run(w.job, 'site.close', { job: w.job.jobId })
  w.restart(null)
  assert.deepEqual(await w.ask('send', args, 'again'), first)
  assert.equal(whyOf(await w.ask('send', { ...args, n: args.n + 1 }, 'again')), 'request-key-reused')
  const late = await w.yes(first)
  assert.equal(whyOf(late), 'changed-since-yes')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('what could not be looked at is never put to the person, and says the same on a second run', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  await w.open('/tenders')
  const args = { page: w.now().page, n: w.n('Road repair 1'), name: 'Road repair 1' }
  const no = await w.ask('send', args, 'first')
  assert.deepEqual([no.status, whyOf(no)], ['failed', 'it-only-went-on'])
  assert.deepEqual(await w.ask('send', args, 'first'), no)
  await w.open('/odd/robot-form')
  assert.equal(whyOf(await w.send('Send')), 'robot-check')
  await w.open('/odd/twice')
  portal.changes.length = 0
  assert.equal((await w.send('Send')).status, 'waiting')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('when the page changed after the yes nothing goes out, and the coworker may ask again', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/form')
  await w.type({ Firm: 'One' })
  const asked = await w.send('Hand in')
  await w.good('look', { page: w.now().page })
  await w.type({ Firm: 'Two' })
  assert.equal(whyOf(await w.yes(asked)), 'changed-since-yes')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  await w.good('look', { page: w.now().page })
  assert.equal((await w.yes(await w.send('Hand in'))).status, 'done')
  assert.deepEqual(portal.changes.map((c) => new URLSearchParams(c.body).get('firm')), ['Two'])
})

test('a file from the site is kept in the job, and goes back in as exactly that file', { skip, timeout: 120_000 }, async () => {
  const w = await worker()
  portal.setPage('/up', '<form method=post enctype="multipart/form-data" action="/save?via=up"><label>Paper <input type=file name=d></label><button>Hand in</button></form>')
  portal.changes.length = 0
  await w.open('/tender/T-105')
  const got = (await w.press('Tender papers')).files!
  assert.deepEqual([got.length, got[0]!.file, got[0]!.name], [1, 'f1', 'T-105 papers.pdf'])
  await w.open('/up')
  assert.equal(whyOf(await w.ask('attach', { page: w.now().page, field: 'Paper', file: 'f9' })), 'no-such-file')
  await w.good('attach', { page: w.now().page, field: 'Paper', file: 'f1' })
  await w.good('look', { page: w.now().page })
  const asked = await w.send('Hand in')
  assert.match((await w.row((asked as { actionId: string }).actionId)).summary, /1 file$/)
  assert.equal((await w.yes(asked)).status, 'done')
  assert.ok(portal.changes[0]!.body.includes('% papers of T-105'))
})

test('never: paying, passwords and codes, Forge’s own pages, inside addresses', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/pay', '<button onclick="fetch(\'/hit?paid\')">Pay now</button><label>OTP <input name=o></label><label>Town <input name=t></label>')
  portal.reads.length = 0
  await w.open('/pay')
  const p = w.now().page
  assert.equal(whyOf(await w.ask('press', { page: p, n: w.n('Pay now'), name: 'Pay now' })), 'N01')
  assert.equal(whyOf(await w.ask('type', { page: p, values: { OTP: '1' } })), 'N02')
  assert.equal(whyOf(await w.ask('search', { page: p, values: { OTP: '1' }, n: 1, name: 'Go' })), 'N02')
  assert.equal(whyOf(await w.ask('open', { address: `http://${FORGE}:${portal.port}/` })), 'N06')
  for (const inside of [`http://127.0.0.1:${portal.port}/`, 'http://10.0.0.1/', 'http://169.254.169.254/latest/']) { const a = await w.ask('open', { address: inside }); assert.ok(a.status !== 'done' || !/ok|Tenders/.test((a.result as Shown).text), `${inside}: ${JSON.stringify(a)}`) }
  assert.equal(portal.reads.some((r) => r.includes('paid')), false)
})

test('one person’s page is nothing to a colleague or another firm, and their browsers know nothing of each other', { skip, timeout: 120_000 }, async () => {
  const s = await setup(t)
  const people = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'asha' }]
  const all = await Promise.all(people.map((over) => worker({ s, over })))
  portal.setPage('/mark', '<p id=x></p><script>x.textContent = "before: " + (localStorage.getItem("who") || document.cookie || "nobody"); localStorage.setItem("who", "someone"); document.cookie = "who=someone"</script>')
  for (const w of all) assert.match((await w.open('/mark')).text, /before: nobody/)
  const page = all[0]!.now().page
  for (const w of all.slice(1)) assert.equal(whyOf(await w.ask('press', { page, n: 1, name: 'Home' })), 'look-again')
  const mate = await worker({ s, over: people[0] })
  assert.equal(whyOf(await mate.ask('look', { page })), 'no-page-open', 'nor to another job of the same person')
})

test('the worker stops in the middle: a new one goes on with the same page and the same question', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/form')
  w.restart()
  await w.type({ Firm: 'After a restart' })
  const asked = await w.send('Hand in')
  w.restart()
  assert.equal((await w.yes(asked)).status, 'done')
  assert.equal(portal.changes.length, 1)
})

test('an answer that gets lost: the browser program still knows, and nothing is sent twice', { skip, timeout: 120_000 }, async () => {
  portal.setPage('/form', FORM)
  for (const lose of ['after', 'before'] as const) {
    portal.changes.length = 0
    const flaky = { json: async (who: never, path: string, c: { what?: string }, o: never) => { if (c.what === 'site.send') { if (lose === 'after') await kit.door.json(who, path, c, o); throw new BrowserDoorError('own-browser-away', true) } return kit.door.json(who, path, c, o) } } as unknown as BrowserDoor
    const w = await worker({ door: flaky })
    await w.open('/form')
    await w.type({ Firm: lose })
    const end = await w.yes(await w.send('Hand in'))
    assert.deepEqual([end.status, portal.changes.length], lose === 'after' ? ['done', 1] : ['failed', 0], JSON.stringify(end))
  }
})

test('without an own browser it says so, and nothing is guessed', { skip, timeout: 30_000 }, async () => {
  const w = await worker({ door: null })
  assert.equal(whyOf(await w.ask('open', { address: at('/') })), 'own-browser-not-set-up')
})

test('a site that fails: the coworker is told what kind of fault it was, in the words every tool uses', { skip, timeout: 240_000 }, async () => {
  const w = await worker()
  const why = async (path: string): Promise<string> => { const a = await w.ask('open', { address: path.startsWith('http') ? path : at(path) }); return a.status === 'done' ? 'done' : whyOf(a) }
  assert.equal(await why('/fault?code=503'), 'answered-503')
  assert.equal(await why('/fault?code=500'), 'answered-500')
  assert.equal(await why('/fault?code=404'), 'page-not-there')
  // After three in a row the core lets a site rest, so a page that works comes in between.
  await w.open('/tenders')
  assert.equal(await why('/fault?code=403'), 'page-refused-us')
  assert.equal(await why('/fault?code=429'), 'page-refused-us')
  await w.open('/tenders')
  assert.equal(await why('/fault?code=418'), 'page-broken')
  assert.equal(await why(`http://nobody.localhost:${portal.port}/`), 'no-such-site')
  assert.equal(await why('http://tender.localhost:65001/'), 'page-not-reached')
  await w.open('/tenders')
  assert.equal(await why('/never'), 'page-too-slow')
  // It works again afterwards, and what came was the page itself.
  assert.match((await w.open('/tenders')).text, /Road repair 1/)
})

test('the same page again is one line, and a page that changed a little begins with what is new', { skip, timeout: 120_000 }, async () => {
  const w = await worker()
  const list = (extra: string): string => `<h1>Tenders of the week</h1>${Array.from({ length: 30 }, (_, i) => `<p><a href="/tender/T-${100 + i}">Work number ${i}</a></p>`).join('')}${extra}`
  portal.setPage('/week', list(''))
  const first = await w.open('/week')
  assert.match(first.text, /Work number 29/)
  const again = await w.open('/week')
  assert.deepEqual([again.sameAs, again.text.length < 200, /Work number/.test(again.text)], ['t1c0', true, false])
  // The numbers of the first look still hold on the page's new name.
  const n = Number(/\[(\d+)\] Work number 3\n/.exec(first.text)![1])
  assert.match((await w.good('press', { page: again.page, n, name: 'Work number 3' })).text, /Tender T-103/)
  portal.setPage('/week', list('<p>New today: Bridge over the canal</p>'))
  const more = await w.open('/week')
  assert.deepEqual(more.newSince, { step: 't1c0', lines: ['New today: Bridge over the canal'] })
  assert.match(more.text, /Work number 29[^]*Bridge over the canal/)
  assert.ok(JSON.stringify(more).indexOf('newSince') < JSON.stringify(more).indexOf('"text"'), 'what is new comes first')
  // A long page of which the middle was not shown: nothing is claimed about the middle, and a new end is seen.
  const long = (middle: string, end: string): string => { const same = '<p>The same words in every line of this long page.</p>'.repeat(600); return `<h1>Long</h1>${same}<h2>Rates</h2><p>${middle}</p>${same}<p>${end}</p>` }
  portal.setPage('/long', long('old rate', 'old end'))
  const whole = await w.open('/long')
  const rates = /- from (\d+): Rates\n/.exec(whole.text)!
  assert.match(whole.text, /old end$/)
  assert.match((await w.good('look', { page: whole.page, from: Number(rates[1]) })).text, /^## Rates\s+old rate/)
  portal.setPage('/long', long('new rate', 'old end'))
  assert.match((await w.open('/long')).text, /the rest was not compared/)
  portal.setPage('/long', long('new rate', 'new end'))
  assert.deepEqual((await w.open('/long')).newSince!.lines, ['new end'])
  portal.setPage('/week', '<h1>Something else</h1><p>All new words here</p>')
  const other = await w.open('/week')
  assert.deepEqual([other.newSince, other.sameAs], [undefined, undefined])
  // Another job knows nothing of it.
  assert.equal((await (await worker()).open('/week')).sameAs, undefined)
})
