// A repeating job a coworker made or paused is put back as it was, with the real gate, approvals and database.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { editSchedule, editSchema, NO_EXTRAS } from '../../../lib/coworkers/standing-set'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { askUndo } from '../../../lib/coworkers/undo'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  for (const id of ['asha', 'ravi']) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,'firm-a',$1,$1 || '@example.com','x','EMPLOYEE'::"Role",false,now())`, id)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','School','ACTIVE','MEDIUM','asha',now())`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) await t.q(`DELETE FROM "CoworkerSchedule"`) })

const [asha, ravi] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }]
const RULE = { every: 'day', time: '09:00' } as const
const GOAL = 'Look at the tender page'
const own = (now: () => number) => ownTools({ notes: new Notes({ db: t.db }), schedules: new Schedules({ db: t.db, now }), skills: new Skills({ db: t.db }), mates: new Mates({ db: t.db }), db: t.db })
const world = async (script: Script) => {
  const w = await makeWorld(t, (h) => (h.coworker === 'aside' ? 'Tenders' : script(h)), { more: (now) => own(now).filter((x) => x.id === 'schedules'), lookAfterMs: [0] })
  const sch = new Schedules({ db: t.db, now: () => w.s.clock.ms })
  const whole = async () => (await t.q<Record<string, unknown>>(`SELECT * FROM "CoworkerSchedule" ORDER BY "createdAt"`)).map(({ freshFrom: _f, byHand: _b, ...r }) => r)
  const act = async (id: string) => { const u = await askUndo(t.db, asha, id, new Date(w.s.clock.ms)); assert.ok(u.ok, JSON.stringify(u)); await w.sayYes(); await w.drain(); return (await t.q<{ status: string; reason: string | null; wayBack: unknown }>(`SELECT * FROM "CoworkerAction" WHERE "id" = $1`, u.id))[0]! }
  const step = async (action: string) => (await t.q<{ id: string; status: string; wayBack: { action: string; args: unknown } | null }>(`SELECT * FROM "CoworkerAction" WHERE "action" = $1 AND "undoes" IS NULL ORDER BY "createdAt" DESC LIMIT 1`, action))[0]!
  const work = async () => { await w.job('Take care of the tender page'); await w.drain(); await w.sayYes(); await w.drain() }
  const make = async (over: object = {}) => { const r = await sch.create(asha, { kind: 'job', goal: GOAL, coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: RULE, needsComputer: false, extras: { ...NO_EXTRAS, ...over } }); assert.ok(r.ok, JSON.stringify(r)); return r.id }
  return { ...w, sch, whole, act, step, work, make }
}

test('a repeating job a coworker made is taken back: it stands still and nothing starts any more', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['schedules.create', { goal: `  ${GOAL} `, rule: RULE, needsComputer: false }]] : 'It is made.'))
  await w.work()
  const [s] = await w.sch.list(asha)
  assert.deepEqual([s!.status, s!.goal], ['on', GOAL])
  const made = await w.step('create')
  assert.deepEqual(made.wayBack && [made.wayBack.action, made.wayBack.args], ['pause', { schedule: { id: s!.id, goal: GOAL } }])
  // Asked after a crash whether it is there: found, also with a space too many, so it is not made twice.
  const create = own(() => w.s.clock.ms).find((x) => x.id === 'schedules')!.actions.create!
  assert.deepEqual(await create.check!({ goal: `  ${GOAL} `, rule: RULE, needsComputer: false } as never, { ...asha, last: true } as never), { happened: 'yes' })
  assert.deepEqual(await askUndo(t.db, ravi, made.id, new Date(w.s.clock.ms)), { ok: false, why: 'not-found' })
  assert.equal((await w.act(made.id)).status, 'done')
  assert.equal((await w.sch.list(asha))[0]!.status, 'paused')
  w.s.clock.ms += 3 * 86_400_000
  assert.equal(await w.sch.startDue(), 0)
})

test('a pause is taken back: the same job goes on with the same times and limits', { skip }, async () => {
  let id = ''
  const w = await world((h) => (h.turn === 1 ? [['schedules.pause', { schedule: { id, goal: GOAL } }]] : 'It is paused.'))
  id = await w.make({ times: 7, endsOn: '2027-01-31', mode: 'watch' })
  const before = await w.whole()
  await w.work()
  assert.equal((await w.sch.list(asha))[0]!.status, 'paused')
  const back = await w.act((await w.step('pause')).id)
  assert.equal(back.status, 'done')
  assert.deepEqual(await w.whole(), before, 'as it was')
  assert.equal((back.wayBack as { action: string }).action, 'pause')
})

