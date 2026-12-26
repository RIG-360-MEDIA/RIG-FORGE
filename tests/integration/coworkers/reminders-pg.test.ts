// Reminders with many dates, promises proven by the words themselves, and the watch over everything that should go on.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { anyWorker, stillAlive, watchOver, watchWorker } from '../../../lib/coworkers/overseer'
import { dropReminder, makeReminder, markDate, moveDate, REMINDER_LIMITS, reminders, ringDue, waitingFor, type NewReminder } from '../../../lib/coworkers/reminders'
import { standingRound } from '../../../lib/coworkers/standing-round'
import { defineAction, type ToolDef } from '../../../lib/coworkers/tools'
import { standingTools } from '../../../lib/coworkers/tools-standing'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const [asha, ravi, zoya] = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'zoya' }]
/** A Tuesday, 11:30 in India. */
const NOW = Date.parse('2026-12-22T06:00:00Z')
const MINUTE = 60_000
const DAY = 86_400_000
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'EMPLOYEE']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x',$4::"Role",false,now())`, id, org, `${id}@example.com`, role)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (!skip) for (const table of ['CoworkerReminder', 'CoworkerSchedule', 'CoworkerFinding', 'CoworkerAlive', 'Notification']) await t.q(`DELETE FROM "${table}"`) })

test('a first text is put with a reminder from a job, and what lies there is not written over', { skip }, async () => {
  const made = await t.db.tx((q) => makeReminder(q, asha, { title: 'Metro bid', dates: [{ on: '2026-12-30', time: '15:00', what: 'Metro bid', due: true }] }, new Date(NOW)))
  assert.ok(made.ok)
  const [d] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerReminderDate" WHERE "reminderId" = $1`, made.id)
  const heard: string[] = []
  const w = await makeWorld(t, (h) => { heard.push(h.last); return h.turn <= 2 ? [['standing.text', { id: d!.id, text: h.turn === 1 ? 'Dear Sir, please find our bid.' : 'Something else entirely.' }]] : 'It lies ready.' }, { more: (now) => standingTools(t.db, now) })
  await w.job('Prepare the text for the metro bid')
  await w.drain()
  assert.equal((await t.db.tx((q) => reminders(q, asha)))[0]!.draft, 'Dear Sir, please find our bid.')
  assert.ok(heard.some((x) => /a text lies there already/.test(x)), heard.join('\n').slice(0, 600))
})

const at = (ms: number): Date => new Date(ms)
const make = (r: Partial<NewReminder> = {}, who = asha, now = NOW) => t.db.tx((q) => makeReminder(q, who, { title: 'School tender', dates: [{ on: '2027-01-05', time: '10:00', what: 'Site visit' }], ...r }, at(now)))
const list = (who = asha) => t.db.tx((q) => reminders(q, who))
const bells = (who = 'asha') => t.q<{ title: string; body: string; linkTo: string; read: boolean }>(`SELECT * FROM "Notification" WHERE "userId" = $1 ORDER BY "createdAt"`, who)
const TENDER = [['2026-12-20', 'Sale begins'], ['2026-12-28', 'Site visit'], ['2027-01-04', 'Last questions'], ['2027-01-06', 'Meeting'], ['2027-01-12', 'Sale ends'], ['2027-01-14', 'Bid'], ['2027-01-15', 'Opening']].map(([on, what]) => ({ on: on!, what: what!, time: '10:00' }))

