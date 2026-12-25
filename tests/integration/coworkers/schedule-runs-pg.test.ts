// The runs of a repeating job through the page's route, and the two limits a person sets for one run: they end the run in
// plain words, count its helpers, never make the firm's own limits larger, and only the person sets them.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { MoneyPage } from '../../../lib/coworkers/money-page'
import type { RunLine, Runs } from '../../../lib/coworkers/schedule-runs'
import { Schedules, type ScheduleView } from '../../../lib/coworkers/schedules'
import { extrasFrom, notSaid } from '../../../lib/coworkers/said-settings'
import { NO_EXTRAS } from '../../../lib/coworkers/standing-set'
import { skip } from './harness'
import { addModel, must } from './models-world'
import { routeWorld, whoIs, type Routes } from './route-world'
import { makeWorld } from './world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerModelCall', 'CoworkerAction', 'CoworkerSchedule', 'CoworkerBudget', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const base = { kind: 'job', goal: 'Look at the tender page', coworkerId: 'w03', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }
const make = async (over: object = {}): Promise<string> => (await r.ok<{ id: string }>(r.post('asha', 'schedules', { ...base, ...over }))).id
const runs = (id: string, more = '') => r.ok<Omit<Runs, 'runs'> & { runs: Array<Omit<RunLine, 'at' | 'due'> & { at: string; due: string | null }> }>(r.get('asha', `schedules/runs?id=${id}${more}`))
const T0 = Date.parse('2026-12-31T18:20:00Z') // ten to midnight in India, the last day of the year
const at = (min: number): Date => new Date(T0 + min * 60_000)
const job = (id: string, schedule: string | null, min: number, over: { status?: string; why?: string | null; outcome?: string | null; parent?: string; due?: Date } = {}) =>
  r.t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","scheduleId","dueAt","status","statusReason","outcome","parentJobId","createdAt","updatedAt","deadlineAt","steps") VALUES ($1,'firm-a','asha','w03','secret words',$2,$8::timestamptz,$4,$5,$6,$7,$3::timestamptz,$3::timestamptz,$3::timestamptz + interval '7 days',3)`, id, schedule, at(min), over.status ?? 'done', over.why ?? null, over.outcome ?? null, over.parent ?? null, over.due ?? at(min))
const call = (jobId: string, from: number, to: number | null, rupees: number) =>
  r.t.q(`INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","costMicros","tokensIn","tokensOut","createdAt","finishedAt") VALUES (gen_random_uuid()::text,'firm-a',$1,'asha',gen_random_uuid()::text,'h','qwen',$5,0,$4::bigint,10,5,$2::timestamptz,$3::timestamptz)`, jobId, at(from), to === null ? null : at(to), rupees * 1_000_000, to === null ? 'running' : 'done')
const act = (jobId: string, from: number, to: number) =>
  r.t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","createdAt","startedAt","finishedAt") VALUES (gen_random_uuid()::text,'firm-a',$1,gen_random_uuid()::text,'web','read','R','{}'::jsonb,repeat('0',64),'x','done',$2::timestamptz,$2::timestamptz,$3::timestamptz)`, jobId, at(from), at(to))

test('the list says how each run ended, how long it worked and what it cost, with its helpers, and nothing it said', { skip }, async () => {
  const id = await make()
  await job('one', id, 0, { outcome: 'partly' }); await call('one', 0, 4, 2); await act('one', 3, 6); await call('one', 30, 31, 0.5)
  await job('kid', null, 1, { parent: 'one' }); await call('kid', 5, 9, 1)
  await job('two', id, 60, { status: 'stopped', why: 'This run ended early: …' })
  await job('three', id, 120, { status: 'waiting', why: 'approval' })
  await job('four', id, 180, { status: 'failed', why: 'It broke.', outcome: 'tried-again' })
  const got = await runs(id)
  assert.deepEqual(got.runs.map((x) => [x.id, x.outcome, x.waits]), [['four', 'tried-again', false], ['three', null, true], ['two', 'stuck', false], ['one', 'partly', false]])
  const one = got.runs[3]!
  assert.deepEqual([one.workedMs / 60_000, one.rupees, one.tokens, one.steps, one.at, one.due], [10, 3.5, 45, 3, at(0).toISOString(), at(0).toISOString()])
  assert.deepEqual([got.older, got.limits], [null, { rupees: null, minutes: null }])
  assert.doesNotMatch(JSON.stringify(got), /secret|It broke|ended early/)
})

