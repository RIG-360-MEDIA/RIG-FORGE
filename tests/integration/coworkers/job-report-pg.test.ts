// The report of one job, what started it, and what the models cost: real gate, real yes, real chain, real document box.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { costOfJob, firmCosts } from '../../../lib/coworkers/costs'
import { askReport, chainOf, jobReport, takeReport } from '../../../lib/coworkers/job-report'
import { ReportMaker, reportBlocks } from '../../../lib/coworkers/job-report-file'
import { Office } from '../../../lib/coworkers/office'
import { appendRecord } from '../../../lib/coworkers/record'
import { whatStarted } from '../../../lib/coworkers/record-words'
import { startJob } from '../../../lib/coworkers/start'
import type { TicketSubject } from '../../../lib/coworkers/ticket'
import { asha, boss, ravi, zoya } from './connect-world'
import { freshDatabase, setup, skip, type Setup, type TestDb } from './harness'

let t: TestDb
let s: Setup
let office: Office
const begun = async (over: Parameters<Setup['job']>[0] = {}, event: string | null = 'job-started'): Promise<TicketSubject> => {
  const j = await s.job(over)
  if (event) await t.db.tx((q) => appendRecord(q, { orgId: j.orgId, event, jobId: j.jobId, actorId: j.userId, summary: 'test' }, new Date(s.clock.ms)))
  return j
}
const act = async (j: TicketSubject, name: string, args: unknown) => { s.clock.ms += 1000; const [tool, action] = name.split('.') as [string, string]; return s.gate.request({ ticket: s.ticket(j), requestKey: randomUUID(), tool, action, args }) }
const yes = async (j: TicketSubject, id: string, who = j.userId): Promise<void> => { s.clock.ms += 1000; const r = await s.yes(j.orgId, who, [id]); assert.ok(r.ok, JSON.stringify(r)); await s.gate.executeApproved(j.orgId, id) }
const mail = (to: string) => ({ to, text: 'Our offer' })