test('one reminder for seven dates: each rings on its day, one is moved alone, one that is over is not rung', { skip }, async () => {
  assert.ok((await make({ dates: TENDER.map((d) => (d.what === 'Bid' ? { ...d, daysBefore: 3 } : d)) })).ok)
  const [r] = await list()
  assert.deepEqual([r!.next, r!.dates.map((d) => d.state)], ['2026-12-28 10:00', ['told', 'open', 'open', 'open', 'open', 'open', 'open']])
  const bid = r!.dates.find((d) => d.what === 'Bid')!
  const wait = async (day: string, time = '10:00'): Promise<number> => ringDue(t.db, at(Date.parse(`${day}T${time}:01+05:30`)))
  assert.equal(await wait('2026-12-28', '09:59'), 0)
  assert.equal(await wait('2026-12-28'), 1)
  assert.deepEqual((await bells()).map((b) => [b.title, b.body]), [['A reminder', 'Site visit (School tender): today, 10:00']])
  await t.q(`UPDATE "Notification" SET "read" = true`)
  // A change notice moves the bid.
  assert.equal(await t.db.tx((q) => moveDate(q, asha, bid.id, '2027-01-20', '15:00', at(NOW))), 'moved')
  const moved = (await list())[0]!
  assert.deepEqual(moved.dates.filter((d) => d.movedFrom !== null).map((d) => [d.what, d.on, d.time, d.movedFrom]), [['Bid', '2027-01-20', '15:00', '2027-01-14 10:00']])
  assert.equal(moved.dates.length, 7)
  // The machine was off for two dates: one note names both.
  assert.equal(await wait('2027-01-07'), 1)
  assert.equal((await bells()).at(-1)!.body, 'Last questions (School tender): was on 2027-01-04\nMeeting (School tender): was on 2027-01-06')
  await t.q(`UPDATE "Notification" SET "read" = true`)
  assert.equal(await wait('2027-01-17', '15:00'), 1)
  assert.match((await bells()).at(-1)!.body, /Bid \(School tender\): in 3 days/)
  assert.equal((await list())[0]!.dates.find((d) => d.what === 'Bid')!.state, 'open')
  assert.equal(await wait('2027-01-20', '15:00'), 1)
  assert.match((await bells()).at(-1)!.body, /Bid \(School tender\): today, 15:00/)
  assert.equal(await wait('2027-02-20'), 0)
  assert.deepEqual((await list())[0]!.dates.map((d) => d.state), Array(7).fill('told'))
})

test('several at once: one note, not a row of bells; several workers ring once', { skip }, async () => {
  for (let i = 0; i < 6; i++) assert.ok((await make({ title: `Thing ${i}`, dates: [{ on: '2026-12-23', time: `10:0${i}`, what: `Thing ${i}` }] })).ok)
  assert.ok((await make({ title: 'Other' }, ravi)).ok)
  const later = at(Date.parse('2026-12-23T10:02:30+05:30'))
  await Promise.all([1, 2, 3, 4].map(() => ringDue(t.db, later)))
  assert.deepEqual((await bells()).map((b) => b.title), ['3 reminders'])
  // Not read yet: the next note takes its place and still names the first three.
  await ringDue(t.db, at(Date.parse('2026-12-23T10:09:00+05:30')))
  assert.deepEqual((await bells()).map((b) => [b.title, b.body.split('\n').length, b.body.split('\n').at(-1)]), [['6 reminders', 5, 'and 2 more']])
  assert.equal((await bells('ravi')).length, 0)
})

test('ticked, dropped and taken back; nobody else can see or touch it', { skip }, async () => {
  assert.ok((await make({ dates: TENDER, draft: 'Dear Ravi, here are the drawings.' })).ok)
  const [r] = await list()
  const [, visit, questions] = r!.dates
  for (const who of [ravi, zoya]) {
    assert.deepEqual(await list(who), [])
    assert.equal(await t.db.tx((q) => markDate(q, who, visit!.id, 'done', at(NOW))), false)
    assert.equal(await t.db.tx((q) => moveDate(q, who, visit!.id, '2027-03-01', '10:00', at(NOW))), 'not-found')
    assert.equal(await t.db.tx((q) => dropReminder(q, who, r!.id)), false)
  }
  assert.equal(await t.db.tx((q) => markDate(q, asha, visit!.id, 'done', at(NOW))), true)
  assert.equal(await t.db.tx((q) => markDate(q, asha, questions!.id, 'dropped', at(NOW))), true)
  assert.equal(await ringDue(t.db, at(Date.parse('2027-01-05T10:00:00+05:30'))), 0)
  assert.equal(await t.db.tx((q) => markDate(q, asha, questions!.id, 'open', at(NOW))), true)
  assert.equal(await ringDue(t.db, at(Date.parse('2027-01-05T10:00:00+05:30'))), 1)
  assert.match((await bells())[0]!.body, /A draft is ready/)
  assert.equal(await t.db.tx((q) => dropReminder(q, asha, r!.id)), true)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerReminderDate"`)).length, 0)
})

