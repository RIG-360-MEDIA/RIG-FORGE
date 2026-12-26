// The last parts of the page, on a real Postgres: earlier versions of a coworker someone made, thumbs under answers, quick
// replies, pictures and lines beside a question, an answer taken back, the first visit, and what fills the model. Each
// with another person, another firm, an old version, and twice at once.
import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, test } from 'node:test'

import { z } from 'zod'

import { askAside } from '../../../lib/coworkers/aside'
import { answerAside } from '../../../lib/coworkers/aside-answer'
import { takeAnswerBack } from '../../../lib/coworkers/answer-back'
import { countMarks, markAnswer, marksOf } from '../../../lib/coworkers/answer-marks'
import { say } from '../../../lib/coworkers/chat'
import { Desk, type JobView } from '../../../lib/coworkers/desk'
import { attach, keepText, upload } from '../../../lib/coworkers/files'
import { fillView } from '../../../lib/coworkers/fill-view'
import { KEPT, Mates, type MateInput } from '../../../lib/coworkers/mates'
import { allows } from '../../../lib/coworkers/people'
import { defineAction } from '../../../lib/coworkers/tools'
import { bellSeniors } from '../../../lib/coworkers/notify'
import { STOPPED_BY_PERSON } from '../../../lib/coworkers/stop'
import { personTool } from '../../../lib/coworkers/tools-person'
import { askUndo } from '../../../lib/coworkers/undo'
import { usageOf } from '../../../lib/coworkers/usage'
import { putWelcomeAway, welcomeOf } from '../../../lib/coworkers/welcome'
import { CAN_CARRY_ON } from '../../../lib/coworkers/words'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld, type Script, type WorldOptions } from './world'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [ASHA, RAVI, BOSS, ZOYA] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'zoya')]
/** The last one has Asha's own id, in another firm. */
const STRANGERS = [RAVI, BOSS, ZOYA, P('firm-b', 'asha')]
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','Firm A','firm-a',now()),('firm-b','Firm B','firm-b',now())`)
  for (const [w, role] of [[ASHA, 'EMPLOYEE'], [RAVI, 'EMPLOYEE'], [BOSS, 'ADMIN'], [ZOYA, 'ADMIN']] as const) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,$1,$1 || '@forge.test','x',$3::"Role",now())`, w.userId, w.orgId, role)
})
beforeEach(async () => { if (!skip) for (const table of ['CoworkerPerson', 'CoworkerMate', 'CoworkerComputer', 'CoworkerPasskey', 'CoworkerNote']) await t.q(`DELETE FROM "${table}"`) })
after(async () => { if (!skip) await t.close() })

const worlds: Array<Awaited<ReturnType<typeof makeWorld>>> = []
const world = async (script: Script, o: WorldOptions = {}) => { const w = await makeWorld(t, script, { more: () => [personTool()], ...o }); worlds.push(w); return w }
// A fault inside a run is tried again, so it would only show as a slow job.
afterEach(() => { for (const w of worlds.splice(0)) assert.deepEqual(w.faults, []) })
type W = Awaited<ReturnType<typeof world>>
const at = (w: W): Date => new Date(w.s.clock.ms)
const desk = (w: W): Desk => new Desk({ db: t.db, now: () => w.s.clock.ms })
const seen = async (w: W, id: string, who = ASHA): Promise<JobView> => { const j = await desk(w).job(who, id); assert.ok(j); return j }
const MATE: MateInput = { name: 'Notice watcher', does: 'Reads city notices', instructions: 'Look at the notice page.', tools: ['web', 'files'] }
const made = async (m: Mates, who = ASHA): Promise<string> => { const r = await m.save(who, MATE); assert.ok(r.ok); return r.id }

test('each change of a made coworker is kept, says what changed, and can be put back; what it is now is kept too', { skip }, async () => {
  let ms = Date.parse('2026-12-23T04:00:00Z')
  const m = new Mates({ db: t.db, now: () => (ms += 1000) })
  const id = await made(m)
  assert.ok((await m.save(ASHA, { ...MATE, instructions: 'Tell me about fees only.' }, id, 1)).ok)
  assert.ok((await m.save(ASHA, { ...MATE, name: 'Fee watcher', instructions: 'Tell me about fees only.', tools: ['files', 'web', 'google'] }, id, 2)).ok)
  assert.ok((await m.save(ASHA, { ...MATE, name: 'Fee watcher', instructions: 'Tell me about fees only.', tools: ['google', 'files', 'web'] }, id, 3)).ok, 'saved again without a change')
  const all = (await m.versions(ASHA, id))!
  assert.deepEqual(all.map((v) => [v.no, v.now, v.name, v.changed]), [[3, true, 'Fee watcher', ['name', 'tools']], [2, false, 'Notice watcher', ['instructions']], [1, false, 'Notice watcher', []]])

  for (const who of STRANGERS) assert.deepEqual([await m.versions(who, id), await m.putBack(who, id, 1, 3)], [null, { ok: false, why: 'not-found' }])
  assert.deepEqual(await m.putBack(ASHA, id, 1, 2), { ok: false, why: 'content-changed' }, 'the person looked at an older one')
  assert.deepEqual(await m.save(ASHA, { ...MATE, name: 'Other' }, id, 2), { ok: false, why: 'content-changed' })
  assert.deepEqual(await m.putBack(ASHA, id, 9, 3), { ok: false, why: 'not-found' })
  const both = await Promise.all([m.putBack(ASHA, id, 1, 3), m.putBack(ASHA, id, 1, 3)])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], 'twice at once: once')
  const [now, before] = (await m.versions(ASHA, id))!
  assert.deepEqual([now!.no, now!.instructions, now!.tools, before!.no, before!.name], [4, MATE.instructions, ['web', 'files'], 3, 'Fee watcher'])
  assert.deepEqual((await m.list(ASHA)).map((x) => [x.name, x.version]), [['Notice watcher', 4]])

  // Someone else took the name in the meantime: then the old one does not come back under it.
  assert.ok((await m.save(ASHA, { ...MATE, name: 'Fees' }, id, 4)).ok)
  assert.ok((await m.save(ASHA, MATE)).ok)
  assert.deepEqual(await m.putBack(ASHA, id, 1, 5), { ok: false, why: 'name-taken' })
  assert.equal(await m.remove(ASHA, id), true)
  assert.deepEqual([await m.versions(ASHA, id), await m.putBack(ASHA, id, 2, 5)], [null, { ok: false, why: 'not-found' }])
})

test('the last 20 are kept, and an older one only while a job works with it', { skip }, async () => {
  const m = new Mates({ db: t.db })
  const w = await world(() => 'end')
  const id = await made(m)
  const j = await w.job('watch', { coworkerId: id })
  assert.ok(await m.inJob(ASHA, id, j.jobId))
  for (let i = 0; i < KEPT + 5; i++) assert.ok((await m.save(ASHA, { ...MATE, instructions: `Text ${i}` }, id)).ok)
  assert.equal((await m.versions(ASHA, id))!.length, KEPT)
  assert.equal((await m.versions(ASHA, id))!.at(-1)!.changed.length, 1, 'the oldest one shown still says what changed')
  const kept = await t.q<{ no: number }>(`SELECT "no" FROM "CoworkerMateVersion" WHERE "mateId" = $1 ORDER BY "no"`, id)
  assert.deepEqual([kept.length, kept[0]!.no, kept[1]!.no], [KEPT + 1, 1, 7])
  assert.match((await m.inJob(ASHA, id, j.jobId))!.instructions, /Look at the notice page/)
})

test('a running job keeps the text and tools it began with; a new job gets the new ones; what was taken away is gone at once', { skip }, async () => {
  const m = new Mates({ db: t.db })
  const id = await made(m)
  const told: string[] = []
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which page?' }] }]] : `heard ${h.last.includes('the new one')}`), {
    textOf: async (c, who, jobId) => { const d = await m.inJob(who, c, jobId); told.push(`${jobId.slice(0, 4)} ${d?.instructions.split('\n')[1]} ${d?.tools.includes('web.*')}`); return d?.instructions ?? 'gone' },
  })
  const j = await w.job('watch the page', { coworkerId: id })
  await w.drain()
  assert.ok((await m.save(ASHA, { ...MATE, instructions: 'Something else.', tools: ['google'] }, id)).ok)
  const [card] = (await seen(w, j.jobId)).waiting
  assert.equal((await w.approvals.answer('firm-a', 'asha', card!.id, ['the new one'], card!.hash)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  await w.drain()
  assert.equal((await w.row(j.jobId)).answer, 'heard true')
  const next = await w.job('watch again', { coworkerId: id })
  await w.drain()
  const [a, b] = [j.jobId.slice(0, 4), next.jobId.slice(0, 4)]
  assert.deepEqual([told.filter((x) => x.startsWith(a)), told.filter((x) => x.startsWith(b))], [[`${a} Look at the notice page. true`, `${a} Look at the notice page. true`], [`${b} Something else. false`]])
  assert.deepEqual(w.drifted, [], 'read again, it asks the model letter for letter the same')
  const today = (await m.find(ASHA, id))!
  assert.deepEqual([allows(today, 'web', 'read'), allows(today, 'mail', 'search')], [false, true], 'the gate goes by today')
  for (const who of STRANGERS) assert.equal(await m.inJob(who, id, j.jobId), null)
  assert.equal(await m.remove(ASHA, id), true)
  assert.equal(await m.inJob(ASHA, id, j.jobId), null)
})

test('thumbs: only the person of the job, only under an answer; changed, taken back, and once', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which?' }] }]] : 'The fee is due on Friday.'))
  const j = await w.job('when is the fee due')
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  await w.approvals.answer('firm-a', 'asha', card!.id, ['the north one'])
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  await w.drain()
  const v = await seen(w, j.jobId)
  const answer = v.messages.findLast((m) => m.role === 'coworker')!
  const mark = (messageId: string, more: Partial<Parameters<typeof markAnswer>[3]> = {}, who = ASHA) => markAnswer(t.db, who, j.jobId, { messageId, good: true, ...more }, at(w))
  for (const who of STRANGERS) assert.deepEqual(await mark(answer.id, {}, who), { ok: false, why: 'no-such-job' })
  for (const m of v.messages.filter((x) => x.id !== answer.id)) assert.deepEqual(await mark(m.id), { ok: false, why: 'no-such-job' }, m.text)
  assert.equal((await say(t.db, ASHA, j.jobId, 'thanks', at(w))).ok, true)
  const own = (await seen(w, j.jobId)).messages.findLast((m) => m.role === 'person')!
  assert.deepEqual(await mark(own.id), { ok: false, why: 'no-such-job' }, 'their own words are no answer')
  const other = await w.job('another')
  assert.deepEqual(await markAnswer(t.db, ASHA, other.jobId, { messageId: answer.id, good: true }), { ok: false, why: 'no-such-job' }, 'an answer of another job')

  await Promise.all([mark(answer.id), mark(answer.id)])
  assert.deepEqual((await seen(w, j.jobId)).marks, [{ messageId: answer.id, good: true, why: null, words: null }])
  assert.deepEqual(await mark(answer.id, { good: false, why: 'wrong', words: ' It is Thursday. ' }), { ok: true })
  assert.deepEqual((await seen(w, j.jobId)).marks, [{ messageId: answer.id, good: false, why: 'wrong', words: 'It is Thursday.' }])
  assert.deepEqual(await mark(answer.id, { good: false, words: 'the password is Blue-Lotus-77!' }), { ok: false, why: 'holds-a-secret' })
  assert.deepEqual(await mark(answer.id, { good: true, why: 'wrong' }), { ok: true })
  assert.equal((await seen(w, j.jobId)).marks[0]!.why, null, 'a good one has no fault')
  for (const who of STRANGERS) assert.deepEqual(await t.db.tx((q) => marksOf(q, who, j.jobId)), [])
  assert.deepEqual((await usageOf(t.db, ASHA, at(w))).marks, { good: 1, bad: 0, notCounted: 0 })
  assert.deepEqual([(await usageOf(t.db, BOSS, at(w))).firm!.marks.good, (await usageOf(t.db, ZOYA, at(w))).firm!.marks.good, (await usageOf(t.db, RAVI, at(w))).marks.good], [1, 0, 0])
  const [line] = await t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "event" = 'answer-marked' AND "summary" LIKE 'not good%'`)
  assert.equal(line!.summary, 'not good: wrong', 'the words stay out of the record')
  assert.deepEqual(await mark(answer.id, { good: null }), { ok: true })
  assert.deepEqual((await seen(w, j.jobId)).marks, [])
})