before(async () => {
  if (skip) return
  t = await freshDatabase()
  await t.q(`ALTER TABLE "Project" ADD COLUMN "isActive" boolean DEFAULT true`)
  for (const [id, org, role] of [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive") VALUES ($1,$2,initcap($1),$3,true)`, id, org, role)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","leadId") VALUES ('p1','firm-a','Ward block','asha')`)
  for (const [id, own, price] of [['qwen', true, 0], ['big', false, 2000], ['odd', false, 0]] as const) await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*',$1,initcap($1),$1,'https://models.example/v1',$2::boolean,60000,4000,$3::int,$3::int,'{tools}',true)`, id, own, price)
  const root = process.cwd()
  office = new Office({ box: path.join(root, 'coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].flatMap((p) => [path.join(root, p, '*'), path.join(realpathSync(path.join(root, p)), '*')]) })
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => { if (skip) return; for (const x of ['CoworkerModelCall', 'CoworkerStepUp', 'CoworkerAction', 'CoworkerJob']) await t.q(`DELETE FROM "${x}"`); await byHand('CoworkerRecord', `DELETE FROM "CoworkerRecord"`); s = await setup(t) })

/** Somebody with a key to the database changes a row behind the program's back. */
const byHand = async (table: string, sql: string, ...p: unknown[]): Promise<void> => { await t.q(`ALTER TABLE "${table}" DISABLE TRIGGER USER`); try { await t.q(sql, ...p) } finally { await t.q(`ALTER TABLE "${table}" ENABLE TRIGGER USER`) } }

/** One job with one of every kind of end. */
async function everyEnd(): Promise<{ j: TicketSubject; ids: Record<string, string> }> {
  const j = await begun()
  const id = async (name: string, args: unknown): Promise<string> => (await act(j, name, args)).actionId!
  const ids: Record<string, string> = { list: await id('files.list', {}), sent: await id('mail.send', mail('meera@example.com')) }
  await yes(j, ids.sent!)
  ids.no = await id('mail.send', mail('x@example.com'))
  assert.ok((await s.approvals.reject('firm-a', 'asha', ids.no)).ok)
  ids.rule = await id('web.pay', {})
  ids.late = await id('files.delete', { folder: 'F', name: 'late' })
  await t.q(`UPDATE "CoworkerAction" SET "expiresAt" = $2::timestamptz WHERE "id" = $1`, ids.late, new Date(s.clock.ms - 1).toISOString())
  await s.gate.sweep('firm-a')
  s.world.mode = 'crash-after'
  ids.unsure = await id('files.move', { folder: 'F', name: 'half' })
  await yes(j, ids.unsure)
  s.world.mode = 'crash-before'
  ids.failed = await id('files.move', { folder: 'F', name: 'not' })
  await yes(j, ids.failed)
  s.world.mode = 'ok'
  ids.open = await id('files.move', { folder: 'F', name: 'open' })
  return { j, ids }
}

test('one job with every kind of end: who agreed to what and when, what was read, sent, blocked and is not sure', { skip }, async () => {
  const { j, ids } = await everyEnd()
  const r = (await jobReport(t.db, asha, j.jobId))!
  const of = (list: ReadonlyArray<{ id: string }>): string[] => list.map((l) => Object.entries(ids).find(([, v]) => v === l.id)![0])
  assert.deepEqual([of(r.read), of(r.sent), of(r.done), of(r.unsure), of(r.open)], [['list'], ['sent'], ['sent'], ['unsure'], ['open']])
  assert.deepEqual(of(r.blocked), ['no', 'rule', 'late', 'failed'])
  assert.deepEqual(r.agreed.map((l) => [of([l])[0], l.yes?.by ?? null, l.no?.by ?? null]), [['sent', 'Asha', null], ['no', null, 'Asha'], ['unsure', 'Asha', null], ['failed', 'Asha', null]])
  const sent = r.sent[0]!
  assert.ok(sent.yes!.at > sent.at && sent.words!.includes('meera@example.com') && sent.what === 'Send an email' && sent.trusted)
  assert.equal(r.blocked.find((l) => l.id === ids.rule)!.why, 'Coworkers never do this: Pay or move money.')
  assert.equal(r.blocked.find((l) => l.id === ids.no)!.why, 'The person said no.')
  assert.ok([...r.done, ...r.blocked, ...r.unsure, ...r.open, ...r.read].every((l) => l.trusted), 'nothing real is ever called changed')
  assert.deepEqual([r.person, r.project, r.startedBy, r.startedWords, r.endedAt, r.chain.ok], ['Asha', 'Ward block', 'person', 'The person', null, true])
})

test('what the service said stands with the step, for the person only; a step taken back says so to everyone', { skip }, async () => {
  const { j, ids } = await everyEnd()
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "proof" = 'Gmail keeps it as 18f3c' WHERE "id" = $1`, ids.sent)
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "undoes" = $2 WHERE "id" = $1`, ids.open, ids.sent)
  const sent = async (who = asha) => { const l = (await jobReport(t.db, who, j.jobId))!.sent[0]!; return [l.proof, l.takenBack] }
  assert.deepEqual(await sent(), ['Gmail keeps it as 18f3c', false], 'a way back that still waits for a yes took nothing back')
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "undoes" = NULL WHERE "id" = $1`, ids.open)
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "undoes" = $2 WHERE "id" = $1`, ids.list, ids.sent)
  assert.deepEqual([await sent(), await sent(boss)], [['Gmail keeps it as 18f3c', true], [null, true]])
  assert.match(JSON.stringify(reportBlocks((await jobReport(t.db, asha, j.jobId))!, new Date(s.clock.ms))), /The service said: Gmail keeps it as 18f3c\. It was taken back afterwards\./)
})

test('what started it comes from the record, and a job the record says nothing about is "not known", never "person"', { skip }, async () => {
  const typed = await t.db.tx((q) => startJob(q, asha, { goal: 'hello', coworkerId: 'w05', modelId: 'qwen' }, new Date(s.clock.ms)))
  const night = await t.db.tx((q) => startJob(q, asha, { goal: 'every night', coworkerId: 'w05', modelId: 'qwen', turn: { scheduleId: 'sch', dueAt: new Date(s.clock.ms) } }, new Date(s.clock.ms)))
  assert.ok(typed.ok && night.ok)
  const [silent, helper, byOther, odd] = [await begun({}, null), await begun({}, 'helper-asked'), await s.job(), await begun({}, 'job-started-by-magic')]
  await t.db.tx((q) => appendRecord(q, { orgId: 'firm-a', event: 'job-started', jobId: byOther.jobId, actorId: 'ravi', summary: 'x' }, new Date(s.clock.ms)))
  const m = await t.db.tx((q) => whatStarted(q, 'firm-a', [typed.id, night.id, silent.jobId, helper.jobId, byOther.jobId, odd.jobId]))
  assert.deepEqual([typed.id, night.id, silent.jobId, helper.jobId, byOther.jobId, odd.jobId].map((id) => m.get(id)), ['person', 'schedule', 'not-known', 'helper', 'not-known', 'not-known'])
  assert.equal((await t.db.tx((q) => whatStarted(q, 'firm-b', [typed.id]))).size, 0)
})

test('a changed step shows: another content, another yes, another end; and a changed record turns the top line', { skip }, async () => {
  const { j, ids } = await everyEnd()
  const line = async (id: string) => { const r = (await jobReport(t.db, asha, j.jobId))!; return [...r.done, ...r.blocked, ...r.unsure, ...r.open, ...r.read].find((l) => l.id === id)! }
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "approvedBy" = 'boss' WHERE "id" = $1`, ids.sent)
  assert.deepEqual([(await line(ids.sent!)).trusted, (await line(ids.sent!)).outcome], [false, 'unsure'])
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "approvedBy" = 'asha', "hash" = repeat('a', 64) WHERE "id" = $1`, ids.sent)
  assert.equal((await line(ids.sent!)).trusted, false)
  await byHand('CoworkerAction', `UPDATE "CoworkerAction" SET "status" = 'done' WHERE "id" = $1`, ids.no)
  assert.deepEqual([(await line(ids.no!)).trusted, (await line(ids.no!)).why], [false, 'This line does not fit the chained record. Please check it.'])
  const good = await chainOf(t.db, 'firm-a')
  assert.ok(good.ok)
  await byHand('CoworkerRecord', `UPDATE "CoworkerRecord" SET "summary" = 'nothing here' WHERE "organizationId" = 'firm-a' AND "seq" = 3`)
  assert.deepEqual((await jobReport(t.db, asha, j.jobId))!.chain, { ok: false, words: 'This record was changed afterwards. The first line that does not fit is number 3.' })
})

test('who may see it: the person all of it, an admin who and what but no words, nobody else', { skip }, async () => {
  const { j } = await everyEnd()
  const r = (await jobReport(t.db, boss, j.jobId))!
  assert.deepEqual([r.goal, r.opened, r.sent[0]!.words, r.sent[0]!.what, r.sent[0]!.yes!.by], [null, null, null, 'Send an email', 'Asha'])
  assert.ok(!JSON.stringify(r).includes('meera') && !JSON.stringify(reportBlocks(r, new Date())).includes('meera'))
  for (const who of [ravi, zoya, { orgId: 'firm-b', userId: 'asha' }]) assert.deepEqual([await jobReport(t.db, who, j.jobId), await askReport(t.db, who, j.jobId), await takeReport(t.db, who, j.jobId)], [null, false, { state: 'none' }])
})

test('a helper’s steps stand in the report of the job; a helper and a check have no report of their own', { skip }, async () => {
  const j = await begun()
  const h = await begun({ coworkerId: 'w05' }, 'helper-asked')
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, h.jobId, j.jobId)
  await act(h, 'files.list', {})
  const r = (await jobReport(t.db, asha, j.jobId))!
  assert.equal(r.read.length, 1)
  assert.equal(await jobReport(t.db, asha, h.jobId), null)
})

