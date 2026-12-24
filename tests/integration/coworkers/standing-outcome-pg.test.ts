// A repeating job that runs every day and never gets its work done must not go on for ever.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Schedules } from '../../../lib/coworkers/schedules'
import { lastOutcomes, outcomeOf } from '../../../lib/coworkers/standing-outcome'
import { STOPPED_BY_PERSON } from '../../../lib/coworkers/stop'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const START = Date.parse('2026-12-01T04:00:00Z')
let now = START
const [asha, zoya] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-b', userId: 'zoya' }]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@example.com`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => {
  if (skip) return
  now = START
  await t.q(`DELETE FROM "CoworkerSchedule"`)
  await t.q(`DELETE FROM "Notification"`)
  await t.q(`DELETE FROM "CoworkerJob"`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{chat,tools}',true) ON CONFLICT DO NOTHING`)
})
const s = () => new Schedules({ db: t.db, now: () => now })
const make = async (who = asha, goal = 'Look at the tender site'): Promise<string> => {
  const r = await s().create(who, { kind: 'job', goal, coworkerId: 'w01', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '10:00' }, needsComputer: false })
  assert.ok(r.ok, JSON.stringify(r))
  return r.id
}
const DAY = 86_400_000
/** One day: it is started, and ends like this. */
async function day(id: string, end: { status: string; statusReason?: string; outcome?: string }): Promise<boolean> {
  now += DAY
  await s().startDue()
  const rows = await t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = $3, "outcome" = $4, "seenAt" = now() WHERE "scheduleId" = $1 AND "status" = 'queued' RETURNING "id"`, id, end.status, end.statusReason ?? null, end.outcome ?? null)
  return rows.length === 1
}
const state = async (id: string) => { const [r] = await t.q<{ status: string; statusReason: string | null }>(`SELECT "status","statusReason" FROM "CoworkerSchedule" WHERE "id" = $1`, id); return [r!.status, r!.statusReason] }
const bells = (who = asha) => t.q<{ title: string; body: string }>(`SELECT "title","body" FROM "Notification" WHERE "userId" = $1`, who.userId)

test('five mornings stuck, partly done or failed: paused, and told once', { skip }, async () => {
  const id = await make()
  const other = await make(zoya, 'Other firm')
  for (const e of [{ status: 'stopped', statusReason: 'It could not finish this by itself.' }, { status: 'done', outcome: 'partly' }, { status: 'failed' }, { status: 'stopped', statusReason: 'It kept repeating the same step, so it was stopped.' }, { status: 'stopped', statusReason: 'x' }]) {
    assert.equal(await day(id, e), true)
    await t.q(`UPDATE "CoworkerJob" SET "status" = 'done', "outcome" = 'worked', "seenAt" = now() WHERE "scheduleId" = $1`, other)
  }
  assert.equal(await day(id, { status: 'done' }), false, 'the sixth does not start')
  assert.deepEqual(await state(id), ['paused', 'stuck-many-times'])
  assert.deepEqual(await state(other), ['on', null])
  await day(id, { status: 'done' })
  const heard = await bells()
  assert.equal(heard.length, 1)
  assert.match(heard[0]!.body, /Look at the tender site[^]*did not get its work done five times in a row/)
  assert.deepEqual(await bells(zoya), [])
})

test('one good day, or one with nothing new, and the count begins again; a day the person stopped it does not count', { skip }, async () => {
  const id = await make()
  const bad = { status: 'stopped', statusReason: 'x' }
  for (const good of [{ status: 'done', outcome: 'worked' }, { status: 'done', outcome: 'nothing-new' }, { status: 'done' }]) {
    for (let i = 0; i < 4; i++) assert.equal(await day(id, bad), true)
    assert.equal(await day(id, { status: 'stopped', statusReason: STOPPED_BY_PERSON }), true)
    assert.equal(await day(id, good), true, JSON.stringify(good))
  }
  assert.deepEqual(await state(id), ['on', null])
  for (let i = 0; i < 5; i++) { assert.equal(await day(id, { status: 'failed' }), true); await day(id, { status: 'stopped', statusReason: STOPPED_BY_PERSON }) }
  assert.equal(await day(id, bad), false)
  assert.deepEqual(await state(id), ['paused', 'failed-many-times'])
})

test('turned on again, it gets five new tries', { skip }, async () => {
  const id = await make()
  for (let i = 0; i < 6; i++) await day(id, { status: 'failed' })
  assert.deepEqual(await state(id), ['paused', 'failed-many-times'])
  assert.equal(await s().turn(asha, id, true), true)
  for (let i = 0; i < 5; i++) assert.equal(await day(id, { status: 'failed' }), true, `try ${i}`)
  assert.equal(await day(id, { status: 'failed' }), false)
})

test('the list says how the last one ended, in one word and with its reason', { skip }, async () => {
  const id = await make()
  await day(id, { status: 'stopped', statusReason: 'It could not finish this by itself.' })
  const [v] = await s().list(asha)
  assert.deepEqual([v!.lastJob?.outcome, v!.lastJob?.why], ['stuck', 'It could not finish this by itself.'])
  assert.deepEqual(await t.db.tx((q) => lastOutcomes(q, 'firm-b', id, 5)), [], 'not for another firm')
})

test('the program itself writes down that something is not done, also when the model calls it done', { skip }, async () => {
  const run = async (script: Script): Promise<string | null> => {
    const w = await makeWorld(t, script)
    const { jobId } = await w.job('Read three pages')
    await w.drain()
    const [j] = await t.q<{ status: string; statusReason: string | null; outcome: string | null }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, jobId)
    return outcomeOf(j!)
  }
  assert.equal(await run(() => 'All read.'), 'worked')
  assert.equal(await run(() => ({ text: 'Two pages are read.', calls: [['job.finish', { state: 'done', notDone: 'the third page' }]] })), 'partly')
  assert.equal(await run(() => ({ text: 'I could not read them.', calls: [['job.finish', { state: 'stuck', notDone: 'I cannot open it' }]] })), 'stuck')
})
