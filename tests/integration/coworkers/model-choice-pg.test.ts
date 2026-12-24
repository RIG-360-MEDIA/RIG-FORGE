// Which model does a job: the nearest choice, what happens when it may not be used, and what Forge chooses by itself (M01, M10).
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { begin, type CallerRow, type CallRow } from '../../../lib/coworkers/calls'
import { Callers } from '../../../lib/coworkers/callers'
import { Desk } from '../../../lib/coworkers/desk'
import { ModelChoices } from '../../../lib/coworkers/model-choice'
import { Schedules } from '../../../lib/coworkers/schedules'
import type { StartInput } from '../../../lib/coworkers/start'
import type { Person } from '../../../lib/coworkers/passkeys'
import { skip, type TestDb } from './harness'
import { addModel, asha, boss, clean, exam, jobRow, modelsWorld, must, notes, ravi, zoya } from './models-world'
import { makeWorld } from './world'

let t: TestDb
let choices: ModelChoices
const now = (): number => Date.parse('2026-12-23T06:00:00Z')
before(async () => { if (!skip) { t = await modelsWorld(); choices = new ModelChoices({ db: t.db, now }) } })
after(async () => { if (!skip) await t.close() })
beforeEach(async () => {
  if (skip) return
  await clean(t)
  await t.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ('firm-a','firm','*',1000000000),('firm-b','firm','*',1000000000)`)
  await addModel(t, 'qwen', { inside: true, price: 3000 })
  for (const [id, price] of [['swift', 1000], ['atlas', 5000], ['cedar', 6000], ['delta', 7000]] as const) await addModel(t, id, { price })
})

const start = async (who: Person, over: Partial<StartInput> = {}): Promise<string> => must(await new Desk({ db: t.db, now }).start(who, { goal: 'Sum up the news on cement', coworkerId: 'w03', ...over })).id
const chosen = async (id: string): Promise<[string | null, string | null]> => { const j = await jobRow(t, id); return [j.modelId, j.modelBy] }
const set = async (who: Person, modelId: string | null, coworkerId: string | null = null, forAll = false): Promise<void> => { must(await choices.set(who, { modelId, coworkerId, forAll })) }

test('the nearest choice wins, and with each one taken away the next one counts', { skip }, async () => {
  await set(boss, 'delta', null, true)
  await set(asha, 'cedar')
  await set(asha, 'atlas', 'w03')
  assert.deepEqual(await chosen(await start(asha, { modelId: 'qwen' })), ['qwen', 'job'])
  assert.deepEqual(await chosen(await start(asha)), ['atlas', 'coworker'])
  assert.deepEqual(await chosen(await start(asha, { coworkerId: 'w05' })), ['cedar', 'person'], 'the choice for one coworker is not for another')
  await set(asha, null, 'w03')
  assert.deepEqual(await chosen(await start(asha)), ['cedar', 'person'])
  await set(boss, 'qwen', 'w03', true)
  assert.deepEqual(await chosen(await start(asha)), ['qwen', 'coworker'], 'the admin’s choice for a coworker is nearer than the person’s for all')
  await set(asha, 'atlas', 'w03')
  assert.deepEqual(await chosen(await start(asha)), ['atlas', 'coworker'], 'and the person’s own for that coworker nearer still')
  for (const [w, a] of [[asha, false], [boss, true]] as const) await set(w, null, 'w03', a)
  await set(asha, null)
  assert.deepEqual(await chosen(await start(asha)), ['delta', 'firm'])
  await set(boss, null, null, true)
  assert.deepEqual(await chosen(await start(asha)), ['swift', 'auto'])
  await set(boss, 'delta', null, true)
  assert.deepEqual(await chosen(await start(asha, { modelId: 'auto' })), ['swift', 'auto'], 'auto is a choice like any other')
})

test('choices of a colleague or of another firm change nothing', { skip }, async () => {
  await set(ravi, 'cedar')
  await set(zoya, 'delta', null, true)
  assert.deepEqual(await chosen(await start(asha)), ['swift', 'auto'])
  assert.deepEqual(await chosen(await start(zoya)), ['delta', 'firm'])
  assert.deepEqual((await choices.list(asha)), [])
  assert.deepEqual((await choices.list(zoya)).map((c) => [c.name, c.forAll]), [['Delta', true]])
})

test('only an admin chooses for the firm, only for a coworker everybody has, and only a model that may be used', { skip }, async () => {
  assert.deepEqual(await choices.set(asha, { modelId: 'atlas', coworkerId: null, forAll: true }), { ok: false, why: 'not-allowed' })
  assert.deepEqual(await choices.set(boss, { modelId: 'atlas', coworkerId: 'own-1', forAll: true }), { ok: false, why: 'no-such-coworker' })
  assert.deepEqual(await choices.set(asha, { modelId: 'nobody', coworkerId: null, forAll: false }), { ok: false, why: 'no-such-model' })
  await addModel(t, 'private-to-b', { org: 'firm-b' })
  assert.deepEqual(await choices.set(asha, { modelId: 'private-to-b', coworkerId: null, forAll: false }), { ok: false, why: 'no-such-model' })
  await addModel(t, 'closed', { work: false })
  assert.deepEqual(await choices.set(asha, { modelId: 'closed', coworkerId: null, forAll: false }), { ok: false, why: 'work-content-not-allowed' })
  assert.deepEqual(await choices.set(asha, { modelId: 'atlas', coworkerId: 'w02', forAll: false }), { ok: false, why: 'not-tested-for-browser' })
  assert.deepEqual(await t.q(`SELECT * FROM "CoworkerModelChoice"`), [])
})

test('a choice that may not be used falls to the next one, and the talk says which and why', { skip }, async () => {
  await set(asha, 'atlas', 'w03')
  await set(asha, 'cedar')
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" = 'atlas'`)
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','tool','model:cedar','boss',now())`)
  const id = await start(asha)
  assert.deepEqual(await chosen(id), ['swift', 'auto'])
  assert.deepEqual(await notes(t, id), [
    'Atlas was chosen for this coworker, but it is not used. It is not on the list any more. Swift does this job.',
    'Cedar is your own usual model, but it is not used. It was stopped by an admin. Swift does this job.',
  ])
  const view = (await new Desk({ db: t.db, now }).job(asha, id))!
  assert.deepEqual([view.model, view.modelInside, view.modelWhy], ['Swift', false, 'Chosen by Forge: the cheapest one you may use that is tested for working with tools.'])
})

