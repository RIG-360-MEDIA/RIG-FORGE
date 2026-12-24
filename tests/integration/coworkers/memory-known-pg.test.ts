// Pasted words are not typed words, on every way a person's text comes in: the first message, a later one, the same one told
// to the helpers, and an answer to a question. And a promise in a pasted mail is not the person's own.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { takeAnswerBack } from '../../../lib/coworkers/answer-back'
import { sha256Hex } from '../../../lib/coworkers/canonical'
import { say } from '../../../lib/coworkers/chat'
import type { Part } from '../../../lib/coworkers/memory-typed'
import { noteOwnWords } from '../../../lib/coworkers/own-word'
import { rememberKnown } from '../../../lib/coworkers/gate'
import { startJob, type StartInput } from '../../../lib/coworkers/start'
import { typedWords } from '../../../lib/coworkers/typed-words'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
const NOW = Date.parse('2027-01-04T05:00:00Z')
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ('asha','firm-a','asha','asha@forge.test','x','EMPLOYEE',false,now())`)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,60000,4000,0,0,'{tools}',true)`)
})
after(async () => { if (!skip) await t.close() })

const start = async (goal: string, over: Partial<StartInput> = {}): Promise<string> => {
  const r = await t.db.tx((q) => startJob(q, asha, { goal, coworkerId: 'w03', modelId: 'qwen', ...over }, new Date(NOW)))
  assert.ok(r.ok, JSON.stringify(r))
  return r.id
}
const knows = async (jobId: string, word: string): Promise<boolean> => (await t.q(`SELECT 1 FROM "CoworkerKnownValue" WHERE "organizationId" = 'firm-a' AND "jobId" = $1 AND "valueHash" = $2`, jobId, sha256Hex(`known.${typedWords(word)[0]!}`))).length === 1
const both = async (jobId: string): Promise<boolean[]> => [await knows(jobId, 'tiles'), await knows(jobId, 'kingfisher')]
const TEXT = 'Find tiles. kingfisher'
const PARTS: Part[] = [{ from: 0, to: 11, how: 'typed' }, { from: 11, to: TEXT.length, how: 'pasted' }]

test('the first message, a later one, and what helpers are told', { skip }, async () => {
  assert.deepEqual(await both(await start(TEXT)), [true, true], 'an older page says nothing: a short text counts as typed')
  const jobId = await start(TEXT, { parts: PARTS })
  assert.deepEqual(await both(jobId), [true, false])
  await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","parentJobId","createdAt","updatedAt","deadlineAt") VALUES ('help','firm-a','asha','w04','x','working',$1,now(),now(),now() + interval '1 day')`, jobId)
  const later = 'Also doors. pelican'
  assert.ok((await say(t.db, asha, jobId, later, new Date(NOW), [], [], null, [{ from: 0, to: 11, how: 'typed' }, { from: 11, to: later.length, how: 'pasted' }])).ok)
  for (const id of [jobId, 'help']) assert.deepEqual([await knows(id, 'doors'), await knows(id, 'pelican')], [true, false], id)
  assert.ok((await say(t.db, asha, jobId, `Windows. ${'heron '.repeat(120)}`, new Date(NOW))).ok)
  for (const id of [jobId, 'help']) assert.deepEqual([await knows(id, 'windows'), await knows(id, 'heron')], [false, false], `${id}: long, so pasted`)
})

test('a promise in a pasted mail makes no card; the one they typed does', { skip }, async () => {
  await t.q(`DELETE FROM "CoworkerJob"`)
  const [mine, theirs] = ['I will send the drawing on Friday.', 'I will pay the bill on Thursday.']
  const text = `${mine}\n${theirs}`
  await start(text, { parts: [{ from: 0, to: mine.length, how: 'typed' }, { from: mine.length + 1, to: text.length, how: 'pasted' }] })
  assert.equal(await noteOwnWords(t.db, new Date(NOW + 60_000), async () => true), 1)
  assert.deepEqual((await t.q<{ title: string }>(`SELECT "title" FROM "CoworkerOffer" WHERE "kind" = 'own-word'`)).map((o) => o.title), ['Send the drawing'])
})

test('an answer is taken back: a word of it that else stands only in a pasted mail is not known any more', { skip }, async () => {
  const jobId = await start(TEXT, { parts: PARTS })
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'waiting' WHERE "id" = $1`, jobId)
  await t.q(`INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","result","createdAt","finishedAt")
    VALUES ('ask','firm-a',$1,'t1c0','person','ask','R','{}'::jsonb,$2,'Which one?','done','{"answers":[{"answer":"tiles, kingfisher, osprey"}]}'::jsonb,now(),now())`, jobId, 'a'.repeat(64))
  await t.db.tx((q) => rememberKnown(q, 'firm-a', jobId, typedWords('tiles kingfisher osprey')))
  assert.deepEqual([...(await both(jobId)), await knows(jobId, 'osprey')], [true, true, true])
  assert.deepEqual(await takeAnswerBack(t.db, asha, jobId, 'ask'), { ok: true })
  assert.deepEqual([...(await both(jobId)), await knows(jobId, 'osprey')], [true, false, false])
})