test('thirty at a time, also when many began in the same second, and none twice', { skip }, async () => {
  const id = await make()
  for (let i = 0; i < 65; i++) await job(`j${String(i).padStart(2, '0')}`, id, Math.floor(i / 40), { due: new Date(T0 + i * 1000) })
  const seen: string[] = []
  let older: string | null = null
  for (let i = 0; i < 4; i++) { const p = await runs(id, older ? `&before=${older}` : ''); seen.push(...p.runs.map((x) => x.id)); older = p.older; if (!older) break }
  assert.deepEqual([seen.length, new Set(seen).size, older], [65, 65, null])
  // Another job is no place in this list.
  const other = await make({ goal: 'Another' }); await job('elsewhere', other, 0)
  assert.deepEqual((await runs(id, '&before=elsewhere')).runs, [])
})

test('somebody else’s runs are not there', { skip }, async () => {
  const id = await make()
  for (const u of ['ravi', 'boss', 'zoya'] as const) await r.no(r.get(u, `schedules/runs?id=${id}`), 404, 'not-found')
  await r.no(r.get('asha', 'schedules/runs'), 404, 'not-found')
  await r.no(r.get(null, `schedules/runs?id=${id}`), 401)
})

test('the limits are set and changed on the page, go with the next run, and stay as they were on one that began', { skip }, async () => {
  const id = await make({ extras: { ...NO_EXTRAS, mostRupees: 12.5, mostMinutes: 20 } })
  const [s] = (await r.ok<{ schedules: ScheduleView[] }>(r.get('asha', 'schedules'))).schedules
  assert.deepEqual([s!.extras.mostRupees, s!.extras.mostMinutes], [12.5, 20])
  assert.ok(s!.settings.includes('Each run costs at most ₹12.50') && s!.settings.includes('Each run works at most 20 minutes'), s!.settings.join())
  const run = async () => (await r.ok<{ id: string }>(r.post('asha', 'schedules/run', { id, first: false }))).id
  const limits = async (j: string) => (await r.t.q<{ mostMicros: bigint | null; mostMinutes: number | null; told: unknown }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, j))[0]!
  const one = await run()
  assert.deepEqual([Number((await limits(one)).mostMicros), (await limits(one)).mostMinutes], [12_500_000, 20])
  await r.ok(r.post('asha', 'schedules/change', { id, change: { mostRupees: null, mostMinutes: 5 } }))
  assert.equal(Number((await limits(one)).mostMicros), 12_500_000)
  await r.t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, one)
  assert.deepEqual([(await limits(await run())).mostMicros, (await runs(id)).limits], [null, { rupees: null, minutes: 5 }])
  for (const bad of [{ mostRupees: 0 }, { mostRupees: -1 }, { mostMinutes: 1.5 }, { mostMinutes: 601 }, { mostRupees: '5' }]) await r.no(r.post('asha', 'schedules/change', { id, change: bad }), 400)
})

/** Every turn opens one page more, costs `spend` rupees and takes `minutes`. */
async function world(o: { spend?: number; minutes?: number; steps?: number } = {}) {
  let calls = 0
  const heard: string[] = []
  const call: ModelCaller = async (_m, ask) => {
    calls += 1
    heard.push(JSON.stringify(ask.messages))
    w.s.clock.ms += (o.minutes ?? 0) * 60_000
    const base = { tokensIn: 0, tokensOut: Math.round((o.spend ?? 0) * 1000) }
    return calls <= (o.steps ?? 8) && (ask.tools ?? []).length > 0 ? { ...base, text: '', finish: 'tool-calls', toolCalls: [{ id: `c${calls}`, name: 'web__open', args: JSON.stringify({ url: `https://site.example/${calls}` }) }] } : { ...base, text: 'Done.', toolCalls: [], finish: 'stop' }
  }
  const w: Awaited<ReturnType<typeof makeWorld>> = await makeWorld(r.t, () => 'unused', { call, leaseMs: 3_600_000 })
  await r.t.q(`DELETE FROM "CoworkerModel" WHERE "id" = 'atlas'`)
  await addModel(r.t, 'atlas', { out: 1_000_000, writes: 1000 })
  const money = new MoneyPage({ db: r.t.db, now: () => w.s.clock.ms })
  const limit = async (scope: 'job' | 'firm', rupees: number) => must(await money.set(whoIs('boss'), { scope, person: null, rupees }))
  const begin = async (most: { micros?: number; minutes?: number }) => {
    const j = await w.job('Look at the pages', whoIs('asha'))
    await r.t.q(`UPDATE "CoworkerJob" SET "modelId" = 'atlas', "modelBy" = 'job', "mostMicros" = $2::bigint, "mostMinutes" = $3::int WHERE "id" = $1`, j.jobId, most.micros ?? null, most.minutes ?? null)
    return j.jobId
  }
  return { ...w, limit, begin, calls: () => calls, heard }
}