test('what cannot be a reminder is refused with a reason', { skip }, async () => {
  const one = (on: string, time = '10:00') => make({ dates: [{ on, time, what: 'x' }] })
  assert.deepEqual(await one('2026-12-21'), { ok: false, why: 'all-in-the-past' })
  for (const [on, time] of [['2027-02-30', '10:00'], ['soon', '10:00'], ['2027-01-05', '25:00']]) assert.deepEqual(await one(on!, time), { ok: false, why: 'not-a-day' })
  assert.deepEqual(await make({ title: '  ' }), { ok: false, why: 'empty' })
  assert.deepEqual(await make({ dates: [] }), { ok: false, why: 'empty' })
  assert.deepEqual(await make({ dates: Array(REMINDER_LIMITS.dates + 1).fill(TENDER[1]) }), { ok: false, why: 'too-many-dates' })
  await Promise.all(Array.from({ length: REMINDER_LIMITS.open + 3 }, (_, i) => make({ title: `Thing ${i}` })))
  assert.deepEqual(await make({ title: 'One more' }), { ok: false, why: 'too-many-reminders' })
  assert.equal((await list()).length, REMINDER_LIMITS.open)
  assert.ok((await make({}, ravi)).ok, 'another person has their own number')
  const [r] = await list()
  assert.equal(await t.db.tx((q) => moveDate(q, asha, r!.dates[0]!.id, '2026-12-01', '10:00', at(NOW))), 'in-the-past')
})

test('someone who left hears nothing', { skip }, async () => {
  await make({ dates: [{ on: '2026-12-23', time: '10:00', what: 'x' }] })
  await ringDue(t.db, at(NOW + 2 * DAY), async () => false)
  assert.equal((await bells()).length, 0)
  assert.equal(await ringDue(t.db, at(NOW + 2 * DAY)), 0)
})

const paper: ToolDef = { id: 'paper', name: 'Paper', actions: { read: defineAction({ risk: 'R', args: z.strictObject({}), summary: () => 'Read the tender', run: async () => ({ result: { pages: [{ no: 3, text: 'Site visit on 12.01.2027 at 11:00 am. Bids by 20 January 2027. Opened on Friday.' }] }, label: 'work', outsideText: true }) }) } }
const world = (script: Script) => makeWorld(t, script, { more: (now) => [paper, ...standingTools(t.db, now)] })
const day = (on: string, what: string, quote: string, from: string | null = null, time: string | null = null) => ({ on, time, what, quote, from, daysBefore: null })
const remind = (dates: unknown[], over: Record<string, unknown> = {}) => ['standing.remind', { title: 'The drawings', dates, waitFor: null, draft: null, ...over }] as [string, unknown]
const tries = (jobId: string) => t.q<{ status: string; reason: string }>(`SELECT "status","reason" FROM "CoworkerAction" WHERE "jobId" = $1 AND "action" = 'remind' ORDER BY "createdAt", "requestKey"`, jobId)

