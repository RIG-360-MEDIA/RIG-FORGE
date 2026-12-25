// What the program notices by itself and only puts before the person: a weekly habit, a job worth repeating, their own word, a tool that keeps failing.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { healthOf, OFTEN, troubles } from '../../../lib/coworkers/health'
import { offersFor } from '../../../lib/coworkers/offer-take'
import { makeOffer } from '../../../lib/coworkers/offers'
import { watchOver } from '../../../lib/coworkers/overseer'
import { noteOwnWords, type TaskMaker } from '../../../lib/coworkers/own-word'
import { reminders } from '../../../lib/coworkers/reminders'
import { mayOfferRepeat, offerHabits } from '../../../lib/coworkers/repeat-offer'
import { Schedules } from '../../../lib/coworkers/schedules'
import { NotDoneError } from '../../../lib/coworkers/tools'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
const HOUR = 3_600_000
const DAY = 24 * HOUR
// A Friday, ten in the morning in India.
const FRIDAY = Date.parse('2026-12-18T04:30:00Z')
let now = FRIDAY
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, boss, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org, role] of [['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['boss', 'firm-a', 'ADMIN'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$1 || '@example.com','x',$3::"Role",false,now())`, id, org, role)
  for (const [id, org, lead] of [['p1', 'firm-a', 'asha'], ['p2', 'firm-a', 'boss'], ['p3', 'firm-b', 'zoya']]) await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ($1,$2,'House ' || $1,'ACTIVE','MEDIUM',$3,now())`, id, org, lead)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','q','q','http://x',true,60000,4000,0,0,'{tools}',true) ON CONFLICT DO NOTHING`)
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { now = FRIDAY; if (!skip) for (const table of ['CoworkerAction', 'CoworkerJob', 'CoworkerOffer', 'CoworkerOfferKind', 'CoworkerSchedule', 'CoworkerReminder', 'CoworkerFinding', 'Notification']) await t.q(`DELETE FROM "${table}"`) })