test('as a Word file: made by the worker, opens, holds the same facts, and taking it stands in the record', { skip }, async () => {
  const { j } = await everyEnd()
  await t.q(`UPDATE "CoworkerJob" SET "goal" = 'निविदा भेजो =1+1' WHERE "id" = $1`, j.jobId)
  const maker = new ReportMaker({ db: t.db, office, now: () => s.clock.ms })
  assert.equal(await maker.runOne(), false)
  assert.ok(await askReport(t.db, asha, j.jobId, new Date(s.clock.ms)))
  assert.ok(await askReport(t.db, asha, j.jobId, new Date(s.clock.ms)), 'asked twice is made once')
  assert.deepEqual(await takeReport(t.db, asha, j.jobId), { state: 'making' })
  assert.deepEqual([await maker.runOne(), await maker.runOne()], [true, false])
  const got = await takeReport(t.db, asha, j.jobId, new Date(s.clock.ms))
  assert.ok(got.state === 'ready')
  const read = await office.open({ do: 'read', type: 'docx', bytes: got.bytes })
  assert.ok(read.ok)
  const text = String(read.value.text)
  for (const part of ['निविदा भेजो =1+1', 'Who said yes or no', 'Asha', 'meera@example.com', 'Coworkers never do this: Pay or move money.', 'What is not sure', 'Nothing in this record was changed.', 'No model wrote any of it.']) assert.ok(text.includes(part), part)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerRecord" WHERE "event" = 'report-downloaded' AND "actorId" = 'asha' AND "jobId" = $1`, j.jobId)).length, 1)
  assert.deepEqual(await takeReport(t.db, boss, j.jobId), { state: 'none' }, 'each person takes their own')
  // Cut off halfway: tried again, and after three times it says so.
  await askReport(t.db, asha, j.jobId, new Date(s.clock.ms))
  const broken = new ReportMaker({ db: t.db, office: { open: async () => { throw new Error('cut off') } }, now: () => s.clock.ms })
  for (let i = 0; i < 4; i++) { await broken.runOne().catch(() => {}); s.clock.ms += 6 * 60_000 }
  assert.deepEqual(await takeReport(t.db, asha, j.jobId), { state: 'failed' })
})

