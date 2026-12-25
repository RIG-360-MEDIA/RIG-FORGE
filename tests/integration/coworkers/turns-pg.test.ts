// What the runs of one repeating job have in common: the same fault rings once, a run that never began is tried again, and a
// page that could not be read stays named until a run has read it.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { ModelAsk, ModelReply } from '../../../lib/coworkers/model-door'
import { Schedules } from '../../../lib/coworkers/schedules'
import { partsAfter, partsLine, turnEnded, type Parts } from '../../../lib/coworkers/turns'
import { crew, reply } from './crew'
import { freshDatabase, skip, type TestDb } from './harness'
import { html, openSite, type Site } from './site'

let t: TestDb
let site: Site
let now = 0
let say: (ask: ModelAsk) => ModelReply = () => reply('Done.')
const clock = () => now
const asha = { orgId: 'firm-a', userId: 'asha' }
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000]
const NINE = Date.parse('2026-12-21T03:30:00Z')

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  site = await openSite()
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','asha','asha@example.com','x','EMPLOYEE',false,now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,1000000,4000,0,0,'{tools}',true)`)
})
after(async () => { if (!skip) { await site.close(); await t.close() } })
beforeEach(async () => {
  if (skip) return
  now = NINE
  site.pages.clear()
  await t.q(`DELETE FROM "Notification"`)
  await t.q(`DELETE FROM "CoworkerSchedule"`)
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done'`)
})
const schedules = () => new Schedules({ db: t.db, now: clock })
const make = async (goal: string, rule: object = { every: 'day', time: '10:00' }): Promise<string> => { const r = await schedules().create(asha, { kind: 'job', goal, coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: rule as never, needsComputer: false }); assert.ok(r.ok); return r.id }
const row = async (id: string) => (await t.q<{ status: string; statusReason: string | null; nextAt: Date | null; runFault: string | null; badRuns: number; retries: number; openParts: Parts }>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]!
const bells = () => t.q<{ title: string; body: string }>(`SELECT "title","body" FROM "Notification" ORDER BY "createdAt","id"`)
interface JobRow { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; scheduleId: string; createdAt: Date; status: string; answer: string }
const jobs = (id: string) => t.q<JobRow>(`SELECT * FROM "CoworkerJob" WHERE "scheduleId" = $1 ORDER BY "createdAt"`, id)

/** Ends the newest run of this job as the runner does. */
async function end(id: string, status: 'done' | 'failed', reason: string | null = null, actions: ReadonlyArray<readonly [string, boolean]> = []): Promise<void> {
  const j = (await jobs(id)).at(-1)!
  for (const [i, [s, began]] of actions.entries()) await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt","startedAt") VALUES ($1,$2,$3,$4,'web','read','R','{}'::jsonb,$5,'x',$6,$7::timestamptz,$8::timestamptz)`, `${j.id}-${i}`, j.organizationId, j.id, `k${i}`, 'a'.repeat(64), s, new Date(now).toISOString(), began ? new Date(now).toISOString() : null)
  await t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = $3 WHERE "id" = $1`, j.id, status, reason)
  await t.db.tx((q) => turnEnded(q, j, status, new Date(now)))
}
const due = async (id: string): Promise<number> => { now = (await row(id)).nextAt!.getTime() + 1000; return schedules().startDue() }

test('a run that failed before anything began is tried again after 5, 15 and 30 minutes, quietly; then it rings once', { skip }, async () => {
  const id = await make('Read the tender page')
  await due(id)
  const waits: number[] = []
  for (let i = 0; i < 3; i++) { await end(id, 'failed', 'The model did not answer after 3 tries.'); waits.push(Math.round(((await row(id)).nextAt!.getTime() - now) / MINUTE)); assert.equal(await due(id), 1) }
  assert.deepEqual(waits, [5, 15, 30])
  assert.equal((await bells()).length, 0)
  await end(id, 'failed', 'The model did not answer after 4 tries.')
  assert.deepEqual((await bells()).map((b) => b.title), ['Research could not finish'])
  assert.equal((await row(id)).nextAt!.getTime(), NINE + HOUR + DAY, 'then at its own time')
  // The next day the same fault, with another number in it: no new bell.
  await due(id)
  await end(id, 'failed', 'The model did not answer after 9 tries.', [['done', true]])
  assert.equal((await bells()).length, 1)
  await due(id)
  await end(id, 'failed', 'Something else.', [['done', true]])
  assert.equal((await bells()).length, 2, 'another fault is told')
  await due(id)
  await end(id, 'done', null, [['done', true]])
  assert.match((await bells()).at(-1)!.body, /^It works again\. Read the tender page/)
  assert.deepEqual([(await row(id)).runFault, (await row(id)).badRuns], [null, 0])
})

test('once something had begun it is not run again by itself; nor when it was paused or removed', { skip }, async () => {
  const id = await make('Send the list')
  await due(id)
  await end(id, 'failed', 'It broke.', [['done', true]])
  assert.deepEqual([(await row(id)).retries, (await row(id)).nextAt!.getTime() > now + 20 * HOUR, (await bells()).length], [0, true, 1])
  await due(id)
  await schedules().turn(asha, id, false)
  await end(id, 'failed', 'Other.')
  assert.deepEqual([(await row(id)).status, (await row(id)).nextAt], ['paused', null])
  await schedules().turn(asha, id, true)
  await due(id)
  const last = (await jobs(id)).at(-1)!
  await schedules().remove(asha, id)
  await t.db.tx((q) => turnEnded(q, last, 'failed', new Date(now)))
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerSchedule"`)).length, 0)
})

