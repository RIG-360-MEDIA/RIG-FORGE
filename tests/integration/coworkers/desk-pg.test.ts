// What the page may show and to whom, and the separate worker, on a real Postgres.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { Desk } from '../../../lib/coworkers/desk'
import { ModelDoor } from '../../../lib/coworkers/model-door'
import { COWORKERS, defFor, mayAsk, mayUse } from '../../../lib/coworkers/people'
import { Runner, stopJob } from '../../../lib/coworkers/runner'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { Worker } from '../../../lib/coworkers/worker'
import { fakeTools, freshDatabase, keys, setup, skip, type TestDb } from './harness'

let t: TestDb
before(async () => {
  if (skip) return
  t = await freshDatabase()
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled")
    VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true),('*','old','Old','q','http://x',true,60000,4000,0,0,'{tools}',false),('firm-z','theirs','Theirs','q','https://x',false,60000,4000,0,0,'{tools}',true)`)
})
after(async () => { if (!skip) await t.close() })
const input = { goal: 'do it', coworkerId: 'w01', modelId: 'qwen' }

test('starting: only real coworkers, and only models this firm has turned on', { skip }, async () => {
  const d = new Desk({ db: t.db })
  const who = { orgId: 'd1', userId: 'asha' }
  assert.deepEqual((await d.models('d1')).map((m) => m.id), ['qwen'])
  assert.deepEqual((await d.models('firm-z')).map((m) => m.id).sort(), ['qwen', 'theirs'])
  for (const [over, why] of [[{ goal: '  ' }, 'empty'], [{ goal: 'x'.repeat(8001) }, 'too-long'], [{ coworkerId: 'nobody' }, 'no-such-coworker'], [{ modelId: 'old' }, 'no-such-model'], [{ strongModelId: 'old' }, 'no-such-model'], [{ strongModelId: 'theirs' }, 'no-such-model'], [{ modelId: 'theirs' }, 'no-such-model']] as const) {
    assert.deepEqual(await d.start(who, { ...input, ...over }), { ok: false, why })
  }
})

test('30 starts at once: 20 jobs, never more; another person is not held back', { skip }, async () => {
  const d = new Desk({ db: t.db })
  const out = await Promise.all(Array.from({ length: 30 }, () => d.start({ orgId: 'd2', userId: 'asha' }, input)))
  assert.equal(out.filter((o) => o.ok).length, 20)
  assert.equal((await d.start({ orgId: 'd2', userId: 'ravi' }, input)).ok, true)
  assert.equal((await d.jobs({ orgId: 'd2', userId: 'ravi' })).length, 1)
})

test('a job, its steps and its cards are seen only by its owner; a named senior sees only the card', { skip }, async () => {
  const s = await setup(t)
  const d = new Desk({ db: t.db, now: () => s.clock.ms })
  const j = await s.job({ userId: 'asha' })
  const a = await s.gate.request({ ticket: s.ticket(j), requestKey: 'a', tool: 'mail', action: 'send', args: { to: 'c@example.com', text: 'fee 12 lakh' } })
  assert.equal(a.status, 'waiting')
  const me = { orgId: j.orgId, userId: 'asha' }
  const mine = (await d.job(me, j.jobId))!
  assert.deepEqual([mine.waiting.length, mine.steps.length, (mine.waiting[0]!.details as { text: string }).text, mine.waiting[0]!.needsDevice], [1, 1, 'fee 12 lakh', true])
  assert.equal((await d.jobs(me))[0]!.needsYes, 1)
  for (const who of [{ orgId: j.orgId, userId: 'ravi' }, { orgId: 'other', userId: 'asha' }]) {
    assert.equal(await d.job(who, j.jobId), null)
    assert.deepEqual([(await d.jobs(who)).length, (await d.waiting(who)).length], [0, 0])
  }
  await t.q(`UPDATE "CoworkerAction" SET "seniorUserId" = 'boss' WHERE "jobId" = $1`, j.jobId)
  assert.equal((await d.waiting({ orgId: j.orgId, userId: 'boss' })).length, 1)
  assert.equal(await d.job({ orgId: j.orgId, userId: 'boss' }, j.jobId), null)
  assert.equal((await d.waiting(me)).length, 0, 'the asker cannot answer it')
  assert.equal(await stopJob(t.db, 'other', 'asha', j.jobId), false)
  assert.equal(await stopJob(t.db, j.orgId, 'asha', j.jobId), true)
  assert.equal((await d.waiting({ orgId: j.orgId, userId: 'boss' })).length, 0)
})

test('every coworker gets only its own tools, and none is offered team.collect', () => {
  const registry = new ToolRegistry(fakeTools({ effects: [], mode: 'ok', page: '', runs: 0, left: new Set() }))
  for (const c of COWORKERS) {
    const names = defFor(c.id, registry)!.tools.map((x) => x.gateName)
    assert.ok(names.every((n) => { const [a, b] = n.split('.'); return mayUse(c.id, a!, b!) }), c.id)
    assert.ok(!names.includes('team.collect'))
  }
  assert.equal(mayUse('w03', 'mail', 'send'), false)
  assert.equal(mayUse('w03', 'website', 'open'), false, 'a name that only starts the same')
  assert.equal(mayUse('nobody', 'web', 'open'), false)
  assert.deepEqual([mayAsk('w01', 'w02'), mayAsk('w02', 'w01'), mayAsk('w01', 'w01')], [true, false, false])
  assert.equal(defFor('nobody', registry), null)
})

test('workers: a yes is carried out once however many run; one broken part does not stop the rest', { skip }, async () => {
  const s = await setup(t)
  const door = new ModelDoor({ db: t.db, keys, now: () => s.clock.ms, call: async () => ({ text: 'ok', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }) })
  const runner = new Runner({ db: t.db, gate: s.gate, door, keys, now: () => s.clock.ms, coworker: async () => null })
  const errors: string[] = []
  const make = (r = runner) => new Worker({ db: t.db, gate: s.gate, door, runner: r, onError: (p) => errors.push(p) }, () => s.clock.ms)
  const j = await s.job()
  const a = await s.gate.request({ ticket: s.ticket(j), requestKey: 'a', tool: 'mail', action: 'send', args: { to: 'c@example.com', text: 'x' } })
  assert.equal(a.status, 'waiting')
  assert.equal((await s.yes(j.orgId, 'asha', [(a as { actionId: string }).actionId])).ok, true)
  await Promise.all(Array.from({ length: 6 }, () => make().tick()))
  assert.equal(s.world.effects.length, 1)
  const broken = Object.assign(Object.create(runner) as Runner, { runOne: async () => { throw new Error('x') } })
  assert.equal(await make(broken).tick(), false)
  assert.deepEqual(errors, ['run'])
})
