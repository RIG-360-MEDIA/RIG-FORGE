// The setup guide of a firm (S15): each line is worked out from what is there. It turns ready when the thing is done, and
// back when it is undone, and what another firm did never counts.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { Alerts } from '../../../lib/coworkers/alerts'
import { firmSetup, type SetupId, type SetupLine } from '../../../lib/coworkers/firm-setup'
import { adminWorld, asha, boss, must, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'

describe('setup guide', { skip }, () => {
  let w: AdminWorld
  before(async () => {
    w = await adminWorld()
    await w.t.prisma.$executeRawUnsafe(`CREATE TABLE "GoogleIntegration" ("userId" text PRIMARY KEY, "organizationId" text)`)
    await w.t.prisma.$executeRawUnsafe(`CREATE TABLE "ProposalSettings" ("organizationId" text PRIMARY KEY, "data" jsonb NOT NULL)`)
  })
  after(async () => { await w?.close() })
  beforeEach(async () => {
    await w.clear()
    for (const t of ['CoworkerWorker', 'GoogleIntegration', 'ProposalSettings']) await w.q(`DELETE FROM "${t}"`)
    await w.q(`UPDATE "CoworkerModel" SET "enabled" = true`)
  })

  const show = async (who = boss, companyFiles = false) => { const v = await firmSetup(w.db, who, { companyFiles, now: w.now() }); assert.ok(v); return v }
  const line = async (id: SetupId, who = boss, companyFiles = false): Promise<SetupLine> => (await show(who, companyFiles)).lines.find((l) => l.id === id)!
  const state = async (id: SetupId, who = boss): Promise<string> => (await line(id, who)).state
  const jobId = () => w.job(asha, 0)
  const call = async (modelId: string, status: string, daysAgo = 0) => w.put('CoworkerModelCall', { organizationId: 'firm-a', jobId: await jobId(), userId: 'asha', modelId, requestKey: `k${Math.random()}`, status, reason: status === 'failed' ? 'TimeoutError' : null, reservedMicros: 0, costMicros: 0, createdAt: w.at(daysAgo), finishedAt: w.at(daysAgo) })

  test('a new firm: all that is missing, each with one button; only an admin sees it', async () => {
    assert.equal(await firmSetup(w.db, asha, { companyFiles: false }), null)
    const v = await show()
    assert.deepEqual(v.lines.map((l) => [l.id, l.state]), [['worker', 'missing'], ['model', 'try'], ['key', 'ready'], ['storage', 'missing'], ['letterhead', 'missing'], ['staff', 'missing'], ['rules', 'free'], ['computers', 'free'], ['alerts', 'missing']])
    assert.deepEqual([v.ready, v.missing], [false, 5])
    for (const l of v.lines) assert.ok(l.button.words.length > 3 && l.says.length > 5 && l.says.length < 200, l.id)
  })

  test('each line turns ready when the thing is there, and back when it is gone', async () => {
    const turns: Array<[SetupId, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['worker', () => w.q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt") VALUES ('w1','1',$1::timestamptz,$1::timestamptz)`, w.at(0).toISOString()), () => w.q(`UPDATE "CoworkerWorker" SET "seenAt" = $1::timestamptz`, w.at(1).toISOString())],
      ['model', () => call('qwen', 'done'), () => call('qwen', 'failed').then(() => w.q(`UPDATE "CoworkerModelCall" SET "finishedAt" = "finishedAt" + interval '1 second' WHERE "status" = 'failed'`))],
      ['storage', () => w.q(`INSERT INTO "GoogleIntegration" VALUES ('asha','firm-a')`), () => w.q(`DELETE FROM "GoogleIntegration"`)],
      ['letterhead', () => w.q(`INSERT INTO "ProposalSettings" VALUES ('firm-a', '{"firm":{"name":"Asha & Sons","address":"1 Lake Road","phone":"1","signatoryName":"Asha"}}')`), () => w.q(`UPDATE "ProposalSettings" SET "data" = '{"firm":{"name":"Asha & Sons","address":" "}}'`)],
      ['staff', () => w.put('CoworkerPasskey', { organizationId: 'firm-a', userId: 'asha', removedAt: null }), () => w.q(`UPDATE "CoworkerPasskey" SET "removedAt" = now()`)],
      ['rules', () => w.put('CoworkerRight', { organizationId: 'firm-a', forKind: 'person', forId: 'asha', byUserId: 'boss', endedAt: null }), () => w.q(`UPDATE "CoworkerRight" SET "endedAt" = now()`)],
      ['computers', () => w.put('CoworkerComputer', { organizationId: 'firm-a', userId: 'asha', kind: 'windows', publicKey: 'p1', removedAt: null, seenAt: w.at(0) }), () => w.q(`UPDATE "CoworkerComputer" SET "removedAt" = now()`)],
      ['alerts', () => new Alerts({ db: w.db }).name(boss, 'asha').then(must), () => w.q(`DELETE FROM "CoworkerAlertTo"`)],
    ]
    for (const [id, make, undo] of turns) {
      const was = await state(id)
      assert.notEqual(was, 'ready', id)
      await make(); assert.equal(await state(id), 'ready', id)
      // The worker and the model that belongs to all are the same for every firm; what a firm set is only its own.
      if (id !== 'worker') assert.notEqual(await state(id, zoya), 'ready', `${id} of another firm`)
      await undo(); assert.notEqual(await state(id), 'ready', `${id} undone`)
    }
    assert.match((await line('letterhead')).says, /address, phone number, who signs/)
    assert.equal((await line('storage', boss, true)).state, 'ready', 'the file server alone is enough')
  })

  test('with everything done the guide says so', async () => {
    await w.q(`INSERT INTO "CoworkerWorker" ("id","version","startedAt","seenAt") VALUES ('w1','1',$1::timestamptz,$1::timestamptz)`, w.at(0).toISOString())
    await call('qwen', 'done'); await w.q(`INSERT INTO "GoogleIntegration" VALUES ('asha','firm-a')`)
    await w.q(`INSERT INTO "ProposalSettings" VALUES ('firm-a', '{"firm":{"name":"A","address":"B","phone":"1","signatoryName":"C"}}')`)
    await w.put('CoworkerPasskey', { organizationId: 'firm-a', userId: 'asha', removedAt: null }); must(await new Alerts({ db: w.db }).name(boss, 'boss'))
    const v = await show()
    assert.deepEqual([v.ready, v.missing], [true, 0])
  })

  test('models: none on, one not tried, one that failed; an answer from long ago does not count', async () => {
    await call('qwen', 'done', 20)
    assert.deepEqual(await line('model').then((l) => [l.state, l.button.does, l.button.to]), ['try', 'check', 'qwen'])
    await call('qwen', 'failed')
    assert.deepEqual(await line('model').then((l) => [l.state, l.button.does]), ['missing', 'check'])
    // A check by an admin counts like an answer.
    await w.put('CoworkerCheck', { organizationId: 'firm-a', userId: 'boss', kind: 'model', target: 'qwen', status: 'done', result: { ok: true, why: null }, tries: 1, askedAt: w.at(-0.01), startedAt: w.at(-0.01), doneAt: w.at(-0.01) })
    assert.equal(await state('model'), 'ready')
    await w.q(`UPDATE "CoworkerModel" SET "enabled" = false`)
    assert.deepEqual((await show()).lines.filter((l) => l.id === 'model' || l.id === 'key').map((l) => [l.id, l.state, l.button.to]), [['model', 'missing', 'models']])
  })

  test('a model that is off at this time of day is not missing: the guide says when it is on', async () => {
    await w.q(`UPDATE "CoworkerModel" SET "settings" = '{"hours":{"from":"18:07","to":"08:55"}}' WHERE "id" = 'qwen'`)
    await call('qwen', 'failed')
    const l = await line('model')
    assert.equal(l.state, 'try')
    assert.match(l.says, /^Qwen is off at this time of day\. It is on from 6:07 pm to 8:55 am\.$/)
    await call('qwen', 'done')
    assert.equal(await state('model'), 'ready', 'it answered last night')
    await w.q(`UPDATE "CoworkerModel" SET "settings" = '{}' WHERE "id" = 'qwen'`)
  })

  test('a paid model needs a limit first, then a key that worked', async () => {
    await w.put('CoworkerModel', { organizationId: 'firm-a', id: 'paid', name: 'Paid', address: 'https://models.example/v1', isPrivate: false, enabled: true, backupId: null, contextTokens: 8000, maxOutput: 1000, inMicros: 5, outMicros: 5 })
    assert.match((await line('key')).says, /no money limit/)
    await w.put('CoworkerBudget', { organizationId: 'firm-a', scope: 'firm', target: '*', limitMicros: 100 })
    assert.deepEqual(await line('key').then((l) => [l.state, l.button.does, l.button.to]), ['try', 'check', 'paid'])
    await call('paid', 'failed'); assert.match((await line('key')).says, /key may be wrong/)
    await w.q(`DELETE FROM "CoworkerModelCall"`); await call('paid', 'done')
    assert.equal(await state('key'), 'ready')
  })
})