test('a run that reaches its money ends in plain words, and goes on without the limit when the person writes to it', { skip }, async () => {
  const w = await world({ spend: 1, steps: 3 })
  await w.limit('firm', 1000)
  const id = await w.begin({ micros: 2_000_000 })
  await w.drain()
  const j = await w.row(id)
  assert.equal(j.status, 'stopped')
  assert.match(j.statusReason ?? '', /^This run ended early: you allow each run at most ₹2\. .*Write to it/)
  const [spent] = await r.t.q<{ x: bigint }>(`SELECT sum("costMicros")::bigint AS x FROM "CoworkerModelCall" WHERE "jobId" = $1`, id)
  assert.ok(Number(spent!.x) <= 2_000_000 && Number(spent!.x) > 0)
  const before = w.calls()
  assert.ok((await say(r.t.db, whoIs('asha'), id, 'Go on please', new Date(w.s.clock.ms))).ok)
  await w.drain()
  assert.ok(w.calls() > before)
  assert.deepEqual([(await w.row(id)).status, (await w.row(id)).statusReason], ['done', null])
})

test('a smaller limit of the firm stays the one that counts, and then the run waits as before', { skip }, async () => {
  const w = await world({ spend: 1 })
  await w.limit('firm', 1000); await w.limit('job', 3)
  const id = await w.begin({ micros: 500_000_000 })
  await w.drain()
  const j = await w.row(id)
  assert.deepEqual([j.status, j.statusReason], ['waiting', 'needs-money'])
})

test('a run works only as long as the person allows; the time it waits does not count', { skip }, async () => {
  const w = await world({ minutes: 4, steps: 20 })
  await w.limit('firm', 1000)
  const id = await w.begin({ minutes: 10 })
  await w.drain()
  const j = await w.row(id)
  assert.equal(j.status, 'stopped')
  assert.match(j.statusReason ?? '', /at most 10 minutes of work/)
  assert.equal(w.calls(), 3, 'three times four minutes, then no more')
  const free = await world({ minutes: 4, steps: 3 })
  const two = await free.begin({ minutes: 20 })
  await r.t.q(`UPDATE "CoworkerJob" SET "createdAt" = "createdAt" - interval '5 hours' WHERE "id" = $1`, two)
  await free.drain()
  assert.equal((await free.row(two)).status, 'done')
})

test('a coworker is told of the limit in time, and sets one only from the person’s own words', { skip }, async () => {
  let now = Date.parse('2026-12-31T03:00:00Z')
  const s = new Schedules({ db: r.t.db, now: () => now })
  const made = await s.create(whoIs('asha'), { kind: 'job', goal: 'Look', coworkerId: 'w03', modelId: 'qwen', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false, extras: { ...NO_EXTRAS, mostRupees: 5, mostMinutes: 20 } })
  assert.ok(made.ok, JSON.stringify(made))
  now = Date.parse('2026-12-31T03:31:00Z')
  assert.equal(await s.startDue(), 1)
  const [j] = await r.t.q<{ told: unknown }>(`SELECT to_jsonb(j) AS "told" FROM "CoworkerJob" j WHERE "scheduleId" = $1`, made.id)
  assert.match(JSON.stringify(j!.told), /20 minutes of work and ₹5/)
  const said = (words: string) => [{ text: words, at: new Date(now) }]
  for (const [words, settings, fault] of [
    ['Look every day, at most 20 minutes and ₹1,500 a run', { mostMinutes: 20, mostRupees: 1500, said: ['at most 20 minutes and ₹1,500 a run'] }, null],
    ['हर दिन देखो, २ घंटे से ज़्यादा नहीं', { mostMinutes: 120, said: ['२ घंटे से ज़्यादा नहीं'] }, null],
    ['roz dekho, 2 ghante se zyada nahi', { mostMinutes: 120, said: ['2 ghante se zyada nahi'] }, null],
    ['Look every day for 2 days', { mostMinutes: 120, said: ['every day for 2 days'] }, /minutes-are-not/],
    ['Look every day, at most ₹50', { mostRupees: 5000, said: ['at most ₹50'] }, /rupees-are-not/],
  ] as const) {
    const got = notSaid(said(words) as never, settings as never)
    if (fault) assert.match(got ?? '', fault, words); else assert.equal(got, null, words)
  }
  assert.deepEqual([extrasFrom({ mostMinutes: 5, said: ['x'] } as never)?.mostMinutes], [5])
})
