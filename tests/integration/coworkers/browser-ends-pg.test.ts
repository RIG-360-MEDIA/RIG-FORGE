// What ends in the coworkers' own browser, and when: a job, a job with its helpers, and a person who is switched off. With the
// real database, gate, browser program and Chromium. The round that tells the browser is called by hand here.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { after, afterEach, before, test } from 'node:test'

import { BrowserEnds } from '../../../lib/coworkers/browser-ends'
import { BrowserView } from '../../../lib/coworkers/browser-view'
import type { TicketSubject } from '../../../lib/coworkers/ticket'
import { stopJob } from '../../../lib/coworkers/stop'
import { OUTSIDE, startKit, until, wait, type Kit } from '../../coworkers-lab/browser-kit'
import { PASSWORD, startPortal, type Portal } from '../../coworkers-lab/browser-portal'
import { closeAll, signInsFor, worker as newWorker } from './browser-world'
import { freshDatabase, setup, skip, type TestDb } from './harness'

let t: TestDb
let kit: Kit
let portal: Portal
let ends: BrowserEnds
let view: BrowserView
const left = new Set<string>()
const faults: unknown[] = []
before(async () => {
  if (skip) return
  t = await freshDatabase()
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (h === 'tender.localhost' ? [OUTSIDE] : null))
  ends = new BrowserEnds({ db: t.db, door: kit.door, signIns: signInsFor(t), stillHere: async (_q, _o, u) => !left.has(u), onError: (_p, e) => faults.push(e) })
  view = new BrowserView({ db: t.db, door: kit.web, signIns: signInsFor(t) })
}, { timeout: 120_000 })
after(async () => { if (skip) return; await kit.close(); portal.close(); await t.close(); assert.deepEqual(faults, []) })
afterEach(closeAll)

const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
type World = Awaited<ReturnType<typeof newWorker>>
const person = () => ({ orgId: `firm-${randomUUID().slice(0, 8)}`, userId: 'asha' })
const worker = (o: Parameters<typeof newWorker>[3] = {}): Promise<World> => newWorker(t, kit, portal, o)
const helperOf = async (lead: World): Promise<World> => {
  const w = await worker({ s: lead.s, over: { orgId: lead.job.orgId, userId: lead.job.userId } })
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, w.job.jobId, lead.job.jobId)
  return w
}
/** The whole text, also when the coworker is told that it is the same as before. */
const apply = async (w: World): Promise<string> => { await w.open('/apply'); return w.now().text }
const browserOf = (j: TicketSubject) => kit.program.browsers.find(j)
const set = (j: TicketSubject, status: string) => t.q(`UPDATE "CoworkerJob" SET "status" = $2 WHERE "id" = $1`, j.jobId, status)

/** The person signs in with their own hands, and does not say that it should be kept. */
async function signsIn(w: World): Promise<void> {
  const { line } = (await view.begin(w.job, w.job.jobId, 'drive'))!
  await view.hands(w.job, w.job.jobId, { line, do: 'take' })
  assert.ok(await until(async () => (await view.state(w.job, w.job.jobId))!.hands === 'person', 40_000))
  const page = (await browserOf(w.job))!.ctx.pages().filter((p) => p.url().startsWith('http')).at(-1)!
  await page.fill('input[name=user]', 'Asha Rao'); await page.fill('input[name=password]', PASSWORD); await page.click('main button')
  await page.fill('input[name=otp]', portal.codes()); await page.click('main button')
  await page.waitForSelector('text=Welcome, Asha Rao')
  assert.deepEqual(await view.hands(w.job, w.job.jobId, { line, do: 'give' }), { ok: true })
}

test('a sign-in that was not kept is for that job and its helpers alone, and ends with the last of them', { skip, timeout: 240_000 }, async () => {
  const lead = await worker({ s: await setup(t), over: person() })
  await lead.open('/apply')
  await signsIn(lead)
  const helper = await helperOf(lead)
  assert.match(await apply(helper), /Bid, step 1/, 'one sign-in is enough for the job and its helpers')
  const other = await worker({ s: lead.s, over: { orgId: lead.job.orgId, userId: lead.job.userId } })
  assert.match(await apply(other), /Password/, 'another job of the same person was not signed in, though the first still goes on')

  // The first is done, its helper is not: the helper goes on, still signed in.
  await set(lead.job, 'done')
  await ends.go()
  assert.match(await apply(helper), /Bid, step 1/)
  const b = (await browserOf(lead.job))!
  assert.equal(b.ctx.pages().filter((p) => p.url().startsWith('http')).length, 1, 'only the page of the job that is done is closed')
  await set(helper.job, 'done')
  await ends.go()
  assert.deepEqual([b.closed, existsSync(b.profile), await browserOf(lead.job)], ['ended-by-forge', false, null])
  assert.match(await apply(other), /Password/, 'the other job goes on in its own')

  // Taken up again later: the person signs in again.
  await set(lead.job, 'working')
  assert.match(await apply(lead), /Password/)
})