const here = async (): Promise<boolean> => true
const job = async (goal: string, at = now, o: { who?: typeof asha; coworker?: string; status?: string; project?: string; schedule?: boolean; standing?: object } = {}): Promise<string> => {
  const id = randomUUID()
  const who = o.who ?? asha
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","projectId","mode","standing","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,$4,$5,$6,'qwen',$7,$8,$9::jsonb,$10::timestamptz,$10::timestamptz,$10::timestamptz + interval '7 days')`, id, who.orgId, who.userId, o.coworker ?? 'w06', goal, o.status ?? 'done', o.project ?? null, o.schedule ? 'prepare' : null, o.standing ? JSON.stringify(o.standing) : null, new Date(at).toISOString())
  return id
}
const did = async (jobId: string, many: number, o: { tool?: string; action?: string; status?: string; reason?: string | null; at?: number; who?: typeof asha } = {}) => {
  for (let i = 0; i < many; i++) await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","args","hash","risk","summary","status","reason","createdAt") VALUES ($1,$2,$3,$1,$4,$5,'{}'::jsonb,repeat('a',64),'R','Read the mail of Meera Shah',$6,$7,$8::timestamptz)`, randomUUID(), (o.who ?? asha).orgId, jobId, o.tool ?? 'tasks', o.action ?? 'list', o.status ?? 'done', o.reason ?? null, new Date(o.at ?? now).toISOString())
}
const says = (jobId: string, text: string, at = now) => t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ($1,'firm-a',$2,'person',$3,$4::timestamptz)`, randomUUID(), jobId, text, new Date(at).toISOString())
const offers = (make: TaskMaker | null = null) => offersFor(t.db, () => now, make)
const cards = (who = asha) => offers().list(who)
const habits = (still = here) => offerHabits(t.db, new Date(now), still)
const ASK = 'Make the site report for all open projects'

test('asked on three Fridays: one card, and yes makes the weekly job in the same words', { skip }, async () => {
  await job(ASK, FRIDAY - 14 * DAY); await job('Please make the site report for all my open projects', FRIDAY - 7 * DAY)
  assert.equal(await habits(), 0, 'twice is not a habit')
  await job(ASK, FRIDAY, { project: 'p1' })
  now += HOUR
  const made = await Promise.all([habits(), habits(), habits()])
  assert.equal(made.reduce((a, b) => a + b, 0), 1, 'also with three workers')
  const [card] = await cards()
  assert.deepEqual([card!.kind, card!.title, card!.body.time], ['repeat', 'Shall this be done every Friday by itself?', '09:30'])
  assert.match(card!.why, /on three Fridays: "Make the site report/)
  assert.deepEqual(await cards(ravi), [])
  const list = () => new Schedules({ db: t.db, now: () => now }).list(asha)
  assert.deepEqual(await list(), [], 'nothing before the yes')
  const r = await offers().yes(asha, card!.id)
  assert.ok(r.ok, JSON.stringify(r))
  const [s] = await list()
  assert.deepEqual([s!.goal, s!.rule, s!.coworkerId, s!.extras.mode, s!.nextAt!.toISOString()], [ASK, { every: 'week', days: [5], time: '09:30' }, 'w06', null, '2026-12-25T04:00:00.000Z'])
  assert.deepEqual(await t.q(`SELECT "projectId","modelId" FROM "CoworkerSchedule"`), [{ projectId: 'p1', modelId: 'qwen' }])
  await job(ASK, now)
  now += HOUR
  assert.equal(await habits(), 0, 'it is done by itself already')
})

test('a no is kept for good, also in other words; only one card is open at a time', { skip }, async () => {
  const other = 'Compare the attendance list with the leave requests'
  for (const w of [2, 1, 0]) { await job(ASK, FRIDAY - w * 7 * DAY); await job(other, FRIDAY - w * 7 * DAY + HOUR) }
  now += 2 * HOUR
  assert.equal(await habits(), 1)
  assert.equal(await habits(), 0, 'one is open')
  const [first] = await cards()
  assert.ok(await offers().no(asha, first!.id))
  // Also the same card itself: other kinds may come back after two weeks, this one never.
  const again = await t.q<{ source: string; jobId: string }>(`SELECT "source","jobId" FROM "CoworkerOffer" WHERE "id" = $1`, first!.id)
  assert.deepEqual(await t.db.tx((q) => makeOffer(q, asha, { kind: 'repeat', ...again[0]!, title: 'x', why: 'x', body: {} }, new Date(FRIDAY + 60 * DAY))), { ok: false, why: 'already-offered' })
  now = FRIDAY + 7 * DAY
  await job(first!.body.goal === ASK ? 'Make the site report of all the open projects, please' : other, now)
  now += HOUR
  assert.equal(await habits(), 0)
})

test('other weekdays, other people, jobs of the program and requests with a date of their own are no habit', { skip }, async () => {
  for (const w of [2, 1, 0]) {
    await job('Write the minutes of the site meeting', FRIDAY - w * 6 * DAY)
    await job(ASK, FRIDAY - w * 7 * DAY, { who: w === 1 ? ravi : asha })
    await job('Check the open tenders on the portal', FRIDAY - w * 7 * DAY, { schedule: true })
    await job('Look up the new building rules', FRIDAY - w * 7 * DAY, { standing: { kind: 'card' } })
    await job('Write the bill over Rs 50,000 for the site', FRIDAY - w * 7 * DAY)
    await job('Collect all pending payments of clients', FRIDAY - w * 14 * DAY)
  }
  now += HOUR
  assert.equal(await habits(), 0)
  for (const w of [2, 1]) await job(ASK, FRIDAY - w * 7 * DAY)
  assert.equal(await habits(async () => false), 0, 'not for someone who left')
  // They made it a repeating job themself, without any card.
  const own = new Schedules({ db: t.db, now: () => now })
  const s = await own.create(asha, { kind: 'job', goal: ASK, coworkerId: 'w06', modelId: 'qwen', projectId: null, rule: { every: 'week', days: [5], time: '09:00' }, needsComputer: false })
  assert.ok(s.ok)
  assert.equal(await habits(), 0, 'it repeats already')
  await t.q(`DELETE FROM "CoworkerSchedule"`)
  assert.equal(await habits(), 1)
})

test('the line under a good job: once for each kind of work, person and coworker', { skip }, async () => {
  const may = (id: string, who = asha) => t.db.tx((q) => mayOfferRepeat(q, who, id, new Date(now)))
  const [good, small, open, part, dated, own] = [await job(ASK), await job(ASK), await job(ASK, now, { status: 'working' }), await job(ASK), await job('Make the report for 12 January 2027'), await job('Look up the new rules', now, { standing: { kind: 'card' } })]
  for (const id of [good, open, part, dated, own]) await did(id, 2)
  await did(small, 1); await did(small, 3, { tool: 'plan', action: 'tick' })
  await t.q(`UPDATE "CoworkerJob" SET "outcome" = 'partly' WHERE "id" = $1`, part)
  assert.deepEqual([await may(small), await may(open), await may(part), await may(dated), await may(own), await may(good, ravi), await may(good, zoya)], [false, false, false, false, false, false, false])
  assert.deepEqual([await may(good), await may(good)], [true, true], 'opened again it still stands there')
  const next = await job('Please make the site report for my open projects'); await did(next, 2)
  assert.equal(await may(next), false, 'the same kind of work')
  const elsewhere = await job(ASK, now, { coworker: 'w03' }); await did(elsewhere, 2)
  assert.equal(await may(elsewhere), true)
  const twins = [await job('Collect all pending payments of clients'), await job('Collect the pending payments of all clients')]
  for (const id of twins) await did(id, 2)
  assert.deepEqual((await Promise.all(twins.map((id) => may(id)))).sort(), [false, true])
  const s = await new Schedules({ db: t.db, now: () => now }).create(asha, { kind: 'job', goal: 'Write the minutes of the weekly site meeting', coworkerId: 'w06', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false })
  assert.ok(s.ok)
  const known = await job('Write the minutes of the weekly site meeting'); await did(known, 2)
  assert.equal(await may(known), false, 'it repeats already')
})

test('"I will send the drawing Monday" becomes a card; one press makes the task or the reminder, and only that press', { skip }, async () => {
  const id = await job('Write to the client', now, { project: 'p1' })
  await says(id, "Good. I'll send the drawing Monday. Main kal quote bhej dunga.")
  await says(await job('Look', now, { who: ravi }), 'Nothing to say.')
  const note = () => noteOwnWords(t.db, new Date(now), here)
  assert.equal(await noteOwnWords(t.db, new Date(now), async () => false), 0)
  assert.equal((await Promise.all([note(), note()])).reduce((a, b) => a + b, 0), 2)
  assert.equal(await note(), 0, 'once each')
  const list = await cards()
  assert.deepEqual(list.map((c) => [c.kind, c.title, c.body.on]).sort(), [['own-word', 'Main kal quote bhej dunga.', '2026-12-19'], ['own-word', 'Send the drawing', '2026-12-21']])
  assert.deepEqual([await t.db.tx((q) => reminders(q, asha)), await cards(ravi)], [[], []])
  const made: unknown[] = []
  const make: TaskMaker = async (who, task) => { made.push([who.userId, task]) }
  const [quote, drawing] = ['Main kal quote bhej dunga.', 'Send the drawing'].map((x) => list.find((c) => c.title === x)!)
  assert.deepEqual(await offers(make).yes(asha, drawing!.id, { how: 'task', projectId: 'p2' }), { ok: false, why: 'choose-a-project' }, 'not a project they work on')
  assert.deepEqual(await offers(make).yes(ravi, drawing!.id, { how: 'task' }), { ok: false, why: 'not-found' })
  const twice = await Promise.all([offers(make).yes(asha, drawing!.id, { how: 'task' }), offers(make).yes(asha, drawing!.id, { how: 'task' })])
  assert.deepEqual(twice.map((r) => r.ok).sort(), [false, true])
  assert.deepEqual(made, [['asha', { project: { id: 'p1', name: 'House p1' }, title: 'Send the drawing', description: 'You wrote: "I\'ll send the drawing Monday."', due: '2026-12-21' }]])
  assert.ok((await offers().yes(asha, quote!.id)).ok)
  assert.deepEqual((await t.db.tx((q) => reminders(q, asha))).map((r) => r.dates.map((d) => [d.on, d.time])), [[['2026-12-19', '09:00']]])
  now += HOUR
  assert.equal(await note(), 0, 'a card that was taken does not come back')
})

test('when Forge says no to the task the card stays; words of a coworker, of a helper and of long ago make none', { skip }, async () => {
  const id = await job("I'll send the drawing today", now, { project: 'p1' })
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ('c1','firm-a',$1,'coworker','I will send the list tomorrow.',$2::timestamptz)`, id, new Date(now).toISOString())
  // A talk of three days ago in which something was said again today.
  const old = await job('Old', now - 3 * DAY)
  await says(old, "I'll call Ravi on Monday", now - 2 * DAY)
  await t.q(`UPDATE "CoworkerJob" SET "updatedAt" = $2::timestamptz WHERE "id" = $1`, old, new Date(now).toISOString())
  await job("I'll send it on Monday", now, { schedule: true })
  const helper = await job("I'll send the plan on Monday"); await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, helper, id)
  assert.equal(await noteOwnWords(t.db, new Date(now), here), 1)
  const [c] = await cards()
  const refuses: TaskMaker = async () => { throw new NotDoneError('You cannot add tasks here') }
  assert.deepEqual(await offers(refuses).yes(asha, c!.id, { how: 'task' }), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await offers(null).yes(asha, c!.id, { how: 'task' }), { ok: false, why: 'choose-a-project' })
  assert.equal((await cards()).length, 1)
  now = Date.parse('2026-12-18T08:00:00Z')
  assert.ok((await offers().yes(asha, c!.id)).ok)
  assert.deepEqual((await t.db.tx((q) => reminders(q, asha)))[0]!.dates.map((d) => [d.on, d.time]), [['2026-12-18', '18:00']], 'the morning is over')
})