test('a mark does not count when the answer was not so, or something ran after a no', { skip }, async () => {
  const w = await world(() => 'All is sent.')
  const [j, plain, no, later] = [await w.job('one'), await w.job('two'), await w.job('three'), await w.job('four')]
  await w.drain()
  const idOf = async (jobId: string) => (await seen(w, jobId)).messages.findLast((m) => m.role === 'coworker')!.id
  await t.q(`UPDATE "CoworkerMessage" SET "text" = 'It is sent.' || E'\\n\\nForge''s check: no email was sent.' WHERE "id" = $1`, await idOf(j.jobId))
  const act = (jobId: string, status: string, to: string, minute: number) => t.q(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","tool","action","args","hash","risk","summary","status","requestKey","createdAt","startedAt","finishedAt") VALUES (gen_random_uuid()::text,'firm-a',$1,'mail','send',$2::jsonb,repeat('a',64),'S','x',$3,gen_random_uuid()::text,now(),$4::timestamptz,$4::timestamptz)`, jobId, JSON.stringify({ to }), status, new Date(w.s.clock.ms + minute * 60_000).toISOString())
  await act(no.jobId, 'rejected', 'a@example.com', 1); await act(no.jobId, 'done', 'b@example.com', 2)
  await act(later.jobId, 'rejected', 'a@example.com', 1); await act(later.jobId, 'done', 'a@example.com', 2)
  for (const x of [j, plain, no, later]) assert.deepEqual(await markAnswer(t.db, ASHA, x.jobId, { messageId: await idOf(x.jobId), good: true }, at(w)), { ok: true })
  const counts = async (jobId: string) => (await t.q<{ counts: boolean }>(`SELECT "counts" FROM "CoworkerMark" WHERE "jobId" = $1`, jobId))[0]!.counts
  assert.deepEqual([await counts(j.jobId), await counts(plain.jobId), await counts(no.jobId), await counts(later.jobId)], [false, true, true, false])
  assert.deepEqual(await t.db.tx((q) => countMarks(q, 'firm-a', 'asha', new Date(0))), { good: 2, bad: 0, notCounted: 2 })
})

test('quick replies come from the call that ended the job, stand until the person writes, and are never a yes', { skip }, async () => {
  const w = await world((h) => ({ text: `Three doors fit. ${h.turn}`, calls: [['job.finish', { state: 'done', replies: ['Compare the three', 'Yes, send it', 'Here is the file:', 'Which one is in stock?'] }]] }))
  const j = await w.job('find a door')
  assert.deepEqual((await seen(w, j.jobId)).replies, [])
  await w.drain()
  assert.deepEqual((await seen(w, j.jobId)).replies, ['Compare the three', 'Which one is in stock?'])
  assert.equal(await desk(w).job(RAVI, j.jobId), null)
  assert.equal((await say(t.db, ASHA, j.jobId, 'Compare the three', at(w))).ok, true)
  assert.deepEqual((await seen(w, j.jobId)).replies, [], 'gone as soon as something was said')
  await w.drain()
  assert.equal((await seen(w, j.jobId)).messages.filter((m) => m.text === 'Compare the three').length, 1, 'it is an ordinary message')
})

test('a question shows a picture or lines of a file of this job, and never of another', { skip }, async () => {
  const file = async (who: typeof ASHA, name: string, text: string) => { const r = await upload(t.db, who, name, Buffer.from(text)); assert.ok(r.ok); return r.file.id }
  const [mine, foreign] = [await file(ASHA, 'rates.txt', 'steel'), await file(ASHA, 'secret.txt', 'hidden')]
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
  await t.db.tx(async (q) => { await keepText(q, 'firm-a', mine, lines.join('\n'), []); await keepText(q, 'firm-a', foreign, 'hidden', []) })
  const ask = { questions: [{ question: 'Which rate?', show: 'f1:3-5', choices: [{ choice: 'B', show: 'f1:10-90' }, { choice: 'C', show: 'f9' }, { choice: 'D', show: `${foreign}:1` }, { choice: 'E', show: 'f1' }] }, { question: 'And this?', show: 'f1:50' }, { question: 'Three?' }, { question: 'Four?' }] }
  const w = await world((h) => (h.turn === 1 ? [['person.ask', ask]] : 'end'))
  const j = await w.job('which rate')
  assert.equal(await t.db.tx((q) => attach(q, ASHA, j.jobId, null, [mine])), true)
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  assert.deepEqual(card!.shows.map((s) => [s.show, s.file.name, s.from, s.lines]), [['f1:3-5', 'rates.txt', 3, ['line 3', 'line 4', 'line 5']], ['f1:10-90', 'rates.txt', 10, lines.slice(9, 17)], ['f1', 'rates.txt', null, null], ['f1:50', 'rates.txt', 50, null]])
  assert.equal((await w.approvals.answer('firm-a', 'asha', card!.id, ['B', 'yes', 'x', 'y'], card!.hash)).ok, true, 'four at once')
})

test('five questions in one form are refused, and the coworker is told', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: Array.from({ length: 5 }, (_, i) => ({ question: `Q${i}?` })) }]] : `end ${h.last}`))
  const j = await w.job('ask a lot')
  await w.drain()
  assert.deepEqual([(await seen(w, j.jobId)).waiting.length, /question/i.test((await w.row(j.jobId)).answer ?? '')], [0, true])
})

