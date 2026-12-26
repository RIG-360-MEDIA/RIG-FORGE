// A helper that is still finding things takes steps from the job it helps, and never one more than there is. Values of the
// wrong kind are marked for the one that asked. Real Postgres, gate, engine and runner; only the model is scripted.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { keepSetup } from '../../../lib/coworkers/setup-kept'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Heard, type Say } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

interface Row { id: string; status: string; statusReason: string | null; answer: string | null; steps: number; maxSteps: number; coworkerId: string }
const job = async (id: string) => (await t.q<Row>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!
const kids = (id: string) => t.q<Row>(`SELECT * FROM "CoworkerJob" WHERE "parentJobId" = $1`, id)
const draws = (id: string) => t.q<{ requestKey: string; status: string; reason: string | null; result: { steps: number } | null }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'team' AND "action" = 'more' ORDER BY "createdAt", length("requestKey"), "requestKey"`, id)
const helps = (h: Heard): boolean => h.coworker === 'w04'
/** A leader with one helper that looks `times` times; each look brings something new. */
const lookers = (times: number) => (h: Heard): Say => (helps(h) ? (h.turn <= times ? [['odd.look', {}]] : `looked ${times} times`) : h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'look' }]] : `end ${/looked \d+ times/.exec(h.all)?.[0] ?? 'nothing'}`)

test('33 looks with thirty steps: it takes what it needs from the job it helps, and no step is lost or made', { skip }, async () => {
  const w = await makeWorld(t, lookers(33))
  const { jobId } = await w.job('Look at all drawings', { maxSteps: 400 })
  await w.drain()
  const [lead, [kid]] = [await job(jobId), await kids(jobId)]
  assert.deepEqual([lead.status, lead.answer], ['done', 'end looked 33 times'], kid!.statusReason ?? '')
  const took = await draws(kid!.id)
  assert.deepEqual(took.map((d) => [d.status, d.result?.steps]), [['done', 15]], 'once was enough')
  assert.deepEqual([kid!.steps, kid!.maxSteps], [33, 33], 'asking for more costs nothing, and what it did not use went back')
  assert.equal(lead.maxSteps + kid!.maxSteps, 400, 'no step is lost or made')
  assert.deepEqual((await t.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "event" = 'helper-more-steps' AND "jobId" = $1`, kid!.id)).map((r) => r.summary), ['15 more steps'])
  assert.deepEqual([w.drifted, w.faults], [[], []])
})

test('it never gets more than twice, and ends with what it has', { skip }, async () => {
  const w = await makeWorld(t, (h) => (helps(h) && /^You have used all|Write now what|steps/.test(h.last) && !/files/.test(h.last) ? 'looked as often as I could' : lookers(200)(h)))
  const { jobId } = await w.job('Look at everything', { maxSteps: 1000 })
  await w.drain()
  const [kid] = await kids(jobId)
  assert.equal((await draws(kid!.id)).filter((d) => d.status === 'done').length, 2)
  assert.ok(kid!.steps <= 60, `${kid!.steps} steps`)
  assert.notEqual(kid!.status, 'working')
  assert.equal((await job(jobId)).maxSteps + kid!.maxSteps, 1000)
})

test('a job with little left lends little, and one with nothing left lends nothing: the helper is told in time', { skip }, async () => {
  const w = await makeWorld(t, async (h) => {
    // The leader's own steps are gone by the time its helper asks for more.
    if (helps(h) && h.turn === 1) await t.q(`UPDATE "CoworkerJob" SET "maxSteps" = "steps" WHERE "id" = $1`, jobId)
    return helps(h) && /Bring it to an end now/.test(h.note) ? 'looked at some' : lookers(40)(h)
  })
  const { jobId } = await w.job('Look at all drawings', { maxSteps: 40 })
  await w.drain()
  const [kid] = await kids(jobId)
  const took = await draws(kid!.id)
  assert.deepEqual(took.map((d) => [d.status, d.reason]), [['failed', 'not enough steps left']])
  assert.deepEqual([kid!.status, kid!.answer], ['done', 'looked at some'])
})

test('the one that joins the parts keeps enough to write the file, look it over and put it right', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const lead = await w.job('lead', { maxSteps: 60 })
  const kids = await Promise.all(['a', 'b', 'c'].map((n) => w.job(n, { maxSteps: 10 })))
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = ANY($1::text[])`, [lead, ...kids].map((j) => j.jobId))
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = ANY($1::text[])`, kids.map((j) => j.jobId), lead.jobId)
  const got = []
  for (const k of kids) got.push(await w.gate.request({ ticket: w.s.ticket(k), requestKey: 't1m', tool: 'team', action: 'more', args: {} }))
  assert.deepEqual(got.map((g) => [g.status, 'why' in g ? g.why : null]), [['done', null], ['done', null], ['failed', 'not enough steps left']])
  assert.equal((await job(lead.jobId)).maxSteps, 40)
})