test('an empty job and a very long one', { skip }, async () => {
  const j = await begun()
  const empty = (await jobReport(t.db, asha, j.jobId))!
  assert.deepEqual([empty.counts, empty.cut, empty.opened], [{ done: 0, blocked: 0, unsure: 0, open: 0, read: 0 }, false, []])
  const { actionId } = await act(j, 'files.list', {})
  await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","reason","createdAt") SELECT "id" || n, "organizationId","jobId","requestKey" || n,"tool","action","risk","args","hash","summary","status","reason","createdAt" FROM "CoworkerAction", generate_series(1,2100) n WHERE "id" = $1`, actionId)
  const long = (await jobReport(t.db, asha, j.jobId))!
  assert.equal(long.cut, true)
  assert.ok(reportBlocks(long, new Date()).every((b) => b.kind !== 'table' || b.rows.length <= 301))
})

const call = (j: TicketSubject, model: string, o: { in?: number; out?: number; micros?: number | null; status?: string; at?: Date } = {}) => t.q(
  `INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","costMicros","tokensIn","tokensOut","createdAt") VALUES ($1,$2,$3,$4,$1,'h',$5,$6,900000,$7::bigint,$8::int,$9::int,$10::timestamptz)`,
  randomUUID(), j.orgId, j.jobId, j.userId, model, o.status ?? 'done', o.micros === undefined ? 1_000_000 : o.micros, o.in ?? 100, o.out ?? 10, (o.at ?? new Date(s.clock.ms)).toISOString())

