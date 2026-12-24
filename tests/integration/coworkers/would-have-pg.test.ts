// A rule that only watches: what it would have done is written down once, counted against what the person did, told once a
// week in plain lines without a word of any job. And questions whose answer already stood there.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'

import { personTool } from '../../../lib/coworkers/tools-person'
import { countQuestions, countWouldHave, falseAlarms, noteWouldHave, stoodBefore, weekOfWatching, wouldHaveLines, type RuleCount } from '../../../lib/coworkers/would-have'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Say } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })
/** Nothing may go wrong in silence: every world of a test is looked at when it ends. */
const worlds: Array<Awaited<ReturnType<typeof makeWorld>>> = []
const world = async (model: Parameters<typeof makeWorld>[1], more?: Parameters<typeof makeWorld>[2]): ReturnType<typeof makeWorld> => { const w = await makeWorld(t, model, more); worlds.push(w); return w }
afterEach(() => { for (const w of worlds.splice(0)) assert.deepEqual(w.faults, []) })

const NO = '{"fit":"no","why":"Ravi was named, not Meena"}'
const FITS = '{"fit":"fits","why":"ok"}'
const mail = (to: string): Say => [['mail.send', { to, text: 'Hello' }]]
const ALWAYS = [new Date(0), new Date('2100-01-01T00:00:00Z')] as const
const count = (org = 'firm-a'): Promise<RuleCount[]> => t.db.tx((q) => countWouldHave(q, org, ...ALWAYS))

test('while it only warns, what it would have sent back is written down once and counted by what the person said', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'look' ? (h.brief.includes('meena@x.example') ? NO : FITS) : h.turn === 1 ? mail(h.goal.includes('good') ? 'ravi@x.example' : 'meena@x.example') : 'Finished.'), { secondLook: 'warn' })
  const yes = await w.job('Send one to ravi@x.example')
  await w.drain()
  await w.sayYes(); await w.drain()
  const no = await w.job('Send two to ravi@x.example')
  await w.drain()
  const [card] = (await w.waiting()) as Array<{ id: string }>
  await t.q(`UPDATE "CoworkerAction" SET "status" = 'rejected' WHERE "id" = $1`, card!.id)
  await w.job('Send three to ravi@x.example')
  await w.drain()
  await w.job('Send a good one to ravi@x.example')
  await w.drain()
  assert.deepEqual(await count(), [{ rule: 'second-look', would: 'refuse', times: 3, yes: 1, no: 1, open: 1, allYes: 1 }])
  const rows = await t.q<Record<string, unknown>>(`SELECT * FROM "CoworkerWouldHave" WHERE "jobId" = ANY($1::text[])`, [yes.jobId, no.jobId])
  assert.equal(rows.length, 2)
  assert.ok(!/ravi|meena|hello/i.test(JSON.stringify(rows)), 'no words of a job')
  assert.deepEqual(await count('firm-b'), [], 'another firm sees nothing of it')
})

test('strict, it really sends back, and then there is nothing to count', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'look' ? NO : h.turn === 1 ? mail('meena@x.example') : 'I leave it.'), { secondLook: 'strict' })
  await w.job('Send four to ravi@x.example')
  await w.drain()
  assert.deepEqual(await count(), [])
})

test('the same step is written once, also from two at the same time', { skip }, async () => {
  const [j] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = 'firm-a' LIMIT 1`)
  const note = () => t.db.tx((q) => noteWouldHave(q, { orgId: 'firm-a', jobId: j!.id, step: 'same', rule: 'second-look', would: 'ask' }, new Date()))
  await Promise.all([note(), note(), note()])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerWouldHave" WHERE "step" = 'same'`)).length, 1)
  await t.q(`DELETE FROM "CoworkerWouldHave" WHERE "step" = 'same'`)
})