test('a promise in the talk becomes a reminder with the draft; nothing is sent and nothing waits', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [remind([day('2026-12-25', 'Send the drawings to Ravi', 'I will send Ravi the drawings on Friday')], { draft: 'Dear Ravi, here are the drawings.' })] : 'Noted.'))
  const { jobId } = await w.job('Note this: I will send Ravi the drawings on Friday. What is still missing?')
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'done')
  const [r] = await list()
  assert.deepEqual([r!.title, r!.draft, r!.jobId, r!.dates.map((d) => [d.on, d.time, d.quote])], ['The drawings', 'Dear Ravi, here are the drawings.', jobId, [['2026-12-25', '09:00', 'I will send Ravi the drawings on Friday']]])
  await ringDue(t.db, at(Date.parse('2026-12-25T09:00:00+05:30')))
  assert.deepEqual((await bells()).map((b) => b.body), ['Send the drawings to Ravi (The drawings): today, 09:00. A draft is ready'])
  assert.deepEqual(w.s.world.effects, [])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerJob"`)).length, 1)
})

test('a made-up promise, day, time, person or step gives no reminder', { skip }, async () => {
  const quote = 'I will send Ravi the drawings on Friday at 4 pm'
  const bad: Array<[RegExp, unknown[], Record<string, unknown>?]> = [
    [/were not said/, [day('2026-12-25', 'x y', 'I will pay on Friday')]], [/another day/, [day('2026-12-26', 'x y', quote)]], [/another time/, [day('2026-12-25', 'x y', quote, null, '09:00')]], [/name no day/, [day('2026-12-25', 'x y', 'I will send Ravi')]],
    [/must name the person/, [day('2026-12-25', 'x y', quote)], { waitFor: { person: 'Meera', subject: 'drawings' } }], [/were not said/, [day('2027-01-12', 'x y', 'Site visit on 12.01.2027', 't9c0')]], [/name no day/, [day('2026-12-25', 'x y', 'Opened on Friday', 't1c0')]],
    [/were not said/, [day('2027-01-12', 'x y', 'Site visit on 12.01.2027')]],
  ]
  const w = await world((h) => (h.turn === 1 ? [['paper.read', {}]] : h.turn === 2 ? bad.map(([, d, o]) => remind(d, o)) : 'ok'))
  const { jobId } = await w.job(`${quote}.`)
  await w.drain()
  const got = await tries(jobId)
  assert.equal(got.length, bad.length)
  for (const [i, [why]] of bad.entries()) { assert.equal(got[i]!.status, 'failed'); assert.match(got[i]!.reason, why) }
  assert.deepEqual(await list(), [])
})

test('all dates of a paper in one call, with the time that stands there; the reminder is marked as from outside', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['paper.read', {}]] : h.turn === 2 ? [remind([day('2027-01-12', 'Site visit', 'Site visit on 12.01.2027 at 11:00 am', 't1c0'), day('2027-01-20', 'Bid', 'Bids by 20 January 2027', 't1c0')])] : 'ok'))
  await w.job('Remind me of all dates')
  await w.drain()
  const [r] = await list()
  assert.deepEqual([r!.fromOutside, r!.dates.map((d) => [d.on, d.time, d.what])], [true, [['2027-01-12', '11:00', 'Site visit'], ['2027-01-20', '09:00', 'Bid']]])
})

test('"wait for Ravi’s approval of Q-184 by Thursday", said later in the talk: known by person and subject', { skip }, async () => {
  const words = 'Wait for Ravi’s approval of Q-184 by Thursday'
  const w = await world((h) => (/Wait for/.test(h.last) ? [remind([day('2026-12-31', 'Approval of Q-184', words)], { waitFor: { person: 'Ravi', subject: 'Q-184' } })] : 'ok'))
  const { jobId } = await w.job('Hello there')
  await w.drain()
  w.s.clock.ms += 5 * DAY // a Sunday: Thursday now means another week
  assert.ok((await say(t.db, asha, jobId, words, at(w.s.clock.ms))).ok)
  await w.drain()
  assert.deepEqual((await tries(jobId)).map((x) => x.status), ['done', 'done'], 'it asked twice')
  assert.equal((await list()).length, 1, 'and it is still one reminder')
  assert.deepEqual((await t.db.tx((q) => waitingFor(q, asha))).map((x) => [x.person, x.subject]), [['Ravi', 'Q-184']])
  assert.deepEqual(await t.db.tx((q) => waitingFor(q, ravi)), [])
})

