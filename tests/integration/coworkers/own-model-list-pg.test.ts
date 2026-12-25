// The worker puts our own models on the list at its start. What RIG set by hand stays, and no key ever comes into the database.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import { listOwnModels, ownModels } from '../../../lib/coworkers/own-model-list'
import { freshDatabase, skip, type TestDb } from './harness'

const secret = ['not', 'a', 'real', 'key'].join('-')
const DGX = { DGX_BASE_URL: 'http://localhost:8806/v1', DGX_MODEL: 'muse-glimmer-1.5-30b', DGX_API_KEY: secret }
const QWEN = { QWEN_BASE_URL: 'http://127.0.0.1:1/v1', QWEN_MODEL: 'qwen' }

test('only models with settings here, and half a setting is said', () => {
  assert.deepEqual(ownModels({}), { models: [], problems: [] })
  assert.deepEqual(ownModels({ ...DGX, ...QWEN }).models.map((m) => m.id), ['dgx', 'qwen-own'])
  assert.deepEqual(ownModels({ ...QWEN, DGX_MODEL: 'x' }), { models: ownModels(QWEN).models, problems: ['not set: DGX_BASE_URL, DGX_API_KEY'] })
})

test('the hours of the DGX can be said', () => {
  const hours = (h?: string) => ownModels({ ...DGX, DGX_HOURS: h }).models[0]?.settings.hours
  assert.deepEqual(hours(), { from: '18:07', to: '08:55' })
  assert.equal(hours('always'), undefined)
  assert.deepEqual(hours('09:00-17:30'), { from: '09:00', to: '17:30' })
  for (const bad of ['all day', '9-17', '09:00-09:00', '-']) assert.match(ownModels({ ...DGX, DGX_HOURS: bad }).problems[0]!, /DGX_HOURS/)
  assert.equal(ownModels({ ...DGX, DGX_HOURS: 'always' }).models[0]!.settings.atOnce, 8, 'the rest of its settings stays')
})

describe('on the list', { skip }, () => {
  let t: TestDb
  before(async () => { t = await freshDatabase() })
  after(async () => { await t?.close() })
  const rows = () => t.q<{ id: string; address: string; enabled: boolean; keyRef: string | null; isPrivate: boolean; settings: { hours?: unknown } }>(`SELECT * FROM "CoworkerModel" ORDER BY "id"`)

  test('put there once, for every firm, on, without its key', async () => {
    await listOwnModels(t.db, ownModels({ ...DGX, ...QWEN }).models)
    await listOwnModels(t.db, ownModels({ ...DGX, ...QWEN }).models)
    const all = await rows()
    assert.deepEqual(all.map((r) => [r.id, r.enabled, r.isPrivate, r.keyRef]), [['dgx', true, true, 'dgx'], ['qwen-own', true, true, null]])
    assert.ok(!JSON.stringify(await t.q(`SELECT m::text AS x FROM "CoworkerModel" m`)).includes(secret))
  })

  test('a new address is taken over; what RIG turned off stays off', async () => {
    await t.q(`UPDATE "CoworkerModel" SET "enabled" = false, "backupId" = 'qwen-own' WHERE "id" = 'dgx'`)
    await listOwnModels(t.db, ownModels({ ...DGX, DGX_BASE_URL: 'http://127.0.0.1:9/v1', DGX_HOURS: 'always' }).models)
    const [dgx] = await rows()
    assert.deepEqual([dgx!.address, dgx!.enabled, dgx!.settings.hours], ['http://127.0.0.1:9/v1', false, undefined])
    assert.equal((await t.q<{ b: string }>(`SELECT "backupId" AS b FROM "CoworkerModel" WHERE "id" = 'dgx'`))[0]!.b, 'qwen-own')
  })
})
