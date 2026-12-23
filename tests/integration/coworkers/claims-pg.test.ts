// The question about what a coworker says it did, on a real Postgres: stored once for each turn, and safe when an old job
// is run again under rules that judge it otherwise.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import { CLAIM_RULES } from '../../../lib/coworkers/claim-look'
import { freshDatabase, skip, type TestDb } from './harness'
import { makeWorld, type Heard } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const SENT = 'The mail has been sent to the client.'
const CLAIMED = '{"no":1,"did":true,"shown":false}'
const NOT_CLAIMED = '{"no":1,"did":false,"shown":false}'
const isLook = (h: Heard): boolean => h.rules === CLAIM_RULES
const keysOf = async (jobId: string): Promise<string[]> => (await t.q<{ requestKey: string }>(`SELECT "requestKey" FROM "CoworkerModelCall" WHERE "jobId" = $1 ORDER BY "requestKey"`, jobId)).map((r) => r.requestKey)

test('one stored question for a turn, and a second run asks nothing again', { skip }, async () => {
  const w = await makeWorld(t, (h) => (isLook(h) ? CLAIMED : h.turn === 1 ? [['web.search', { q: 'rates' }]] : SENT))
  const j = await w.job()
  await w.drain()
  const row = await w.row(j.jobId)
  assert.equal(row.status, 'done', JSON.stringify([row, w.faults]))
  assert.match(row.answer ?? '', /Forge's check: "The mail has been sent/)
  const keys = await keysOf(j.jobId)
  assert.ok(keys.includes('c2'), keys.join())
  const calls = w.calls()
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'queued' WHERE "id" = $1`, j.jobId)
  await w.drain()
  assert.equal(w.calls(), calls)
  assert.equal((await w.row(j.jobId)).answer, row.answer)
  assert.deepEqual(w.drifted, [])
})

test('an old job judged more mildly on a second run does not end early: the later message is read', { skip }, async () => {
  const w = await makeWorld(t, (h) => (isLook(h) ? CLAIMED : h.all.includes('And the rate?') ? 'It is 40 for each metre.' : h.turn === 1 ? [['web.search', { q: 'rates' }]] : SENT))
  const j = await w.job()
  await w.drain()
  assert.equal((await w.row(j.jobId)).status, 'done')
  // As if a later version of Forge no longer took the sentence for a claim.
  await t.q(`UPDATE "CoworkerModelCall" SET "answer" = jsonb_set("answer"::jsonb, '{text}', to_jsonb($2::text)) WHERE "jobId" = $1 AND "requestKey" LIKE 'c%'`, j.jobId, NOT_CLAIMED)
  assert.equal((await say(t.db, { orgId: j.orgId, userId: 'asha' }, j.jobId, 'And the rate?', new Date(w.s.clock.ms))).ok, true)
  await w.drain()
  const row = await w.row(j.jobId)
  assert.equal(row.status, 'done', JSON.stringify([row, w.faults]))
  assert.match(row.answer ?? '', /40 for each metre/)
})