test('what was found stands above the question it leads to, however short it is', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? { text: 'The two drawings differ in the stair.', calls: [['person.ask', { questions: [{ question: 'Which one holds?' }] }]] } : 'end'))
  const j = await w.job('check the drawings')
  await w.drain()
  const texts = async (): Promise<string[]> => (await seen(w, j.jobId)).messages.map((m) => m.text)
  assert.deepEqual((await seen(w, j.jobId)).messages.map((m) => [m.text, m.beside]), [['The two drawings differ in the stair.', false]])
  // It is stored a moment after the card, as in real life. It still stands above the question once that is answered.
  await t.q(`UPDATE "CoworkerMessage" SET "createdAt" = "createdAt" + interval '40 milliseconds' WHERE "jobId" = $1 AND "role" = 'coworker'`, j.jobId)
  const [card] = (await seen(w, j.jobId)).waiting
  w.s.clock.ms += 60_000
  assert.equal((await w.approvals.answer('firm-a', 'asha', card!.id, ['The second'], card!.hash)).ok, true)
  assert.deepEqual(await texts(), ['The two drawings differ in the stair.', 'Which one holds?', 'The second'])
})

test('"Carry on" is there only while the job stands still at a limit', { skip }, async () => {
  const w = await world(() => 'end')
  const j = await w.job('make the list')
  await w.drain()
  const can = async (status: string, reason: string) => { await t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = $3 WHERE "id" = $1`, j.jobId, status, reason); return (await seen(w, j.jobId)).canCarryOn }
  for (const why of CAN_CARRY_ON) assert.deepEqual([await can('stopped', why), await can('queued', why)], [true, false], why)
  assert.deepEqual([await can('stopped', STOPPED_BY_PERSON), await can('stopped', 'It could not finish this by itself.')], [false, false])
})

test('an answer can be taken back until the coworker goes on: the card stands there again and nothing of it stays', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which page?' }] }]] : `end ${h.last}`))
  const j = await w.job('ask, and see https://right.example/a')
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  w.s.clock.ms += 1000
  const known = async (): Promise<number> => Number((await t.q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerKnownValue" WHERE "jobId" = $1`, j.jobId))[0]!.n)
  assert.equal((await w.approvals.answer('firm-a', 'asha', card!.id, ['https://wrong.example/b or https://right.example/a'], card!.hash)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  const had = await known()
  const given = (await seen(w, j.jobId)).messages.find((m) => m.id === `answer:${card!.id}`)!
  assert.deepEqual([given.read, given.canTakeBack], [false, true])
  // It was taken up since the answer and is in the line again: the answer may have been heard.
  const ran = (when: string) => t.q(`UPDATE "CoworkerJob" SET "lastRunAt" = (SELECT "finishedAt" + $3::interval FROM "CoworkerAction" WHERE "id" = $2) WHERE "id" = $1`, j.jobId, card!.id, when)
  await ran('1 second')
  assert.equal((await seen(w, j.jobId)).messages.find((m) => m.id === `answer:${card!.id}`)!.canTakeBack, false)
  assert.deepEqual(await takeAnswerBack(t.db, ASHA, j.jobId, card!.id, at(w)), { ok: false, why: 'already-read' })
  await ran('-1 second')
  for (const who of STRANGERS) assert.deepEqual(await takeAnswerBack(t.db, who, j.jobId, card!.id, at(w)), { ok: false, why: 'no-such-job' })
  assert.deepEqual(await takeAnswerBack(t.db, ASHA, 'other', card!.id, at(w)), { ok: false, why: 'no-such-job' })
  const both = await Promise.all([takeAnswerBack(t.db, ASHA, j.jobId, card!.id, at(w)), takeAnswerBack(t.db, ASHA, j.jobId, card!.id, at(w))])
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true], 'twice at once: once')
  // Of two addresses and five words, one address and three words stand in the task as well.
  assert.deepEqual([had, await known()], [7, 4], 'neither the address nor a word that stood only in it is one the person gave any more')
  await w.drain()
  assert.equal(w.heard.length, 1, 'the job waits again')
  const v = await seen(w, j.jobId)
  const [again, ...more] = v.waiting
  assert.deepEqual([again!.hash, again!.id === card!.id, more.length, v.status, v.messages.length], [card!.hash, false, 0, 'waiting', 0], 'the same question, once, and the old answer is out of the talk')
  const told = async (id: string) => (await t.q(`SELECT "asked", "sameAs", "toWhom", "stepsLeft", "nowhere", "args" FROM "CoworkerAction" WHERE "id" = $1`, id))[0]
  assert.deepEqual(await told(again!.id), await told(card!.id), 'what the coworker was told about it stays word for word')
  assert.equal((await w.approvals.answer('firm-a', 'asha', card!.id, ['the old card'], card!.hash)).ok, false)

  assert.equal((await w.approvals.answer('firm-a', 'asha', again!.id, ['https://other.example/c'], again!.hash)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', again!.id)
  await w.drain()
  assert.ok(w.heard.at(-1)!.all.includes('other.example'))
  assert.ok(w.heard.every((h) => !h.all.includes('wrong.example')), 'the first answer was never heard')
  for (const id of [card!.id, again!.id]) assert.deepEqual(await takeAnswerBack(t.db, ASHA, j.jobId, id, at(w)), { ok: false, why: 'already-read' })
  assert.deepEqual((await seen(w, j.jobId)).messages.filter((m) => m.role === 'person').map((m) => [m.text, m.canTakeBack]), [['https://other.example/c', false]])
  assert.deepEqual(w.drifted, [])
})