test('only a helper whose lead still works gets steps; the same request twice gives them once', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const lead = await w.job('lead', { maxSteps: 200 })
  const kid = await w.job('part', { maxSteps: 10 })
  const ask = (jobId: string, key: string) => w.gate.request({ ticket: w.s.ticket(jobId === lead.jobId ? lead : kid), requestKey: key, tool: 'team', action: 'more', args: {} })
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = ANY($1::text[])`, [lead.jobId, kid.jobId])
  const alone = await ask(lead.jobId, 't1m')
  assert.deepEqual([alone.status, 'why' in alone && alone.why], ['failed', 'only a helper can take more steps'])
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = $1`, kid.jobId, lead.jobId)
  const [a, b] = [await ask(kid.jobId, 't2m'), await ask(kid.jobId, 't2m')]
  assert.deepEqual([a.status, b.status], ['done', 'done'])
  assert.equal((await job(kid.jobId)).maxSteps, 25)
  assert.equal((await job(lead.jobId)).maxSteps, 185)
  assert.equal((await ask(kid.jobId, 't3m')).status, 'done')
  const third = await ask(kid.jobId, 't4m')
  assert.deepEqual([third.status, 'why' in third && third.why], ['failed', 'it got more steps often enough'], 'also when the program that asks forgot how often it did')
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'stopped' WHERE "id" = $1`, lead.jobId)
  const late = await ask(kid.jobId, 't5m')
  assert.notEqual(late.status, 'done')
  assert.equal((await job(kid.jobId)).maxSteps, 40)
})

test('two helpers ask at the same moment while the lead works on: nobody is thrown out and the sum stays', { skip }, async () => {
  const w = await makeWorld(t, () => 'end')
  const lead = await w.job('lead', { maxSteps: 300 })
  const two = [await w.job('one', { maxSteps: 10 }), await w.job('two', { maxSteps: 10 })]
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'working' WHERE "id" = ANY($1::text[])`, [lead, ...two].map((j) => j.jobId))
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2 WHERE "id" = ANY($1::text[])`, two.map((j) => j.jobId), lead.jobId)
  const ask = (j: typeof lead, key: string, action = 'more', tool = 'team') => w.gate.request({ ticket: w.s.ticket(j), requestKey: key, tool, action, args: {} })
  const got = await Promise.all([...two.flatMap((j) => [ask(j, 't1m'), ask(j, 't2m')]), ...[1, 2, 3, 4].map((n) => ask(lead, `t${n}c0`, 'look', 'odd'))])
  assert.deepEqual(got.map((g) => g.status), Array.from({ length: 8 }, () => 'done'))
  const all = await Promise.all([lead, ...two].map((j) => job(j.jobId)))
  assert.deepEqual(all.map((j) => j.maxSteps), [240, 40, 40])
})

test('a value that is not what was asked for is marked for the one that asked, in words of the program', { skip }, async () => {
  const w = await makeWorld(t, (h) => {
    if (helps(h)) return [['job.finish', { state: 'done', answer: 'See the notice.', values: { price: 'see page 4', 'last date': '15.01.2027' } }]]
    return h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'Read the notice', give: ['price: number', 'last date: date'] }]] : 'end'
  })
  const { jobId } = await w.job('What does it cost?')
  await w.drain()
  assert.equal((await job(jobId)).answer?.split('\n')[0], 'end')
  const helper = w.heard.filter(helps)
  assert.match(helper[0]!.brief, /give these one by one as well: price \(one figure, written first[^;]*\); last date \(one full date with its year[^)]*\)\./)
  assert.match(helper[1]!.last, /- price: "see page 4" is not one figure/)
  const lead = w.heard.find((h) => !helps(h) && h.turn === 2)!
  assert.match(lead.all, /notAsAsked[^\n]*price: \\?"see page 4/)
  assert.doesNotMatch(lead.all, /last date: \\?"15/)
})

test('what Forge has and this coworker has not is kept with the job', { skip }, async () => {
  const w = await makeWorld(t, () => 'Done.')
  const { jobId } = await w.job('x')
  const kept = await t.db.tx((q) => keepSetup(q, 'firm-a', jobId, { instructions: 'x', tools: [], lacks: { 'apps.click': { why: 'ask', who: 'w10 (Desktop)' } } }, new Date(w.s.clock.ms)))
  assert.deepEqual(kept.first.lacks, { 'apps.click': { why: 'ask', who: 'w10 (Desktop)' } })
  const later = await t.db.tx((q) => keepSetup(q, 'firm-a', jobId, { instructions: 'x', tools: [], lacks: {} }, new Date(w.s.clock.ms)))
  assert.deepEqual([later.first.lacks, later.later.map((l) => l.lacks)], [{ 'apps.click': { why: 'ask', who: 'w10 (Desktop)' } }, [{}]], 'turned on meanwhile: that counts from the next place')
})