test('Stop ends a press under way at once and closes the page of that job only, then the browser with the last one', { skip, timeout: 240_000 }, async () => {
  const lead = await worker({ s: await setup(t), over: person() })
  await lead.open('/tenders')
  const helper = await helperOf(lead)
  await helper.open('/odd/frozen')
  const b = (await browserOf(lead.job))!
  const pages = (): string[] => b.ctx.pages().map((p) => p.url()).filter((u) => u.startsWith('http'))
  assert.equal(pages().length, 2)
  const stopped = async (j: TicketSubject, running: Promise<{ status: string }>): Promise<void> => {
    // The page never answers this press: without an end it would hold the browser for more than a minute.
    assert.ok(await until(() => b.busy))
    await wait(1_500)
    const from = Date.now()
    assert.equal(await stopJob(t.db, j.orgId, j.userId, j.jobId), true)
    await ends.go()
    const a = await running
    assert.notEqual(a.status, 'done')
    assert.ok(Date.now() - from < 12_000, `it took ${Date.now() - from} ms`)
  }
  await stopped(helper.job, helper.ask('press', { page: helper.now().page, n: helper.n('Freeze'), name: 'Freeze' }))
  assert.ok(await until(() => pages().length === 1), pages().join())
  assert.equal(b.closed, null)
  assert.match((await lead.open('/odd/frozen')).text, /Before/)
  await stopped(lead.job, lead.ask('press', { page: lead.now().page, n: lead.n('Freeze'), name: 'Freeze' }))
  assert.deepEqual([b.closed, existsSync(b.profile)], ['ended-by-forge', false])
  assert.equal(kit.program.browsers.list().some((x) => x.orgId === lead.job.orgId), false)
})

test('a person who is switched off: no view, no hands, no sign-in kept, and what was kept and open goes at once', { skip, timeout: 240_000 }, async () => {
  const w = await worker({ s: await setup(t), over: person() })
  const mate = await worker({ s: w.s, over: { orgId: w.job.orgId, userId: 'ravi' } })
  const kept = signInsFor(t)
  for (const j of [w.job, mate.job]) await kept.keep(j, 'tender.localhost', { site: 'tender.localhost', origin: at(''), cookies: [], store: { seen: 'yes' } })
  await w.open('/tenders'); await mate.open('/tenders')
  const id = w.job.jobId
  const { line } = (await view.begin(w.job, id, 'drive'))!
  await view.hands(w.job, id, { line, do: 'take' })
  assert.ok(await until(async () => (await view.state(w.job, id))!.hands === 'person', 40_000))
  await ends.go()
  assert.equal((await view.state(w.job, id))!.open, true, 'while they are here nothing ends')

  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,'person','asha','boss',now())`, w.job.orgId)
  assert.deepEqual(await Promise.all([
    view.begin(w.job, id, 'drive'), view.begin(w.job, id, 'watch'), view.look(w.job, id, line), view.state(w.job, id), view.file(w.job, id, line, { name: 'a.txt', more: false }, Buffer.from('a')),
    view.hands(w.job, id, { line, do: 'input', events: [{ kind: 'text', text: 'x' }] }), view.hands(w.job, id, { line, do: 'give', keepSignIn: true }),
  ]), [null, null, null, null, null, null, null])
  const b = (await browserOf(w.job))!
  await ends.go()
  assert.deepEqual([b.closed, existsSync(b.profile), await browserOf(w.job)], ['ended-by-forge', false, null])
  assert.deepEqual([(await kept.list(w.job)).length, (await kept.list(mate.job)).length], [0, 1])
  assert.equal((await view.state(mate.job, mate.job.jobId))!.open, true, 'a colleague notices nothing')

  // Their Forge account ended, and nobody has said yet that they left.
  left.add('ravi')
  await ends.go()
  assert.equal(await browserOf(mate.job), null)
  left.clear()
})