test('a job for one day only is tried again as well', { skip }, async () => {
  const id = await make('Once', { every: 'once', on: '2026-12-21', time: '10:00' })
  await due(id)
  assert.equal((await row(id)).status, 'ended')
  await end(id, 'failed', 'The model did not answer.')
  assert.equal((await row(id)).status, 'on')
  assert.equal(await due(id), 1)
  await end(id, 'done', null, [['done', true]])
  assert.deepEqual([(await row(id)).status, (await jobs(id)).length], ['ended', 2])
})

test('a run in which everything was refused counts as failed; the person’s own no does not; five in a row stop it and that is told', { skip }, async () => {
  const id = await make('Read the portal')
  await due(id)
  await end(id, 'done', null, [['refused', false], ['failed', true]])
  assert.deepEqual([(await row(id)).runFault, (await row(id)).badRuns, (await bells()).map((b) => b.title)], ['nothing-worked', 1, ['Research could not finish']])
  await due(id)
  await end(id, 'done', null, [['rejected', false]])
  assert.deepEqual([(await row(id)).runFault, (await row(id)).badRuns], [null, 0])
  await t.q(`DELETE FROM "Notification"`)
  for (let i = 0; i < 5; i++) { assert.equal(await due(id), 1); await end(id, 'done', null, [['refused', false]]) }
  assert.equal(await due(id), 0)
  assert.deepEqual([(await row(id)).status, (await row(id)).statusReason], ['paused', 'failed-many-times'])
  const all = await bells()
  assert.equal(all.length, 2, 'once for the fault, once for the end')
  assert.ok(all.some((b) => b.title === 'A repeating job has stopped' && /five times in a row/.test(b.body)))
})

test('a run that stands still for want of money rings each time, and is no fault of the repeating job', { skip }, async () => {
  const id = await make('Read the portal')
  await t.q(`DELETE FROM "Notification"`)
  for (let i = 1; i <= 2; i++) {
    await due(id)
    const job = (await jobs(id)).at(-1)!
    await t.q(`DELETE FROM "Notification"`)
    await t.db.tx((q) => turnEnded(q, { ...(job as unknown as Parameters<typeof turnEnded>[1]) }, 'stands-still', new Date(now)))
    assert.deepEqual([(await bells()).map((b) => b.title), (await row(id)).runFault, (await row(id)).badRuns, (await row(id)).retries], [['Research cannot go on without you'], null, 0, 0])
    await end(id, 'done', null, [['done', true]])
  }
})

test('five daily runs with one broken site: each result names it with the day since when, and the next run is told to try again', { skip }, async () => {
  const [good, bad] = [site.at('/good'), site.at('/bad')]
  site.pages.set('/good', html('Good', '<p>Tender 14: school hall, last date 15.01.2027</p>'))
  site.pages.set('/bad', html('Portal', 'Your session has expired. Please login again.'))
  const id = await make(`Read ${good} and ${bad} and tell me what is new.`)
  const c = crew({ t, site, now: clock, notify: turnEnded, say: (a) => say(a) })
  const answers: string[] = []
  for (let day = 0; day < 5; day++) {
    if (day === 4) site.pages.set('/bad', html('Portal', '<p>Notice 7: the road is closed</p>'))
    // On the third day the coworker does not even try the broken page.
    say = (a) => (a.messages.some((m) => m.role === 'assistant') ? reply('Nothing new on the good page.') : reply('', [['web__read', { address: good }], ...(day === 2 ? [] : [['web__read', { address: bad }] as const])]))
    assert.equal(await due(id), 1)
    await c.drain()
    answers.push((await jobs(id)).at(-1)!.answer)
  }
  const line = `- ${bad}: not since Monday, 21 December 2026, because the site says that the session is over`
  for (const [i, a] of answers.slice(0, 4).entries()) assert.ok(a.includes('Still open, not read:') && a.includes(line), `day ${i + 1}: ${a}`)
  assert.ok(!answers[4]!.includes('Still open'), 'read at last')
  const goals = (await jobs(id)).map((j) => j.goal)
  assert.ok(!goals[0]!.includes('Try them again') && goals[1]!.includes(`Try them again: ${bad}`))
  assert.deepEqual((await row(id)).openParts.open, [])
})

test('parts: only what the person named or a run has read, the first day stays, old ones are forgotten', () => {
  const none: Parts = { open: [], known: [] }
  const day = (n: number) => new Date(NINE + n * DAY)
  const [typed, ok, invented] = ['http://a.example/typed', 'http://a.example/ok', 'http://a.example/made-up']
  const one = partsAfter(none, { read: [ok], failed: [{ address: typed, why: 'page-broken' }, { address: invented, why: 'page-not-there' }], typed: [typed] }, day(0))
  assert.deepEqual(one, { open: [{ address: typed, since: day(0).toISOString(), why: 'page-broken' }], known: [ok] })
  const two = partsAfter(one, { read: [], failed: [{ address: ok, why: 'page-too-slow' }, { address: typed, why: 'page-too-slow' }], typed: [typed] }, day(1))
  assert.deepEqual(two.open.map((p) => [p.address, p.since, p.why]), [[typed, day(0).toISOString(), 'page-too-slow'], [ok, day(1).toISOString(), 'page-too-slow']])
  assert.equal(partsAfter(two, { read: [ok, typed], failed: [], typed: [] }, day(2)).open.length, 0)
  assert.equal(partsAfter(two, { read: [ok], failed: [{ address: ok, why: 'x' }], typed: [] }, day(2)).open.length, 1, 'read at the second try counts as read')
  assert.equal(partsAfter(two, { read: [], failed: [], typed: [] }, day(90)).open.length, 0)
  assert.equal(partsLine([]), '')
  const all = Array.from({ length: 500 }, (_, i) => `http://a.example/${i}`)
  assert.equal(partsAfter(none, { read: [], failed: all.map((address) => ({ address, why: 'x' })), typed: all }, day(0)).open.length, 30)
})