// --- the watch ---------------------------------------------------------------------------------------------------------

const repeat = (id: string, nextAt: number, who = asha) => t.q(`INSERT INTO "CoworkerSchedule" ("id","organizationId","userId","kind","coworkerId","modelId","goal","rule","status","nextAt","createdAt") VALUES ($1,$2,$3,'job','w03','qwen',$4,'{"every":"day","time":"09:00"}'::jsonb,'on',$5::timestamptz,now())`, id, who.orgId, who.userId, `Goal of ${id}`, at(nextAt).toISOString())
const watch = (ms: number) => watchOver(t.db, at(ms))

test('a repeating job that did not start is told once, again only when it comes back after a day', { skip }, async () => {
  await repeat('s1', NOW - 40 * MINUTE)
  await repeat('s2', NOW - 5 * MINUTE)
  await repeat('s3', NOW - 40 * MINUTE, zoya)
  assert.equal((await Promise.all([1, 2, 3].map(() => watch(NOW)))).reduce((a, b) => a + b), 2, 'several workers, told once')
  assert.deepEqual((await bells()).map((b) => [b.title, b.body]), [['A job needs a look', '"Goal of s1" should have started and did not.']])
  assert.equal((await bells('zoya')).length, 1)
  for (let i = 1; i < 5; i++) assert.equal(await watch(NOW + i * MINUTE), 0, 'it lasts: not told again')
  await t.q(`UPDATE "CoworkerSchedule" SET "nextAt" = $1::timestamptz`, at(NOW + DAY).toISOString())
  assert.equal(await watch(NOW + 10 * MINUTE), 0)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerFinding" WHERE "overAt" IS NULL`)).length, 0)
  await t.q(`UPDATE "CoworkerSchedule" SET "nextAt" = $1::timestamptz WHERE "id" <> 's2'`, at(NOW - DAY).toISOString())
  assert.equal(await watch(NOW + 20 * MINUTE), 0, 'back within a day')
  await t.q(`UPDATE "CoworkerSchedule" SET "nextAt" = $1::timestamptz`, at(NOW + 9 * DAY).toISOString())
  await watch(NOW + 30 * MINUTE)
  await t.q(`UPDATE "CoworkerSchedule" SET "nextAt" = $1::timestamptz`, at(NOW).toISOString())
  assert.equal(await watch(NOW + 2 * DAY), 3)
})

test('many at once are one note', { skip }, async () => {
  for (let i = 0; i < 30; i++) await repeat(`m${i}`, NOW - DAY)
  assert.equal(await watch(NOW), 30)
  const all = await bells()
  assert.deepEqual([all.length, all[0]!.title, / and 27 more\.$/.test(all[0]!.body)], [1, '30 jobs need a look', true])
})