test('the first visit: each step ticks when it is really done, for this person only, and it can be put away', { skip }, async () => {
  const w = await world(() => 'end')
  const of = (who = ASHA, can = true) => t.db.tx((q) => welcomeOf(q, who, can))
  assert.deepEqual([await of(), await of(ASHA, false)], [{ computer: false, passkey: false, job: false }, { computer: null, passkey: false, job: false }])
  const j = await w.job('look')
  assert.equal((await of())!.job, false, 'begun is not done')
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  await t.q(`INSERT INTO "CoworkerPasskey" ("id","organizationId","userId","name","publicKey","createdAt") VALUES ('k1','firm-a','asha','x','\\x00',now())`)
  await t.q(`INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","createdAt","removedAt") VALUES ('c1','firm-a','asha','chrome','x','p1',now(),now())`)
  assert.deepEqual([await of(), await of(ASHA, false)], [{ computer: false, passkey: true, job: true }, null], 'a removed computer is no computer; without that step all is done')
  assert.deepEqual([await of(RAVI), await of(P('firm-b', 'asha'))], [{ computer: false, passkey: false, job: false }, { computer: false, passkey: false, job: false }])
  await t.q(`UPDATE "CoworkerComputer" SET "removedAt" = NULL`)
  assert.equal(await of(), null)
  await putWelcomeAway(t.db, RAVI)
  await putWelcomeAway(t.db, RAVI)
  assert.deepEqual([await of(RAVI), await of(BOSS)], [null, { computer: false, passkey: false, job: false }])
  await t.q(`DELETE FROM "CoworkerPasskey"`)
  for (let i = 0; i < 4; i++) await w.job(`job ${i}`)
  assert.equal(await of(), null, 'who has done five jobs knows the way')
})