test('a question whose answer stood in the person’s own words is counted as not needed, a real one is not', { skip }, async () => {
  const ask = (question: string): Say => [['person.ask', { questions: [{ question }] }]]
  const w = await world((h) => (h.turn === 1 ? ask('Which project?') : h.turn === 2 ? ask('Which colour?') : 'Good.'), { more: () => [personTool()] })
  const j = await w.job('Make a list of the doors for Lake House')
  const answer = async (text: string): Promise<void> => {
    await w.drain()
    const [a] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'person' AND "status" = 'waiting'`, j.jobId)
    assert.ok(a, `a question waits before "${text}"`)
    assert.ok((await w.s.approvals.answer('firm-a', 'asha', a.id, [text])).ok)
    await w.main.wakeAfterAnswer('firm-a', a.id)
  }
  await answer('lake house')
  await answer('Dark green')
  await w.drain()
  assert.deepEqual(await t.db.tx((q) => countQuestions(q, 'firm-a', ...ALWAYS)), { asked: 2, needless: 1 })
  assert.deepEqual(await t.db.tx((q) => countQuestions(q, 'firm-b', ...ALWAYS)), { asked: 0, needless: 0 })
})

test('nobody answers for sixty days: the question ends without an answer, and never with one of its choices', { skip }, async () => {
  const told: string[] = []
  const w = await world((h) => { if (h.turn === 1) return [['person.ask', { questions: [{ question: 'Which stone?', choices: ['Red granite', 'White marble'] }] }]]; if (!h.last.startsWith('Before this goes')) told.push(h.last); return 'I leave the stone open.' }, { more: () => [personTool()] })
  const j = await w.job('Order the stone')
  await w.drain()
  const [q] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'person'`, j.jobId)
  for (let day = 0; day < 60; day++) {
    w.s.clock.ms += 86_400_000
    await w.gate.sweep('firm-a')
    await w.main.wakeAfterAnswer('firm-a', q!.id)
    await w.drain()
  }
  const [a] = await t.q<{ status: string; result: unknown }>(`SELECT "status","result" FROM "CoworkerAction" WHERE "id" = $1`, q!.id)
  assert.equal(a!.status, 'expired')
  assert.ok(!/granite|marble/i.test(JSON.stringify(a!.result)))
  assert.equal(told.length, 1, told.join())
  assert.match(told[0]!, /did not answer in time/)
  assert.ok(!/granite|marble/i.test(told[0]!), told[0])
  assert.deepEqual(await t.db.tx((x) => countQuestions(x, 'firm-a', ...ALWAYS)), { asked: 0, needless: 0 }, 'and it does not count as a question that was answered')
})

test('only a whole answer in the same words counts; yes and no never do', () => {
  const known = ['Please send it to Ravi at the Lake-House site by 12 March', 'मुझे नीला रंग चाहिए']
  assert.deepEqual(['Lake House', '12 march', 'नीला रंग', 'Lake', 'ke Ho', 'yes', 'No.', 'हाँ', 'to', 'Meena', ''].map((a) => stoodBefore(a, known)), [true, true, true, true, false, false, false, false, false, false, false])
})

test('the weekly lines come once, in the record, for the week that is over', { skip }, async () => {
  const w = await world((h) => (h.coworker === 'look' ? NO : h.turn > 1 ? 'Good.' : h.goal.includes('Lake') ? [['person.ask', { questions: [{ question: 'Which project?' }] }]] : mail('meena@x.example')), { more: () => [personTool()], secondLook: 'warn' })
  await w.job('Send one to ravi@x.example')
  await w.job('Count the doors of Lake House')
  await w.drain()
  const [a] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerAction" WHERE "tool" = 'person' AND "status" = 'waiting'`)
  assert.ok((await w.s.approvals.answer('firm-a', 'asha', a!.id, ['Lake House'])).ok)
  await w.main.wakeAfterAnswer('firm-a', a!.id)
  await w.drain()
  await t.q(`UPDATE "CoworkerWouldHave" SET "createdAt" = '2026-12-16T10:00:00Z'`)
  await t.q(`UPDATE "CoworkerAction" SET "createdAt" = '2026-12-16T10:00:00Z' WHERE "tool" = 'person'`)
  await t.q(`UPDATE "CoworkerMessage" SET "createdAt" = '2026-12-16T09:00:00Z' WHERE "role" = 'person'`)
  await t.q(`UPDATE "CoworkerJob" SET "updatedAt" = '2026-12-16T10:00:00Z' WHERE "organizationId" = 'firm-a'`)
  const lines = async (): Promise<string[]> => (await t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" = 'would-have' ORDER BY "seq"`)).map((r) => r.summary)
  assert.equal(await weekOfWatching(t.db, new Date('2026-12-20T18:29:00Z')), 0, 'Sunday 23:59 in India: the week is not over')
  await Promise.all([weekOfWatching(t.db, new Date('2026-12-20T18:31:00Z')), weekOfWatching(t.db, new Date('2026-12-20T18:31:00Z'))])
  await weekOfWatching(t.db, new Date('2026-12-23T08:00:00Z'))
  const said = await lines()
  assert.equal(said.length, 2)
  assert.match(said[0]!, /^week of 2026-12-14: The second look only watches\. It would have sent back something once: the person said yes all the same 0 times, no 0 times, 1 without an answer\. Too few cases to decide\.$/)
  assert.match(said[1]!, /^week of 2026-12-14: Coworkers asked 1 question; for 1 the answer already stood in the job\.$/)
})

test('it is called good enough only with enough cases and few false alarms', () => {
  const c = (yes: number, allYes: number): RuleCount => ({ rule: 'second-look', would: 'refuse', times: 20, yes, no: 9, open: 0, allYes })
  assert.deepEqual([falseAlarms(c(0, 99)), falseAlarms(c(4, 100)), falseAlarms(c(5, 100))], [null, 0.04, 0.05])
  const line = (x: RuleCount): string => wouldHaveLines([x], { asked: 0, needless: 0 })[0]!
  assert.match(line(c(4, 100)), /good enough to turn on/)
  assert.match(line(c(5, 100)), /too many to turn on/)
  assert.match(line(c(0, 99)), /Too few cases/)
})