test('private words never reach an outside model, however it was chosen', { skip }, async () => {
  for (const goal of ['Write to asha@lake.example about the fee', 'मेरा फ़ोन 98765 43210 है, एक पत्र लिखो', 'mera phone 98765 43210 hai, letter likho', 'The fee is ₹ 12,00,000']) {
    const id = await start(asha, { goal, modelId: 'atlas' })
    assert.deepEqual(await chosen(id), ['qwen', 'auto'], goal)
    assert.match((await notes(t, id))[0]!, /^Atlas was chosen for this job, but it is not used\. It is outside our office and this job holds private content\. Qwen does this job\.$/)
    assert.match((await jobRow(t, id)).modelWhy!, /private content, so it stays on our own machines/)
  }
})

test('work meant for our own machine does not move outside when that model is stopped', { skip }, async () => {
  await set(asha, 'qwen')
  await set(boss, 'atlas', null, true)
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" = 'qwen'`)
  assert.deepEqual(await new Desk({ db: t.db, now }).start(asha, { goal: 'x', coworkerId: 'w03' }), { ok: false, why: 'no-such-model' })
  await addModel(t, 'second', { inside: true, price: 9000 })
  const id = await start(asha)
  assert.deepEqual(await chosen(id), ['second', 'auto'])
  assert.match((await notes(t, id))[1]!, /meant to stay inside/)
})

test('auto: the cheapest one that is tested for what the coworker does', { skip }, async () => {
  await addModel(t, 'chatty', { price: 1, marks: ['chat'] })
  await addModel(t, 'handmade', { price: 2, marks: ['chat', 'tools', 'browser'] })
  assert.deepEqual(await chosen(await start(asha)), ['handmade', 'auto'], 'the one without tools is cheaper but cannot do it')
  // A mark for the browser that somebody only typed into the list counts for nothing.
  assert.deepEqual(await chosen(await start(asha, { coworkerId: 'w02' })), ['qwen', 'auto'])
  await exam(t, 'swift', 'browser')
  const id = await start(asha, { coworkerId: 'w02' })
  assert.deepEqual(await chosen(id), ['swift', 'auto'])
  assert.match((await jobRow(t, id)).modelWhy!, /tested for working with tools and working in a browser/)
  await exam(t, 'swift', 'browser', false, '*', '2026-12-05T00:00:00Z')
  await exam(t, 'qwen', 'browser', false)
  assert.deepEqual(await new Desk({ db: t.db, now }).start(asha, { goal: 'x', coworkerId: 'w02' }), { ok: false, why: 'no-such-model' }, 'the newest exam counts, for our own model too')
  // What it writes is dearer than what it reads: the whole price of a step counts.
  await addModel(t, 'wordy', { price: 900, out: 9000 })
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" = 'handmade'`)
  assert.deepEqual(await chosen(await start(asha)), ['swift', 'auto'])
})