test('what fills the model: counted at each call, shown to an admin of this firm as numbers only', { skip }, async () => {
  await t.q(`INSERT INTO "CoworkerNote" ("id","organizationId","userId","kind","scope","topic","text","status","createdAt","changedAt") VALUES ('n1','firm-a','asha','fact','me','Paint','Walls are always lime white and never bright white','kept',now(),now())`)
  const w = await world((h) => (h.turn === 1 ? [['web.open', { url: 'https://page.example/1' }]] : 'end'))
  await w.job('look at the page')
  await w.drain()
  const [first, last] = await t.q<{ fill: Record<string, number> }>(`SELECT "fill" FROM "CoworkerModelCall" WHERE "requestKey" ~ '^t[0-9]+$' ORDER BY length("requestKey"), "requestKey"`)
  assert.ok(first!.fill.rules! > 200 && first!.fill.tools! > 200 && first!.fill.memory! > 15 && first!.fill.talk! > 5, JSON.stringify(first))
  assert.deepEqual([first!.fill.results, last!.fill.rules, last!.fill.memory], [0, first!.fill.rules, first!.fill.memory])
  assert.ok(last!.fill.results! > 0 && last!.fill.talk! > first!.fill.talk!)
  const v = (await fillView(t.db, BOSS, at(w)))!
  assert.deepEqual([v.jobs, v.average, v.most, v.room, v.parts.map((p) => p.tokens)], [1, v.most, Object.values(last!.fill).reduce((a, b) => a + b, 0), 1_000_000, ['rules', 'tools', 'memory', 'talk', 'results'].map((p) => last!.fill[p])])
  assert.deepEqual([await fillView(t.db, ASHA, at(w)), (await fillView(t.db, ZOYA, at(w)))!.jobs, (await fillView(t.db, BOSS, new Date(w.s.clock.ms + 40 * 86_400_000)))!.jobs], [null, 0, 0])
})