test('a job that waits for nothing is found; one that waits for a yes, a helper or the model is not', { skip }, async () => {
  const w = await world(() => 'ok')
  const long = at(w.s.clock.ms - 3 * 60 * MINUTE).toISOString()
  const job = async (status: string, o: { reason?: string; parent?: string } = {}): Promise<string> => { const { jobId } = await w.s.job({ status }); await t.q(`UPDATE "CoworkerJob" SET "updatedAt" = $2::timestamptz, "statusReason" = $3, "parentJobId" = $4, "goal" = $1 WHERE "id" = $1`, jobId, long, o.reason ?? null, o.parent ?? null); return jobId }
  const act = (jobId: string) => t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","expiresAt","createdAt") VALUES ($1,'firm-a',$1,'t1c0','mail','send','S','{}'::jsonb,repeat('0',64),'x','waiting',now() + interval '1 day',now())`, jobId)
  const lost = await job('waiting', { reason: 'needs-a-yes' })
  await act(await job('waiting', { reason: 'needs-a-yes' }))
  const lead = await job('waiting', { reason: 'waiting-for-helper' })
  await act(await job('waiting', { reason: 'needs-a-yes', parent: lead }))
  const leadOfNone = await job('waiting', { reason: 'waiting-for-helper' })
  await job('done', { parent: leadOfNone })
  const queued = await job('queued')
  const later = await job('queued')
  await t.q(`UPDATE "CoworkerJob" SET "notBefore" = $2::timestamptz WHERE "id" = $1`, later, at(w.s.clock.ms + DAY).toISOString())
  const dead = await job('working')
  await t.q(`UPDATE "CoworkerJob" SET "leaseUntil" = $2::timestamptz WHERE "id" = $1`, dead, long)
  const busy = await job('working')
  await t.q(`UPDATE "CoworkerJob" SET "leaseUntil" = $2::timestamptz WHERE "id" = $1`, busy, at(w.s.clock.ms + MINUTE).toISOString())
  await watch(w.s.clock.ms)
  assert.deepEqual((await t.q<{ kind: string; about: string }>(`SELECT "kind","about" FROM "CoworkerFinding"`)).map((f) => `${f.kind} ${f.about}`).sort(), [`not-taken-up ${dead}`, `not-taken-up ${queued}`, `waits-for-nothing ${leadOfNone}`, `waits-for-nothing ${lost}`].sort())
})

test('no worker at all: seen from outside, told once to those it holds up and to the admins', { skip }, async () => {
  const w = await world(() => 'ok')
  await w.s.job({ status: 'queued' })
  assert.equal(await t.db.tx((q) => anyWorker(q, at(NOW))), false)
  for (let i = 0; i < 4; i++) assert.equal(await watchWorker(t.db, at(NOW + i * MINUTE)), 'away')
  assert.deepEqual([(await bells()).map((b) => b.title), (await bells('boss')).length, (await bells('ravi')).length, (await bells('zoya')).length], [['Coworkers are away'], 1, 0, 0])
  await stillAlive(t.db, 'w1', at(NOW + 5 * MINUTE))
  assert.equal(await watchWorker(t.db, at(NOW + 6 * MINUTE)), 'at-work')
  assert.equal(await watchWorker(t.db, at(NOW + 20 * MINUTE)), 'away')
  assert.equal((await bells('boss')).length, 1, 'the same day: not told again')
})

test('the round of a worker: says that it is there, rings, watches every five minutes, and one broken part stops no other', { skip }, async () => {
  let now = NOW
  const faults: string[] = []
  const round = standingRound(t.db, async () => true, (part) => { faults.push(part) }, () => now)
  await repeat('s1', NOW - 60 * MINUTE)
  await make({ dates: [{ on: '2026-12-22', time: '11:31', what: 'Call' }] })
  now += 61_000
  await round()
  assert.equal(await t.db.tx((q) => anyWorker(q, at(now))), true)
  assert.deepEqual((await bells()).map((b) => b.title), ['A reminder'], 'the watch waits a little after a start')
  now += 5 * MINUTE
  await round()
  assert.deepEqual((await bells()).map((b) => b.title).sort(), ['A job needs a look', 'A reminder'])
  await t.q(`ALTER TABLE "CoworkerReminderDate" RENAME TO "away"`)
  now += 6 * MINUTE
  await t.q(`UPDATE "CoworkerSchedule" SET "id" = 's9'`)
  await round()
  await t.q(`ALTER TABLE "away" RENAME TO "CoworkerReminderDate"`)
  assert.deepEqual(faults, ['reminders'])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerFinding" WHERE "about" = 's9'`)).length, 1)
})