test('auto: a machine that is off at this time of day is only taken when nothing else may do it', { skip }, async () => {
  // It is noon in India in these tests.
  await addModel(t, 'night', { inside: true, name: 'Night Owl', settings: { hours: { from: '18:07', to: '08:55' } } })
  await t.q(`UPDATE "CoworkerModel" SET "inMicros" = 5, "outMicros" = 5 WHERE "id" = 'qwen'`)
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" IN ('swift','atlas')`)
  assert.deepEqual(await chosen(await start(asha)), ['qwen', 'auto'])
  const evening = await new Desk({ db: t.db, now: () => now() + 8 * 3600_000 }).start(asha, { goal: 'Add up the sums', coworkerId: 'w03' })
  assert.deepEqual(await chosen(must(evening).id), ['night', 'auto'])
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" <> 'night'`)
  const id = await start(asha)
  assert.deepEqual(await chosen(id), ['night', 'auto'])
  assert.match((await jobRow(t, id)).modelWhy!, /off now \(on from 6:07 pm to 8:55 am\)/)
  // Chosen on purpose, it is kept: the job waits for it, and nothing goes to another service by itself.
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = true`)
  assert.deepEqual(await chosen(await start(asha, { modelId: 'night' })), ['night', 'job'])
})

test('auto: with no money left it takes one that costs nothing, also when that one is off now; a choice made on purpose is kept', { skip }, async () => {
  await addModel(t, 'house', { inside: true, settings: { hours: { from: '18:07', to: '08:55' } } })
  assert.deepEqual(await chosen(await start(asha)), ['swift', 'auto'], 'ours is off now, and there is money')
  await t.q(`INSERT INTO "CoworkerModelCall" ("id","organizationId","userId","jobId","modelId","requestKey","requestHash","status","reservedMicros","costMicros","createdAt") SELECT gen_random_uuid()::text, 'firm-a', 'ravi', "id", 'swift', 'x', 'x', 'done', 0, 1000000000, '2026-12-22T00:00:00Z' FROM "CoworkerJob" LIMIT 1`)
  const id = await start(asha)
  assert.deepEqual(await chosen(id), ['house', 'auto'])
  assert.match((await jobRow(t, id)).modelWhy!, /off now .* there is no money left for one that costs something/)
  assert.deepEqual(await chosen(await start(asha, { modelId: 'swift' })), ['swift', 'job'], 'the person is asked about the money then')
  await t.q(`DELETE FROM "CoworkerBudget"`)
  assert.deepEqual(await chosen(await start(asha)), ['house', 'auto'], 'no limit at all means no outside model')
})

test('a model that is for other people is not used, by nobody’s choice', { skip }, async () => {
  await t.q(`INSERT INTO "CoworkerModelUse" ("organizationId","modelId","roles","people","setBy","setAt") VALUES ('firm-a','swift','{ADMIN}','{ravi}','boss',now())`)
  assert.deepEqual(await chosen(await start(asha)), ['qwen', 'auto'])
  assert.deepEqual(await chosen(await start(ravi)), ['swift', 'auto'])
  assert.deepEqual(await chosen(await start(boss)), ['swift', 'auto'])
  assert.deepEqual(await chosen(await start(zoya)), ['swift', 'auto'], 'the rule of one firm is not for another')
  const id = await start(asha, { modelId: 'swift' })
  assert.match((await notes(t, id))[0]!, /gives it to other people only/)
})

test('it is chosen once: later changes to the list and the choices leave the job as it is', { skip }, async () => {
  const id = await start(asha)
  await set(asha, 'atlas')
  await addModel(t, 'free', { price: 0 })
  assert.deepEqual(await chosen(id), ['swift', 'auto'])
})

test('a repeating job without a model of its own asks each time; one with a model that is gone falls to the next', { skip }, async () => {
  const clock = { ms: now() }
  const s = new Schedules({ db: t.db, now: () => clock.ms })
  const rule = { every: 'day' as const, time: '09:00' }
  const base = { kind: 'job' as const, goal: 'Look at the news', coworkerId: 'w03', projectId: null, rule, needsComputer: false }
  assert.deepEqual(await s.create(asha, { ...base, modelId: 'gone' }), { ok: false, why: 'no-such-model' })
  must(await s.create(asha, base))
  must(await s.create(asha, { ...base, goal: 'With its own', modelId: 'cedar' }))
  await set(asha, 'atlas')
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" = 'cedar'`)
  clock.ms += 86_400_000
  assert.equal(await s.startDue(), 2)
  const jobs = await t.q<{ id: string; goal: string; modelId: string; modelBy: string }>(`SELECT * FROM "CoworkerJob" ORDER BY "goal"`)
  assert.deepEqual(jobs.map((j) => [j.goal, j.modelId, j.modelBy]), [['Look at the news', 'atlas', 'person'], ['With its own', 'atlas', 'person']])
  assert.match((await notes(t, jobs[1]!.id))[0]!, /^Cedar was chosen for this job, but it is not used/)
})