/** A tool that makes a change with a way back, one that has none, and a send that shows its proof. */
const place = z.strictObject({ name: z.string(), to: z.string() })
const stands: Record<string, string> = {}
const shelf = { id: 'shelf', name: 'Shelf', actions: {
  move: defineAction({ risk: 'C', args: place, summary: (a) => `Move ${a.name} to ${a.to}`, changedSince: async (still, a) => (stands[a.name] === still ? null : `it is on ${stands[a.name]} now.`), run: async (a) => { const was = stands[a.name] ?? 'A'; stands[a.name] = a.to; return { result: { ok: true }, label: 'work', outsideText: false, undo: { tool: 'shelf', action: 'move', args: { name: a.name, to: was }, still: a.to } } } }),
  post: defineAction({ risk: 'S', args: place, summary: (a) => `Send ${a.name}`, run: async () => ({ result: { ok: true }, label: 'work', outsideText: false, proof: 'The service keeps it as 18f3' }) }),
} }
const says = (h: { turn: number }) => (h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }], ['shelf.post', { name: 'plan', to: 'x' }]] : 'Moved and sent.') as ReturnType<Script>

test('a step shows its proof and that it can be taken back; the card says what it takes back; after the yes the step and the talk say so', { skip }, async () => {
  stands.plan = 'A'
  const w = await world((h) => (h.coworker === 'aside' ? 'Plan to B' : says(h)), { more: () => [personTool(), shelf] })
  const j = await w.job('Move the plan of the lake house to shelf B and send it to the client before the end of this week')
  await w.drain(); await w.sayYes(); await w.drain(); await w.sayYes(); await w.drain()
  const v = await seen(w, j.jobId)
  const of = (x: JobView) => x.steps.map((s) => [s.action, s.proof, s.canUndo, s.undone]).sort()
  const change = v.steps.find((s) => s.action === 'move')!
  assert.deepEqual([v.stand, of(v)], ['done', [['move', null, true, false], ['post', 'The service keeps it as 18f3', false, false]]])
  w.s.clock.ms += 1000
  const asked = await askUndo(t.db, ASHA, change.id, at(w))
  assert.ok(asked.ok)
  const open = await seen(w, j.jobId)
  assert.deepEqual(open.waiting.map((c) => [c.id, c.undo, c.title, c.details]), [[asked.id, 'Move plan to B', 'Plan to B', { name: 'plan', to: 'A' }]])
  assert.deepEqual([open.stand, open.line, open.status, open.steps.length, of(open).find((s) => s[0] === 'move')], ['you', 'Needs your OK to take a change back', 'done', 2, ['move', null, true, false]], 'the card is no step, and the list says that something waits')
  assert.deepEqual((await desk(w).jobs(ASHA)).map((x) => [x.title, x.stand, x.needsYes]).slice(0, 1), [['Plan to B', 'you', 1]])
  for (const who of STRANGERS) assert.deepEqual(await askUndo(t.db, who, change.id, at(w)), { ok: false, why: 'not-found' })
  await w.sayYes(); await w.drain()
  const end = await seen(w, j.jobId)
  assert.deepEqual([end.stand, end.waiting.length, of(end), end.messages.at(-1)!.role, end.messages.at(-1)!.text], ['done', 0, [['move', null, false, true], ['post', 'The service keeps it as 18f3', false, false]], 'note', 'You took this back: Move plan to B'])

  // Turned round once more, and then somebody else changes it.
  const turned = end.steps.find((s) => s.id === change.id)!.putBack!
  for (const who of STRANGERS) assert.deepEqual(await askUndo(t.db, who, turned, at(w)), { ok: false, why: 'not-found' })
  w.s.clock.ms += 1000
  assert.ok((await askUndo(t.db, ASHA, turned, at(w))).ok)
  assert.deepEqual((await seen(w, j.jobId)).waiting.map((c) => [c.undo, c.putsBack, c.details]), [['Move plan to B', true, { name: 'plan', to: 'B' }]])
  await w.sayYes(); await w.drain()
  const again = await seen(w, j.jobId)
  assert.deepEqual([stands.plan, again.steps.length, again.messages.at(-1)!.text, again.steps.filter((s) => s.action === 'move').map((s) => [s.canUndo, s.undone, s.putBack])], ['B', 2, 'You put this back: Move plan to B', [[true, false, null]]])
  stands.plan = 'C'
  w.s.clock.ms += 1000
  assert.ok((await askUndo(t.db, ASHA, change.id, at(w))).ok)
  assert.equal((await seen(w, j.jobId)).waiting[0]!.putsBack, false)
  await w.sayYes(); await w.drain()
  const kept = await seen(w, j.jobId)
  assert.deepEqual([stands.plan, kept.messages.at(-1)!.role, kept.messages.at(-1)!.text], ['C', 'note', 'Nothing was taken back, because it was changed since: it is on C now.'])
  assert.deepEqual(kept.steps.filter((s) => s.status === 'failed').map((s) => [s.summary, s.reason]), [['Take back: Move plan to B', 'changed-since']], 'what did not work stays in sight')
  // The same the other way round: taken back, changed by somebody else, and then it cannot be put back.
  stands.plan = 'B'
  w.s.clock.ms += 1000
  assert.ok((await askUndo(t.db, ASHA, change.id, at(w))).ok)
  await w.sayYes(); await w.drain()
  assert.equal(stands.plan, 'A')
  stands.plan = 'D'
  w.s.clock.ms += 1000
  assert.ok((await askUndo(t.db, ASHA, (await seen(w, j.jobId)).steps.find((s) => s.id === change.id)!.putBack!, at(w))).ok)
  await w.sayYes(); await w.drain()
  assert.deepEqual([stands.plan, (await seen(w, j.jobId)).steps.filter((s) => s.status === 'failed').map((s) => s.summary)], ['D', ['Take back: Move plan to B', 'Put back: Move plan to B']])
})

