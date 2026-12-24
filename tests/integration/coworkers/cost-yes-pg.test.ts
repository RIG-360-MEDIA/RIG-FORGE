// A yes about money is asked for by the server, not only by the page: nothing costly starts or repeats without it.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { skip } from './harness'
import { routeWorld, type Routes } from './route-world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => {
  if (skip) return
  for (const x of ['CoworkerSchedule', 'CoworkerJob', 'CoworkerBudget']) await r.t.q(`DELETE FROM "${x}"`)
  await r.t.q(`DELETE FROM "CoworkerModel" WHERE "id" <> 'qwen'`)
  await r.t.q(`UPDATE "CoworkerModel" SET "enabled" = true WHERE "id" = 'qwen'`)
  await r.t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled")
    VALUES ('*','grand','Grand','g','https://grand.example/v1',false,true,true,200000,4000,3000000,15000000,'{chat,tools}',true)`)
  await r.t.q(`INSERT INTO "CoworkerBudget" ("organizationId","scope","target","limitMicros") VALUES ('firm-a','firm','*',5000000000)`)
})
const many = async (table: 'CoworkerJob' | 'CoworkerSchedule'): Promise<number> => (await r.t.q(`SELECT 1 FROM "${table}"`)).length
const job = { goal: 'Sum up the news on cement', coworkerId: 'w03' }
const repeating = { ...job, kind: 'job', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }

test('a costly job or repeating job is not made without the yes, whoever chose the model', { skip }, async () => {
  for (const [at, body, table] of [['jobs', job, 'CoworkerJob'], ['schedules', repeating, 'CoworkerSchedule']] as const) {
    for (const more of [{}, { mayCost: false }]) {
      const no = await r.no(r.post('asha', at, { ...body, modelId: 'grand', ...more }), 409)
      assert.match(no.error ?? '', /^may-cost: .*\u20b9/, 'it says how much')
      assert.equal(await many(table), 0, `${at} made nothing`)
    }
    // Something that only looks like a yes is none.
    await r.no(r.post('asha', at, { ...body, modelId: 'grand', mayCost: 'yes' }), 400)
    assert.equal(await many(table), 0)
    await r.ok(r.post('asha', at, { ...body, modelId: 'grand', mayCost: true }))
    assert.equal(await many(table), 1)
    await r.t.q(`DELETE FROM "${table}"`)
  }
})
test('when nobody named a model, the one that would really do the work counts', { skip }, async () => {
  for (const modelId of [null, 'auto']) {
    await r.ok(r.post('asha', 'jobs', { ...job, modelId }))
    await r.ok(r.post('asha', 'schedules', { ...repeating, modelId }))
  }
  await r.t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" = 'qwen'`)
  const [jobs, plans] = [await many('CoworkerJob'), await many('CoworkerSchedule')]
  for (const modelId of [null, 'auto']) for (const [at, body] of [['jobs', job], ['schedules', repeating]] as const) assert.match((await r.no(r.post('asha', at, { ...body, modelId }), 409)).error ?? '', /^may-cost: /, `${at} ${modelId}`)
  assert.deepEqual([await many('CoworkerJob'), await many('CoworkerSchedule')], [jobs, plans])
})
test('our own free model never needs it, with or without the yes', { skip }, async () => {
  await r.ok(r.post('asha', 'jobs', { ...job, modelId: 'qwen' }))
  await r.ok(r.post('asha', 'schedules', { ...repeating, modelId: 'qwen' }))
  await r.ok(r.post('asha', 'jobs', { ...job, modelId: 'qwen', mayCost: true }))
})
test('when the model that was named may not do it, the one that takes its place counts', { skip }, async () => {
  await r.t.q(`UPDATE "CoworkerModel" SET "workAllowed" = false, "paidNoTraining" = false WHERE "id" = 'grand'`)
  const fee = { ...job, goal: 'Is the fee of 12 lakh too much?', modelId: 'grand' }
  // Our own free one does it instead: nothing to say yes to.
  await r.ok(r.post('asha', 'jobs', fee))
  assert.equal((await r.t.q<{ modelId: string }>(`SELECT "modelId" FROM "CoworkerJob"`))[0]!.modelId, 'qwen')
  await r.t.q(`UPDATE "CoworkerModel" SET "inMicros" = 3000000, "outMicros" = 15000000 WHERE "id" = 'qwen'`)
  try { assert.match((await r.no(r.post('asha', 'jobs', fee), 409)).error ?? '', /^may-cost: /) } finally { await r.t.q(`UPDATE "CoworkerModel" SET "inMicros" = 0, "outMicros" = 0 WHERE "id" = 'qwen'`) }
  assert.equal(await many('CoworkerJob'), 1)
})