test('a job started by a call asks the same way', { skip }, async () => {
  const callers = new Callers({ db: t.db, now })
  const made = must(await callers.add(boss, { name: 'Portal', goal: 'Look at it', coworkerId: 'w03', projectId: null, fits: [], thing: null, askMe: false }))
  await set(boss, 'cedar', 'w03', true)
  const [c] = await t.q<CallerRow>(`SELECT * FROM "CoworkerCaller" WHERE "id" = $1`, made.id)
  const [call] = await t.q<CallRow>(`INSERT INTO "CoworkerCall" ("id","organizationId","userId","callerId","callId","body","state","at") VALUES ('c1','firm-a','boss',$1,'c1','{}','waits',now()) RETURNING *`, made.id)
  const r = await t.db.tx((q) => begin(q, c!, call!, new Date(now())))
  assert.ok('jobId' in r)
  assert.deepEqual(await chosen(r.jobId), ['cedar', 'coworker'])
})

test('a helper keeps to the model chosen for the talk; without one it has its own usual model', { skip }, async () => {
  for (const [by, want] of [['job', ['qwen', 'talk']], ['auto', ['cedar', 'coworker']]] as const) {
    const w = await makeWorld(t, (h) => (h.coworker === 'w03' ? (h.turn === 1 ? [['team.ask', { coworker: 'w05', task: 'Write it down' }]] : 'All done') : 'Written'))
    await t.q(`INSERT INTO "CoworkerModelChoice" ("organizationId","userId","target","modelId","setBy","setAt") VALUES ('firm-a','*','w05','cedar','boss',now()) ON CONFLICT DO NOTHING`)
    const j = await w.job('please do it')
    await t.q(`UPDATE "CoworkerJob" SET "modelBy" = $2 WHERE "id" = $1`, j.jobId, by)
    await w.drain()
    assert.deepEqual(w.faults, [])
    const [kid] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "parentJobId" = $1`, j.jobId)
    assert.deepEqual(await chosen(kid!.id), want)
    assert.equal((await w.row(j.jobId)).status, 'done')
  }
})

test('a helper for private work whose own usual model is outside gets ours, and the person reads why', { skip }, async () => {
  const w = await makeWorld(t, (h) => (h.coworker === 'w03' ? (h.turn === 1 ? [['team.ask', { coworker: 'w05', task: 'Write it down' }]] : 'All done') : 'Written'))
  await set(asha, 'cedar', 'w05')
  const j = await w.job('please do it')
  await t.q(`UPDATE "CoworkerJob" SET "modelBy" = 'auto', "label" = 2 WHERE "id" = $1`, j.jobId)
  await w.drain()
  assert.deepEqual(w.faults, [])
  const [kid] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "parentJobId" = $1`, j.jobId)
  assert.deepEqual(await chosen(kid!.id), ['qwen', 'auto'])
  assert.ok((await notes(t, j.jobId)).some((n) => /^Cedar was chosen for this coworker, but it is not used\. .*private content\. q does the part of Documents\.$/i.test(n)))
})