test('a "Leave it" on that card changes nothing, and the job at work is not said to wait for it', { skip }, async () => {
  stands.plan = 'A'
  const w = await world((h) => (h.coworker === 'aside' ? 'Plan to B' : h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : h.turn === 2 ? [['person.ask', { questions: [{ question: 'Send it too?' }] }]] : 'end'), { more: () => [personTool(), shelf] })
  const j = await w.job('move it')
  await w.drain(); await w.sayYes(); await w.drain()
  const step = (await seen(w, j.jobId)).steps[0]!
  w.s.clock.ms += 1000
  const asked = await askUndo(t.db, ASHA, step.id, at(w))
  assert.ok(asked.ok)
  const v = await seen(w, j.jobId)
  assert.deepEqual([v.waiting.map((c) => [c.kind, c.undo]), v.still?.text], [[['question', null], ['yes', 'Move plan to B']], 'Waiting for your answer'])
  const card = v.waiting[1]!
  assert.equal((await w.approvals.reject('firm-a', 'asha', card.id, undefined, false, card.hash)).ok, true)
  const after = await seen(w, j.jobId)
  assert.deepEqual([after.waiting.map((c) => c.kind), after.steps.map((s) => [s.canUndo, s.undone])], [['question'], [[true, false]]], 'it can be asked for again')
})