test('a tool that fails the same way three times: the admins hear it once, in plain words, with nothing private', { skip }, async () => {
  const id = await job('Write to Meera Shah about the late payment')
  await did(id, OFTEN - 1, { tool: 'mail', action: 'read', status: 'failed', reason: 'google-connect-again' })
  await did(id, 5, { tool: 'mail', action: 'send', status: 'failed', reason: 'The mail to Meera Shah was refused' })
  await did(id, 5, { tool: 'files', action: 'read', status: 'failed', reason: 'not-found' })
  await did(id, 5, { tool: 'web', action: 'read', status: 'failed', reason: 'timeout', at: now - 8 * DAY })
  await did(id, 5, { tool: 'web', action: 'search', status: 'done' })
  const health = (who: typeof asha) => t.db.tx((q) => healthOf(q, who, new Date(now)))
  assert.deepEqual([await health(boss), await health(asha), await health(zoya)], [[], null, []])
  assert.equal(await watchOver(t.db, new Date(now)), 0)
  await did(id, 1, { tool: 'mail', action: 'read', status: 'failed', reason: 'google-connect-again: token of meera@example.com' })
  await did(id, 3, { tool: 'pc', action: 'look', status: 'failed', reason: 'some-new-fault' })
  assert.deepEqual((await health(boss))!.map((x) => [x.what, x.say, x.times, x.people]), [['Email: read', 'needs Google to be connected again', 3, 1], ['Folders on the PC: look', 'did not work (some-new-fault)', 3, 1]])
  // The other firm neither sees it on its page nor hears of it.
  assert.deepEqual([await health(zoya), await health(asha)], [[], null])
  assert.deepEqual((await t.db.tx((q) => troubles(q, new Date(now)))).map((x) => [x.organizationId, x.userId]), [['firm-a', 'boss'], ['firm-a', 'boss']])
  // Both firms have trouble at once: each admin hears of their own only.
  const theirs = await job('Read the site list', now, { who: zoya })
  await did(theirs, 3, { tool: 'files', action: 'read', status: 'failed', reason: 'timeout', who: zoya })
  assert.deepEqual((await t.db.tx((q) => troubles(q, new Date(now)))).map((x) => `${x.organizationId} ${x.userId} ${x.about.split(':')[0]}`).sort(), ['firm-a boss mail.read', 'firm-a boss pc.look', 'firm-b zoya files.read'])
  assert.deepEqual([(await health(zoya))!.map((x) => x.tool), (await health(boss))!.map((x) => x.tool)], [['files'], ['mail', 'pc']])
  await t.q(`DELETE FROM "CoworkerAction" WHERE "jobId" = $1`, theirs)
  assert.equal(await watchOver(t.db, new Date(now)), 2)
  const notes = await t.q<{ userId: string; title: string; body: string }>(`SELECT "userId","title","body" FROM "Notification"`)
  assert.deepEqual(notes.map((n) => [n.userId, n.title]), [['boss', 'Something fails again and again']])
  assert.match(notes[0]!.body, /needs Google to be connected again 3 times in a week/)
  assert.ok(!/Meera|payment|example\.com/.test(notes[0]!.body), notes[0]!.body)
  await did(id, 4, { tool: 'mail', action: 'read', status: 'failed', reason: 'google-connect-again' })
  now += HOUR
  assert.equal(await watchOver(t.db, new Date(now)), 0, 'told once while it lasts')
  // Better for a week, then broken again: told again.
  now += 9 * DAY
  assert.equal(await watchOver(t.db, new Date(now)), 0)
  await did(id, 3, { tool: 'mail', action: 'read', status: 'failed', reason: 'google-connect-again' })
  assert.equal(await watchOver(t.db, new Date(now)), 1)
})