test('the cost of a job counts its helpers and its readings; a call without a price is counted, not hidden', { skip }, async () => {
  const [j, h, look, other] = [await begun(), await begun(), await begun(), await begun({ userId: 'ravi' })]
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, h.jobId, j.jobId)
  await t.q(`INSERT INTO "CoworkerLookOver" ("id","organizationId","userId","jobId","kind","target","name","startedAt") VALUES ('look','firm-a','asha',$1,'word','f','Bid.docx',now())`, j.jobId)
  await t.q(`UPDATE "CoworkerJob" SET "checkId" = 'look' WHERE "id" = $1`, look.jobId)
  // A reading of what another job made is no cost of this one.
  const theirs = await begun({ userId: 'ravi' })
  await t.q(`INSERT INTO "CoworkerLookOver" ("id","organizationId","userId","jobId","kind","target","name","startedAt") VALUES ('look2','firm-a','ravi',$1,'word','f2','Other.docx',now())`, other.jobId)
  await t.q(`UPDATE "CoworkerJob" SET "checkId" = 'look2' WHERE "id" = $1`, theirs.jobId)
  await call(theirs, 'big')
  await call(j, 'big'); await call(h, 'big', { status: 'failed', micros: null }); await call(look, 'qwen', { micros: 0 }); await call(j, 'odd', { micros: 0 }); await call(j, 'big', { status: 'running' }); await call(other, 'big')
  const c = await t.db.tx((q) => costOfJob(q, 'firm-a', j.jobId))
  assert.deepEqual(c.all, { calls: 4, failed: 1, tokensIn: 400, tokensOut: 40, rupees: 1.9, noPrice: 1 })
  assert.deepEqual(c.models.map((m) => [m.name, m.own, m.calls, m.rupees, m.noPrice]), [['Big', false, 2, 1.9, 0], ['Odd', false, 1, 0, 1], ['Qwen', true, 1, 0, 0]])
  assert.equal((await jobReport(t.db, asha, j.jobId))!.cost.all.rupees, 1.9)
})

test('for an admin: by model, by person and by job, in a span of days; nobody else, and never another firm', { skip }, async () => {
  const [a, h, r, z] = [await begun(), await begun(), await begun({ userId: 'ravi' }), await begun({ orgId: 'firm-b', userId: 'zoya' })]
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, h.jobId, a.jobId)
  await call(a, 'big'); await call(h, 'big', { micros: 5_000_000 }); await call(r, 'big', { micros: 2_000_000 }); await call(r, 'qwen', { micros: 0 }); await call(z, 'big', { micros: 70_000_000 })
  const old = new Date(s.clock.ms - 40 * 86_400_000)
  await call(a, 'big', { micros: 9_000_000, at: old })
  const span = { from: new Date(s.clock.ms - 86_400_000), to: new Date(s.clock.ms + 86_400_000) }
  const f = (await firmCosts(t.db, boss, span))!
  assert.deepEqual([f.all.calls, f.all.rupees], [4, 8])
  assert.deepEqual(f.models.map((m) => [m.id, m.calls, m.rupees]), [['big', 3, 8], ['qwen', 1, 0]])
  assert.deepEqual(f.people.map((p) => [p.name, p.jobs, p.rupees, p.models.map((m) => `${m.id} ${m.calls}`)]), [['Asha', 1, 6, ['big 2']], ['Ravi', 1, 2, ['big 1', 'qwen 1']]])
  assert.deepEqual(f.jobs.map((x) => [x.id, x.name, x.rupees]), [[a.jobId, 'Asha', 6], [r.jobId, 'Ravi', 2]])
  assert.ok(!('goal' in f.jobs[0]!), 'what a job was about is nobody else’s')
  assert.equal((await firmCosts(t.db, boss, { from: old, to: new Date(old.getTime() + 1) }))!.all.rupees, 9)
  assert.deepEqual([await firmCosts(t.db, asha, span), (await firmCosts(t.db, zoya, span))!.all.rupees], [null, 70])
  assert.equal((await firmCosts(t.db, boss, { from: new Date(0), to: new Date(1) }))!.all.calls, 0)
})