test('a senior who has to agree to a change back hears of it', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'aside' ? 'x y z' : h.turn === 1 ? [['shelf.move', { name: 'plan', to: 'B' }]] : 'end'), { more: () => [personTool(), shelf] })
  const j = await w.job('move it')
  await w.drain(); await w.sayYes(); await w.drain()
  await t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","seniorUserId","createdBy") VALUES ('senior-1','firm-a','senior','shelf','move','boss','boss')`)
  await t.q(`DELETE FROM "Notification"`)
  const asked = await askUndo(t.db, ASHA, (await seen(w, j.jobId)).steps[0]!.id, at(w), bellSeniors)
  assert.ok(asked.ok)
  const rang = await t.q<{ userId: string; linkTo: string }>(`SELECT "userId", "linkTo" FROM "Notification"`)
  assert.deepEqual(rang, [{ userId: 'boss', linkTo: `/dashboard/coworkers?needs=${j.jobId}` }])
  const [theirs] = await desk(w).waiting(BOSS)
  assert.deepEqual([theirs!.id, theirs!.undo, theirs!.colleague !== null], [asked.id, 'Move plan to B', true])
  assert.deepEqual([(await seen(w, j.jobId)).waiting.length, (await seen(w, j.jobId)).stand], [0, 'done'])
  await t.q(`DELETE FROM "CoworkerRule"`)
})

test('a side question is no working time of the job', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'aside' ? 'A deposit.' : h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which one?' }] }]] : 'end'))
  const j = await w.job('look at it')
  await w.drain()
  assert.ok((await askAside(t.db, ASHA, j.jobId, 'What does EMD mean?', null, at(w))).ok)
  await answerAside({ db: t.db, door: w.door, keys, now: () => w.s.clock.ms })
  await t.q(`UPDATE "CoworkerModelCall" SET "finishedAt" = "createdAt" + interval '5 minutes' WHERE "jobId" = $1 AND "requestKey" LIKE 'aside:%'`, j.jobId)
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerModelCall" WHERE "jobId" = $1 AND "requestKey" LIKE 'aside:%'`, j.jobId)).length, 1)
  assert.ok((await seen(w, j.jobId)).workedMs < 60_000)
})

test('the program stops while a question waits, or right after it was put up: the question is there once, with one answer', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which rate?', choices: ['This year', 'Last year'] }] }]] : `heard ${h.last.includes('This year')}`))
  const j = await w.job('work out the steel')
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  for (const status of ['queued', 'working']) {
    // As a crash leaves it: the job is taken up again and read from its start.
    await t.q(`UPDATE "CoworkerJob" SET "status" = $2, "statusReason" = NULL, "leaseBy" = 'gone', "leaseUntil" = $3::timestamptz WHERE "id" = $1`, j.jobId, status, new Date(w.s.clock.ms - 1000).toISOString())
    await w.drain()
    assert.deepEqual((await seen(w, j.jobId)).waiting.map((c) => c.id), [card!.id], status)
  }
  assert.equal(w.heard.length, 1, 'the model is not asked again')
  assert.equal((await w.approvals.answer('firm-a', 'asha', card!.id, ['This year'], card!.hash)).ok, true)
  await w.main.wakeAfterAnswer('firm-a', card!.id)
  await w.drain()
  assert.equal((await w.row(j.jobId)).answer, 'heard true')
  assert.deepEqual(w.drifted, [])
})
