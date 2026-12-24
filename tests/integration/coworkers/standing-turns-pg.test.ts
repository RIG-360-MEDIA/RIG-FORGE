// Where two parts meet: a run that is tried again within minutes, pages that stay unread, and watches in the same list,
// together with "only so many times", "nothing new", unread results and better wording.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Schedules, type ScheduleInput } from '../../../lib/coworkers/schedules'
import { mayBeQuiet } from '../../../lib/coworkers/standing'
import { lastOutcomes } from '../../../lib/coworkers/standing-outcome'
import { editSchedule, endSchedule, neverRead, NO_EXTRAS, runNow, type Extras } from '../../../lib/coworkers/standing-set'
import { standingTools } from '../../../lib/coworkers/tools-standing'
import { turnEnded } from '../../../lib/coworkers/turns'
import { lookOver } from '../../../lib/coworkers/wording'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
const [MINUTE, DAY] = [60_000, 86_400_000]
const NINE = Date.parse('2026-12-21T03:30:00Z')
let now = NINE
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','asha','asha@example.com','x','EMPLOYEE',false,now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{chat,tools}',true) ON CONFLICT DO NOTHING`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => {
  if (skip) return
  now = NINE
  for (const table of ['CoworkerSchedule', 'CoworkerOffer', 'Notification', 'CoworkerJob']) await t.q(`DELETE FROM "${table}"`)
})
const s = () => new Schedules({ db: t.db, now: () => now })
const make = async (goal: string, extras: Partial<Extras> = {}, over: Partial<ScheduleInput> = {}): Promise<string> => {
  const r = await s().create(asha, { kind: 'job', goal, coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '10:00' }, needsComputer: false, extras: { ...NO_EXTRAS, ...extras }, ...over })
  assert.ok(r.ok, JSON.stringify(r))
  return r.id
}
const row = async (id: string) => (await t.q<{ status: string; statusReason: string | null; nextAt: Date | null; timesLeft: number | null; badRuns: number }>(`SELECT * FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]!
interface JobRow { id: string; organizationId: string; userId: string; coworkerId: string; goal: string; scheduleId: string; createdAt: Date; status: string; outcome: string | null }
const jobs = (id: string) => t.q<JobRow>(`SELECT * FROM "CoworkerJob" WHERE "scheduleId" = $1 ORDER BY "createdAt"`, id)
const due = async (id: string): Promise<number> => { now = (await row(id)).nextAt!.getTime() + 1000; return s().startDue() }
/** Ends the newest run as the runner does. `began`: it had taken a step. */
async function end(id: string, status: 'done' | 'failed', o: { began?: boolean; outcome?: string } = {}): Promise<void> {
  const j = (await jobs(id)).at(-1)!
  if (o.began) await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt","startedAt") VALUES ($1,'firm-a',$2,'t1c0','web','read','R','{}'::jsonb,repeat('0',64),'x',$3,now(),now())`, `a-${j.id}`, j.id, status === 'done' ? 'done' : 'failed')
  await t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = $3, "outcome" = $4 WHERE "id" = $1`, j.id, status, status === 'failed' ? 'It broke.' : null, o.outcome ?? null)
  await t.db.tx((q) => turnEnded(q, j, status, new Date(now)))
}

test('only three times: a run that broke before it did anything does not use one up', { skip }, async () => {
  const id = await make('Look at the tender page', { times: 3 })
  assert.equal(await due(id), 1)
  assert.equal((await row(id)).timesLeft, 2)
  await end(id, 'failed')
  assert.deepEqual([(await row(id)).timesLeft, (await row(id)).status, (await jobs(id))[0]!.outcome], [3, 'on', 'tried-again'])
  assert.equal(await due(id), 1)
  await end(id, 'done', { began: true, outcome: 'worked' })
  assert.deepEqual([(await row(id)).timesLeft, (await jobs(id)).length], [2, 2])
})

test('the last of so many times, and the last day: it is still tried again, then it is over', { skip }, async () => {
  for (const [extras, why] of [[{ times: 1 }, 'done-so-often'], [{ endsOn: '2026-12-21' }, 'its-last-day']] as const) {
    now = NINE
    const id = await make(`Look at the page: ${why}`, extras)
    assert.equal(await due(id), 1)
    assert.deepEqual([(await row(id)).status, (await row(id)).statusReason], ['ended', why])
    await end(id, 'failed')
    assert.deepEqual([(await row(id)).status, Math.round(((await row(id)).nextAt!.getTime() - now) / MINUTE)], ['on', 5], why)
    assert.equal(await due(id), 1)
    await end(id, 'done', { began: true })
    assert.deepEqual([(await row(id)).status, (await row(id)).statusReason, (await jobs(id)).length], ['ended', why, 2])
  }
})

test('the person said that the goal is reached: a run that breaks does not bring it back', { skip }, async () => {
  const id = await make('Look at the tender page', { doneWhen: 'the tender has closed' })
  await due(id)
  assert.equal(await t.db.tx((q) => endSchedule(q, asha, id, 'goal-met', new Date(now))), true)
  await end(id, 'failed')
  assert.deepEqual([(await row(id)).status, (await row(id)).nextAt], ['ended', null])
})

test('quick new tries are no bad days, no unread results and no reason for other words', { skip }, async () => {
  const id = await make('Look at the tender page')
  const offered = () => t.db.tx((q) => lastOutcomes(q, 'firm-a', id, 9))
  await due(id)
  for (let i = 0; i < 3; i++) { await end(id, 'failed'); await due(id) }
  await end(id, 'failed', { began: true })
  assert.equal((await jobs(id)).length, 4)
  assert.deepEqual(await offered(), ['failed'], 'one day, one bad run')
  assert.equal(await lookOver(t.db, new Date(now)), 0, 'one bad day is not two')
  const later = new Date(now + 40 * DAY)
  const unread = () => t.db.tx((q) => neverRead(q, { id, organizationId: 'firm-a', userId: 'asha' }, later))
  for (let i = 0; i < 4; i++) { await due(id); await end(id, 'done', { began: true, outcome: 'worked' }) }
  assert.deepEqual([(await jobs(id)).length, await unread()], [8, false], 'four results to read, not eight')
  await due(id); await end(id, 'done', { began: true, outcome: 'worked' })
  assert.equal(await unread(), true)
})

test('two bad days are two, also with quick tries between them', { skip }, async () => {
  const id = await make('Look at the tender page')
  for (let day = 0; day < 2; day++) { await due(id); await end(id, 'failed'); await due(id); await end(id, 'failed', { began: true }) }
  assert.equal(await lookOver(t.db, new Date(now)), 1)
})

test('the look after five runs waits for five real ones', { skip }, async () => {
  const id = await make('Look at the tender page')
  const night = async (): Promise<Date | null> => {
    await lookOver(t.db, new Date(Math.floor(now / DAY) * DAY + DAY - 3 * 3_600_000)) // half past two at night in India
    return (await t.q<{ lookedAt: Date | null }>(`SELECT "lookedAt" FROM "CoworkerSchedule" WHERE "id" = $1`, id))[0]!.lookedAt
  }
  await due(id)
  await end(id, 'failed')
  for (let i = 0; i < 4; i++) { await due(id); await end(id, 'done', { began: true, outcome: 'worked' }) }
  assert.deepEqual([(await jobs(id)).length, await night()], [5, null])
  await due(id)
  await end(id, 'done', { began: true, outcome: 'worked' })
  assert.notEqual(await night(), null)
})

test('changed by the person: it gets five new tries, however it was counted', { skip }, async () => {
  const id = await make('Look at the tender page')
  await t.q(`UPDATE "CoworkerSchedule" SET "badRuns" = 5 WHERE "id" = $1`, id)
  assert.ok((await t.db.tx((q) => editSchedule(q, asha, id, { rule: { every: 'day', time: '11:00' } }, new Date(now)))).ok)
  assert.equal((await row(id)).badRuns, 5, 'another time is not another task')
  assert.ok((await t.db.tx((q) => editSchedule(q, asha, id, { goal: 'Look at the page of the city' }, new Date(now)))).ok)
  assert.equal(await due(id), 1)
  await t.q(`UPDATE "CoworkerSchedule" SET "badRuns" = 5 WHERE "id" = $1`, id)
  await end(id, 'done', { began: true })
  assert.equal((await row(id)).badRuns, 0)
})

const world = async (script: Script) => {
  const w = await makeWorld(t, script, { more: (at) => [...standingTools(t.db, at)] })
  ;(w.main as unknown as { cfg: { notify: unknown } }).cfg.notify = turnEnded
  const day = async (id: string): Promise<JobRow & { answer: string }> => {
    w.s.clock.ms = (await row(id)).nextAt!.getTime() + 1000
    await new Schedules({ db: t.db, now: () => w.s.clock.ms }).startDue()
    await w.drain()
    return (await jobs(id)).at(-1)! as JobRow & { answer: string }
  }
  return { ...w, day }
}
const quiet: Script = (h) => (h.turn === 1 ? [['standing.notes', { notes: 'same as before', nothingNew: true }]] : 'Nothing new.')
const bells = () => t.q<{ body: string }>(`SELECT "body" FROM "Notification"`)

test('a page that was not read for days: this is said, and never "nothing new"', { skip }, async () => {
  const w = await world(quiet)
  const id = await make('Look at http://city.example/notices')
  assert.equal((await w.day(id)).outcome, 'nothing-new')
  assert.equal((await bells()).length, 0)
  await t.q(`UPDATE "CoworkerSchedule" SET "openParts" = $2::jsonb WHERE "id" = $1`, id, JSON.stringify({ open: [{ address: 'http://city.example/notices', since: '2026-12-19T04:00:00.000Z', why: 'timeout' }], known: [] }))
  const j = await w.day(id)
  assert.equal(j.outcome, 'worked', 'not nothing-new, and no part of today is missing either')
  assert.match(j.answer, /Still open, not read:\n- http:\/\/city\.example\/notices/)
  assert.equal((await bells()).length, 1)
})

test('it works again: who heard of the fault hears this too, also when nothing is new', { skip }, async () => {
  const w = await world(quiet)
  const id = await make('Look at the notices')
  await t.q(`UPDATE "CoworkerSchedule" SET "runFault" = 'It broke.', "badRuns" = 2 WHERE "id" = $1`, id)
  assert.equal((await w.day(id)).outcome, 'nothing-new')
  assert.deepEqual((await bells()).map((b) => b.body), ['It works again. Look at the notices'])
  await w.day(id)
  assert.equal((await bells()).length, 1, 'said once')
})

test('the second reader who could not look does not make a quiet run loud; a page that could not be read does', { skip }, async () => {
  const id = await make('Look at the notices')
  await due(id)
  const j = (await jobs(id))[0]!
  const step = (n: string, tool: string) => t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt") VALUES ($1,'firm-a',$2,$1,$3,'look','R','{}'::jsonb,repeat('0',64),'x','failed',now())`, `${j.id}-${n}`, j.id, tool)
  await step('r', 'review')
  assert.equal(await t.db.tx((q) => mayBeQuiet(q, 'firm-a', j.id)), true)
  await step('w', 'web')
  assert.equal(await t.db.tx((q) => mayBeQuiet(q, 'firm-a', j.id)), false)
})

test('a watch in the same list is not run by hand and not changed like a repeating job', { skip }, async () => {
  const id = await make('Tell me when the page changes')
  await t.q(`UPDATE "CoworkerSchedule" SET "kind" = 'page', "rule" = '{"every":"hours","hours":6}'::jsonb WHERE "id" = $1`, id)
  assert.deepEqual(await t.db.tx((q) => runNow(q, asha, id, new Date(now))), { ok: false, why: 'only-by-itself' })
  assert.deepEqual(await t.db.tx((q) => editSchedule(q, asha, id, { goal: 'Something else' }, new Date(now))), { ok: false, why: 'is-a-watch' })
  assert.deepEqual((await s().list(asha)).map((x) => [x.kind, x.when]), [['page', 'Every 6 hours']])
  assert.equal((await jobs(id)).length, 0)
})