test('somebody changed it in between: nothing of theirs is touched, and they read why', { skip }, async () => {
  let id = ''
  const w = await world((h) => (h.turn === 1 ? [['schedules.pause', { schedule: { id, goal: GOAL } }]] : 'It is paused.'))
  const at = () => new Date(w.s.clock.ms)
  const told = async () => (await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerMessage" WHERE "role" = 'note' ORDER BY "seq" DESC LIMIT 1`))[0]?.text ?? ''
  /** Paused by the coworker, changed by the person, Undo pressed: refused, and their change stands. */
  const refused = async (change: (id: string) => Promise<unknown>, why: RegExp, over: object = {}) => {
    await t.q(`DELETE FROM "CoworkerSchedule"`)
    id = await w.make(over)
    await w.work()
    await change(id)
    const before = await w.whole()
    const u = await w.act((await w.step('pause')).id)
    assert.deepEqual([u.status, u.reason, u.wayBack], ['failed', 'changed-since', null])
    assert.deepEqual(await w.whole(), before)
    assert.match(await told(), why)
  }
  const edit = (change: object) => async (id: string) => assert.ok((await t.db.tx((q) => editSchedule(q, asha, id, editSchema.parse(change), at()))).ok)
  await refused(edit({ goal: 'Look at the other page' }), /its task is now "Look at the other page"/)
  await refused(edit({ rule: { every: 'day', time: '17:00' } }), /it now runs every day at 5 pm\./)
  await refused(edit({ endsOn: '2027-03-01' }), /its settings were changed/)
  await refused((id) => w.sch.turn(asha, id, true), /it is switched on already/)
  await refused((id) => t.q(`DELETE FROM "CoworkerSchedule" WHERE "id" = $1`, id), /it is not there any more/)
  // It stood still before the coworker came: its pause changed nothing, so there is nothing to take back.
  await t.q(`DELETE FROM "CoworkerSchedule"`)
  id = await w.make()
  await w.sch.turn(asha, id, false, 'results-not-read')
  await w.work()
  assert.equal((await w.step('pause')).wayBack, null)
  assert.equal((await w.sch.list(asha))[0]!.reason, 'results-not-read')
  // Its last day went by.
  await t.q(`DELETE FROM "CoworkerSchedule"`)
  id = await w.make({ endsOn: '2026-12-23' })
  await w.work()
  w.s.clock.ms += 3 * 86_400_000
  const late = await w.act((await w.step('pause')).id)
  assert.deepEqual([late.status, late.reason?.split(':')[0]], ['failed', 'its-last-day-is-over'])
  assert.deepEqual(w.faults, [])
})

test('one that was made has run some times since: that is no change of the person, and Undo still works', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 && h.goal.startsWith('Take care') ? [['schedules.create', { goal: GOAL, rule: RULE, needsComputer: false }]] : 'It is made.'))
  await w.work()
  await t.q(`UPDATE "CoworkerSchedule" SET "timesLeft" = 9`)
  const [s] = await w.sch.list(asha)
  w.s.clock.ms = s!.nextAt!.getTime() + 1000
  assert.equal(await w.sch.startDue(), 1)
  await w.drain()
  assert.equal((await t.q<{ timesLeft: number }>(`SELECT "timesLeft" FROM "CoworkerSchedule"`))[0]!.timesLeft, 8)
  assert.equal((await w.act((await w.step('create')).id)).status, 'done')
  assert.equal((await w.sch.list(asha))[0]!.status, 'paused')
  // The undo itself is taken back: it goes on.
  const undo = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "undoes" IS NOT NULL`)
  assert.equal((await w.act(undo[0]!.id)).status, 'done')
  assert.equal((await w.sch.list(asha))[0]!.status, 'on')
  assert.deepEqual(w.faults, [])
})

test('the coworker mixes up two repeating jobs: the wrong one is not paused', { skip }, async () => {
  let id = ''
  const w = await world((h) => (h.turn === 1 ? [['schedules.pause', { schedule: { id, goal: 'Another task' } }]] : 'It did not work.'))
  id = await w.make()
  await w.work()
  assert.deepEqual(await t.q(`SELECT "status","reason","wayBack" FROM "CoworkerAction" WHERE "action" = 'pause'`), [{ status: 'failed', reason: 'name-does-not-match', wayBack: null }])
  assert.equal((await w.sch.list(asha))[0]!.status, 'on')
})

test('switched on by the coworker: it goes on, Undo pauses it again; when it was on already there is nothing to undo', { skip }, async () => {
  let id = ''
  const w = await world((h) => (h.turn === 1 ? [['schedules.resume', { schedule: { id, goal: GOAL } }]] : 'It is on.'))
  id = await w.make()
  await w.work()
  const first = await w.step('resume')
  assert.deepEqual([first.status, first.wayBack], ['done', null])
  await w.sch.turn(asha, id, false)
  await w.work()
  assert.equal((await w.sch.list(asha))[0]!.status, 'on')
  const u = await w.act((await w.step('resume')).id)
  assert.deepEqual([u.status, (u.wayBack as { action: string }).action, (await w.sch.list(asha))[0]!.status], ['done', 'resume', 'paused'])
  assert.deepEqual(w.faults, [])
})
