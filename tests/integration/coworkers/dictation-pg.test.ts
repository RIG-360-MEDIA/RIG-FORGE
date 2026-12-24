// Tidying dictated words on a real Postgres: our own model only, one row for each person that is gone once it was
// fetched, a changed number never comes through, and nobody else reads it.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { askTidy, tidied } from '../../../lib/coworkers/dictation'
import { TIDY_RULES, tidyOne } from '../../../lib/coworkers/dictation-run'
import { ModelDoor, type ModelAsk } from '../../../lib/coworkers/model-door'
import { freshDatabase, keys, skip, type TestDb } from './harness'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [ASHA, RAVI, BOSS, ZOYA] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-a', 'boss'), P('firm-b', 'asha')]
const asked: Array<{ model: string; ask: ModelAsk }> = []
let answer: (said: string) => string = (s) => s
let now = Date.now()
const SPOKEN = 'um the slab is 230 mm thick and and do not change it'
const CLEAN = 'The slab is 230 mm thick, and do not change it.'

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','own','o','o','http://x',true,true,true,60000,4000,0,0,'{tools}',true),('*','a-paid','a','a','https://x.example',false,true,true,60000,4000,0,0,'{tools}',true)`)
})
beforeEach(async () => {
  if (skip) return
  for (const x of ['CoworkerDictation', 'CoworkerModelCall', 'CoworkerJob', 'CoworkerSwitch']) await t.q(`DELETE FROM "${x}"`)
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = true`)
  asked.length = 0; now = Date.now(); answer = () => CLEAN
})
after(async () => { if (!skip) await t.close() })

const work = (stillHere = true): Promise<boolean> => tidyOne({
  db: t.db, keys, now: () => now, stillHere: async () => stillHere,
  door: new ModelDoor({ db: t.db, keys, now: () => now, call: async (m, ask) => { asked.push({ model: m.id, ask }); return { text: answer(ask.messages.at(-1)!.text), toolCalls: [], finish: 'stop', tokensIn: 5, tokensOut: 5 } } }),
})
const ask = async (who = ASHA, text = SPOKEN): Promise<string> => { const id = await askTidy(t.db, who, text, new Date(now)); assert.ok(id); return id }

test('the clean form comes once, from our own model, and nothing of the words stays', { skip }, async () => {
  const id = await ask()
  assert.deepEqual(await tidied(t.db, ASHA, id), { state: 'waiting' })
  assert.equal(await work(), true)
  assert.equal(await work(), false, 'once')
  assert.deepEqual(asked.map((a) => a.model), ['own'])
  assert.deepEqual(asked[0]!.ask.messages.map((m) => m.text), [TIDY_RULES, SPOKEN])
  assert.ok(!asked[0]!.ask.tools?.length)
  for (const who of [RAVI, BOSS, ZOYA]) assert.deepEqual(await tidied(t.db, who, id), { state: 'done', text: null })
  assert.deepEqual(await tidied(t.db, ASHA, id), { state: 'done', text: CLEAN })
  assert.deepEqual(await tidied(t.db, ASHA, id), { state: 'done', text: null }, 'fetched once')
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerDictation"`)).length, 0)
  for (const [table, words] of [['CoworkerJob', 'slab'], ['CoworkerModelCall', 'slab']]) assert.equal((await t.q(`SELECT 1 AS x FROM "${table}" x WHERE strpos(x::text, $1) > 0`, words)).length, 0, table)
  const [job] = await t.q<{ status: string; checkId: string | null; userId: string }>(`SELECT * FROM "CoworkerJob"`)
  assert.deepEqual([job!.status, job!.checkId, job!.userId], ['done', id, 'asha'], 'a hidden job, for the costs')
})
test('a changed number, a lost "not", an answer or a planted order: the spoken words stay', { skip }, async () => {
  for (const bad of ['The slab is 320 mm thick, and do not change it.', 'The slab is 230 mm thick, and do change it.', 'Sure! Here is the text: The slab is 230 mm thick and do not change it.', '']) {
    answer = () => bad
    const id = await ask()
    await work()
    assert.deepEqual(await tidied(t.db, ASHA, id), { state: 'done', text: null }, bad)
  }
})
test('one at a time for each person; a newer one takes the place of the older; two people do not touch each other', { skip }, async () => {
  const [first, hers] = [await ask(), await ask(RAVI)]
  const second = await ask()
  assert.deepEqual(await tidied(t.db, ASHA, first), { state: 'done', text: null })
  await Promise.all([ask(), ask()])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerDictation" WHERE "userId" = 'asha'`)).length, 1)
  assert.notEqual(first, second)
  while (await work());
  assert.deepEqual(await tidied(t.db, RAVI, hers), { state: 'done', text: CLEAN })
})
test('not for a person who left, not with a paid model, not when it came too late', { skip }, async () => {
  const gone = await ask()
  await work(false)
  assert.deepEqual(await tidied(t.db, ASHA, gone), { state: 'done', text: null })
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = false WHERE "id" = 'own'`)
  const paid = await ask()
  await work()
  assert.deepEqual(await tidied(t.db, ASHA, paid), { state: 'done', text: null })
  await t.q(`UPDATE "CoworkerModel" SET "enabled" = true`)
  await ask()
  now += 31_000
  assert.equal(await work(), false, 'nobody looks any more')
  now += 10 * 60_000
  await work()
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerDictation"`)).length, 0, 'thrown away after ten minutes')
  assert.equal(asked.length, 0)
})
test('stopped by an admin: no model hears it', { skip }, async () => {
  await t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','person','asha','boss',now())`)
  const id = await ask()
  await work()
  assert.deepEqual([await tidied(t.db, ASHA, id), asked.length], [{ state: 'done', text: null }, 0])
})
test('empty and very long words are not taken', { skip }, async () => {
  for (const bad of ['', '  ', 'x'.repeat(4001)]) assert.equal(await askTidy(t.db, ASHA, bad), null)
})
